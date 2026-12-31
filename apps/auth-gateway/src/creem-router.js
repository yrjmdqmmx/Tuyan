import express from 'express';
import { randomUUID } from 'node:crypto';
import { requireScreen } from '../../../packages/api/src/plus-creem.mjs';

export function createCreemRouter({auth, config, isMaintenance}) {
  const router = express.Router();
  const plus = config.plus;
  const credits = auth.creemCredits;
  const route = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  router.use((_req, res, next) => { res.set('Cache-Control','no-store'); next(); });
  // Verify the exact bytes before parsing JSON. No session or payment mutation.
  router.post('/webhook', express.raw({type:'application/json',limit:'128kb',inflate:false}), route(async (req, res) => {
    if (!credits) return res.sendStatus(404);
    await credits.webhook(req.body, req.get('creem-signature'));
    res.sendStatus(204);
  }));
  router.use(route(async (req, res, next) => {
    const user = (await auth.optionalSession(req))?.user?.id;
    if (!user) return res.sendStatus(401);
    if (req.get('X-Workspace-Account') !== user) return res.sendStatus(409);
    if (isMaintenance()) return res.sendStatus(503);
    if (await auth.deletionStore?.get(user)) return res.sendStatus(409);
    // Keep staff requests out of customer wallets, including their rate counters.
    req.staff = Boolean(plus?.creem && !plus.adminPilotPlan && config.adminUserIds?.has(String(user)));
    const limiter = req.staff && auth.adminPlusStore ? auth.adminPlusStore : auth.plusStore;
    await limiter?.consumeRequest(user, req.method === 'GET' ? 'read' : 'write');
    req.userId = user;
    next();
  }));
  router.use(express.json({limit:'64kb'}));
  router.post('/moderation/check', route(async (req, res) => {
    const prompt = req.body?.prompt;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20000) return res.sendStatus(400);
    const result = await requireScreen(plus?.moderatePrompt, req.userId, randomUUID(), prompt);
    res.json({decision:'allow', moderation_id:result.moderationId});
  }));
  router.get('/balance', route(async (req, res) => {
    if (!credits || !plus?.enabled || plus.adminOnly || req.staff) return res.sendStatus(403);
    const {available} = await credits.membership(req.userId);
    res.json({balance:String(available)});
  }));
  router.post('/checkout', route(async (req, res) => {
    if (!credits || !plus?.enabled || plus.adminOnly || req.staff || !plus.newPurchasesEnabled || !plus.creem?.checkoutEnabled)
      return res.sendStatus(403);
    res.json(await credits.checkout(req.userId, req.body?.plan));
  }));
  router.post('/portal', route(async (req, res) => {
    if (!credits || !plus?.enabled) return res.sendStatus(403);
    res.json(await credits.portal(req.userId));
  }));
  router.use((error, _req, res, next) => {
    if (['CREEM_CUSTOMER_NOT_FOUND','CREEM_SUBSCRIPTION_ACTIVE'].includes(error.code))
      return res.status(error.status).json({code:error.code});
    next(error);
  });
  return router;
}
