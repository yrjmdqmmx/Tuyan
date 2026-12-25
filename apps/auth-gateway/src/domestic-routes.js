// Check after the workspace has resolved persisted routes and before forwarding
// the request to Core. A stale credential must not reopen an overseas route.
const allowed = new Set(['ark', 'bailian']);
const routed = new Set(['createJob', 'refineImage', 'optimizeInputs', 'patchSvgElements',
  'decomposeImageLayers', 'providerAccountCatalog', 'providerResume', 'modelCapability']);

export function domesticRouteAllowed(body) {
  if (body.action === 'universalApiCheck' || /^tokenDance/i.test(body.action)) return false;
  if (!routed.has(body.action)) return true;
  if (body.action === 'decomposeImageLayers' && body.mode === 'ai-rgba-layers') return false;
  const routes = [body.mainRoute, ...Object.values(body.modelRoutes || {})].filter(Boolean);
  const providers = [body.provider, ...Object.keys(body.apiKeys || {}), ...routes.map(r => r.accessProvider)];
  if (providers.some(p => p != null && !allowed.has(p))) return false;
  if (routes.some(r => !allowed.has(r.accessProvider) || r.bailian?.region && r.bailian.region !== 'cn-beijing')) return false;
  if (body.provider === 'bailian' && body.region && body.region !== 'cn-beijing') return false;
  if (body.providerRegions?.bailian && body.providerRegions.bailian !== 'cn-beijing') return false;
  if (body.bailianWorkspace && body.bailianWorkspace.region !== 'cn-beijing') return false;
  // Legacy Core defaults include overseas channels. Do not inherit a default.
  if (['createJob','refineImage','optimizeInputs','providerAccountCatalog','providerResume'].includes(body.action))
    return Boolean(body.provider || routes.length);
  return true;
}
