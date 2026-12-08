import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ErrorBoundary from '../src/components/ErrorBoundary.jsx';
import WorkspacePages from '../src/workspace/WorkspacePages.jsx';
import { CHUNK_RELOAD_KEY, CHUNK_RELOAD_WINDOW_MS, importWithRetry, installPreloadRecovery, isChunkLoadError, lazyWithRetry, registerBeforeReload, reloadOnce } from '../src/lib/chunkRecovery.js';

afterEach(cleanup);
const memoryStorage = () => { const data = new Map(); return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), data }; };
const chunkError = () => new TypeError('Failed to fetch dynamically imported module: https://tuyansci.cn/assets/WorkspaceRoot-abc123.js');
const quiet = t => t.mock.method(console, 'error', () => {});
function Thrower({ error }) { throw error; }

test('chunk load failures are told apart from ordinary errors', () => {
  for (const message of ['Failed to fetch dynamically imported module: /assets/a.js', 'error loading dynamically imported module', 'Importing a module script failed.', 'Unable to preload CSS for /assets/a.css'])
    assert.equal(isChunkLoadError(new Error(message)), true, message);
  assert.equal(isChunkLoadError(Object.assign(new Error('x'), { name: 'ChunkLoadError' })), true);
  assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'registry')")), false);
  assert.equal(isChunkLoadError(null), false);
});

test('a stale chunk reloads the page once per window, never in a loop', async () => {
  const storage = memoryStorage(); let reloads = 0;
  const reload = () => { reloads++; };
  assert.equal(reloadOnce({ storage, now: 1000, reload }), true);
  await waitFor(() => assert.equal(reloads, 1));
  assert.equal(storage.data.get(CHUNK_RELOAD_KEY), '1000');
  assert.equal(reloadOnce({ storage, now: 1000 + CHUNK_RELOAD_WINDOW_MS - 1, reload }), false);
  assert.equal(reloadOnce({ storage, now: 1000 + CHUNK_RELOAD_WINDOW_MS + 1, reload }), true);
  await waitFor(() => assert.equal(reloads, 2));
  assert.equal(reloadOnce({ storage: null, reload }), false, 'without session storage there is no loop guard, so no automatic reload');
  const throwing = { getItem() { throw Error('denied'); }, setItem() {} };
  assert.equal(reloadOnce({ storage: throwing, reload }), false);
  assert.equal(reloads, 2);
});

test('vite:preloadError is cancelled and reloads once; a repeat reaches the error boundary', async () => {
  const storage = memoryStorage(), target = new window.EventTarget(); let reloads = 0;
  const remove = installPreloadRecovery(target, { storage, reload: () => { reloads++; } });
  const first = new window.Event('vite:preloadError', { cancelable: true });
  target.dispatchEvent(first);
  assert.equal(first.defaultPrevented, true);
  await waitFor(() => assert.equal(reloads, 1));
  const second = new window.Event('vite:preloadError', { cancelable: true });
  target.dispatchEvent(second);
  assert.equal(second.defaultPrevented, false, 'the error propagates instead of reloading again');
  remove();
  const third = new window.Event('vite:preloadError', { cancelable: true });
  target.dispatchEvent(third);
  assert.equal(third.defaultPrevented, false);
  assert.equal(reloads, 1);
});

test('local drafts are saved before the page reloads', async () => {
  const order = [];
  const unregister = registerBeforeReload(async () => { await new Promise(r => setTimeout(r, 10)); order.push('flush'); });
  try {
    assert.equal(reloadOnce({ storage: memoryStorage(), reload: () => order.push('reload') }), true);
    await waitFor(() => assert.deepEqual(order, ['flush', 'reload']));
  } finally { unregister(); }
});

test('lazy imports retry a transient chunk failure once and never retry other errors', async () => {
  let calls = 0;
  assert.equal(await importWithRetry(async () => { if (++calls === 1) throw chunkError(); return 'module'; }, { delayMs: 0 }), 'module');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(importWithRetry(async () => { calls++; throw chunkError(); }, { delayMs: 0 }), /dynamically imported module/);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(importWithRetry(async () => { calls++; throw TypeError('boom'); }, { delayMs: 0 }), /boom/);
  assert.equal(calls, 1);
});

test('a failed chunk shows a refresh prompt with an accessible reload action', async t => {
  quiet(t);
  let reloads = 0;
  const Page = lazyWithRetry(async () => { throw chunkError(); }, { delayMs: 0 });
  render(React.createElement(ErrorBoundary, { reload: () => { reloads++; } }, React.createElement(Suspense, { fallback: 'loading' }, React.createElement(Page))));
  const alert = await screen.findByRole('alert');
  assert.match(alert.textContent, /页面已更新/);
  assert.match(alert.textContent, /刷新/);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await waitFor(() => assert.equal(reloads, 1));
  assert.equal(screen.getByRole('button', { name: '正在重新加载…' }).disabled, true);
});

test('a render error offers reload, and a page boundary can return without reloading', async t => {
  quiet(t);
  let resets = 0;
  const view = render(React.createElement(ErrorBoundary, { resetKey: 'a', onReset: () => { resets++; } }, React.createElement(Thrower, { error: TypeError('render failed') })));
  assert.match(screen.getByRole('alert').textContent, /页面出现问题/);
  assert.ok(screen.getByRole('button', { name: '重新加载' }));
  fireEvent.click(screen.getByRole('button', { name: '返回任务' }));
  assert.equal(resets, 1);
  view.rerender(React.createElement(ErrorBoundary, { resetKey: 'b' }, React.createElement('p', null, '已恢复')));
  assert.ok(screen.getByText('已恢复'));
  assert.equal(screen.queryByRole('alert'), null);
});

test('a crashing workspace page stays inside the page area and returns to the task', async t => {
  quiet(t);
  let closed = 0;
  // The guide page reads the model catalog; an undefined catalog throws while rendering.
  render(React.createElement(WorkspacePages, { page: '使用教程', models: undefined, account: {}, onClose: () => { closed++; }, onNavigate() {} }));
  const alert = screen.getByRole('alert');
  assert.match(alert.textContent, /页面出现问题/);
  assert.ok(alert.classList.contains('is-inline'));
  fireEvent.click(screen.getByRole('button', { name: '返回任务' }));
  assert.equal(closed, 1);
});

test('the entry mounts recovery before the workspace and keeps the workspace root route', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /installPreloadRecovery\(window\)/);
  assert.match(main, /lazyWithRetry\(\(\) => import\('\.\/workspace\/WorkspaceRoot\.jsx'\)\)/);
  assert.match(main, /<ErrorBoundary>[\s\S]*<Suspense fallback=\{<RouteLoading[\s\S]*<WorkspaceRoot \/>/);
  assert.doesNotMatch(main, /\blazy\(\(\) =>/, 'every entry chunk uses the retrying loader');
});
