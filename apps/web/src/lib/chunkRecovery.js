import { lazy } from 'react';

// After a release, an open page may request chunks that no longer exist.
// Reload at most once per window so a broken deploy cannot loop the page.
export const CHUNK_RELOAD_KEY = 'tuyan.chunk-reload-at';
export const CHUNK_RELOAD_WINDOW_MS = 60_000;
const FLUSH_TIMEOUT_MS = 1500;
const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Loading (?:CSS )?chunk [\w-]+ failed|is not a valid JavaScript MIME type|dynamically imported module/i;

export function isChunkLoadError(error) {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  return CHUNK_ERROR.test(String(error.message || error));
}

const beforeReload = new Set();
// Pages register a quick local save (e.g. drafts) that runs before reloading.
export function registerBeforeReload(fn) { beforeReload.add(fn); return () => beforeReload.delete(fn); }
async function settleBeforeReload() {
  const pending = [...beforeReload].map(fn => Promise.resolve().then(fn).catch(() => {}));
  await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, FLUSH_TIMEOUT_MS))]);
}
export async function reloadPage(reload = () => globalThis.location.reload()) {
  await settleBeforeReload();
  reload();
}

function storageOf(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.sessionStorage; } catch { return null; }
}
// Returns true when a reload was started; false means the guard already used it.
/** @param {{ storage?: Pick<Storage, 'getItem' | 'setItem'> | null, now?: number, reload?: () => void }} [options] */
export function reloadOnce({ storage, now = Date.now(), reload } = {}) {
  const store = storageOf(storage);
  if (!store) return false;
  try {
    const last = Number(store.getItem(CHUNK_RELOAD_KEY)) || 0;
    if (last && now - last < CHUNK_RELOAD_WINDOW_MS) return false;
    store.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch { return false; }
  void reloadPage(reload);
  return true;
}

export function installPreloadRecovery(target = globalThis.window, options = {}) {
  if (!target?.addEventListener) return () => {};
  const handler = event => {
    // Cancelling keeps Vite from rethrowing while the page reloads. When the
    // guard declines, the error reaches the nearest error boundary instead.
    if (reloadOnce(options)) event.preventDefault();
  };
  target.addEventListener('vite:preloadError', handler);
  return () => target.removeEventListener('vite:preloadError', handler);
}

export async function importWithRetry(factory, { retries = 1, delayMs = 500 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await factory(); }
    catch (error) {
      if (attempt >= retries || !isChunkLoadError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
}
// lazy() with one retry for transient network failures.
export const lazyWithRetry = (factory, options) => lazy(() => importWithRetry(factory, options));
