import { createHash, randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { SUBSCRIPTION_PLANS } from '../../../../packages/api/src/plus.mjs';
import { createPlusStore } from '../plus-store.js';
import { plusStoreNamespace } from '../plus-admin-pilot.js';
import { assertWorkspaceAccountActive, withWorkspaceAccountWrite } from '../workspace-lifecycle.js';
import { TERMS_VERSION, requirePayment as ensure } from './common.js';
import { createAlipayProvider } from './alipay-provider.js';
import { createWechatpayProvider } from './wechatpay-provider.js';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const trades = { alipay: ['alipay_page', 'alipay_wap'], wechatpay: ['wechat_native', 'wechat_jsapi'] };
const publicOrder = ({
  orderId,
  planId,
  provider,
  tradeType,
  amountFen,
  currency,
  termsVersion,
  status,
  createdAt,
  expiresAt,
  paidAt,
  fulfilledCycleId,
  checkoutPayload,
  refundFen,
}) => ({
  orderId,
  planId,
  provider,
  tradeType,
  amountFen,
  currency,
  termsVersion,
  status,
  createdAt,
  expiresAt,
  paidAt,
  fulfilledCycleId,
  refundFen,
  ...(status === 'paying' ? { checkoutPayload } : {}),
});
export function createOrderService({ db, mongoClient, config, now = Date.now, providers, transaction }) {
  const namespace = plusStoreNamespace(config);
  providers ??= Object.fromEntries(
    Object.entries(config.direct || {}).map(([name, cfg]) => [
      name,
      name === 'alipay' ? createAlipayProvider(cfg) : createWechatpayProvider(cfg),
    ]),
  );
  const orders = db.collection('plusOrders'),
    events = db.collection('plusPaymentEvents');
  const write = transaction || ((userId, work) => withWorkspaceAccountWrite({ db, mongoClient, userId }, work));
  const ledger = (scoped) =>
    createPlusStore({ db: scoped, namespace, now, assertActive: (user) => assertWorkspaceAccountActive(scoped, user) });
  const providerFor = (name) => {
    ensure(typeof name === 'string' && Object.hasOwn(providers, name), 'PLUS_PAYMENT_NOT_CONFIGURED', 503);
    return providers[name];
  };
  async function get(userId, orderId) {
    ensure(typeof orderId === 'string');
    const order = await orders.findOne({ namespace, userId, orderId });
    ensure(order, 'PLUS_ORDER_NOT_FOUND', 404);
    return order;
  }
  async function ingest(provider, payment, raw, headers = {}) {
    const { orderId, providerTradeNo, amountFen } = payment;
    const eventId = provider + ':' + payment.eventId,
      payloadHash = digest(raw);
    const event = {
      _id: eventId,
      eventId,
      namespace,
      orderId,
      provider,
      providerTradeNo,
      amountFen,
      rawHeadersDigest: digest(JSON.stringify(headers)),
      payloadHash,
      verified: true,
      status: 'received',
      receivedAt: now(),
    };
    // Durable inbox survives process loss between verification and fulfilment.
    try {
      await events.insertOne(event, { writeConcern: { w: 'majority' } });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const prior = await events.findOne({ _id: eventId, namespace, orderId, providerTradeNo, payloadHash });
      ensure(prior, 'PLUS_PAYMENT_EVENT_CONFLICT', 409);
      if (prior.status === 'processed') return;
    }
    try {
      const original = await orders.findOne({ namespace, orderId, provider });
      ensure(original && original.amountFen === amountFen && original.currency === 'CNY', 'PLUS_PAYMENT_MISMATCH');
      await write(original.userId, async (scoped) => {
        const collection = scoped.collection('plusOrders');
        const order = await collection.findOne({ _id: original._id, namespace, provider, amountFen });
        ensure(
          order && (!order.providerTradeNo || order.providerTradeNo === providerTradeNo),
          'PLUS_TRADE_CONFLICT',
          409,
        );
        if (!order.fulfilledCycleId) {
          const paidAt = now(),
            startsAt = Math.floor(paidAt / 1000);
          ensure(order.pending === true, 'PLUS_ORDER_CLOSED', 409);
          await collection.updateOne({ _id: orderId }, { $set: { status: 'paid', paidAt, providerTradeNo } });
          const membership = await ledger(scoped).reconcile(order.userId, {
            access: 'granted',
            grantSource: 'direct_payment',
            orderId,
            paidFen: amountFen,
            grantedCredits: order.tierSnapshot.credits,
            termsVersion: order.termsVersion,
            planId: order.planId,
            startsAt,
            expiresAt: startsAt + 30 * 86400,
          });
          ensure(
            membership.status === 'active' &&
              (await scoped.collection('plusCycles').findOne({ _id: membership.cycleId, orderId, namespace })),
            'PLUS_OVERLAPPING_PERIOD',
            409,
          );
          await collection.updateOne(
            { _id: orderId },
            {
              $set: { status: 'fulfilled', fulfilledCycleId: membership.cycleId, updatedAt: now() },
              $unset: { pending: '', checkoutPayload: '' },
            },
          );
        }
        await scoped
          .collection('plusPaymentEvents')
          .updateOne({ _id: eventId }, { $set: { status: 'processed', processedAt: now() }, $unset: { error: '' } });
      });
    } catch (error) {
      await events.updateOne(
        { _id: eventId, status: { $ne: 'processed' } },
        {
          $set: {
            status: 'review',
            error: error.code === 'PLUS_PAYMENT_MISMATCH' ? 'amount_or_order' : 'reconciliation_required',
          },
        },
      );
      throw error;
    }
  }
  async function sync(userId, orderId) {
    const order = await get(userId, orderId);
    if (!order.pending) return publicOrder(order);
    const provider = providerFor(order.provider),
      result = await provider.queryOrder(order);
    if (result.providerTradeNo) {
      ensure(result.orderId === orderId);
      await ingest(order.provider, result, JSON.stringify(result));
    } else if (result.closed || order.expiresAt <= now()) {
      if (!result.closed && !result.missing) await provider.closeOrder(order);
      await orders.updateOne(
        { _id: orderId, pending: true },
        { $set: { status: 'closed', updatedAt: now() }, $unset: { pending: '', checkoutPayload: '' } },
      );
    }
    return publicOrder(await get(userId, orderId));
  }
  async function create(userId, input) {
    ensure(config.newPurchasesEnabled === true && !config.adminPilotPlan, 'PLUS_PURCHASES_PAUSED', 403);
    const { planId, provider, tradeType, acceptedTermsVersion, idempotencyKey } = input || {};
    ensure(acceptedTermsVersion === TERMS_VERSION, 'PLUS_TERMS_REQUIRED');
    ensure(
      typeof planId === 'string' && Object.hasOwn(SUBSCRIPTION_PLANS, planId) && SUBSCRIPTION_PLANS[planId].sellable,
      'PLUS_INVALID_TIER',
    );
    const adapter = providerFor(provider);
    ensure(
      trades[provider].includes(tradeType) &&
        typeof idempotencyKey === 'string' &&
        /^[\w.-]{8,100}$/.test(idempotencyKey),
    );
    const prior = await orders.findOne({ namespace, userId, pending: true });
    if (prior && prior.expiresAt <= now()) await sync(userId, prior.orderId);
    let openid;
    if (tradeType === 'wechat_jsapi') {
      const wx = config.direct.wechatpay;
      const ids = ObjectId.isValid(userId) ? [userId, new ObjectId(userId)] : [userId];
      const binding = await db.collection('account').findOne({ userId: { $in: ids }, providerId: 'wechat' });
      openid = binding?.accountId?.startsWith(wx.appId + ':') && binding.accountId.slice(wx.appId.length + 1);
      ensure(wx.jsapi && openid, 'PLUS_WECHAT_BINDING_REQUIRED', 403);
    }
    const { order, created } = await write(userId, async (scoped) => {
      const collection = scoped.collection('plusOrders');
      const existing =
        (await collection.findOne({ namespace, userId, idempotencyKey })) ||
        (await collection.findOne({ namespace, userId, pending: true }));
      if (existing) {
        ensure(
          existing.planId === planId && existing.tradeType === tradeType && existing.provider === provider,
          'PLUS_PENDING_ORDER_CONFLICT',
          409,
        );
        return { order: existing };
      }
      const cycle = await ledger(scoped).summary(userId);
      ensure(
        ['expired', 'inactive'].includes(cycle.status) ||
          (cycle.status === 'refunded' && cycle.expiresAt * 1000 <= now()),
        'PLUS_OVERLAPPING_PERIOD',
        409,
      );
      const orderId = randomUUID().replaceAll('-', ''),
        plan = SUBSCRIPTION_PLANS[planId],
        createdAt = now();
      const order = {
        _id: orderId,
        orderId,
        namespace,
        userId,
        planId,
        provider,
        tradeType,
        idempotencyKey,
        tierSnapshot: {
          name: plan.name,
          credits: plan.credits,
          maxConcurrent: plan.maxConcurrent,
          priceFen: plan.priceFen,
        },
        amountFen: plan.priceFen,
        currency: 'CNY',
        status: 'created',
        pending: true,
        termsVersion: TERMS_VERSION,
        createdAt,
        updatedAt: createdAt,
        expiresAt: createdAt + 900000,
      };
      await collection.insertOne(order);
      return { order, created: true };
    });
    if (created) {
      const checkoutPayload = await adapter.createCheckout(order, { openid });
      await orders.updateOne(
        { _id: order.orderId, status: 'created' },
        { $set: { checkoutPayload, status: 'paying', updatedAt: now() } },
      );
    }
    return publicOrder(await get(userId, order.orderId));
  }
  async function refund({ userId, orderId, actor, evidenceId, apply, approval, confirmMoneyTransfer }) {
    ensure(
      [actor, userId, evidenceId].every((v) => typeof v === 'string' && /^[a-zA-Z0-9._:-]{1,100}$/.test(v)) &&
        actor !== userId,
      'PLUS_REFUND_APPROVAL_REQUIRED',
      403,
    );
    const order = await get(userId, orderId);
    const row = await db.collection('plusRefunds').findOne({ namespace, userId, orderId });
    ensure(
      row &&
        order.status === 'refund_pending' &&
        row.paidFenCap === order.amountFen &&
        row.requestedFen <= order.amountFen &&
        row.requestedFen > 0 &&
        actor &&
        evidenceId,
    );
    const preview = { refundId: row.refundId, requestedFen: row.requestedFen, status: row.status };
    const expected = digest(JSON.stringify([namespace, userId, orderId, actor, evidenceId, preview]));
    if (apply !== true) return { ...preview, dryRun: true, approval: expected };
    ensure(approval === expected && confirmMoneyTransfer === true, 'PLUS_REFUND_APPROVAL_REQUIRED', 403);
    const provider = providerFor(order.provider);
    const claim = await write(userId, async (scoped) => {
      const cycle = await scoped.collection('plusCycles').findOne({
        _id: row.cycleId,
        namespace,
        userId,
        orderId,
        status: 'refund_requested',
        grantSource: 'direct_payment',
        held: 0,
        paidFen: order.amountFen,
        refundFen: row.requestedFen,
      });
      ensure(cycle, 'PLUS_REFUND_NOT_RECONCILED', 409);
      // Claim the immutable request number before transport. Ambiguous outcomes
      // stay locked for independent review, never retry with a new number.
      ensure(['requested', 'processing'].includes(row.status), 'PLUS_REFUND_PENDING', 409);
      const claim = await scoped
        .collection('plusRefunds')
        .findOneAndUpdate(
          { _id: row._id, status: row.status },
          { $set: { status: 'submitting', approvedBy: actor, evidenceId, approvedAt: now() } },
          { returnDocument: 'before' },
        );
      ensure(claim, 'PLUS_REFUND_PENDING', 409);
      await scoped.collection('plusOpsAudit').insertOne({
        _id: randomUUID(),
        namespace,
        actor,
        evidenceId,
        action: 'refund_approved',
        refundId: row.refundId,
        approval,
        createdAt: now(),
      });
      return claim;
    });
    const result = await provider.refundOrder(order, claim);
    await write(userId, async (scoped) => {
      if (result.completed) {
        await ledger(scoped).refundConfirmed(userId, {
          cycleId: row.cycleId,
          refundFen: row.requestedFen,
          evidenceId,
          actor,
        });
        await scoped
          .collection('plusOrders')
          .updateOne({ _id: orderId }, { $set: { status: 'refunded', refundFen: row.requestedFen, updatedAt: now() } });
      }
      await scoped.collection('plusRefunds').updateOne(
        { _id: row._id },
        {
          $set: {
            providerRefundNo: result.providerRefundNo,
            status: result.completed ? 'refunded' : 'processing',
            ...(result.completed ? { completedAt: now() } : {}),
          },
        },
      );
    });
    return { ...preview, ...result, status: result.completed ? 'refunded' : 'processing' };
  }
  return {
    create,
    sync,
    refund,
    detail: async (user, id) => publicOrder(await get(user, id)),
    async list(userId) {
      const rows = await orders.find({ namespace, userId }).sort({ createdAt: -1 }).limit(100).toArray();
      const refunds = await db
        .collection('plusRefunds')
        .find({ namespace, userId })
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray();
      return {
        orders: rows.map(publicOrder),
        refunds: refunds.map(({ orderId, requestedFen, status, createdAt, completedAt }) => ({
          orderId,
          requestedFen,
          status,
          createdAt,
          completedAt,
        })),
      };
    },
    async webhook(provider, raw, headers) {
      const verified = await providerFor(provider).verifyWebhook(raw, headers);
      await ingest(provider, verified, raw, headers);
    },
  };
}
