import { ui } from '../lib/siteText.js';
export { historyDraft, mergeAccountHistory } from '../../../../packages/api/src/workspace-history-merge.mjs';

/**
 * A history list page: an offset (the first page and legacy servers), an opaque
 * `(createdAt, _id)` cursor from a previous `nextCursor`, or either as an object.
 * @typedef {number | string | { cursor?: string | null, offset?: number }} HistoryPage
 * @typedef {{ cursor: string, offset?: undefined } | { offset: number, cursor?: undefined }} HistoryPosition
 * @typedef {{ index?: number, format?: string, url?: string, storageError?: string }} HistoryResult
 * @typedef {{ id: string, source: string, status?: string, results: HistoryResult[] }} HistoryJob
 * @typedef {{ jobs: HistoryJob[], nextCursor?: unknown, hasMore?: unknown, nextOffset?: unknown, truncated?: unknown }} HistoryListPage
 */

/**
 * Normalizes a page argument so equivalent requests share one cache entry. A
 * non-empty cursor wins: the server rejects a cursor with a non-zero offset.
 * @param {HistoryPage} [page]
 * @returns {HistoryPosition}
 */
export function historyPosition(page = 0) {
  /** @type {{ cursor?: string | null, offset?: number }} */
  const value = typeof page === 'string' ? {cursor:page} : typeof page === 'number' ? {offset:page} : page || {};
  return typeof value.cursor === 'string' && value.cursor ? {cursor:value.cursor} : {offset:value.offset ?? 0};
}
/** @param {HistoryPosition} position */
const historyPageKey = position => position.cursor !== undefined ? `cursor:${position.cursor}` : `offset:${position.offset}`;

/**
 * Reads one account history page, or a single job with `jobId`. Cursor pages
 * never carry `offset`, which the server only accepts alone.
 * @param {{ baseUrl?: string, userId: string, fetcher?: typeof fetch, signal?: AbortSignal, offset?: number, cursor?: string, jobId?: string }} options
 * @returns {Promise<unknown>}
 */
export async function readAccountHistory({baseUrl='',userId,fetcher=fetch,signal,offset=0,cursor,jobId}) {
  const page=typeof cursor==='string'&&cursor?'?cursor='+encodeURIComponent(cursor):'?offset='+offset;
  const path='/api/workspace/history'+(jobId?'/'+encodeURIComponent(jobId):page);
  const r=await fetcher(baseUrl.replace(/\/$/,'')+path,{credentials:'include',cache:'no-store',headers:{'X-Workspace-Account':userId},signal:signal||AbortSignal.timeout(30000)});
  const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error||ui('历史任务读取失败')),{status:r.status});return data;
}

/** @param {string} message */
const pagingError = message => Object.assign(Error(message), {status:422});

/**
 * The next request of a cursor listing. Returns undefined when the server only
 * paginates by `nextOffset` (older deployments) and null once the listing is
 * complete. A malformed, repeated or non-advancing cursor throws a 422.
 * @param {HistoryListPage} data
 * @param {number} fresh Jobs on this page that earlier pages did not return.
 * @param {Set<string>} followed Cursors already requested in this listing.
 * @returns {{ cursor: string } | null | undefined}
 */
export function nextHistoryCursor(data, fresh, followed) {
  const cursor=data.nextCursor;
  if(cursor===undefined)return undefined;
  if(cursor===null){if(data.hasMore===true)throw pagingError(ui('历史分页不一致'));return null;}
  if(typeof cursor!=='string' || !cursor)throw pagingError(ui('历史分页游标无效'));
  if(followed.has(cursor) || !fresh)throw pagingError(ui('历史分页未前进'));
  followed.add(cursor);
  return {cursor};
}

export const HISTORY_REFRESH_MS = 300000;
export const HISTORY_RETRY_MS = [15000, 60000, 180000, 300000];
/** @param {number} failures */
export const historyRetryDelay = failures => HISTORY_RETRY_MS[Math.min(Math.max(failures - 1, 0), HISTORY_RETRY_MS.length - 1)];
/** @param {{ status?: number }} error */
export const transientHistoryError = error => !error.status || error.status >= 500 || [408, 429].includes(error.status);
export const savedHistoryCount = state => new Set((state?.tasks || []).flatMap(t => t.runs)
  .map(r => r.history?.jobId || r.execution?.jobId).filter(Boolean)).size;

/**
 * @param {unknown} data
 * @returns {data is HistoryListPage}
 */
function isHistoryListPage(data) {
  const jobs=/** @type {{ jobs?: unknown } | null} */ (data)?.jobs;
  return Array.isArray(jobs) && !jobs.some(job => !job?.id || !job.source || !Array.isArray(job.results));
}

/**
 * @typedef {{ promise?: Promise<HistoryListPage> | null, data?: HistoryListPage, error?: unknown, failures: number, until?: number }} HistoryCacheEntry
 */

// Hydration and the history panel share page reads, including a short cooldown
// after failures. A failing history endpoint must not be retried by every
// workspace poll. Caches are account/client scoped and never replace saved data.
/**
 * @param {(position: HistoryPosition) => unknown} read
 * @param {() => number} [now]
 */
export function createHistoryReader(read, now = Date.now) {
  /** @type {Map<string, HistoryCacheEntry>} */
  const pages = new Map();
  let generation = 0;
  return {
    clear() { generation++; pages.clear(); },
    /**
     * @param {HistoryPage} [page]
     * @param {{ force?: boolean }} [options]
     * @returns {Promise<HistoryListPage>}
     */
    read(page = 0, {force = false} = {}) {
      const position = historyPosition(page), key = historyPageKey(position);
      const previous = pages.get(key);
      if (previous?.promise) return previous.promise;
      if (!force && previous?.until > now()) return previous.error ? Promise.reject(previous.error) : Promise.resolve(previous.data);
      /** @type {HistoryCacheEntry} */
      const entry = {failures:previous?.failures || 0};
      const epoch = generation;
      pages.set(key, entry);
      entry.promise = Promise.resolve().then(() => read(position)).then(data => {
        if (!isHistoryListPage(data)) throw Object.assign(Error(ui('历史返回格式异常')), {status:422});
        if (generation === epoch) Object.assign(entry, {data,failures:0,until:now()+30000});
        return data;
      }).catch(error => {
        if (generation === epoch) Object.assign(entry, {error,failures:entry.failures+1,until:now()+historyRetryDelay(entry.failures+1)});
        throw error;
      }).finally(() => { entry.promise = null; });
      return entry.promise;
    },
  };
}
