import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { newWorkspace, workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';
import { createWorkspaceCache, createWorkspaceClient, WorkspaceSyncController, versionsOf, PERSIST_DEBOUNCE_MS } from '../src/workspace/workspaceSync.js';
import { createWorkspaceAssetStore, isAssetRef, inlineWorkspaceAssets, ASSET_PREFIX } from '../src/workspace/workspaceAssets.js';
import { purgeLocalTaskAssets } from '../src/workspace/workspaceDeletion.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const draft = (state, text) => workspaceReducer(state, { type: 'EDIT_DRAFT', patch: { text } });
function withResult(state, url, { runId = 'run', versionId = 'v1', format = 'png' } = {}) {
  let s = state;
  const send = action => { s = workspaceReducer(s, action); };
  if (format === 'svg') send({ type: 'SET_PATH', path: 'svg' });
  send({ type: 'EDIT_DRAFT', patch: { text: 'figure ' + runId } });
  send({ type: 'BEGIN', runId }); send({ type: 'ACCEPT', runId });
  send({ type: 'RESULT', runId, candidateId: runId + '-a', label: 'A', version: { id: versionId, format, url } });
  send({ type: 'FINISH', runId });
  return s;
}
const controllers = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); });
async function controller({ indexed = new IDBFactory(), key = 'guest', client = null, assets, cache } = {}) {
  cache ||= createWorkspaceCache(indexed);
  assets ||= createWorkspaceAssetStore(indexed);
  const c = new WorkspaceSyncController({ cache, key, client, assets, recoveryId: 'tab', legacy: () => newWorkspace('t') });
  controllers.push(c);
  await c.init(); clearTimeout(c.timer);
  return { c, cache, assets, indexed };
}
const rawRows = async indexed => {
  const cache = createWorkspaceCache(indexed);
  return JSON.stringify([await cache.read('guest'), await cache.read('guest:tab:tab')]);
};

test('asset store is content addressed and round-trips PNG and SVG bytes', async () => {
  const assets = createWorkspaceAssetStore(new IDBFactory());
  const png = await assets.put(PNG), again = await assets.put(PNG), svg = await assets.put(SVG);
  assert.ok(isAssetRef(png)); assert.equal(png, again); assert.notEqual(png, svg);
  assert.ok(png.length < 80, 'a reference stays small');
  assert.equal(await assets.dataUrl(png), PNG);
  const blob = await assets.blob(svg);
  assert.equal(blob.type, 'image/svg+xml');
  assert.match(await blob.text(), /<rect width="4"/);
  await assert.rejects(assets.blob(ASSET_PREFIX + '0'.repeat(64)), /本机副本不可用/);
  await assert.rejects(assets.put('https://example.test/a.png'), /只有生成结果图/);
});

test('results move out of the workspace snapshot and backup; state keeps only a reference', async () => {
  const { c, assets, indexed } = await controller();
  c.setState(s => withResult(s, PNG));
  await c.flush();
  const [version] = versionsOf(c.state);
  assert.ok(isAssetRef(version.url), 'in-memory state holds a reference');
  assert.equal(await assets.dataUrl(version.url), PNG);
  const rows = await rawRows(indexed);
  assert.doesNotMatch(rows, /data:image/, 'snapshot and per-tab backup hold no inline image');
  assert.match(rows, new RegExp(version.url));
  // The full export remains self-contained.
  assert.equal(versionsOf(await inlineWorkspaceAssets(c.state, assets))[0].url, PNG);
});

test('legacy snapshots with inline images load unchanged and migrate on the next write', async () => {
  const indexed = new IDBFactory(), cache = createWorkspaceCache(indexed);
  const legacy = withResult(newWorkspace('t'), SVG, { format: 'svg' });
  await cache.write('guest', 0, { state: legacy, base: null, revision: 0, importedGuest: false });
  const { c, assets } = await controller({ indexed, cache });
  const [version] = versionsOf(c.state);
  assert.ok(isAssetRef(version.url));
  assert.equal(await (await assets.blob(version.url)).text(), decodeURIComponent(SVG.split(',')[1]));
  assert.doesNotMatch(JSON.stringify(await cache.read('guest')), /data:image/);
});

test('content-equal account snapshots still rewrite once to drop inline images', async () => {
  const indexed = new IDBFactory(), cache = createWorkspaceCache(indexed), assets = createWorkspaceAssetStore(indexed);
  const state = withResult(newWorkspace('t'), PNG);
  for (const v of versionsOf(state)) v.resultId = 'a'.repeat(64);
  await cache.write('account', 0, { state, base: structuredClone(state), revision: 1, importedGuest: false });
  const migrated = structuredClone(state);
  for (const v of versionsOf(migrated)) v.url = await assets.put(v.url);
  assert.equal(await cache.write('account', 1, { state: migrated, base: structuredClone(migrated), revision: 1, importedGuest: false }), 2);
  assert.doesNotMatch(JSON.stringify(await cache.read('account')), /data:image/);
  assert.equal(await cache.write('account', 2, { state: migrated, base: structuredClone(migrated), revision: 1, importedGuest: false }), 2, 'then idempotent');
});

test('account transport uploads stored results by reference without inlining them in state', async () => {
  const assets = createWorkspaceAssetStore(new IDBFactory());
  const state = withResult(newWorkspace('t'), PNG);
  for (const v of versionsOf(state)) v.url = await assets.put(v.url);
  const uploads = [];
  const client = createWorkspaceClient({ userId: 'A', baseUrl: 'http://local.test', assets, fetcher: async (url, init) => { uploads.push(JSON.parse(init.body)); return Response.json({ resultId: 'b'.repeat(64) }); } });
  const wire = await client.wire(state);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].base64, PNG.split(',')[1]);
  assert.equal(versionsOf(wire)[0].resultId, 'b'.repeat(64));
  assert.doesNotMatch(JSON.stringify(wire), /tuyan-asset|data:image/);
  const withoutStore = createWorkspaceClient({ userId: 'A', fetcher: async () => Response.json({}) });
  await assert.rejects(withoutStore.wire(state), /还不能同步/);
});

test('deleting a task removes its result blobs but keeps images other tasks still use', async t => {
  // Task deletion also clears SVG edit drafts, which use the page's IndexedDB.
  const indexed = new IDBFactory(), previous = [globalThis.indexedDB, window.indexedDB];
  globalThis.indexedDB = window.indexedDB = indexed;
  t.after(() => { [globalThis.indexedDB, window.indexedDB] = previous; });
  const assets = createWorkspaceAssetStore(indexed, { graceMs: 0 });
  const cache = createWorkspaceCache(indexed);
  const c = new WorkspaceSyncController({ cache, key: 'guest', assets, recoveryId: 'tab', legacy: () => newWorkspace('t'),
    purgeLocal: state => purgeLocalTaskAssets({ state, key: 'guest', cache, assets, baseUrl: 'http://local.test', userId: null, storage: { getItem: () => null } }) });
  controllers.push(c); await c.init();
  c.setState(s => withResult(s, PNG, { runId: 'a', versionId: 'va' }));
  c.setState(s => withResult(workspaceReducer(s, { type: 'CREATE_TASK', id: 'second' }), SVG, { runId: 'b', versionId: 'vb', format: 'svg' }));
  c.setState(s => withResult(workspaceReducer(s, { type: 'CREATE_TASK', id: 'third' }), PNG, { runId: 'c', versionId: 'vc' }));
  await c.flush();
  const refs = Object.fromEntries(versionsOf(c.state).map(v => [v.id, v.url]));
  assert.equal(refs.va, refs.vc, 'same bytes share one asset');
  await c.deleteTask('second');
  await assert.rejects(assets.blob(refs.vb), /本机副本不可用/);
  await c.deleteTask('t');
  assert.equal(await assets.dataUrl(refs.vc), PNG, 'an image still used by another task is kept');
  assert.doesNotMatch(await rawRows(indexed), new RegExp(refs.vb));
});

test('asset collection spares recent writes from a concurrent tab', async () => {
  let now = 1_000_000;
  const assets = createWorkspaceAssetStore(new IDBFactory(), { graceMs: 60_000, now: () => now });
  const ref = await assets.put(PNG);
  assert.deepEqual(await assets.collect(new Set()), []);
  now += 60_001;
  assert.deepEqual(await assets.collect(new Set([ref])), []);
  assert.deepEqual(await assets.collect(new Set()), [ref]);
});

test('typing edits are coalesced into one local write; structural changes and flush write immediately', async () => {
  const { c, cache } = await controller();
  let writes = 0; const write = cache.write; cache.write = (...args) => { writes++; return write(...args); };
  for (const text of ['a', 'ab', 'abc']) c.setState(s => draft(s, text), { deferPersist: true });
  assert.equal(c.status, 'saving');
  await wait(PERSIST_DEBOUNCE_MS / 4);
  assert.equal(writes, 0, 'no write while typing');
  await wait(PERSIST_DEBOUNCE_MS + 150);
  assert.equal(writes, 1);
  assert.equal(currentDraft((await cache.read('guest')).state).text, 'abc');
  c.setState(s => draft(s, 'abcd'), { deferPersist: true });
  await c.flush();
  assert.equal(writes, 2, 'flush writes the pending draft at once');
  assert.equal(currentDraft((await cache.read('guest')).state).text, 'abcd');
  await wait(PERSIST_DEBOUNCE_MS + 100);
  assert.equal(writes, 2, 'flush cancels the deferred write');
  c.setState(s => workspaceReducer(s, { type: 'PIN' }));
  await c.queue;
  assert.equal(writes, 3, 'task actions are not deferred');
});

test('disposing with a deferred draft still saves it without notifying the closed view', async () => {
  const { c, cache } = await controller();
  const events = []; c.notify = controller => events.push(controller.status);
  c.setState(s => draft(s, 'last words'), { deferPersist: true });
  events.length = 0;
  c.dispose();
  await c.queue;
  assert.equal(currentDraft((await cache.read('guest')).state).text, 'last words');
  assert.deepEqual(events, []);
});

test('a state fingerprint is computed once per change and identical updates do nothing', async () => {
  const { c, cache } = await controller();
  let writes = 0; const write = cache.write; cache.write = (...args) => { writes++; return write(...args); };
  c.setState(s => structuredClone(s));
  c.setState(s => ({ ...s, tasks: s.tasks.map(t => ({ ...t, extra: undefined })) }));
  await c.queue;
  assert.equal(writes, 0, 'deep-equal updates (including undefined keys) are ignored');
  const before = c.stateKey();
  c.setState(s => draft(s, 'changed'));
  assert.notEqual(c.stateKey(), before);
  assert.equal(c.generation, 1);
});
