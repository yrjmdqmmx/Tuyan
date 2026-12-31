import {Readable} from "node:stream";
import {pipeline} from "node:stream/promises";
import { domesticDownload, recordDownload } from './download-audit.js';
import { domesticRouteAllowed } from './domestic-routes.js';
import { needsScreen, screenRequest } from './creem-moderation.js';
import { createCreemRouter } from './creem-router.js';
import {createPlusReconciler} from './plus-reconciler.js';
import {createPlusCoreExecutor} from './plus-executor.js';
import { createTaskDeletionCleanup } from './workspace-task-deletion.js';
import { createPlusRouter } from './plus-router.js';
import { createPlusService, createPlusSimulationExecutor } from './plus-service.js';
import {createWatchaProvider} from './payments/watcha-provider.js';
import { adminExecutionConfig, createAdminPilotPayment } from './plus-admin-pilot.js';
import { createImageLibraryRouter, createImageLibraryBridge } from './image-library.js';
import { bailianRouteFields } from './bailian-workspace.js';
import { workspaceExecutionMiddleware } from './workspace-execution.js';
import { applyFigureCredentials } from './figure-credentials.js';
import { FIGURE_ACTIONS as figureActions, LOCAL_FIGURE_INPUTS } from '../../../packages/api/src/figure-actions.js';
import { createFigureLimiter, localFigureBody } from './figure-local.js';
import {vectorRoleInput} from '../../../packages/api/src/smart-vector.js';
import { validateWorkflowCounts, workflowRequiredRoles } from './workflow.js';
import cors from 'cors';
import express from 'express';
import { createHash } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

import { createBoundedAuthHandler } from './auth-http.js';
import { readGuestIdentity, resolveGuestIdentity } from './guest-identity.js';
import { createTuyanMcpToolsRouter } from './mcp-tools.js';
import { createTuyanMcpRouter } from './mcp.js';
import { createOpsRouter } from './ops-router.js';
import { authorizeJobOwner, normalizeRefineSource } from './ownership.js';
import { redactErrorForLog } from './redaction.js';
import { createWorkspaceHistory } from './workspace-history.js';
import {
  ENTITLEMENT_CONTRACT_VERSION, RECOMMENDED_SUBSCRIPTION_TIER, TIER_ENTITLEMENT_ERROR_CODE,
  assertByokJobEntitlement, assertFigureActionEntitlement,
} from '../../../packages/api/src/entitlements.mjs';
import { resolveActiveTier, sendEntitlementError, tierFields } from './entitlements.js';
import { createWorkspaceRouter } from './workspace-sync.js';
import { createModelLibraryRouter } from './model-library.js';
import { createAccountProfileRouter } from './account-profile.js';
import { createEcosystemRouter } from './ecosystem.js';

const gzipAsync = promisify(gzip);

const PUBLIC_READ_ACTIONS = new Set(['health', 'adminStatus', 'modelRegistry', 'modelCapability', 'referenceLibrary', 'benchmarkLeaderboard', 'benchmarkModelProfile', 'benchmarkMethodology', 'benchmarkCaseEvidence']);

const ADMIN_BACKEND_ACTIONS = new Set([
  'adminOperationsOverview',
  'adminTaskList',
  'adminTaskDetail',
  'adminTaskFollowup',
  'adminCommunityList',
  'adminCommunityDetail',
  'adminCommunityEdit',
  'adminContactMatches',
  'adminFeedbackList',
  'adminJobs',
  'adminFeedback',
  'importReferences',
  'evaluateJob',
  'pingPlotWorker',
  'initDatabase',
  'adminBenchmarkCandidates',
  'adminBenchmarkApprove',
  'adminBenchmarkControl',
  'adminBenchmarkReviewExport',
  'adminBenchmarkReviewImport',
  'adminBenchmarkPublish',
  'adminBenchmarkPromptQueue',
  'adminBenchmarkPromptDigest',
  'adminBenchmarkPromptDecision',
]);
const ADMIN_MUTATING_ACTIONS = new Set(['adminTaskFollowup', 'adminCommunityEdit', 'adminBenchmarkPromptDecision', 'importReferences', 'evaluateJob', 'initDatabase']);
const MATERIAL_ACTIONS=new Set(['prepareMaterialUpload','finalizeMaterialUpload','getMaterial','listMaterialFiles','readMaterial','deleteMaterial']);
const MAINTENANCE_ACTIONS = new Set([
  ...MATERIAL_ACTIONS, 'patchSvgElements','decomposeImageLayers', ...Object.keys(LOCAL_FIGURE_INPUTS),
  'tokenDanceResume', 'providerResume', 'tokenDanceAuthorize', 'tokenDanceExchange', 'tokenDancePaymentCreate',
  'createJob',
  'refineImage',
  'prepareReferenceUpload',
  'finalizeReferenceUpload',
  'abortReferenceUpload',
  'providerAccountCatalog', 'universalApiCheck',
  'optimizeInputs',
  'submitFeedback',
  'benchmarkPromptSubmission',
  ...ADMIN_MUTATING_ACTIONS,
]);

export function createApp({
  config,
  auth,
  backend,
  isMaintenance,
  nowSeconds = () => Math.floor(Date.now() / 1000),
  randomBytes,
  logger = console,
  accountDeletion,
  verifyMcpCredential,
}) {
  const app = express();
  const registryCache = new Map();
  const accountDeletionOperations = new Map();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use('/api/agent-ops', createOpsRouter({ config: config.opsAgent, accounts: auth.adminAccounts,
    coreUrl: config.backend?.url, logger, nowMs: () => nowSeconds() * 1000 }));
  app.use('/mcp/tools',createTuyanMcpToolsRouter({backend,verifyMcpCredential,logger,nowMs:()=>nowSeconds()*1000}));
  app.use('/mcp', createTuyanMcpRouter({ host: config.publicSiteOrigin ? new URL(config.publicSiteOrigin).host : undefined, logger, nowMs: () => nowSeconds() * 1000 }));

  const origins = new Set(config.frontendOrigins);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || origins.has(origin)) return callback(null, true);
        const error = new Error('Origin not allowed');
        error.status = 403;
        error.code = 'INVALID_ORIGIN';
        return callback(error);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Workspace-Account', 'X-Tuyan-Figure-Export', 'If-None-Match'],
      exposedHeaders: ['ETag'],
    }),
  );

  app.get('/api/entitlements', asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const session = await auth.optionalSession(req);
    const user = String(session?.user?.id || '');
    const account = req.get('x-workspace-account');
    if (user && account && account !== user) return res.status(409).json({code:409,error:'ACCOUNT_CHANGED'});
    res.json({ code: 0, contractVersion: ENTITLEMENT_CONTRACT_VERSION, recommendedTier: RECOMMENDED_SUBSCRIPTION_TIER,
      ...tierFields(await resolveActiveTier(auth, user)) });
  }));

  app.get('/api/site', (_request, response) => {
    const { siteEdition, publicSiteOrigin, google, github, sms, wechat, watcha } = config;
    response.json({ siteEdition, publicSiteOrigin, authMethods: {
      email: true, google: !!google?.enabled, github: !!github?.enabled,
      sms: !!sms?.enabled, wechat: !!wechat?.enabled, watcha: !!watcha?.enabled,
    } });
  });

  app.all('/api/auth/*', (request, response, next) => {
    const path = request.path.replace(/\/+$/, '');
    if (isMaintenance() && ((request.method === 'POST' && (path.startsWith('/api/auth/watcha/') || path.startsWith('/api/auth/phone/') || path.startsWith('/api/auth/wechat/') || path.startsWith('/api/auth/github/') || path.startsWith('/api/auth/google/')))
      || path === '/api/auth/oauth2/callback/google' || path === '/api/auth/google/launch' || path === '/api/auth/oauth2/callback/github' || path === '/api/auth/github/launch' || path === '/api/auth/oauth2/callback/wechat' || path === '/api/auth/wechat/launch' || path === '/api/auth/oauth2/callback/watcha' || path === '/api/auth/watcha/mini-launch')) return maintenanceResponse(response, config);
    next();
  }, createBoundedAuthHandler(auth.webHandler));
  if(config.imageLibraryEnabled)auth.configureImageLibrary?.(createImageLibraryBridge(backend));
  app.use('/api/account/images',createImageLibraryRouter({auth,backend,frontendOrigins:config.frontendOrigins,isMaintenance,enabled:config.imageLibraryEnabled}));
  app.use('/api/workspace', createWorkspaceRouter({ auth, store: auth.workspaceStore, frontendOrigins: config.frontendOrigins, isMaintenance, history:createWorkspaceHistory({backend,auth}), cleanupTask:createTaskDeletionCleanup({backend}) }));
  app.use('/api/model-library', createModelLibraryRouter({ auth, store: auth.modelLibraryStore, frontendOrigins: config.frontendOrigins, isMaintenance }));
  app.use('/api/account/profile', createAccountProfileRouter({ auth, backend, frontendOrigins: config.frontendOrigins, isMaintenance }));
  const reconcilers = [];
  function managedService(plusConfig, store, orders) {
    if (!plusConfig?.enabled || !store) return;
    const payment = plusConfig.adminPilotPlan ? createAdminPilotPayment({config:plusConfig}) : createWatchaProvider({config:plusConfig});
    const executor = plusConfig.executionMode === 'managed'
      ? createPlusCoreExecutor({backend, workspaceStore:auth.workspaceStore, config:plusConfig})
      : plusConfig.executionMode === 'simulation' ? createPlusSimulationExecutor() : undefined;
    const service = createPlusService({config:plusConfig, store, payment, executor, secret:config.authSecret,
      creditsService:plusConfig.creem ? auth.creemCredits : undefined});
    if (plusConfig.backgroundReconciliationEnabled || plusConfig.creem)
      reconcilers.push(createPlusReconciler({service,store,orders,logger}));
    return service;
  }
  const service = managedService(config.plus, auth.plusStore, auth.plusOrders);
  const adminService = managedService(adminExecutionConfig(config), auth.adminPlusStore);
  if (reconcilers.length) app.locals.plusReconciler = {
    start: () => reconcilers.forEach(item => item.start()),
    tick: () => Promise.all(reconcilers.map(item => item.tick())),
    stop: () => Promise.all(reconcilers.map(item => item.stop())),
  };
  app.use('/api/plus',createPlusRouter({auth,service,adminService,config:config.plus,frontendOrigins:config.frontendOrigins,isMaintenance,isAllowed:user=>isAdminUser(config,user)}));
  if (config.siteEdition === 'global') app.use('/api/creem', createCreemRouter({auth, config, isMaintenance}));
  app.use('/api/ecosystem', createEcosystemRouter({ auth, frontendOrigins: config.frontendOrigins, worker: config.ecosystem, isMaintenance }));
  app.get('/api/jobs/:jobId/stream', asyncRoute(async (request,response) => {
    const principal = await exportPrincipal(request,response);
    const options=jobReadOptions(principal);
    const check=await backend.call({action:'getJob',jobId:request.params.jobId},requestContext(request),options);
    if (check.status >= 400) return relay(response, check);
    if (check.data?.code) {
      const code = Number(check.data.code);
      return response.status(code >= 400 && code <= 599 ? code : 502).json(check.data);
    }
    if(!authorizeJobOwner(check.data?.job,principal))return forbidden(response);
    if(response.destroyed)return;
    const controller = new AbortController();
    const abort = () => controller.abort();
    response.once('close',abort);
    try {
      const upstream = await backend.stream(request.params.jobId,options,controller.signal);
      if (controller.signal.aborted) { await upstream.body?.cancel(); return; }
      if (!upstream.ok || !upstream.headers.get('content-type')?.startsWith('text/event-stream') || !upstream.body) {
        await upstream.body?.cancel();
        return response.status(upstream.ok ? 502 : upstream.status).json({code:upstream.ok ? 502 : upstream.status,error:'Job stream unavailable'});
      }
      response.set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
      response.flushHeaders();
      await pipeline(Readable.fromWeb(upstream.body),response,{signal:controller.signal});
    } catch (error) { if (!controller.signal.aborted && !response.headersSent) throw error; }
    finally { abort(); response.off('close',abort); }
  }));
  const limitFigure = createFigureLimiter(nowSeconds);
  const exportParser = express.json({ limit: '20mb' });
  async function exportPrincipal(request, response) {
    response.set('Cache-Control', 'no-store');
    if (request.figurePrincipal) return request.figurePrincipal;
    const session = await auth.optionalSession(request);
    const userId = session?.user?.id;
    const guest = readGuestIdentity({ cookieHeader: request.get('cookie'), config: config.guestCookie, nowSeconds: nowSeconds() });
    if (!userId && !guest) throw Object.assign(Error('SIGN_IN_REQUIRED'), { status: 401 });
    if (request.get('x-workspace-account') && request.get('x-workspace-account') !== userId)
      throw Object.assign(Error('ACCOUNT_CHANGED'), { status: 409 });
    if (guest?.setCookie) response.append('Set-Cookie', guest.setCookie);
    return request.figurePrincipal = { userId, guestOwner: guest?.owner, isAdmin: isAdminUser(config, session?.user) };
  }
  app.post('/paperbanana-api', asyncRoute(async (request, response, next) => {
    if (request.get('x-tuyan-figure-export') !== '1') return next();
    await exportPrincipal(request, response);
    exportParser(request, response, error => {
      if (error) return next(error);
      if (!figureActions.has(request.body?.action)) return response.status(400).json({ code: 400, error: 'Export action required' });
      next();
    });
  }));
  app.use(express.json({ limit: '1mb' }));
  // Enforce account access before either workspace execution or the legacy action router.
  app.use('/paperbanana-api', asyncRoute(async (request, _response, next) => {
    if (figureActions.has(request.body?.action)) {
      await exportPrincipal(request, _response);
      if (request.body.workspaceExecution || (Object.hasOwn(LOCAL_FIGURE_INPUTS,request.body.action) &&
          request.get('x-tuyan-figure-export') !== '1'))
        return _response.status(400).json({code:400,error:'请通过图件操作接口提交。'});
      return next();
    }
    if (request.body?.action==='mcpExecuteTool') return _response.sendStatus(403);
    if(['getPlusOperation','resumePlusJob','finalizePlusJob'].includes(request.body?.action))return _response.status(403).json({error:'此查询仅供套餐后端使用'});
    // Managed billing authority is server-only; legacy/BYOK input cannot forge it.
    if (request.body) {
      delete request.body.plusBilling;
      delete request.body.plusVectorStrategyVersion;
      delete request.body.plusPreset;
      delete request.body.credentialSource;
    }

    if (request.method === 'POST' && config.requireLogin !== false && !PUBLIC_READ_ACTIONS.has(String(request.body?.action || 'health'))) {
      await requireSession(auth, request);
    }
    next();
  }));
  app.post('/paperbanana-api', asyncRoute(async (req, res, next) => {
    const action = String(req.body?.action || '');
    if (!['createJob','refineImage','exportFigure','preflightFigure','composeFigurePanels'].includes(action)) return next();
    if (typeof req.body.action !== 'string') return res.sendStatus(400);
    // Values outside the workflow contract are invalid on every plan.
    if (action === 'createJob') {
      try { validateWorkflowCounts(req.body); }
      catch (error) { return res.status(400).json({code:400,error:error.message,requestState:'not_sent'}); }
    }
    const user = req.figurePrincipal ? req.figurePrincipal.userId : (await auth.optionalSession(req))?.user?.id;
    const tier = await resolveActiveTier(auth, user);
    const validate = figureActions.has(action) ? assertFigureActionEntitlement : assertByokJobEntitlement;
    validate(tier, req.body, { siteEdition: config.siteEdition });
    next();
  }));
  if (config.siteEdition === 'global') app.post('/paperbanana-api', asyncRoute(async (req, res, next) => {
    if (!needsScreen(req.body)) return next();
    if (isMaintenance()) return maintenanceResponse(res, config);
    const session = await auth.optionalSession(req);
    const user = session?.user?.id;
    if (!user && (config.requireLogin !== false || req.body.workspaceExecution)) return res.sendStatus(401);
    if (req.get('x-workspace-account') && req.get('x-workspace-account') !== user) return res.sendStatus(409);
    // Runs before workspace claim, model-library resolution, or forwarding to Core.
    const evidence = await screenRequest({siteEdition:'global',moderatePrompt:config.plus?.moderatePrompt}, user || 'guest', req.body);
    logger.info?.('prompt screened', {moderation_id:evidence.moderationId});
    next();
  }));
  app.use('/paperbanana-api', workspaceExecutionMiddleware({ auth, backend, store: auth.workspaceExecutionStore, libraryStore: auth.modelLibraryStore, workspaceStore: auth.workspaceStore, frontendOrigins: config.frontendOrigins, isMaintenance }));
  app.use((request, response, next) => {
    response.on('finish', () => {
      logger.info?.('request completed', {
        method: request.method,
        path: request.path,
        status: response.statusCode,
      });
    });
    next();
  });

  const cachedHealth = () => {
    const authStatus = auth.cachedStatus();
    const backendStatus = backend.cachedStatus();
    return {
      code: 0,
      ok: true,
      runtime: 'gateway',
      workspaceExecutionContractVersion: 1,
      executionMode: 'production',
      executionEnabled: Boolean(auth.workspaceStore && auth.modelLibraryStore && auth.workspaceExecutionStore),
      inputOptimizationMaterialsVersion: 1,
      imageLibraryEnabled: config.imageLibraryEnabled === true,
      loginRequired: config.requireLogin !== false,
      auth: 'better-auth',
      authReady: authStatus.ok === true,
      backend: backendStatus,
      dependencies: {
        auth: authStatus,
        backend: backendStatus,
      },
    };
  };

  app.get('/health', (_request, response) => response.status(200).json(cachedHealth()));
  app.get('/paperbanana-api', (_request, response) => response.status(200).json(cachedHealth()));
  app.get(
    '/ready',
    asyncRoute(async (request, response) => {
      const context = requestContext(request);
      const [authStatus, backendStatus] = await Promise.all([
        auth.ready().catch((error) => ({ ok: false, error: safeMessage(error) })),
        backend.ready(context).catch((error) => ({ ok: false, error: error.code || safeMessage(error) })),
      ]);
      const ok = Boolean(authStatus?.ok && backendStatus?.ok);
      return response.status(ok ? 200 : 503).json({
        code: ok ? 0 : 503,
        ok,
        runtime: 'gateway',
        auth: 'better-auth',
        authReady: authStatus?.ok === true,
        backend: backendStatus,
        dependencies: {
          auth: authStatus,
          backend: backendStatus,
        },
      });
    }),
  );

  app.get('/api/account/status', asyncRoute(async (request, response) => {
    const session = await requireSession(auth, request);
    if (!accountDeletion) return response.status(503).json({ code: 503, error: 'ACCOUNT_DELETION_CONTRACT_UNAVAILABLE' });
    return relay(response, await accountDeletion.status(String(session.user.id || '')));
  }));

  app.post(
    '/api/account/delete',
    asyncRoute(async (request, response) => {
      if (isMaintenance()) return maintenanceResponse(response, config);
      const session = await requireSession(auth, request);
      const sessionEmail = normalizedEmail(session.user.email);
      const requestedEmail = normalizedEmail(request.body?.email);
      const password = String(request.body?.password || '');
      const confirmationToken = String(request.body?.confirmationToken || '');
      if (!requestedEmail || (!password && !confirmationToken)) {
        return response.status(400).json({ code: 400, error: 'email and password or confirmationToken are required' });
      }
      if (sessionEmail !== requestedEmail) {
        return response.status(403).json({ code: 403, error: 'EMAIL_MISMATCH' });
      }

      const passwordValid = confirmationToken
        ? await auth.consumeDeletionConfirmation?.({ confirmationToken, session })
        : await auth.verifyPassword({ password, headers: request.headers });
      if (!passwordValid) {
        return response.status(401).json({ code: 401, error: confirmationToken ? 'WATCHA_INVALID_CONFIRMATION' : 'INVALID_PASSWORD' });
      }

      const userId = String(session.user.id || '');
      if (!accountDeletion) return response.status(503).json({ code: 503, error: 'ACCOUNT_DELETION_CONTRACT_UNAVAILABLE' });
      const deletion = await runOnce(accountDeletionOperations, userId, () => accountDeletion.request(userId));
      if (deletion.status !== 200 || deletion.data?.code !== 0 || deletion.data?.ok !== true) return relay(response, deletion);
      try {
        await auth.clearSessionCookie(request, response);
      } catch (error) {
        logger.warn?.('account deleted but session cookie clearing failed', {
          error: redactErrorForLog(error),
        });
      }
      return response.status(200).json({ code: 0, ok: true });
    }),
  );

  app.post(
    '/paperbanana-api',
    asyncRoute(async (request, response) => {
      const action = String(request.body?.action || 'health');
      if (action === 'health') return response.status(200).json(cachedHealth());
      if (MAINTENANCE_ACTIONS.has(action) && isMaintenance()) {
        return maintenanceResponse(response, config);
      }

      if (config.siteEdition === 'cn' && !domesticRouteAllowed(request.body))
        return response.status(403).json({code:403,error:'国内站仅支持模型管理中列出的境内渠道和地区。'});
      const context = requestContext(request);
      if (auth.deletionStore && (MATERIAL_ACTIONS.has(action)||Object.hasOwn(LOCAL_FIGURE_INPUTS,action)||['createJob', 'refineImage', 'prepareReferenceUpload', 'submitFeedback', 'benchmarkPromptSubmission', 'optimizeInputs','decomposeImageLayers','patchSvgElements'].includes(action))) {
        const session = await auth.optionalSession(request);
        const operation = session?.user?.id ? await auth.deletionStore.get(String(session.user.id)) : null;
        if (operation) return response.status(409).json({ code: 409, error: operation.status === 'review_required' ? 'ACCOUNT_DELETION_REVIEW_REQUIRED' : 'ACCOUNT_DELETION_PROCESSING' });
      }
      if (action === 'adminStatus') {
        const session = await auth.optionalSession(request);
        return response.status(200).json({ code: 0, isAdmin: isAdminUser(config, session?.user) });
      }

      if (action.startsWith('admin')) response.set('Cache-Control', 'no-store');
      if (['adminOverview', 'adminUserList', 'adminUserDetail'].includes(action)) {
        const adminSession = await requireAdmin(config, auth, request);
        if (!auth.adminAccounts) return response.status(503).json({ code: 503, error: '后台账号查询暂不可用' });
        const adminOptions = { adminAction: true, adminUserId: String(adminSession.user.id) };
        if (action === 'adminUserDetail') return response.json({ code: 0, ...await auth.adminAccounts.detail(request.body) });
        if (action === 'adminUserList') {
          let contactIds = [];
          if (request.body.searchBy === 'contact' && request.body.q) {
            const match = await backend.call({ action: 'adminContactMatches', q: request.body.q }, context, adminOptions);
            if (match.status !== 200 || match.data?.code !== 0) return relay(response, match);
            contactIds = match.data.userIds;
          }
          return response.json({ code: 0, ...await auth.adminAccounts.list(request.body, contactIds) });
        }
        const [accounts, operations] = await Promise.allSettled([
          auth.adminAccounts.overview(request.body),
          backend.call({ action: 'adminOperationsOverview', from: request.body.from, to: request.body.to }, context, adminOptions),
        ]);
        if (accounts.status === 'rejected' && accounts.reason?.status === 400) throw accounts.reason;
        const ops = operations.status === 'fulfilled' && operations.value.status === 200 && operations.value.data?.code === 0 ? operations.value.data : null;
        return response.json({ code: 0, users: accounts.status === 'fulfilled' ? { available: true, ...accounts.value } : { available: false, error: '账号统计暂不可用' },
          tasks: ops ? { available: true, ...ops.tasks } : { available: false, error: '任务统计暂不可用' }, community: ops?.community || { available: false, error: '社区统计暂不可用' }, asOf: new Date().toISOString() });
      }

      if (action === 'adminTokenDancePricing') {
        const session = await requireAdmin(config, auth, request);
        return relay(response, await backend.call({ action }, context, { adminAction: true, adminUserId: String(session.user.id) }));
      }
      if (['tokenDanceStatus', 'tokenDanceAuthorize', 'tokenDanceExchange', 'tokenDanceCancel', 'tokenDanceDisconnect', 'tokenDanceBalance', 'tokenDancePaymentCreate', 'tokenDancePaymentStatus', 'tokenDancePayments', 'tokenDanceResume', 'providerResume'].includes(action)) {
        const origin = request.get('origin');
        if (origin && !config.frontendOrigins.includes(origin)) return response.status(403).json({ code: 403, error: '不受信任的请求来源。' });
        if (backend.mode !== 'node') return response.status(503).json({ code: 503, error: '观猹 TokenDance 需要 Node Core 连接服务。' });
        const session = await requireSession(auth, request);
        const body = config.siteEdition === 'cn' && ['providerResume','tokenDanceResume'].includes(action)
          ? { ...request.body, domesticByok:true } : request.body;
        return relay(response, await backend.call(body, context, { authUserId: String(session.user.id), timeoutMs: 40_000 }));
      }
      if (action === 'adminUsers') {
        await requireAdmin(config, auth, request);
        return response.status(200).json({ code: 0, ...(await auth.listUsers(request.body)) });
      }

      if (ADMIN_BACKEND_ACTIONS.has(action)) {
        const adminSession = await requireAdmin(config, auth, request);
        return relay(
          response,
          await backend.call(request.body, context, { adminAction: true, adminUserId: String(adminSession.user.id) }),
        );
      }

      if (
        action === 'modelRegistry'
        || action === 'modelCapability'
        || action === 'referenceLibrary'
        || action === 'benchmarkLeaderboard'
        || action === 'benchmarkModelProfile'
        || action === 'benchmarkMethodology'
        || action === 'benchmarkCaseEvidence'
      ) {
        // Evidence reads verify complete OSS bytes, hashes and metadata. Allow
        // their cross-region I/O a separate budget without slowing account checks.
        if (action === 'modelRegistry') {
          const body = config.siteEdition === 'cn' ? { ...request.body, domesticByok: true } : request.body;
          return relayModelRegistry(request, response, registryCache, () => backend.call(body, context), nowSeconds);
        }
        const evidenceRead = action === 'benchmarkModelProfile' || action === 'benchmarkCaseEvidence';
        const result = await backend.call(request.body, context, evidenceRead ? { timeoutMs: 60_000 } : undefined);
        return relay(response, result);
      }

      if (action === 'benchmarkPromptSubmission') {
        const session = await requireSession(auth, request);
        return relay(
          response,
          await backend.call(
            {
              ...request.body,
              userId: String(session.user.id || ''),
              userEmail: String(session.user.email || ''),
              clientIp: context.clientIp,
            },
            context,
          ),
        );
      }

      if (action === 'optimizeInputs') {
        const td = ['tokendance','custom'].includes(request.body?.mainRoute?.accessProvider) || request.body?.materialFiles !== undefined;
        const session = td ? await requireSession(auth, request) : null;
        return relay(response, await backend.call({ ...normalizeOptimizeInputsBody(request.body), ...(td ? { userId: String(session.user.id) } : {}) }, context, { timeoutMs: request.body?.materialFiles?.length ? 120_000 : 50_000, ...(td ? { authUserId: String(session.user.id) } : {}) }));
      }

      if(MATERIAL_ACTIONS.has(action)){
        const principal=await writePrincipal(config,auth,request,response,nowSeconds,randomBytes);
        const {files,materialId,operation,jobId}=request.body||{};
        return relay(response,await backend.call({action,files,materialId,operation,jobId,userId:principal.userId,userEmail:principal.userEmail},context,{timeoutMs:75000,...(!principal.guestOwner?{authUserId:principal.userId}:{})}));
      }
      if (action === 'submitFeedback') {
        const session = await auth.optionalSession(request);
        return relay(
          response,
          await backend.call(
            {
              ...normalizeFeedbackBody(request.body),
              userId: String(session?.user?.id || ''),
              userEmail: String(session?.user?.email || ''),
            },
            context,
          ),
        );
      }

      if (
        action === 'createJob' ||
        action === 'prepareReferenceUpload' ||
        action === 'finalizeReferenceUpload' ||
        action === 'abortReferenceUpload' ||
        action === 'providerAccountCatalog' || action === 'universalApiCheck'
      ) {
        const activeRoles = action==='createJob' ? workflowRequiredRoles(vectorRoleInput({...request.body,outputFormat:request.body.outputFormat || request.body.output_format,referenceImageMode:'vision_model'})) : ['main','image','vision'];
        // Basic-flow direct vision depends on Core's authoritative model capability.
        // Core checks the actual required roles and trusted auth header before any call.
        const td = ['tokendance', 'custom'].includes(request.body?.provider) || action === 'universalApiCheck' || Object.entries(request.body?.modelRoutes || {}).some(([role, route]) => activeRoles.includes(role) && (role !== 'vision' || request.body?.visionMode !== 'none' && !(action==='createJob' && request.body?.pipelineMode==='vanilla' && request.body?.taskName!=='plot')) && ['tokendance', 'custom'].includes(route?.accessProvider));
        if (td) await requireSession(auth, request);
        const principal = await writePrincipal(config, auth, request, response, nowSeconds, randomBytes);
        const body = action === 'createJob'
          ? normalizeCreateJobBody(request.body)
          : action === 'providerAccountCatalog'
            ? { ...normalizeProviderAccountCatalogBody(request.body), ...(config.siteEdition === 'cn' ? { domesticByok: true } : {}) }
            : { ...request.body };
        return relay(
          response,
          await backend.call(
            {
              ...body,
              userId: principal.userId,
              userEmail: principal.userEmail,
            },
            context,
            { ...(!principal.guestOwner ? { authUserId: principal.userId } : {}), ...(action === 'finalizeReferenceUpload' ? { timeoutMs: 40_000 } : {}), ...(action === 'providerAccountCatalog' && request.body.mode === 'catalog' ? { timeoutMs: 60_000 } : {}) },
          ),
        );
      }

      if (action === 'refineImage') {
        const td = ['tokendance', 'custom'].includes(request.body?.provider) || action === 'universalApiCheck' || Object.entries(request.body?.modelRoutes || {}).some(([role, route]) => (role !== 'vision' || request.body?.visionMode !== 'none') && ['tokendance', 'custom'].includes(route?.accessProvider));
        if (td) await requireSession(auth, request);
        const principal = await writePrincipal(config, auth, request, response, nowSeconds, randomBytes);
        const source = normalizeRefineSource(request.body, {
          backendMode: backend.mode,
          bucket: config.oss.bucket,
          publicEndpoint: config.oss.publicEndpoint,
        });
        if (source.jobId) {
          const sourceJob = await backend.call({ action: 'getJob', jobId: source.jobId }, context, jobReadOptions(principal));
          if (
            sourceJob.status < 200 ||
            sourceJob.status >= 300 ||
            Number(sourceJob.data?.code || 0) !== 0
          ) {
            return relay(response, sourceJob);
          }
          if (!authorizeJobOwner(sourceJob.data?.job, principal)) return forbidden(response);
        }
        const body = {
          ...request.body,
          ...source.payload,
          ...(hasModelRoutes(request.body)
            ? {}
            : {
                mainModelName: normalizeModelName(request.body?.provider, request.body?.mainModelName),
                imageModelName: normalizeModelName(request.body?.provider, request.body?.imageModelName),
              }),
          userId: principal.userId,
          userEmail: principal.userEmail,
        };
        if (source.objectKey) delete body.sourceImageUrl;
        if (source.uploaded) {
          delete body.sourceImageUrl;
          delete body.sourceImageObjectKey;
        } else delete body.sourceImageUpload;
        return relay(response, await backend.call(body, context, td ? { authUserId: principal.userId } : {}));
      }

      if (figureActions.has(action)) {
        const principal = await exportPrincipal(request, response);
        if (Object.hasOwn(LOCAL_FIGURE_INPUTS,action) || (action === 'patchSvgElements' && Object.hasOwn(request.body,'operations'))) {
          const retry = limitFigure(action,principal);
          if (retry) return response.set('Retry-After',String(retry)).status(429).json({
            code:429,error:'图件操作过于频繁，请稍后重试。',businessCode:'FIGURE_RATE_LIMIT',retryAfterSeconds:retry,
          });
          const body = await localFigureBody(request.body,principal,auth.workspaceStore);
          return relay(response,await backend.call(body,context,{...jobReadOptions({...principal,isAdmin:false}),timeoutMs:90000}));
        }
        const domestic = config.siteEdition === 'cn' && action === 'exportFigure' &&
          (['original','png','jpeg','jpg','tiff','svg'].includes(request.body.format) || Object.hasOwn(request.body,'watermarkMode') || request.body.jobId ||
           request.body.resultId || request.body.pngBase64 || request.body.source?.kind === 'png');
        const download = domestic && domesticDownload(request,principal);
        const body = Object.fromEntries(['source', 'svg', 'pngBase64', 'layeredDocument', 'jobId', 'candidateId', 'resultId',
          'format', 'dpi', 'widthMm', 'heightMm', 'background', 'slideLayout', ...(action==='preflightFigure'?['journalSelection','journalId','stage','purpose','contentType','rasterKind','autoFix','checkMode']:action==='exportFigure'?['journalSelection','journalId','preserveNativePixels','stretch']:['mode','num_layers','targetIds','instruction','previewPngBase64','neighborSummaries','mainRoute','modelRoutes','apiKey','apiKeys','providerRegions','credentialSource'])].filter(key => Object.hasOwn(request.body, key)).map(key => [key, request.body[key]]));
        await applyFigureCredentials({ action, body, userId: principal.userId, origin: request.get('origin'), origins, libraryStore: auth.modelLibraryStore });
        if (config.siteEdition === 'cn' && !domesticRouteAllowed({...body,action}))
          return response.status(403).json({code:403,error:'国内站仅支持模型管理中列出的境内渠道和地区。'});
        if (domestic && body.format === 'original' && Object.hasOwn(request.body,'stageIndex')) {
          if (!body.jobId || !Number.isSafeInteger(request.body.stageIndex) || request.body.stageIndex < 0) return response.sendStatus(400);
          body.stageIndex = request.body.stageIndex;
        }
        if (action!=='patchSvgElements' && Object.hasOwn(body, 'resultId') && auth.workspaceStore?.result) {
          if (!principal.userId) return forbidden(response);
          if (['source','svg','pngBase64','layeredDocument','jobId','candidateId'].some(key => Object.hasOwn(body,key)) ||
              typeof body.resultId !== 'string' || !/^[a-f0-9]{64}$/.test(body.resultId)) return response.sendStatus(400);
          const image = await auth.workspaceStore.result(principal.userId, body.resultId, domestic ? 'audit' : undefined);
          if (action==='decomposeImageLayers' && image.format!=='png') return response.sendStatus(422);
          if (!['svg', 'png'].includes(image.format) || !image.base64) return response.sendStatus(422);
          if (domestic) body.savedAsset = {id:body.resultId,origin:image.origin};
          body.source = image.format === 'svg' ? {kind:'svg', svg:Buffer.from(image.base64, 'base64').toString('utf8')} : {kind:'png', pngBase64:image.base64};
          delete body.resultId;
        }
        const result = await backend.call({ action, ...body, ...download }, context,
          { ...jobReadOptions(principal), timeoutMs: 90000 });
        return relay(response,domestic ? await recordDownload(auth,request,principal,result) : result);
      }
      if (action === 'journalFigureExport') {
        const principal = await writePrincipal(config, auth, request, response, nowSeconds, randomBytes);
        const result = await backend.call({action:'getJob',jobId:request.body.jobId},context,jobReadOptions(principal));
        if (result.status < 200 || result.status >= 300 || Number(result.data?.code || 0) !== 0) return relay(response,result);
        if (!authorizeJobOwner(result.data?.job,principal)) return forbidden(response);
        const domestic = config.siteEdition === 'cn' && request.body.download === true;
        const download = domestic && domesticDownload(request,principal);
        const exported = await backend.call({action:'journalFigureExport',auditedDownload:false,...download,jobId:request.body.jobId,candidateId:request.body.candidateId,format:request.body.format,flattenWhite:request.body.flattenWhite,download:request.body.download,userId:principal.userId},context);
        return relay(response,domestic ? await recordDownload(auth,request,principal,exported) : exported);
      }

      if (action === 'getJob') {
        const session = await auth.optionalSession(request);
        const guest = readGuestIdentity({
          cookieHeader: request.get('cookie'),
          config: config.guestCookie,
          nowSeconds: nowSeconds(),
        });
        if (guest?.setCookie) response.append('Set-Cookie', guest.setCookie);
        const principal = {
          userId: session?.user?.id,
          guestOwner: guest?.owner,
          isAdmin: isAdminUser(config, session?.user),
        };
        if (!principal.userId && !principal.guestOwner) return forbidden(response);
        const result = await backend.call({ action, jobId: request.body.jobId }, context, jobReadOptions(principal));
        if (result.status >= 200 && result.status < 300 && !result.data?.code && !authorizeJobOwner(result.data?.job, principal)) return forbidden(response);
        return relay(response, result);
      }

      if (action === 'myJobs') {
        const session = await requireSession(auth, request);
        return relay(
          response,
          await backend.call(
            {
              action: 'userJobs',
              userId: String(session.user.id || ''),
              limit: request.body?.limit || 50,
              offset: request.body?.offset || 0,
              ...(request.body?.cursor !== undefined ? { cursor: request.body.cursor } : {}),
            },
            context,
            { authUserId: String(session.user.id || '') },
          ),
        );
      }

      return response.status(400).json({ code: 400, error: `Unknown gateway action: ${action}` });
    }),
  );

  app.use((error, _request, response, next) => {
    if (error.code === TIER_ENTITLEMENT_ERROR_CODE) return sendEntitlementError(response, error, 403);
    if (['PROMPT_MODERATION_BLOCKED','PROMPT_MODERATION_UNAVAILABLE'].includes(error.code))
      return response.status(error.status).json({code:error.status,businessCode:error.code,error:error.code,requestState:'not_sent'});
    // CORS can reject a figure request before its body or principal is available.
    if (error.code === 'INVALID_ORIGIN' && /^\/paperbanana-api\/?$/i.test(_request.path))
      return response.set('Cache-Control', 'no-store').status(403).json({ code: 403, error: 'INVALID_ORIGIN' });
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ code: 413, error: 'Request body too large' });
    }
    if (error?.type === 'entity.parse.failed') {
      return response.status(400).json({ code: 400, error: 'Invalid JSON body' });
    }
    if (response.headersSent) return next(error);
    const status = boundedStatus(error?.status || error?.statusCode || 500);
    const publicError = publicErrorMessage(error, status);
    logger.error?.('request failed', {
      status,
      code: error?.code || 'REQUEST_FAILED',
      error: redactErrorForLog(error),
    });
    return response.status(status).json({ code: status, error: publicError });
  });

  return app;
}

async function runOnce(operations, key, operation) {
  const existing = operations.get(key);
  if (existing) return existing;
  const pending = Promise.resolve().then(operation);
  operations.set(key, pending);
  try {
    return await pending;
  } finally {
    if (operations.get(key) === pending) operations.delete(key);
  }
}

function asyncRoute(handler) {
  return (request, response, next) => Promise.resolve(handler(request, response, next)).catch(next);
}

function relay(response, result) {
  return response.status(boundedStatus(result?.status || 502)).json(result?.data || {});
}

async function prepareRegistry(load) {
  const result = await load();
  const data = result?.data;
  if (result?.status !== 200 || data?.code !== 0 || !data.providers
    || typeof data.providers !== 'object' || Array.isArray(data.providers)) return { result };
  const json = Buffer.from(JSON.stringify(data));
  const gzip = json.length >= 1024 ? await gzipAsync(json) : null;
  const etag = `W/"${createHash('sha256').update(json).digest('base64url')}"`;
  return { json, gzip: gzip && gzip.length < json.length ? gzip : null, etag };
}

async function relayModelRegistry(request, response, cache, load, nowSeconds) {
  response.set('Cache-Control', 'no-store');
  response.vary('Accept-Encoding');
  // Only known public query shapes may share entries. A targeted refresh also
  // invalidates the aggregate catalog. Replacing the promise fences late fills.
  const { provider, refreshCatalog } = request.body;
  const cacheable = Object.keys(request.body).every(key => ['action','provider','refreshCatalog'].includes(key))
    && (provider === undefined || (typeof provider === 'string' && /^[a-z][a-z0-9]{0,31}$/.test(provider)))
    && (refreshCatalog === undefined || typeof refreshCatalog === 'boolean');
  const key = provider ?? '';
  if (cacheable && refreshCatalog) {
    if (provider) { cache.delete(provider); cache.delete(''); }
    else cache.clear();
  }
  let entry = cacheable && cache.get(key);
  if (!entry || entry.expires <= nowSeconds()) {
    entry = { pending: prepareRegistry(load), expires: nowSeconds() + 30 };
    if (cacheable) {
      if (cache.size >= 40 && !cache.has(key)) cache.delete(cache.keys().next().value);
      cache.set(key, entry);
    }
  }
  let prepared;
  try { prepared = await entry.pending; }
  catch (error) { if (cache.get(key) === entry) cache.delete(key); throw error; }
  if (!prepared.json) {
    if (cache.get(key) === entry) cache.delete(key);
    return relay(response, prepared.result);
  }
  response.set('ETag', prepared.etag);
  const validators = (request.get('If-None-Match') || '').split(',').map(value => value.trim().replace(/^W\//, ''));
  if (validators.includes('*') || validators.includes(prepared.etag.slice(2))) return response.status(304).end();
  if (prepared.gzip && request.acceptsEncodings('gzip', 'identity') === 'gzip') {
    return response.status(200).type('application/json').set('Content-Encoding', 'gzip').send(prepared.gzip);
  }
  return response.status(200).type('application/json').send(prepared.json);
}

function maintenanceResponse(response, config) {
  response.set('Retry-After', String(config.maintenance.retryAfterSeconds));
  return response.status(503).json({ code: 503, error: 'MAINTENANCE_MODE' });
}

function requestContext(request) {
  return {
    clientIp: safeHeader(request.ip, 128),
    userAgent: safeHeader(request.get('user-agent'), 512),
  };
}

function safeHeader(value, maxLength) {
  return String(value || '').replace(/[\r\n]/g, '').trim().slice(0, maxLength);
}

function jobReadOptions({userId, guestOwner, isAdmin}) {
  return {
    ...(userId && userId !== guestOwner ? {authUserId: String(userId)} : {}),
    ...(guestOwner ? {guestOwner} : {}),
    ...(isAdmin ? {adminAction: true, adminUserId: String(userId)} : {}),
  };
}

async function writePrincipal(config, auth, request, response, nowSeconds, randomBytes) {
  const session = await auth.optionalSession(request);
  if (session?.user) {
    return {
      userId: String(session.user.id || ''),
      userEmail: String(session.user.email || ''),
      guestOwner: '',
      isAdmin: isAdminUser(config, session.user),
    };
  }
  const guest = resolveGuestIdentity({
    cookieHeader: request.get('cookie'),
    config: config.guestCookie,
    nowSeconds: nowSeconds(),
    randomBytes,
  });
  if (guest.setCookie) response.append('Set-Cookie', guest.setCookie);
  return { userId: guest.owner, userEmail: '', guestOwner: guest.owner, isAdmin: false };
}

async function requireSession(auth, request) {
  const session = await auth.optionalSession(request);
  if (!session?.user) {
    const error = new Error('请先登录后再使用任务记录。');
    error.status = 401;
    throw error;
  }
  return session;
}

async function requireAdmin(config, auth, request) {
  const session = await auth.optionalSession(request);
  if (isAdminUser(config, session?.user)) return session;
  const error = new Error(session?.user ? 'Forbidden' : '请先登录管理员账号。');
  error.status = session?.user ? 403 : 401;
  throw error;
}

function isAdminUser(config, user) {
  const userId = String(user?.id || '').trim();
  return Boolean(userId && config.adminUserIds.has(userId));
}

function forbidden(response) {
  return response.status(403).json({ code: 403, error: 'Forbidden' });
}

function normalizeCreateJobBody(body) {
  if (hasModelRoutes(body)) return { ...body };
  return {
    ...body,
    mainModelName: normalizeModelName(body?.provider, body?.mainModelName),
    imageModelName: normalizeModelName(body?.provider, body?.imageModelName),
  };
}

function hasModelRoutes(body) {
  return body?.modelRoutes !== undefined && body?.modelRoutes !== null;
}

function normalizeFeedbackBody(body) {
  return {
    action: 'submitFeedback',
    message: body?.message,
    category: body?.category,
    jobId: body?.jobId,
    platform: body?.platform,
    clientVersion: body?.clientVersion,
    contact: body?.contact,
  };
}

function normalizeProviderAccountCatalogBody(body) {
  if (body?.mode === 'catalog') {
    const provider = typeof body.provider === 'string' ? body.provider : '';
    const key = typeof body.apiKeys?.[provider] === 'string' ? body.apiKeys[provider] : '';
    return { action:'providerAccountCatalog', mode:'catalog', provider,
      apiKeys: { [provider]: key }, continuation:body.continuation, region:body.region, workspaceId:body.workspaceId,
      privateModels:body.privateModels === true,
      ...(provider==='ark' ? {catalogCredentials:{accessKeyId:body.catalogCredentials?.accessKeyId,secretAccessKey:body.catalogCredentials?.secretAccessKey,sessionToken:body.catalogCredentials?.sessionToken}} : {}),
      // Preserve forbidden fields so Core rejects a mixed metadata/inference request.
      ...(body.probes !== undefined ? {probes:body.probes} : {}),
      ...(body.confirmPaidImageProbe !== undefined ? {confirmPaidImageProbe:body.confirmPaidImageProbe} : {}),
    };
  }
  const arkKey = typeof body?.apiKeys?.ark === 'string' ? body.apiKeys.ark : undefined;
  return {
    action: 'providerAccountCatalog',
    provider: body?.provider,
    apiKeys: arkKey === undefined ? {} : { ark: arkKey },
    probes: body?.probes,
    confirmPaidImageProbe: body?.confirmPaidImageProbe,
  };
}

function normalizeOptimizeInputsBody(body) {
  return {
    action: 'optimizeInputs',
    target: body?.target,
    ...(body?.materialFiles !== undefined ? { materialFiles: body.materialFiles } : {}),
    inputs: {
      methodContent: body?.inputs?.methodContent,
      caption: body?.inputs?.caption,
      negativePrompt: body?.inputs?.negativePrompt,
      ...(body?.target === 'editInstruction' ? { editInstruction: body?.inputs?.editInstruction } : {}),
    },
    mainRoute: {
      accessProvider: body?.mainRoute?.accessProvider,
      modelId: body?.mainRoute?.modelId,
      ...bailianRouteFields(body?.mainRoute?.accessProvider, body?.mainRoute?.modelId, body?.mainRoute?.bailian),
      ...(body?.mainRoute?.accessProvider === 'custom' ? {custom: body.mainRoute.custom} : {}),
    },
    apiKey: body?.apiKey,
    ...(body?.providerRegions ? { providerRegions: { minimax: body.providerRegions.minimax } } : {}),
  };
}

function normalizeModelName(provider, model) {
  if (provider === 'gemini' && model === 'gemini-3.1-flash-image-preview') {
    return 'gemini-3.1-flash-image';
  }
  return model;
}

function normalizedEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function boundedStatus(value) {
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : 500;
}

function safeMessage(error) {
  return String(error?.message || error || 'Internal server error');
}

function publicErrorMessage(error, status) {
  if (status < 500) return safeMessage(error);
  if (['BACKEND_UNAVAILABLE', 'BACKEND_TIMEOUT', 'ADMIN_API_DISABLED'].includes(error?.code)) {
    return error.code;
  }
  return 'Internal server error';
}

export const maintenanceActions = new Set(MAINTENANCE_ACTIONS);
