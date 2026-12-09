import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ResultWorkspace from '../src/workspace/ResultWorkspace.jsx';
import FigureViewport from '../src/workspace/FigureViewport.jsx';
import useWorkspaceAssetUrls, { assetRefsKey } from '../src/workspace/useWorkspaceAssetUrls.js';
import useImageAvailability, { IMAGE_STATUS_DEDUPE_MS, removedImagesKey } from '../src/workspace/useImageAvailability.js';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
const nativeFetch = globalThis.fetch;
afterEach(() => { cleanup(); globalThis.fetch = nativeFetch; });
const reduce = (state, ...actions) => actions.reduce(workspaceReducer, state);
const ref = letter => `tuyan-asset:${letter.repeat(64)}`;
const label = letter => `PNG · 第 1 次生成 · 候选 ${letter} · v1`;
// One accepted run with one PNG version per candidate URL.
function withCandidates(urls) {
  let state = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '科研流程图' } }, { type: 'BEGIN', runId: 'r' }, { type: 'ACCEPT', runId: 'r' });
  urls.forEach((url, index) => {
    const letter = String.fromCharCode(65 + index);
    state = reduce(state, { type: 'RESULT', runId: 'r', candidateId: `c${letter}`, label: letter, version: { id: `v${letter}`, format: 'png', url } });
  });
  return state;
}
const versionOf = (state, index) => state.tasks[0].branches.png.groups[0].candidates[index].versions[0];

test('a stored result still being read shows a loading state instead of an empty image that fails', () => {
  const version = { id: 'pending', format: 'png', url: '', candidateLabel: 'A', groupNumber: 1, number: 1, origin: '生成', review: '未复审' };
  const { rerender } = render(React.createElement(FigureViewport, { version }));
  assert.match(screen.getByRole('status').textContent, /正在载入预览/);
  assert.equal(document.querySelector('img'), null, 'no <img src=""> that would fire onError');
  assert.equal(screen.queryByRole('alert'), null);
  rerender(React.createElement(FigureViewport, { version: { ...version, url: '/fixture.png' } }));
  assert.ok(screen.getByAltText(label('A')));
  assert.equal(screen.queryByRole('alert'), null, 'the resolved URL is shown, not a stale failure');
});

test('comparison previews wait for stored bytes and reset per version', async () => {
  const user = userEvent.setup();
  const loaded = withCandidates(['/a.png', '/b.png']);
  const view = (state, id) => reduce(state, { type: 'VIEW', versionId: id });
  const props = { dispatch() {} };
  const { rerender } = render(React.createElement(ResultWorkspace, { ...props, state: view(loaded, 'vA') }));
  await user.click(screen.getByRole('button', { name: '比较' }));
  const dialog = screen.getByRole('dialog', { name: '版本比较' });
  assert.ok(within(dialog).getByRole('button', { name: '版本比较说明' }), 'the hint is an info tip, not a permanent paragraph');
  // The left preview fails, then the selection moves to another version.
  fireEvent.error(within(dialog).getByAltText(label('A')));
  assert.ok(within(dialog).getByRole('alert'));
  rerender(React.createElement(ResultWorkspace, { ...props, state: view(loaded, 'vB') }));
  const figures = within(screen.getByRole('dialog', { name: '版本比较' })).getAllByRole('figure');
  assert.ok(within(figures[0]).getByAltText(label('B')), 'the new current version gets a fresh preview');
  assert.equal(within(figures[0]).queryByRole('alert'), null);
  assert.ok(within(figures[1]).getByAltText(label('A')), 'the other side shows its own fresh preview');
  // A version whose stored bytes are still loading never mounts an empty <img>.
  const pending = view(withCandidates(['/a.png', '/b.png']), 'vA');
  pending.tasks[0].branches.png.groups[0].candidates[1].versions[0].url = '';
  rerender(React.createElement(ResultWorkspace, { ...props, state: pending }));
  const loading = within(screen.getByRole('dialog', { name: '版本比较' })).getAllByRole('figure')[1];
  assert.match(within(loading).getByRole('status').textContent, /正在载入预览/);
  assert.equal(loading.querySelector('img'), null);
});

test('stored images resolved in one round re-render once, and typing does not reload them', async t => {
  t.mock.method(URL, 'createObjectURL', blob => `blob:fixture/${blob.size}`);
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const calls = [];
  // Separate timers: every read settles in its own task, like IndexedDB.
  const assets = { blob: ref => { calls.push(ref); return new Promise(resolve => setTimeout(() => resolve(new Blob(['x'.repeat(calls.length)])), calls.length * 8)); } };
  let state = withCandidates([ref('a'), ref('b'), ref('c')]), renders = 0;
  const { result, rerender } = renderHook(({ s }) => { renders++; return useWorkspaceAssetUrls(s, assets); }, { initialProps: { s: state } });
  assert.equal(renders, 1);
  assert.equal(versionOf(result.current, 0).url, '');
  // A draft edit while the round is in flight changes the state, not the references.
  const edited = reduce(state, { type: 'EDIT_DRAFT', patch: { text: '科研流程图，标题加粗' } });
  assert.equal(assetRefsKey(edited), assetRefsKey(state));
  rerender({ s: edited });
  await waitFor(() => assert.ok([0, 1, 2].every(index => versionOf(result.current, index).url.startsWith('blob:fixture/'))));
  assert.equal(renders, 3, 'initial render, the draft edit, and one render for the whole round');
  assert.equal(calls.length, 3, 'each reference is read once');
  state = reduce(edited, { type: 'EDIT_DRAFT', patch: { text: '再改一处' } });
  rerender({ s: state });
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(calls.length, 3, 'typing never restarts loading');
  assert.equal(renders, 4);
  assert.equal(versionOf(result.current, 2).assetRef, ref('c'));
});

test('image status polls ignore a focus and visibility burst and keep an unchanged answer', async () => {
  const removed = [{ id: 'img-1', status: 'removed', reason: 'deleted', sources: [{ jobId: 'job', resultIndex: 0 }] }];
  let answer = removed, fetches = 0, clock = 0;
  globalThis.fetch = async () => { fetches++; return Response.json({ images: [...answer.map(image => ({ ...image })), { id: 'kept', status: 'active' }] }); };
  const state = withCandidates(['/a.png']);
  let renders = 0;
  const { result } = renderHook(() => { renders++; return useImageAvailability(state, 'user-1', 'https://api.example.test', { now: () => clock }); });
  await waitFor(() => assert.equal(fetches, 1));
  await act(async () => {});
  const settled = renders, first = result.current;
  clock = 1000;
  await act(async () => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  await act(async () => {});
  clock = 1000 + IMAGE_STATUS_DEDUPE_MS - 1;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(fetches, 2, 'focus and visibilitychange together request once');
  assert.equal(renders, settled, 'the same removed set does not re-render the workspace');
  assert.equal(result.current, first);
  clock = 2000; answer = [...removed, { id: 'img-2', status: 'removed', reason: 'expired' }];
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => assert.equal(fetches, 3));
  await waitFor(() => assert.ok(renders > settled, 'a changed removal set re-renders'));
  assert.notEqual(removedImagesKey(removed), removedImagesKey(answer));
  assert.equal(removedImagesKey([{ id: 'x', status: 'active' }]), '[]');
});
