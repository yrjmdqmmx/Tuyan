import { ui } from '../lib/siteText.js';
import { vectorErrorMessage } from './vectorErrors.js';

// The normal gateway receives /paperbanana-api. The managed SDK takes the
// /api prefix instead. Keep both the SDK and this adapter out of the shell.
export async function requestFigure(action, base, payload, { signal, accountId } = {}) {
  const p2 = await import('@paperbanana/api/figure-p2');
  signal?.throwIfAborted();
  const root = (base || '').replace(/\/+$/, '').replace(/\/paperbanana-api$/, '');
  const apiBase = action === 'patchSvgElementsPlus' && !root.endsWith('/api') ? root + '/api' : root;
  try {
    const result = await p2[action](apiBase, payload, { signal, accountId });
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    const message = vectorErrorMessage(error) || (error.status === 429 && ui('操作过于频繁，请稍后重试。'));
    if (message) throw Object.assign(new Error(message, { cause: error }), { status: error.status, details: error.details });
    throw error;
  }
}

// An explicit retry after a local persistence failure must reuse both ids.
export function svgIdentity() {
  return { runId: crypto.randomUUID(), versionId: crypto.randomUUID(), parentId: null };
}
