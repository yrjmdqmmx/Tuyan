import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createCreemTransport, creemError } from '../../../packages/api/src/plus-creem.mjs';
import { siteConfig } from '../../../packages/api/src/site.mjs';
import { authUserFilter } from './account-verification.js';
import { assertWorkspaceAccountActive } from './workspace-lifecycle.js';

const plans = ['plus', 'pro', 'max', 'ultra'];
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const valid = (value, prefix) => typeof value === 'string' && value.startsWith(prefix) &&
  /^[\w-]{1,160}$/.test(value) && value.length > prefix.length;
function ensure(value) {
  if (!value) throw creemError('CREEM_RESPONSE_INVALID');
}

export async function ensureCreemIndexes(db) {
  for (const field of ['creemCustomerId','creemWalletId']) {
    await db.collection('creemAccounts').createIndex({environment:1,[field]:1},
      {unique:true,partialFilterExpression:{[field]:{$exists:true}}});
  }
  await db.collection('creemSpends').createIndex({environment:1,state:1,at:1});
}

export function creemCreditsConfig(env, fetchImpl) {
  if (env.CREEM_CUSTOMER_CREDITS_ENABLED !== 'true') return;
  if (env.SITE_EDITION?.trim() !== 'global') throw Error('CREEM_CUSTOMER_CREDITS_GLOBAL_ONLY');
  if (env.CREEM_MODERATION_ENABLED !== 'true') throw Error('CREEM_MODERATION_REQUIRED');
  const request = createCreemTransport(env, fetchImpl);
  const products = Object.fromEntries(plans.map(plan => [plan, env['CREEM_PRODUCT_' + plan.toUpperCase() + '_ID']?.trim()]));
  const secret = env.CREEM_WEBHOOK_SECRET?.trim();
  const environment = env.PLUS_PAYMENT_ENVIRONMENT || 'sandbox';
  const checkoutEnabled = env.PLUS_ENABLED === 'true' && env.PLUS_ADMIN_ONLY === 'false' &&
    env.PLUS_NEW_PURCHASES_ENABLED === 'true' && env.PLUS_LIVE_COMMERCE_READY === 'true' && environment === 'live';
  if (checkoutEnabled && (env.CREEM_API_KEY.trim().startsWith('creem_test_') ||
      plans.some(plan => !valid(products[plan], 'prod_')) || new Set(Object.values(products)).size !== plans.length))
    throw Error('CREEM_PRODUCTS_NOT_READY');
  const { publicSiteOrigin } = siteConfig(env);
  return {
    checkoutEnabled,
    connect: db => createCreditsService({db, request, products, secret, environment, checkoutEnabled, publicSiteOrigin}),
  };
}

function createCreditsService({db, request, products, secret, environment, checkoutEnabled, publicSiteOrigin}) {
  const accounts = db.collection('creemAccounts');
  const spends = db.collection('creemSpends');
  const events = db.collection('creemEvents');
  const creating = new Map();
  const generationId = (user, key) => digest(environment, String(user), key);
  const walletPath = wallet => {
    ensure(valid(wallet, 'cca_'));
    return '/customer-credits/accounts/' + wallet;
  };

  // Single flight locally and a Mongo lease across gateway replicas. Network I/O
  // stays outside retryable Mongo transactions. Commit each remote ID separately.
  async function provision(user) {
    await assertWorkspaceAccountActive(db, user);
    const _id = digest(environment, user);
    const current = await accounts.findOne({_id});
    if (current?.creemWalletId) return current;
    const identity = await db.collection('user').findOne(authUserFilter(user), {projection:{email:1,name:1}});
    if (!identity?.email) throw creemError('CREEM_CUSTOMER_EMAIL_REQUIRED', 409);
    const lease = randomUUID();
    try {
      await accounts.updateOne({_id, $or:[{leaseUntil:{$exists:false}},{leaseUntil:{$lte:Date.now()}}]},
        {$set:{lease,leaseUntil:Date.now()+150000},$setOnInsert:{environment,userId:user}}, {upsert:true});
    } catch (error) {
      if (error.code === 11000) throw creemError('CREEM_SETUP_IN_PROGRESS', 409);
      throw error;
    }
    const save = async fields => ensure((await accounts.updateOne({_id, lease}, {$set:fields})).matchedCount);
    try {
      const account = await accounts.findOne({_id, lease});
      if (account.creemWalletId) return account;
      let {creemCustomerId} = account;
      if (!creemCustomerId) {
        const customer = await request('/customers', {email:identity.email, name:identity.name || 'Tuyan', external_id:user})
          .catch(async error => {
            if (![400,409].includes(error.upstreamStatus)) throw error;
            const prior = await request('/customers?email=' + encodeURIComponent(identity.email));
            ensure(prior.external_id === user);
            return prior;
          });
        ensure(valid(customer.id, 'cust_') && (customer.external_id === undefined || customer.external_id === user));
        creemCustomerId = customer.id;
        await save({creemCustomerId});
      }
      const wallet = await request('/customer-credits/accounts',
        {customer_id:creemCustomerId, name:'generation', unit_label:'credits'}).catch(async error => {
        if (![400,409].includes(error.upstreamStatus)) throw error;
        const prior = await request('/customer-credits/accounts?customer_id=' + encodeURIComponent(creemCustomerId));
        return prior.data?.find(row => row.customer_id === creemCustomerId && row.name === 'generation');
      });
      ensure(valid(wallet?.id, 'cca_') && wallet.customer_id === creemCustomerId &&
        wallet.name === 'generation' && wallet.status === 'active');
      await save({creemWalletId:wallet.id});
      return await accounts.findOne({_id, lease});
    } finally {
      await accounts.updateOne({_id, lease}, {$unset:{lease:'',leaseUntil:''}});
    }
  }

  function account(user) {
    user = String(user);
    if (!creating.has(user)) creating.set(user, provision(user).finally(() => creating.delete(user)));
    return creating.get(user);
  }

  function subscriptionTier(row, nowMs) {
    return plans.includes(row?.planId) && Number.isSafeInteger(row.expiresAt) && row.expiresAt * 1000 > nowMs
      ? row.planId : 'free';
  }

  async function localTier(user, nowMs = Date.now()) {
    const row = await accounts.findOne({_id:digest(environment, String(user))}, {projection:{planId:1, expiresAt:1}});
    return subscriptionTier(row, nowMs);
  }

  async function membership(user) {
    const row = await account(user);
    const {balance} = await request(walletPath(row.creemWalletId) + '/balance');
    ensure(typeof balance === 'string' && /^\d+$/.test(balance) && Number.isSafeInteger(Number(balance)));
    const available = Number(balance);
    const tier = subscriptionTier(row, Date.now());
    // Wallet-only credits still permit managed Plus usage. They never create a local subscription.
    const planId = tier === 'free' && available > 0 ? 'plus' : tier;
    return {cycleId:row._id, planId, available, status:planId !== 'free' ? 'active' : 'inactive', grantSource:'creem',
      ...(row.expiresAt ? {expiresAt:row.expiresAt} : {})};
  }

  async function checkout(user, plan) {
    if (!checkoutEnabled) throw creemError('PLUS_PURCHASES_PAUSED', 403);
    if (!plans.includes(plan)) throw creemError('PLUS_INVALID_TIER', 400);
    const {creemCustomerId} = await account(user);
    const result = await request('/checkouts', {product_id:products[plan], customer:{id:creemCustomerId},
      success_url:publicSiteOrigin + '/', metadata:{referenceId:String(user)}});
    const url = URL.parse(result.checkout_url);
    ensure(url?.protocol === 'https:' && !url.username && !url.password &&
      (url.hostname === 'creem.io' || url.hostname.endsWith('.creem.io')));
    return {checkout_url:url.href};
  }

  async function debit(user, key, cost, moderation) {
    ensure(Number.isSafeInteger(cost) && cost > 0 && moderation?.moderationDecision === 'allow' && moderation.moderationId);
    const {creemWalletId} = await account(user);
    const _id = generationId(user, key);
    const input = {amount:String(cost), reference:'gen:' + _id, idempotency_key:'debit_' + _id,
      moderation_id:moderation.moderationId};
    // An unknown HTTP outcome must leave durable evidence and never dispatch a model.
    await spends.insertOne({_id,environment,userId:String(user),key,creemWalletId,...input,state:'debit_pending',at:Date.now()});
    try {
      const result = await request(walletPath(creemWalletId) + '/debit', input);
      ensure(valid(result.id, 'cct_') && result.moderation_id === input.moderation_id &&
        result.idempotency_key === input.idempotency_key && result.reference === input.reference);
      ensure((await spends.updateOne({_id,state:'debit_pending'}, {$set:{transactionId:result.id,state:'debited'}})).matchedCount);
    } catch (error) {
      const rejected = error.code === 'PLUS_INSUFFICIENT_CREDITS';
      await spends.updateOne({_id,state:'debit_pending'}, {$set:{state:rejected ? 'rejected' : 'debit_unknown'}});
      throw rejected ? error : creemError('CREEM_DEBIT_UNKNOWN');
    }
  }

  async function reverse(user, key) {
    const _id = generationId(user, key);
    const row = await spends.findOne({_id});
    if (row?.state === 'reversed') return;
    ensure(valid(row?.transactionId, 'cct_') && ['debited','reverse_pending'].includes(row.state));
    await spends.updateOne({_id,state:'debited'}, {$set:{state:'reverse_pending'}});
    try {
      const reversal = await request(walletPath(row.creemWalletId) + '/reverse', {transaction_id:row.transactionId});
      ensure(valid(reversal.id, 'cct_') && reversal.reversal_of === row.transactionId);
      await spends.updateOne({_id}, {$set:{state:'reversed',reversalId:reversal.id}});
    } catch {
      throw creemError('CREEM_REVERSAL_PENDING');
    }
  }

  async function webhook(raw, signature) {
    if (!secret) throw creemError('CREEM_WEBHOOK_DISABLED', 404);
    if (!Buffer.isBuffer(raw) || !/^[a-f0-9]{64}$/i.test(signature) ||
        !timingSafeEqual(createHmac('sha256', secret).update(raw).digest(), Buffer.from(signature, 'hex')))
      throw creemError('CREEM_WEBHOOK_INVALID', 400);
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch { throw creemError('CREEM_WEBHOOK_INVALID', 400); }
    if (!valid(event?.id, 'evt_')) throw creemError('CREEM_WEBHOOK_INVALID', 400);
    const object = event.object;
    // Subscription metadata selects model access only. No event mints credits,
    // and checkout intent alone never upgrades a user.
    if (event.eventType === 'subscription.paid') {
      const product = object?.product?.id ?? object?.product;
      const planId = plans.find(plan => product && products[plan] === product);
      const expiresAt = Math.floor(Date.parse(object?.current_period_end_date) / 1000);
      const creemCustomerId = object?.customer?.id ?? object?.customer;
      if (planId && valid(creemCustomerId,'cust_') && Number.isSafeInteger(expiresAt))
        await accounts.updateOne({environment,creemCustomerId,$or:[{expiresAt:{$exists:false}},{expiresAt:{$lt:expiresAt}}]},
          {$set:{planId,expiresAt}});
    }
    if (event.eventType !== 'credits.granted' || object?.bucket_name !== 'generation') return;
    if (!valid(object.id, 'cct_') || !valid(object.account_id, 'cca_') || !valid(object.customer_id, 'cust_'))
      throw creemError('CREEM_WEBHOOK_INVALID', 400);
    const row = await accounts.findOne({environment,creemWalletId:object.account_id,creemCustomerId:object.customer_id});
    if (!row) throw creemError('CREEM_UNKNOWN_ACCOUNT');
    const _id = digest(environment,object.account_id,object.id);
    await events.updateOne({_id}, {$setOnInsert:{eventId:event.id, transactionId:object.id, account:row._id,
      type:event.eventType, receivedAt:Date.now()}}, {upsert:true});
  }

  async function reversalStarted(user, key) {
    const row = await spends.findOne({_id:generationId(user,key)});
    return ['reverse_pending','reversed'].includes(row?.state);
  }

  return {membership, localTier, checkout, debit, reverse, reversalStarted, webhook};
}
