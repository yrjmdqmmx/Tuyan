// Deployment inputs only. Never derive account or payment destinations from Host.
export const CN_ORIGIN = 'https://tuyansci.cn';
export const GLOBAL_ORIGIN = 'https://tuyanlab.com';
export const isGlobalOrigin = origin => origin === GLOBAL_ORIGIN || origin === 'https://www.tuyanlab.com';

// BYOK only. Subscription pricing snapshots own the managed pool separately.
export const CN_BYOK_PROVIDERS = Object.freeze([
  'bailian', 'ark', 'deepseek', 'kimi', 'zhipu', 'siliconflow', 'minimax',
  'stepfun', 'qianfan', 'tokenhub', 'xiaomi', 'sensenova', 'iflytek', 'longcat', 'antling', 'tokendance',
]);

export const CN_MINIMAX_API_BASE = 'https://api.minimaxi.com/v1';

// The gateway checks resolved connections. Core checks the original routes again
// when resuming a saved job, since the resume request itself only has a job ID.
export function cnByokRoutesAllowed(body) {
  const routes = [body.mainRoute, ...Object.values(body.modelRoutes || {})].filter(Boolean);
  // Never inherit the legacy Core default provider on execution.
  if (['createJob', 'refineImage', 'optimizeInputs', 'providerAccountCatalog'].includes(body.action) &&
    !body.provider && !routes.length) return false;
  const providers = [body.provider, ...Object.keys(body.apiKeys || {}), ...routes.map(r => r.accessProvider)];
  if (providers.some(p => p != null && !CN_BYOK_PROVIDERS.includes(p))) return false;
  if (routes.some(r => !CN_BYOK_PROVIDERS.includes(r.accessProvider) || r.custom ||
    (r.bailian && r.bailian.region !== 'cn-beijing') ||
    (r.accessProvider === 'minimax' && r.region !== undefined && r.region !== 'cn') ||
    (r.accessProvider === 'bailian' && r.region !== undefined && r.region !== 'cn-beijing'))) return false;
  if (body.bailianWorkspace && body.bailianWorkspace.region !== 'cn-beijing') return false;
  if (body.providerRegions?.bailian !== undefined && body.providerRegions.bailian !== 'cn-beijing') return false;
  if (body.providerRegions?.minimax !== undefined && body.providerRegions.minimax !== 'cn') return false;
  if (body.region !== undefined && body.provider === 'bailian' && body.region !== 'cn-beijing') return false;
  if (providers.includes('minimax')) {
    // Core reads region for account discovery, providerRegions for execution.
    // Neither field can stand in for the other. An omitted region defaults to global.
    if (body.region !== undefined && body.region !== 'cn') return false;
    if (body.action === 'providerAccountCatalog') return body.provider === 'minimax' && body.region === 'cn';
    if (!['modelRegistry', 'modelCapability'].includes(body.action) && body.providerRegions?.minimax !== 'cn') return false;
  }
  return true;
}

export function siteConfig(env) {
  const siteEdition = env.SITE_EDITION?.trim() || 'cn';
  if (!['cn', 'global'].includes(siteEdition)) throw Error('SITE_EDITION must be cn or global');
  const value = env.PUBLIC_SITE_ORIGIN?.trim() || (siteEdition === 'global' ? GLOBAL_ORIGIN : CN_ORIGIN);
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw Error('PUBLIC_SITE_ORIGIN must be an HTTPS origin');
  }
  return { siteEdition, publicSiteOrigin: url.origin };
}
