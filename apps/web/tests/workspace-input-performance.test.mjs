import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import { useTaskRows } from '../src/workspace/TaskSidebar.jsx';
import TaskComposer, { DRAFT_COMMIT_DELAY_MS } from '../src/workspace/TaskComposer.jsx';
import useWorkspaceAssetUrls from '../src/workspace/useWorkspaceAssetUrls.js';
import { createWorkspaceAssetStore } from '../src/workspace/workspaceAssets.js';
import { newTask, newWorkspace, workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';

window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
afterEach(cleanup);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const reduce = (state, ...actions) => actions.reduce(workspaceReducer, state);
const textEdits = actions => actions.filter(a => a.type === 'EDIT_DRAFT' && 'text' in a.patch);

// Like WorkspaceHost: the store updates synchronously, so readers after a
// commit (submit, optimization) see the committed text.
function Host({ initial, log, onSubmit = () => {}, expose, unstable = false }) {
  const store = useRef(initial), [, render] = useState(0);
  const stable = useRef(action => { log.push(action); store.current = workspaceReducer(store.current, action); render(n => n + 1); }).current;
  const dispatch = unstable ? action => stable(action) : stable;
  expose?.(store, dispatch);
  const view = React.createElement(TaskWorkspace, { state: store.current, dispatch, onFiles() {}, onSubmit: () => onSubmit(store.current) });
  // An unstable host also re-renders while the user types (sync status, progress).
  return unstable ? React.createElement('div', { onInput: () => render(n => n + 1) }, view) : view;
}
const textarea = () => screen.getByRole('textbox', { name: /绘图要求|修改要求/ });

test('typing stays local and reaches the workspace once after a short pause', async () => {
  const log = [], user = userEvent.setup();
  render(React.createElement(Host, { initial: newWorkspace('a'), log }));
  await user.type(textarea(), '科研流程图');
  assert.equal(textarea().value, '科研流程图');
  assert.equal(textEdits(log).length, 0, 'no workspace update per keystroke');
  assert.equal(screen.getByRole('button', { name: '生成图像' }).disabled, false, 'admission reads the text on screen');
  await act(() => wait(DRAFT_COMMIT_DELAY_MS + 80));
  assert.deepEqual(textEdits(log), [{ type: 'EDIT_DRAFT', taskId: 'a', path: 'png', draftTargetId: null, patch: { text: '科研流程图' } }]);
});

test('a host that passes a new dispatch on every render still gets one commit per pause', async () => {
  const log = [], user = userEvent.setup();
  render(React.createElement(Host, { initial: newWorkspace('a'), log, unstable: true }));
  await user.type(textarea(), '每次渲染新回调');
  assert.equal(textEdits(log).length, 0);
  await act(() => wait(DRAFT_COMMIT_DELAY_MS + 80));
  assert.deepEqual(textEdits(log).map(a => a.patch.text), ['每次渲染新回调']);
});

test('blur and Ctrl+Enter commit at once, so submission sees the latest text', async () => {
  const log = [], submitted = [], user = userEvent.setup();
  render(React.createElement(Host, { initial: newWorkspace('a'), log, onSubmit: state => submitted.push(currentDraft(state).text) }));
  await user.type(textarea(), '第一句');
  fireEvent.blur(textarea());
  assert.equal(textEdits(log).length, 1);
  await user.click(textarea());
  await user.type(textarea(), '，第二句');
  await user.keyboard('{Control>}{Enter}{/Control}');
  assert.deepEqual(submitted, ['第一句，第二句']);
  assert.equal(textEdits(log).length, 2);
});

test('external draft changes replace idle text but never discard typing in progress', async () => {
  const log = [], user = userEvent.setup(); let dispatch;
  render(React.createElement(Host, { initial: reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '已提交要求' } }, { type: 'BEGIN', runId: 'r' }), log, expose: (_s, d) => { dispatch = d; } }));
  await user.clear(textarea());
  await user.type(textarea(), '下一轮要求');
  // Server acceptance clears the submitted draft while the next one is being typed.
  act(() => dispatch({ type: 'ACCEPT', taskId: 'a', runId: 'r' }));
  assert.equal(textarea().value, '下一轮要求');
  await act(() => wait(DRAFT_COMMIT_DELAY_MS + 80));
  assert.equal(textEdits(log).at(-1).patch.text, '下一轮要求', 'the typed draft is committed after the clear');
  assert.equal(textarea().value, '下一轮要求');
  fireEvent.blur(textarea());
  // Another tab (or optimization) replaces an idle draft.
  act(() => dispatch({ type: 'EDIT_DRAFT', taskId: 'a', patch: { text: '来自另一标签页' } }));
  assert.equal(textarea().value, '来自另一标签页');
});

test('switching task before the pause commits the typing to its own task', async () => {
  const log = [], user = userEvent.setup(); let store, dispatch;
  const initial = newWorkspace('a'); initial.tasks.push(newTask('b'));
  render(React.createElement(Host, { initial, log, expose: (s, d) => { store = s; dispatch = d; } }));
  await user.type(textarea(), '只属于任务 A');
  act(() => dispatch({ type: 'SELECT_TASK', id: 'b' }));
  const draftOf = id => store.current.tasks.find(t => t.id === id).branches.png.draft.text;
  assert.equal(draftOf('a'), '只属于任务 A');
  assert.equal(draftOf('b'), '');
  assert.equal(textarea().value, '');
});

test('a result that arrives mid-typing carries the typing into the followed version', async () => {
  const log = [], user = userEvent.setup(); let store, dispatch;
  const initial = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '首轮' } }, { type: 'BEGIN', runId: 'r' }, { type: 'ACCEPT', runId: 'r' });
  render(React.createElement(Host, { initial, log, expose: (s, d) => { store = s; dispatch = d; } }));
  await user.type(textarea(), '把标题加粗');
  act(() => dispatch({ type: 'RESULT', taskId: 'a', runId: 'r', candidateId: 'c', label: 'A', version: { id: 'v1', format: 'png', url: PNG } }));
  const branch = store.current.tasks[0].branches.png;
  assert.equal(branch.versionId, 'v1');
  assert.equal(branch.refinements.v1.text, '把标题加粗');
  assert.equal(textarea().value, '把标题加粗');
});

test('sidebar rows keep their identity while a draft is edited, and change with titles', () => {
  let state = reduce(newWorkspace('a'), { type: 'RENAME', title: '草稿任务' });
  const { result, rerender } = renderHook(({ tasks }) => useTaskRows(tasks), { initialProps: { tasks: state.tasks } });
  const first = result.current;
  assert.deepEqual(first.drafts.map(r => r.title), ['草稿任务']);
  state = reduce(state, { type: 'EDIT_DRAFT', patch: { text: '继续输入' } });
  rerender({ tasks: state.tasks });
  assert.equal(result.current.drafts, first.drafts, 'unchanged rows keep the same array');
  assert.equal(result.current.recent, first.recent);
  state = reduce(state, { type: 'RENAME', title: '新名称' });
  rerender({ tasks: state.tasks });
  assert.notEqual(result.current.drafts, first.drafts);
  assert.equal(result.current.drafts[0].title, '新名称');
});

test('stored result references render as object URLs and are revoked when unused', async t => {
  const indexed = new IDBFactory(), writer = createWorkspaceAssetStore(indexed), reader = createWorkspaceAssetStore(indexed);
  const ref = await writer.put(PNG);
  const created = [], revoked = [];
  t.mock.method(URL, 'createObjectURL', blob => { const url = `blob:fixture/${created.length}`; created.push(blob); return url; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  const withVersion = url => reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: 'x' } }, { type: 'BEGIN', runId: 'r' }, { type: 'ACCEPT', runId: 'r' }, { type: 'RESULT', runId: 'r', candidateId: 'c', label: 'A', version: { id: 'v', format: 'png', url } });
  const state = withVersion(ref), version = s => s.tasks[0].branches.png.groups[0].candidates[0].versions[0];
  const { result, rerender, unmount } = renderHook(({ s }) => useWorkspaceAssetUrls(s, reader), { initialProps: { s: state } });
  assert.equal(version(result.current).url, '', 'nothing to show until the bytes load');
  await waitFor(() => assert.equal(version(result.current).url, 'blob:fixture/0'));
  assert.equal(version(result.current).assetRef, ref);
  assert.equal(created[0].type, 'image/png');
  assert.equal(version(state).url, ref, 'the stored state is not modified');
  const legacy = withVersion(PNG);
  rerender({ s: legacy });
  assert.equal(version(result.current).url, PNG, 'legacy inline data still renders directly');
  await waitFor(() => assert.deepEqual(revoked, ['blob:fixture/0']));
  rerender({ s: withVersion('tuyan-asset:' + '0'.repeat(64)) });
  await waitFor(() => assert.match(version(result.current).loadError, /本机副本不可用/));
  rerender({ s: state });
  await waitFor(() => assert.match(version(result.current).url, /^blob:fixture\//));
  unmount();
  assert.equal(revoked.length, 2, 'unmount releases the remaining URL');
});

test('tapping optimize on mobile within 200ms commits pending draft before invoking onOptimize', async () => {
  const log = [], user = userEvent.setup();
  let store, snapshotDuringOptimize = null;
  function MobileOptimizeHost() {
    const [state, setState] = React.useState(() => newWorkspace('a'));
    const ref = React.useRef(state); ref.current = state; store = ref;
    const dispatch = React.useCallback(action => {
      log.push(action.type);
      const next = reduce(ref.current, action);
      ref.current = next;
      setState(next);
    }, []);
    return React.createElement(TaskComposer, {
      state, dispatch, mobile: true,
      onSubmit() {}, onFiles() {},
      onOptimize() { snapshotDuringOptimize = ref.current.tasks[0].branches.png.draft.text; },
    });
  }
  render(React.createElement(MobileOptimizeHost));
  await user.type(textarea(), '刚输入的科研图需求');
  assert.equal(log.length, 0, 'still inside debounce window before optimize');
  const button = screen.getByRole('button', { name: '优化输入' });
  fireEvent.pointerDown(button);
  fireEvent.click(button);
  assert.equal(snapshotDuringOptimize, '刚输入的科研图需求');
  assert.equal(store.current.tasks[0].branches.png.draft.text, '刚输入的科研图需求');
});

test('unmounting host commits pending composer edits before parent useEffect disposes controller', async () => {
  const user = userEvent.setup();
  let disposed = false, committedBeforeDispose = null;
  function DisposingHost() {
    const [state, setState] = React.useState(() => newWorkspace('a'));
    const ref = React.useRef(state); ref.current = state;
    React.useEffect(() => () => { disposed = true; }, []);
    const dispatch = React.useCallback(action => {
      if (disposed) return;
      const next = reduce(ref.current, action);
      ref.current = next;
      committedBeforeDispose = next.tasks[0].branches.png.draft.text;
    }, []);
    return React.createElement(TaskComposer, { state, dispatch, onSubmit() {}, onFiles() {} });
  }
  const view = render(React.createElement(DisposingHost));
  await user.type(textarea(), '卸载前未落盘的字');
  assert.equal(committedBeforeDispose, null);
  view.unmount();
  assert.equal(disposed, true);
  assert.equal(committedBeforeDispose, '卸载前未落盘的字');
});
