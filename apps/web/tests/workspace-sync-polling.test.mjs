import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

// The hook's cache binds to the page IndexedDB when the module loads.
globalThis.indexedDB = window.indexedDB = new IDBFactory();
globalThis.localStorage = window.localStorage;
globalThis.sessionStorage = window.sessionStorage;
const { default: useWorkspaceSync, ACTIVE_SYNC_POLL_MS, IDLE_SYNC_POLL_MS, createSyncPoller, workspaceSyncPollInterval } = await import('../src/workspace/useWorkspaceSync.js');

afterEach(cleanup);

const idle = (extra = {}) => ({ client: {}, disposed: false, status: 'synced', persistPending: false, running: false, inFlight: null, state: { tasks: [{ id: 'a', runs: [{ status: 'succeeded' }] }] }, ...extra });
const task = (extra = {}) => ({ id: 'task', activeRunId: null, runs: [], ...extra });
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

test('cadence is 5s while anything is unsettled and 30s for a synced idle account', () => {
  assert.equal(ACTIVE_SYNC_POLL_MS, 5000);
  assert.equal(IDLE_SYNC_POLL_MS, 30000);
  assert.equal(workspaceSyncPollInterval(idle(), 'visible'), 30000);
  for (const status of ['local', 'saving', 'pending', 'syncing', 'error', undefined]) {
    assert.equal(workspaceSyncPollInterval(idle({ status }), 'visible'), 5000, String(status));
  }
  assert.equal(workspaceSyncPollInterval(idle({ persistPending: true }), 'visible'), 5000);
  assert.equal(workspaceSyncPollInterval(idle({ running: true }), 'visible'), 5000);
  for (const active of [task({ activeRunId: 'run' }), task({ runs: [{ status: 'running' }] }), task({ runs: [{ status: 'succeeded' }, { status: 'submitting' }] })]) {
    assert.equal(workspaceSyncPollInterval(idle({ state: { tasks: [task(), active] } }), 'visible'), 5000, JSON.stringify(active));
  }
  // Removed tasks and finished runs never keep the active cadence.
  assert.equal(workspaceSyncPollInterval(idle({ state: { tasks: [task({ deleted: true, activeRunId: 'run', runs: [{ status: 'running' }] }), task({ runs: [{ status: 'failed' }] })] } }), 'visible'), 30000);
  assert.equal(workspaceSyncPollInterval(idle({ state: null }), 'visible'), 30000);
});

test('guests, disposed controllers and hidden pages arm no background poll', () => {
  assert.equal(workspaceSyncPollInterval(idle({ client: null, status: 'local' }), 'visible'), null);
  assert.equal(workspaceSyncPollInterval(idle({ disposed: true }), 'visible'), null);
  assert.equal(workspaceSyncPollInterval(idle({ status: 'pending' }), 'hidden'), null);
  assert.equal(workspaceSyncPollInterval(null, 'visible'), null);
  // The page visibility is the default input.
  assert.equal(document.visibilityState, 'visible');
  assert.equal(workspaceSyncPollInterval(idle()), 30000);
});

function poller(controller, options = {}) {
  let now = 0, visibility = 'visible';
  const timers = new Map(), syncs = [];
  const instance = createSyncPoller({
    controller,
    sync: options.sync || (() => { syncs.push(now); }),
    interval: c => workspaceSyncPollInterval(c, visibility),
    now: () => now,
    setTimer: (fn, ms) => { const id = Symbol(ms); timers.set(id, { fn, at: now + ms }); return id; },
    clearTimer: id => timers.delete(id),
  });
  return {
    instance, syncs,
    pending: () => [...timers.values()].map(timer => timer.at - now),
    advance: ms => { now += ms; },
    fire: () => { const [[id, timer]] = [...timers]; now = timer.at; timers.delete(id); timer.fn(); },
    hide: () => { visibility = 'hidden'; },
    show: () => { visibility = 'visible'; },
  };
}

test('an idle poll shortens at once when work starts and never waits out the idle interval', () => {
  const controller = idle(), p = poller(controller);
  p.instance.update();
  assert.deepEqual(p.pending(), [30000]);
  p.advance(10000);
  controller.status = 'saving';
  p.instance.update();
  assert.deepEqual(p.pending(), [5000], 'the remaining 20 s are not waited out');
  // Repeated notifications at the same cadence keep the deadline instead of postponing it.
  p.advance(2000);
  controller.status = 'syncing'; p.instance.update();
  controller.persistPending = true; p.instance.update();
  assert.deepEqual(p.pending(), [3000]);
  // Settling restarts the idle cadence from now.
  Object.assign(controller, { status: 'synced', persistPending: false });
  p.instance.update();
  assert.deepEqual(p.pending(), [30000]);
  // An idle poll already due sooner than the active cadence keeps its deadline.
  p.advance(27000);
  controller.state = { tasks: [task({ activeRunId: 'run' })] };
  p.instance.update();
  assert.deepEqual(p.pending(), [3000]);
  p.fire();
  assert.deepEqual(p.syncs, [42000]);
  assert.deepEqual(p.pending(), [5000], 'a running execution keeps polling every 5 s');
  p.fire();
  assert.deepEqual(p.syncs, [42000, 47000]);
});

test('a due poll syncs, and a sync in flight re-evaluates the cadence as soon as it settles', async () => {
  const controller = idle(), flights = [];
  const p = poller(controller, { sync: () => { const flight = deferred(); flights.push(flight); controller.running = true; controller.inFlight = flight.promise.then(() => { controller.running = false; controller.inFlight = null; }); } });
  p.instance.update();
  p.fire();
  assert.equal(flights.length, 1);
  assert.deepEqual(p.pending(), [5000], 'the poll itself is active while in flight');
  p.instance.update();
  p.advance(1000);
  flights[0].resolve();
  await controller.inFlight;
  await Promise.resolve();
  assert.deepEqual(p.pending(), [30000], 'settling backs off without another notification');
});

test('hidden pages pause, a stale timer does not sync, and an explicit wake re-arms', () => {
  const controller = idle({ status: 'pending' }), p = poller(controller);
  p.instance.update();
  assert.deepEqual(p.pending(), [5000]);
  p.hide();
  p.fire();
  assert.deepEqual(p.syncs, [], 'a timer that outlived the visible page does not sync');
  assert.deepEqual(p.pending(), []);
  p.instance.update(); p.instance.restart();
  assert.deepEqual(p.pending(), []);
  p.show();
  p.advance(60000);
  p.instance.restart();
  assert.deepEqual(p.pending(), [5000]);
  // restart re-arms from the wake, not from the old deadline.
  p.advance(4000);
  p.instance.restart();
  assert.deepEqual(p.pending(), [5000]);
  const guest = poller(idle({ client: null, status: 'local' }));
  guest.instance.update(); guest.instance.restart();
  assert.deepEqual(guest.pending(), []);
});

test('stop clears the timer and ignores later updates and settling syncs', async () => {
  const flight = deferred();
  const controller = idle({ running: true, inFlight: flight.promise }), p = poller(controller);
  p.instance.update();
  assert.deepEqual(p.pending(), [5000]);
  p.instance.stop();
  assert.deepEqual(p.pending(), []);
  Object.assign(controller, { running: false, status: 'pending' });
  flight.resolve();
  await flight.promise; await Promise.resolve();
  p.instance.update(); p.instance.restart();
  assert.deepEqual(p.pending(), []);
});

// The real hook, with pass-through timers so only the poll's 5 s/30 s timers
// are observed. The account endpoint is a local fixture.
function observePolls(t) {
  const live = new Map(), original = globalThis.setTimeout, clear = globalThis.clearTimeout;
  t.mock.method(globalThis, 'setTimeout', function (fn, ms, ...args) {
    const id = original.call(globalThis, (...values) => { live.delete(id); fn(...values); }, ms, ...args);
    if (ms === ACTIVE_SYNC_POLL_MS || ms === IDLE_SYNC_POLL_MS) live.set(id, ms);
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', function (id) { live.delete(id); return clear.call(globalThis, id); });
  return () => [...live.values()];
}
function accountServer(t, owner) {
  let remote = cleanWorkspace(workspaceReducer(newWorkspace('saved-draft'), { type: 'EDIT_DRAFT', patch: { text: 'ACCOUNT DRAFT' } })), revision = 1;
  const reads = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    assert.equal(options.headers['X-Workspace-Account'], owner);
    if (new URL(url).pathname.includes('/history')) return Response.json({ jobs: [], nextCursor: null, hasMore: false, nextOffset: null });
    if (options.method === 'PUT') { const data = JSON.parse(options.body); remote = data.state; return Response.json({ revision: ++revision }); }
    reads.push(String(url));
    const asked = new URL(url).searchParams.get('revision');
    return Response.json(asked !== null && Number(asked) === revision ? { unchanged: true, revision } : { state: remote, revision });
  });
  return reads;
}
function setVisibility(value) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  document.dispatchEvent(new window.Event('visibilitychange'));
}

test('the hook backs off to 30 s when synced, returns to 5 s on an edit at once, and clears on unmount', async t => {
  const polls = observePolls(t);
  accountServer(t, 'poll-owner');
  const hook = renderHook(() => useWorkspaceSync('poll-owner', 'https://poll-a.example.test'));
  try {
    await waitFor(() => assert.equal(hook.result.current.status, 'synced', hook.result.current.error), { timeout: 3000 });
    await waitFor(() => assert.deepEqual(polls(), [IDLE_SYNC_POLL_MS]), { timeout: 2000 });
    act(() => hook.result.current.setState(s => workspaceReducer(s, { type: 'EDIT_DRAFT', patch: { text: 'NEW WORK' } }), { deferPersist: true }));
    assert.deepEqual(polls(), [ACTIVE_SYNC_POLL_MS], 'an edit re-arms the active cadence immediately');
    await waitFor(() => assert.equal(hook.result.current.status, 'synced'), { timeout: 4000 });
    await waitFor(() => assert.deepEqual(polls(), [IDLE_SYNC_POLL_MS]), { timeout: 2000 });
  } finally { hook.unmount(); }
  assert.deepEqual(polls(), [], 'no poll timer survives unmount');
});

test('hidden pages arm no poll; visibility, focus, online and broadcasts sync at once', async t => {
  const polls = observePolls(t);
  const reads = accountServer(t, 'wake-owner');
  const hook = renderHook(() => useWorkspaceSync('wake-owner', 'https://poll-b.example.test'));
  try {
    await waitFor(() => assert.equal(hook.result.current.status, 'synced', hook.result.current.error), { timeout: 3000 });
    await waitFor(() => assert.deepEqual(polls(), [IDLE_SYNC_POLL_MS]), { timeout: 2000 });
    await act(async () => { setVisibility('hidden'); await Promise.resolve(); });
    assert.deepEqual(polls(), [], 'a hidden page keeps no background poll');
    // Each wake reads the account well before any poll could have fired.
    const wakes = [
      () => setVisibility('visible'),
      () => window.dispatchEvent(new window.Event('focus')),
      () => window.dispatchEvent(new window.Event('online')),
      () => window.dispatchEvent(new window.StorageEvent('storage', { key: 'tuyan-workspace-update', newValue: JSON.stringify({ key: 'workspace-v1:https://poll-b.example.test:wake-owner', cacheRevision: 1e9 }) })),
    ];
    for (const wake of wakes) {
      const before = reads.length;
      await act(async () => { wake(); });
      await waitFor(() => assert.ok(reads.length > before), { timeout: 1500 });
      await waitFor(() => assert.equal(polls().length, 1), { timeout: 1500 });
    }
    await waitFor(() => assert.deepEqual(polls(), [IDLE_SYNC_POLL_MS]), { timeout: 2000 });
  } finally {
    hook.unmount();
    delete document.visibilityState;
  }
  assert.deepEqual(polls(), []);
});

test('a guest workspace never arms the account poll', async t => {
  const polls = observePolls(t);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw new Error('guests have no account endpoint'); });
  const hook = renderHook(() => useWorkspaceSync(null, 'https://poll-guest.example.test'));
  try {
    await waitFor(() => assert.ok(hook.result.current.state));
    await act(async () => { await hook.result.current.flush(); });
    act(() => hook.result.current.setState(s => workspaceReducer(s, { type: 'EDIT_DRAFT', patch: { text: 'LOCAL ONLY' } })));
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    assert.deepEqual(polls(), []);
    assert.equal(requests, 0);
  } finally { hook.unmount(); }
});
