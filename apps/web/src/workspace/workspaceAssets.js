// Generated result images live outside the workspace snapshot. Task state keeps
// a short content-addressed reference; the bytes stay in this browser's
// IndexedDB and are shown through object URLs. Legacy data URLs remain readable.
export const ASSET_PREFIX = 'tuyan-asset:';
export const ASSET_DB = 'tuyan-workspace-assets-v1';
const INLINE = /^data:image\/(?:png|svg\+xml)[;,]/;
const MEMORY_LIMIT = 48;
const DEFAULT_GRACE_MS = 10 * 60 * 1000;

export const isAssetRef = url => typeof url === 'string' && url.startsWith(ASSET_PREFIX);
export const isInlineResult = url => typeof url === 'string' && INLINE.test(url);

function base64ToBytes(value) {
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function bytesToBase64(bytes) {
  let value = '';
  for (let i = 0; i < bytes.length; i += 8192) value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(value);
}
export function dataUrlBytes(url) {
  const split = url.indexOf(','), header = url.slice(5, split), body = url.slice(split + 1);
  const type = header.split(';')[0];
  const bytes = header.endsWith(';base64') ? base64ToBytes(body) : new TextEncoder().encode(decodeURIComponent(body));
  return { type, bytes };
}
async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
// Replace result URLs immutably; unaffected tasks keep their identity.
export function mapVersionUrls(state, fn) {
  if (!state?.tasks) return state;
  const mapChanged = (values, map) => { const next = values.map(map); return next.some((v, i) => v !== values[i]) ? next : values; };
  const tasks = mapChanged(state.tasks, task => {
    let changed = false;
    const branches = Object.fromEntries(Object.entries(task.branches).map(([path, branch]) => {
      const groups = mapChanged(branch.groups, group => {
        const candidates = mapChanged(group.candidates, candidate => {
          const versions = mapChanged(candidate.versions, version => fn(version) || version);
          return versions === candidate.versions ? candidate : { ...candidate, versions };
        });
        return candidates === group.candidates ? group : { ...group, candidates };
      });
      changed ||= groups !== branch.groups;
      return [path, groups === branch.groups ? branch : { ...branch, groups }];
    }));
    return changed ? { ...task, branches } : task;
  });
  return tasks === state.tasks ? state : { ...state, tasks };
}
export const replaceResultUrls = (state, refs) => refs.size ? mapVersionUrls(state, v => refs.has(v.url) ? { ...v, url: refs.get(v.url) } : null) : state;
export function assetRefsOf(state) {
  const refs = new Set();
  for (const t of state?.tasks || []) for (const b of Object.values(t.branches)) for (const g of b.groups) for (const c of g.candidates) for (const v of c.versions) if (isAssetRef(v.url)) refs.add(v.url);
  return refs;
}

export function createWorkspaceAssetStore(indexed = globalThis.indexedDB, { graceMs = DEFAULT_GRACE_MS, now = Date.now } = {}) {
  let database;
  const memory = new Map();
  const remember = (ref, blob) => { memory.delete(ref); memory.set(ref, blob); while (memory.size > MEMORY_LIMIT) memory.delete(memory.keys().next().value); };
  function db() {
    if (!indexed) return Promise.reject(Error('浏览器存储不可用，结果图暂时无法保存在本机。'));
    database ||= new Promise((resolve, reject) => {
      const r = indexed.open(ASSET_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('assets', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(Error('浏览器结果库被旧页面占用，请关闭旧页面后重试。'));
    }).catch(error => { database = null; throw error; });
    return database;
  }
  async function transaction(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('assets', mode); let value;
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () => reject(tx.error || Error('本机结果文件读写失败。'));
      fn(tx.objectStore('assets'), v => { value = v; });
    });
  }
  async function record(ref) {
    if (!isAssetRef(ref)) throw Error('结果引用无效。');
    const row = await transaction('readonly', (s, done) => { s.get(ref.slice(ASSET_PREFIX.length)).onsuccess = e => done(e.target.result); });
    if (!row?.bytes) throw Object.assign(Error('此结果的本机副本不可用，可重新同步或下载已保存版本。'), { code: 'ASSET_MISSING' });
    return row;
  }
  return {
    // Content addressing makes repeated writes, tabs and accounts converge.
    async put(url) {
      if (isAssetRef(url)) return url;
      if (!isInlineResult(url)) throw Error('只有生成结果图可以保存在本机结果库。');
      const { type, bytes } = dataUrlBytes(url), id = await sha256(bytes), ref = ASSET_PREFIX + id;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await transaction('readwrite', s => s.put({ id, type, size: bytes.byteLength, bytes: buffer, createdAt: now() }));
      remember(ref, new Blob([bytes], { type }));
      return ref;
    },
    cached: ref => memory.get(ref),
    async blob(ref) {
      const hit = memory.get(ref); if (hit) return hit;
      const row = await record(ref), blob = new Blob([row.bytes], { type: row.type });
      remember(ref, blob); return blob;
    },
    async read(ref) {
      const row = await record(ref);
      return { type: row.type, base64: bytesToBase64(new Uint8Array(row.bytes)) };
    },
    async dataUrl(ref) { const { type, base64 } = await this.read(ref); return `data:${type};base64,${base64}`; },
    // Delete only assets no snapshot references. A short grace protects a
    // concurrent tab between writing its asset and its snapshot.
    async collect(retained) {
      const cutoff = now() - graceMs, removed = [];
      await transaction('readwrite', s => {
        const cursor = s.openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result; if (!c) return;
          const ref = ASSET_PREFIX + c.value.id;
          if (!retained.has(ref) && !(c.value.createdAt > cutoff)) { removed.push(ref); c.delete(); }
          c.continue();
        };
      });
      for (const ref of removed) memory.delete(ref);
      return removed;
    },
  };
}

let shared;
export const workspaceAssets = () => (shared ||= createWorkspaceAssetStore());
// Resolve a stored or legacy result into bytes without touching the network.
export async function readWorkspaceAsset(url, assets = workspaceAssets()) {
  if (isAssetRef(url)) return assets.blob(url);
  if (isInlineResult(url)) { const { type, bytes } = dataUrlBytes(url); return new Blob([bytes], { type }); }
  throw Error('结果地址格式无效');
}
// Exports stay self-contained: references become data URLs again.
export async function inlineWorkspaceAssets(state, assets = workspaceAssets()) {
  const urls = new Map();
  for (const ref of assetRefsOf(state)) { try { urls.set(ref, await assets.dataUrl(ref)); } catch { /* keep the reference */ } }
  return replaceResultUrls(state, urls);
}
