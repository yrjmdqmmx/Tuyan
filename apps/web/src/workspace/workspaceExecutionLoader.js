import { importWithRetry } from '../lib/chunkRecovery.js';

// The executor (request building, model routing, thinking, refine and upload
// policies, and the generated model catalogs behind them) is not needed to
// show the workspace. It loads on first use and is warmed once the browser is
// idle, so submitting never waits on it in practice.
/** @type {Promise<typeof import('./workspaceExecution.js')> | null} */
let pending = null;
export function loadWorkspaceExecution() {
  pending ||= importWithRetry(() => import('./workspaceExecution.js')).catch(error => { pending = null; throw error; });
  return pending;
}

/** Schedules the warm-up; returns a cancel function for effect cleanup. */
export function preloadWorkspaceExecutionWhenIdle() {
  const idle = globalThis.requestIdleCallback || (callback => setTimeout(callback, 1200));
  const cancel = globalThis.cancelIdleCallback || clearTimeout;
  const handle = idle(() => { loadWorkspaceExecution().catch(() => {}); });
  return () => cancel(handle);
}
