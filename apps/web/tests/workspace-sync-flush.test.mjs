import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { createWorkspaceCache, PERSIST_DEBOUNCE_MS } from '../src/workspace/workspaceSync.js';
import { workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';
import { reloadOnce } from '../src/lib/chunkRecovery.js';

// The hook's cache binds to the page IndexedDB when the module loads.
globalThis.indexedDB = window.indexedDB = new IDBFactory();
Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
const { default: useWorkspaceSync } = await import('../src/workspace/useWorkspaceSync.js');

const BASE = 'http://sync-flush.fixture', KEY = `workspace-v1:${BASE}:guest`;
const cache = createWorkspaceCache(globalThis.indexedDB);
const saved = async () => { const row = await cache.read(KEY); return row ? currentDraft(row.state).text : null; };
// Well inside the debounce window: a pass proves the flush, not the timer.
const FAST = { timeout: PERSIST_DEBOUNCE_MS / 3, interval: 10 };
const typed = text => s => workspaceReducer(s, { type: 'EDIT_DRAFT', patch: { text } });
afterEach(cleanup);

async function mount() {
  const hook = renderHook(() => useWorkspaceSync(null, BASE));
  await waitFor(() => assert.ok(hook.result.current.state));
  await act(() => hook.result.current.flush());
  return hook;
}

test('a deferred draft is written when the page is hidden or unloaded', async t => {
  const { result } = await mount();
  act(() => result.current.setState(typed('页面隐藏前的草稿'), { deferPersist: true }));
  await act(() => new Promise(r => setTimeout(r, 30)));
  assert.notEqual(await saved(), '页面隐藏前的草稿', 'still deferred');
  // An own property shadows jsdom's prototype getter; deleting it restores 'visible'.
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  t.after(() => { delete document.visibilityState; });
  act(() => document.dispatchEvent(new window.Event('visibilitychange')));
  await waitFor(async () => assert.equal(await saved(), '页面隐藏前的草稿'), FAST);
  delete document.visibilityState;
  act(() => result.current.setState(typed('卸载前的草稿'), { deferPersist: true }));
  act(() => window.dispatchEvent(new window.Event('pagehide')));
  await waitFor(async () => assert.equal(await saved(), '卸载前的草稿'), FAST);
});

test('a recovery reload saves the deferred draft first', async () => {
  const { result } = await mount();
  act(() => result.current.setState(typed('刷新前的草稿'), { deferPersist: true }));
  const storage = { data: new Map(), getItem(k) { return this.data.get(k) ?? null; }, setItem(k, v) { this.data.set(k, v); } };
  let textAtReload = null;
  assert.equal(reloadOnce({ storage, reload: () => { textAtReload = 'pending'; void saved().then(text => { textAtReload = text; }); } }), true);
  await waitFor(() => assert.equal(textAtReload, '刷新前的草稿'));
});

test('unmounting with a deferred draft still saves it', async () => {
  const { result, unmount } = await mount();
  act(() => result.current.setState(typed('切换账号前的草稿'), { deferPersist: true }));
  unmount();
  await waitFor(async () => assert.equal(await saved(), '切换账号前的草稿'), FAST);
});
