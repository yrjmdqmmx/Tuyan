import { cnByokRoutesAllowed } from '../../../packages/api/src/site.mjs';

const routed = new Set(['createJob', 'refineImage', 'optimizeInputs', 'patchSvgElements',
  'decomposeImageLayers', 'providerAccountCatalog', 'providerResume', 'tokenDanceResume', 'modelCapability', 'modelRegistry']);

export function domesticRouteAllowed(body) {
  const action = String(body.action);
  if (action === 'universalApiCheck') return false;
  if (!routed.has(action)) return true;
  if (action === 'decomposeImageLayers' && body.mode === 'ai-rgba-layers') return false;
  // Historical resumes carry only a job ID. Core must recheck the saved routes.
  if (['providerResume', 'tokenDanceResume'].includes(action) && !body.jobId) return false;
  return cnByokRoutesAllowed(body);
}
