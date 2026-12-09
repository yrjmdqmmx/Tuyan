import { fetchBackendHealth } from '../../../../packages/api/src/jobs.js';

// Hooks mounted together (execution status, model registry) share one health
// read: callers join the request in flight, and a success is reused briefly.
// Failures are never reused. Each caller keeps its own abort signal; the
// transport is aborted only when every caller has left.
export const HEALTH_SHARE_MS = 3000;

/**
 * @typedef {{ promise: Promise<any>, controller: AbortController, waiters: number,
 *   transport: unknown, value: any, settledAt: number }} SharedRead
 */
/** @type {Map<string, SharedRead>} */
const reads = new Map();

export function clearSharedBackendHealth() { reads.clear(); }

/**
 * @param {string} apiBase
 * @param {{ signal?: AbortSignal }} [request]
 * @param {{ read?: (apiBase: string, options: { signal: AbortSignal }) => Promise<any>, now?: () => number }} [options]
 */
export function sharedBackendHealth(apiBase, { signal } = {}, { read = fetchBackendHealth, now = Date.now } = {}) {
  // A replaced transport (another backend fixture, a new page session) never
  // receives an answer produced by the previous one.
  const transport = globalThis.fetch;
  let entry = reads.get(apiBase);
  if (entry && (entry.transport !== transport || entry.value && now() - entry.settledAt > HEALTH_SHARE_MS)) {
    reads.delete(apiBase);
    entry = undefined;
  }
  if (entry?.value) return signal?.aborted ? Promise.reject(signal.reason) : Promise.resolve(entry.value);
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!entry) {
    const controller = new AbortController();
    /** @type {SharedRead} */
    const created = { controller, waiters: 0, transport, value: null, settledAt: 0, promise: Promise.resolve() };
    created.promise = Promise.resolve().then(() => read(apiBase, { signal: controller.signal })).then(value => {
      created.value = value;
      created.settledAt = now();
      return value;
    }, error => {
      if (reads.get(apiBase) === created) reads.delete(apiBase);
      throw error;
    });
    reads.set(apiBase, created);
    entry = created;
  }
  const joined = entry;
  joined.waiters++;
  return new Promise((resolve, reject) => {
    let left = false;
    const leave = () => {
      if (left) return false;
      left = true;
      joined.waiters--;
      signal?.removeEventListener('abort', onAbort);
      return true;
    };
    function onAbort() {
      if (!leave()) return;
      if (joined.waiters === 0 && !joined.value) {
        if (reads.get(apiBase) === joined) reads.delete(apiBase);
        joined.controller.abort(signal?.reason);
      }
      reject(signal?.reason);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    joined.promise.then(value => { if (leave()) resolve(value); }, error => { if (leave()) reject(error); });
  });
}
