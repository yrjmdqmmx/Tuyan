import { CN_ORIGIN } from '../../../packages/api/src/site.mjs';
import { createGoogleOAuth, isGoogleEmail } from './google-oauth.js';
import { createGithubOAuth, isGithubEmail } from './github-oauth.js';
import { createWechatOAuth, isWechatEmail } from './wechat-oauth.js';
import {createOrderService} from './payments/orders.js';
import {createPlusOps} from './plus-ops.js';
import { createPlusStore, PLUS_MUTATIONS } from './plus-store.js';
import { cnAdminExecutionConfig, plusStoreNamespace } from './plus-admin-pilot.js';
import { createDownloadAudit } from './download-audit.js';
import { ensurePlusIndexes } from './plus-indexes.js';
import { ensureCreemIndexes } from './creem-credits.js';
import { createPhoneAuth, isPhoneEmail } from './phone-auth.js';
import { createSmsTransport } from './sms.js';
import { accountWorkspaceStore, WORKSPACE_ACCOUNT_COLLECTIONS } from './workspace-lifecycle.js';
import { createAccountProfile } from './account-profile.js';
import { createIdentityTransport } from './identity-transport.js';
import { createLegacyImageCleanup } from './image-library.js';
import { APIError } from 'better-auth/api';
import { createWorkspaceExecutionStore } from './workspace-execution.js';
import { createWatchaOAuth } from './watcha-oauth.js';
import { createAdminAccounts } from './admin-accounts.js';
import { createAccountWriteGuard } from './account-write-guard.js';
import { createEntitlementResolver } from './entitlements.js';
import { createWorkspaceStore } from './workspace-sync.js';
import { createModelLibraryStore } from './model-library.js';
import { randomBytes } from 'node:crypto';
import { createAuthRateLimitStorage } from './auth-rate-limit-storage.js';
import { createAccountVerification, authUserFilter } from './account-verification.js';
import { createDeletionStore } from './account-deletion.js';
import { ensureAccountIndexes, normalizeAccountInput } from './account-indexes.js';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { fromNodeHeaders } from 'better-auth/node';
import { MongoClient, ObjectId } from 'mongodb';

import {
  createAccountEmailService,
  createDatabaseMailLimiter,
  createDirectMailClient,
  createDirectMailTransport,
} from './email.js';

export async function createAuthRuntime(
  config,
  {
    MongoClientClass = MongoClient,
    adapterFactory = mongodbAdapter,
    betterAuthFactory = betterAuth,
    fromNodeHeadersImpl = fromNodeHeaders,
    directMailClientFactory = createDirectMailClient,
    logger = console,
    watchaFetch = fetch,
    watchaNow,
    wechatFetch = fetch,
    wechatNow,
    githubFetch,
    githubNow,
    googleFetch,
    googleNow,
    smsTransport,
    phoneNow,
    phoneCaptchaRenderer,
  } = {},
) {
  const mongoClient = new MongoClientClass(config.mongoUri);
  await mongoClient.connect();
  const db = mongoClient.db(config.mongoDbName);
  let imageLibrary, legacyImageCleanup;
  let status = { ok: true, checkedAt: null };
  try { await ensureAccountIndexes(db); } catch (error) { await mongoClient.close(); throw error; }
  let downloadAudit;
  try {
    if (config.siteEdition === 'cn') downloadAudit = await createDownloadAudit(db);
    if (config.plus?.enabled) await ensurePlusIndexes(db);
    if (config.plus?.creem) await ensureCreemIndexes(db);
  }catch(error){await mongoClient.close();throw error;}
  const deletionStore = createDeletionStore(db.collection('accountDeletionOperations'), () => new Date(), { mongoClient, users: db.collection('user'),plusCycles:db.collection('plusCycles'),plusOperations:db.collection('plusOperations'),plusAccounts:db.collection('plusAccounts'),plusOrders:db.collection('plusOrders') });

  const advanced = {
    useSecureCookies: config.production,
    cookiePrefix: 'paperbanana',
  };
  if (config.cookieDomain) {
    advanced.crossSubDomainCookies = {
      enabled: true,
      domain: config.cookieDomain,
    };
  }
  if (config.cookieSameSite) {
    advanced.defaultCookieAttributes = { sameSite: config.cookieSameSite };
  }

  const emailConfig = {
    siteEdition: config.siteEdition,
    deliveryEnabled: false,
    requireVerification: false,
    verificationCallbackUrl: (config.publicSiteOrigin || CN_ORIGIN) + '/account/email-verified.html',
    resetPasswordUrl: (config.publicSiteOrigin || CN_ORIGIN) + '/account/reset-password.html',
    windowSeconds: 900,
    windowMax: 3,
    dailyMax: 10,
    directMail: null,
    ...config.authEmail,
    authBaseUrl: config.authBaseUrl,
  };
  const verification = createAccountVerification({ db, mongoClient, callbackUrl: emailConfig.verificationCallbackUrl, frontendOrigins: config.frontendOrigins });
  const limiter = createDatabaseMailLimiter({
    collection: db.collection('authMailRateLimit'),
    secret: config.authSecret,
    windowSeconds: emailConfig.windowSeconds,
    windowMax: emailConfig.windowMax,
    dailyMax: emailConfig.dailyMax,
  });
  let transport = { async send() { return { requestId: '' }; } };
  if (emailConfig.deliveryEnabled) {
    await limiter.ensureIndexes();
    transport = createDirectMailTransport(
      emailConfig.directMail,
      directMailClientFactory(emailConfig.directMail),
    );
  }
  const accountEmail = createAccountEmailService({
    config: emailConfig,
    fingerprintSecret: config.authSecret,
    limiter,
    transport,
    logger,
  });

  let watcha;
  try {
    watcha = createWatchaOAuth({ config, db, mongoClient, limiter, transport, fetchImpl: watchaFetch, ...(watchaNow ? { now: watchaNow } : {}) });
    await watcha.ensureIndexes();
  } catch (error) { await mongoClient.close(); throw error; }
  let phone;
  try {
    if (config.production && smsTransport) throw Error("SMS_TEST_TRANSPORT_FORBIDDEN_IN_PRODUCTION");
    phone = createPhoneAuth({ config, db, mongoClient, transport: smsTransport || createSmsTransport(config.sms), ...(phoneNow ? {now:phoneNow} : {}), ...(phoneCaptchaRenderer ? {renderCaptcha:phoneCaptchaRenderer} : {}) });
    await phone.ensureIndexes();
  } catch(error) { await mongoClient.close(); throw error; }
  let wechat;
  try {
    wechat = createWechatOAuth({config,db,mongoClient,fetchImpl:wechatFetch,...(wechatNow?{now:wechatNow}:{})});
    await wechat.ensureIndexes();
  } catch(error) { await mongoClient.close(); throw error; }
  const identityTransport = createIdentityTransport(config.identityProxyUrl);
  let github;
  try {
    github = createGithubOAuth({config,db,mongoClient,fetchImpl:githubFetch || identityTransport.fetch,...(githubNow?{now:githubNow}:{})});
    await github.ensureIndexes();
  } catch(error) { await mongoClient.close(); throw error; }
  let google;
  try {
    google = createGoogleOAuth({config,db,mongoClient,fetchImpl:googleFetch || identityTransport.fetch,...(googleNow?{now:googleNow}:{})});
    await google.ensureIndexes();
  } catch(error) { await mongoClient.close(); throw error; }
  const auth = betterAuthFactory({
    plugins: [watcha.plugin, phone.plugin, wechat.plugin, github.plugin, google.plugin],
    user: { additionalFields: { phoneOnly: {type:"boolean",required:false,input:false}, wechatOnly: {type:"boolean",required:false,input:false}, googleOnly: {type:"boolean",required:false,input:false}, githubOnly: {type:"boolean",required:false,input:false} } },
    account: { accountLinking: { disableImplicitLinking: true } },
    appName: 'PaperBanana',
    databaseHooks: { ...createAccountWriteGuard(db), user: {
      create: { before: async (user) => {
        if ((isPhoneEmail(String(user.email).toLowerCase()) || (isWechatEmail(user.email) || isGithubEmail(user.email) || isGoogleEmail(user.email)))) throw new APIError("BAD_REQUEST", {code:"INVALID_EMAIL",message:"Invalid email"});
        return { data: { ...normalizeAccountInput(user), image: null } };
      } },
      update: { before: async (user) => {
        if (user.image !== undefined) throw new APIError('BAD_REQUEST', { code:'PROFILE_AVATAR_ENDPOINT_REQUIRED', message:'Use the avatar upload endpoint.' });
        return { data: normalizeAccountInput(user) };
      } },
    } },
    secret: config.authSecret,
    baseURL: config.authBaseUrl,
    trustedOrigins: config.frontendOrigins,
    // The custom confirmation handler is the only verification endpoint.
    // Disable the library route as well, including its normalized path aliases.
    disabledPaths: ['/verify-email', '/unlink-account', '/change-email'],
    // Better Auth 1.6.11 includes full email addresses in several negative-path
    // log records. Application and account-email logs remain available through
    // the injected redacting logger, so disable the library logger completely.
    logger: { disabled: true },
    database: adapterFactory(db),
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      async sendVerificationEmail({ user, url, token }, request) {
        if (isPhoneEmail(user.email) || (isWechatEmail(user.email) || isGithubEmail(user.email) || isGoogleEmail(user.email))) return;
        const boundToken = await verification.issue(user);
        await accountEmail.sendVerification({ email: user.email, url, token: boundToken, request });
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: emailConfig.requireVerification,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      autoSignIn: false,
      async sendResetPassword({ user, url, token }, request) {
        // A reset request may have read the old email just before a profile
        // change. Its token already exists now: never send it to a stale inbox.
        if (isPhoneEmail(user.email) || (isWechatEmail(user.email) || isGithubEmail(user.email) || isGoogleEmail(user.email))) return;
        const current = await db.collection('user').findOne(authUserFilter(user.id));
        if (current?.email !== user.email || await db.collection('accountDeletionOperations').findOne({_id:String(user.id)})) {
          await db.collection('verification').deleteMany({identifier:`reset-password:${token}`,value:user.id});
          return;
        }
        await accountEmail.sendPasswordReset({ email: user.email, url, token, request });
      },
      async onPasswordReset({ user }) {
        try {
          await markAuthEmailVerified(db, user.id);
        } catch (error) {
          logger.warn?.('password reset completed but email verification update failed', {
            result: 'verification-update-failed',
            error: String(error?.name || 'Error'),
          });
        }
      },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      customStorage: createAuthRateLimitStorage(db),
      window: 60,
      max: 100,
      customRules: {
        '/google/start': { window: 15 * 60, max: 10 },
        '/google/complete': { window: 15 * 60, max: 30 },
        '/google/launch': { window: 15 * 60, max: 30 },
        '/github/start': { window: 15 * 60, max: 10 },
        '/github/complete': { window: 15 * 60, max: 30 },
        '/github/launch': { window: 15 * 60, max: 30 },
        '/wechat/start': { window: 15 * 60, max: 10 },
        '/wechat/complete': { window: 15 * 60, max: 30 },
        '/wechat/launch': { window: 15 * 60, max: 30 },
        '/watcha/mini-start': { window: 15 * 60, max: 10 },
        '/watcha/mini-exchange': { window: 15 * 60, max: 30 },
        '/sign-in/email': { window: 15 * 60, max: 10 },
        '/sign-up/email': { window: 15 * 60, max: 5 },
        '/send-verification-email': { window: 15 * 60, max: 3 },
        '/request-password-reset': { window: 15 * 60, max: 3 },
        '/reset-password': { window: 15 * 60, max: 5 },
        '/change-password': { window: 15 * 60, max: 5 },
      },
    },
    advanced,
  });

  // Server-side revocation must take effect on the next HTTP request.
  const requestSessions = new WeakMap();
  const ledger = plus => plus?.enabled ? accountWorkspaceStore({db,mongoClient,factory:options=>createPlusStore({...options,siteEdition:config.siteEdition,namespace:plusStoreNamespace(plus)}),mutations:PLUS_MUTATIONS}) : undefined;
  const plusStore = ledger(config.plus);
  const adminPlusStore = ledger(cnAdminExecutionConfig(config));
  const creemCredits = config.plus?.creem?.connect(db);
  const resolveUserTier = createEntitlementResolver({ plusStore, creemCredits, siteEdition:config.siteEdition, adminUserIds:config.adminUserIds });
  return {
    downloadAudit,
    configureImageLibrary(service) {
      imageLibrary=service;
      if(!legacyImageCleanup){legacyImageCleanup=createLegacyImageCleanup({db,imageLibrary:service});legacyImageCleanup.start();}
    },
    accountProfile: createAccountProfile({db,mongoClient,limiter,transport,deliveryEnabled:emailConfig.deliveryEnabled,secret:config.authSecret}),
    deletionStore,
    creemCredits,
    resolveUserTier,
    plusOrders:config.plus?.enabled?createOrderService({db,mongoClient,config:config.plus}):undefined,
    plusOps:config.plus?.enabled?createPlusOps({db,mongoClient,environment:config.plus.environment}):undefined,
    plusStore, adminPlusStore,
    workspaceExecutionStore: accountWorkspaceStore({ db, mongoClient, factory:createWorkspaceExecutionStore, mutations:['claim','closeUnaccepted','update','adoptHistory'] }),
    modelLibraryStore: accountWorkspaceStore({ db, mongoClient, factory:options=>createModelLibraryStore({...options,secret:config.authSecret}), mutations:['put'] }),
    workspaceStore: accountWorkspaceStore({ db, mongoClient, factory:options=>createWorkspaceStore({...options,resolveTier:resolveUserTier,siteEdition:config.siteEdition,imageLibrary:config.imageLibraryEnabled?{save:(...args)=>imageLibrary.save(...args),read:(...args)=>imageLibrary.read(...args),status:(...args)=>imageLibrary.status(...args)}:undefined}), mutations:['put','saveResult','importHistory','beginDelete','finishDelete'] }),
    consumeDeletionConfirmation: async args => await google.consumeDeletionConfirmation(args) || await github.consumeDeletionConfirmation(args) || await wechat.consumeDeletionConfirmation(args) || await phone.consumeDeletionConfirmation(args) || watcha.consumeDeletionConfirmation(args),
    webHandler: createRegistrationPrivacyHandler(
      async (request) => await verification.handler(request) || watcha.handle(request, (input) => auth.handler(input)),
      async (email) => Boolean(await db.collection('user').findOne(
        { email }, { projection: { _id: 1 }, collation: { locale: 'en', strength: 2 } },
      )),
      async (user) => {
        try { return await verification.issueStatus(user); }
        catch {
          logger.warn?.('registration status unavailable', { result: 'observer-unavailable' });
          return randomBytes(32).toString('base64url');
        }
      },
    ),
    optionalSession(request) {
      if (!requestSessions.has(request)) {
        requestSessions.set(request, auth.api.getSession({ headers: fromNodeHeadersImpl(request.headers) }));
      }
      return requestSessions.get(request);
    },
    async verifyPassword({ password, headers }) {
      try {
        const result = await auth.api.verifyPassword({
          body: { password },
          headers: fromNodeHeadersImpl(headers),
        });
        return result?.status === true;
      } catch (error) {
        if (error?.body?.code === 'INVALID_PASSWORD') return false;
        throw error;
      }
    },
    async clearSessionCookie(request, response) {
      const signOutResponse = await auth.api.signOut({
        headers: fromNodeHeadersImpl(request.headers),
        asResponse: true,
      });
      requestSessions.delete(request);
      for (const cookie of responseCookies(signOutResponse)) {
        response.append('Set-Cookie', cookie);
      }
    },
    async deleteUser(userId, operation) {
      await deleteAuthUser(mongoClient, db, userId, operation);
    },
    adminAccounts: createAdminAccounts(db),
    async listUsers(body = {}) {
      return listAuthUsers(db, body);
    },
    cachedStatus() {
      return { ...status };
    },
    async ready() {
      try {
        await db.command({ ping: 1 });
        await probeTransactionSupport(mongoClient, db);
        status = { ok: true, checkedAt: new Date().toISOString() };
        return { ok: true };
      } catch {
        status = { ok: false, checkedAt: new Date().toISOString(), error: 'mongodb unavailable' };
        return { ok: false, error: 'mongodb unavailable' };
      }
    },
    async close() {
      await identityTransport.close();
      await legacyImageCleanup?.stop();
      await mongoClient.close();
    },
  };
}

function createRegistrationPrivacyHandler(webHandler, userExists, issueStatus) {
  return async function registrationPrivacyHandler(request) {
    const url = new URL(request.url);
    const signupBody = request.method === 'POST' && url.pathname === '/api/auth/sign-up/email' ? request.clone() : null;
    const response = await webHandler(request);
    if (request.method !== 'POST' || url.pathname !== '/api/auth/sign-up/email') return response;

    let duplicate = false;
    if (response.status === 422) {
      const body = await response.clone().json().catch(() => null);
      duplicate = [
        'USER_ALREADY_EXISTS',
        'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
      ].includes(body?.code);
      if (!duplicate && body?.code === 'FAILED_TO_CREATE_USER') {
        const input = await signupBody?.json().catch(() => null);
        const email = String(input?.email || '').trim().toLowerCase();
        // The unique index can win after the library's existence precheck.
        // Confirm that collision; do not mask unrelated database failures.
        duplicate = Boolean(email && await userExists(email));
      }
    }
    if (!response.ok && !duplicate) return response;

    const accepted = response.ok ? await response.clone().json().catch(() => null) : null;
    const verificationStatusToken = await issueStatus(accepted?.user);

    const headers = new Headers(response.headers);
    headers.delete('set-cookie');
    headers.delete('content-length');
    headers.set('content-type', 'application/json; charset=utf-8');
    headers.set('cache-control', 'no-store');
    return new Response(
      JSON.stringify({ status: true, emailVerificationRequired: true, verificationStatusToken }),
      { status: 200, headers },
    );
  };
}

async function markAuthEmailVerified(db, userId) {
  const id = String(userId || '');
  if (!id) throw new Error('Auth user id is required');
  await db.collection('user').updateOne(
    authUserFilter(id),
    { $set: { emailVerified: true, updatedAt: new Date() } },
  );
}

async function probeTransactionSupport(mongoClient, db) {
  const session = mongoClient.startSession();
  try {
    session.startTransaction({
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
    });
    await db.collection('user').findOne({}, { projection: { _id: 1 }, session });
    await session.abortTransaction();
  } catch (error) {
    if (session.inTransaction?.()) {
      await session.abortTransaction().catch(() => {});
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

async function deleteAuthUser(mongoClient, db, userId, operation) {
  const id = String(userId || '');
  if (!id) throw new Error('Auth user id is required');
  const candidates = [id];
  let objectId = null;
  if (ObjectId.isValid(id)) {
    objectId = new ObjectId(id);
    candidates.push(objectId);
  }
  const session = mongoClient.startSession();
  try {
    await session.withTransaction(async () => {
      const options = { session };
      if (operation) {
        const op = await db.collection('accountDeletionOperations').findOne({
          _id: id, operationId: operation.operationId, leaseToken: operation.leaseToken, phase: 'auth', status: 'pending', contractVersion: 3,
        }, options);
        if (!op) throw new Error('ACCOUNT_DELETION_OPERATION_MISMATCH');
      }
      for (const name of ['watchaTransactions', 'watchaEmailCodes', 'watchaDeletionConfirmations', 'phoneCodes', 'phoneChallenges', 'phoneConfirmations', 'wechatTransactions', 'wechatConfirmations', 'githubTransactions', 'githubConfirmations', 'googleTransactions', 'googleConfirmations', ...WORKSPACE_ACCOUNT_COLLECTIONS]) {
        await db.collection(name).deleteMany({ userId: id }, options);
      }
      await db.collection('session').deleteMany({ userId: { $in: candidates } }, options);
      await db.collection('account').deleteMany({ userId: { $in: candidates } }, options);
      if (operation) {
        await db.collection('accountVerificationTokens').deleteMany({ userId: id }, options);
        await db.collection('verification').deleteMany({ value: { $in: candidates } }, options);
      }
      const userDeletion = await db.collection('user').deleteOne(
        authUserFilter(id),
        options,
      );
      if (userDeletion.deletedCount !== 1 && !(operation && userDeletion.deletedCount === 0)) {
        throw new Error('Auth user deletion did not match exactly one user');
      }
      if (operation) {
        const committed = await db.collection('accountDeletionOperations').updateOne(
          { _id: id, operationId: operation.operationId, leaseToken: operation.leaseToken, phase: 'auth' },
          { $set: { phase: 'ack', authDeletedAt: new Date(), updatedAt: new Date() } }, options,
        );
        if (committed.matchedCount !== 1) throw new Error('ACCOUNT_DELETION_LEASE_LOST');
      }
    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
    });
  } finally {
    await session.endSession();
  }
}

async function listAuthUsers(db, body = {}) {
  const limit = clamp(Number(body.limit || 100), 1, 500);
  const users = await db
    .collection('user')
    .find({})
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .toArray();
  const userIds = users.map((user) => user._id).filter(Boolean);
  const userIdStrings = userIds.map((id) => String(id));
  const sessions = await latestSessionsByUser(db, userIds, userIdStrings);
  return {
    users: users.map((user) => publicAuthUser(user, sessions.get(String(user._id)))),
  };
}

async function latestSessionsByUser(db, userIds, userIdStrings) {
  if (!userIds.length) return new Map();
  const rows = await db
    .collection('session')
    .aggregate([
      {
        $match: {
          $or: [{ userId: { $in: userIds } }, { userId: { $in: userIdStrings } }],
        },
      },
      { $sort: { updatedAt: -1, createdAt: -1, _id: -1 } },
      {
        $group: {
          _id: '$userId',
          sessionCount: { $sum: 1 },
          latestSessionAt: { $first: { $ifNull: ['$updatedAt', '$createdAt'] } },
          lastIpAddress: { $first: '$ipAddress' },
          lastUserAgent: { $first: '$userAgent' },
        },
      },
    ])
    .toArray();
  return new Map(rows.map((row) => [String(row._id), row]));
}

function publicAuthUser(user, session) {
  return {
    id: String(user._id || user.id || ''),
    email: user.email || '',
    name: user.name || '',
    emailVerified: Boolean(user.emailVerified),
    image: user.image || '',
    createdAt: user.createdAt || '',
    updatedAt: user.updatedAt || '',
    lastLoginAt: session?.latestSessionAt || '',
    sessionCount: Number(session?.sessionCount || 0),
    lastIpAddress: session?.lastIpAddress || '',
    lastUserAgent: session?.lastUserAgent || '',
  };
}

function responseCookies(response) {
  if (typeof response?.headers?.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }
  const cookie = response?.headers?.get?.('set-cookie');
  return cookie ? [cookie] : [];
}

function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.max(min, Math.min(value, max));
}
