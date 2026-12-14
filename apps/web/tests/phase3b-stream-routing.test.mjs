// Phase 3B: SSE job stream with polling fallback, smart-v2 vector routing and
// the local-only fields that must not disturb account sync.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, render, waitFor, act } from '@testing-library/react';
import useWorkspaceExecution from '../src/workspace/useWorkspaceExecution.js';
import { newTask, newWorkspace, workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';
import { buildWorkspaceRequest, publicationOptions, workspaceVectorRoute } from '../src/workspace/workspaceExecution.js';
import { LOCAL_ONLY_FIELDS, equal } from '../src/workspace/workspaceSync.js';
import { vectorResultFields, resultSource, sourceFilename } from '../src/workspace/workspaceVector.js';

afterEach(cleanup);
const BASE = 'https://example.test';
const SVG_URL = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>').toString('base64');
const doneJob = { id: 'job', status: 'completed', output_format: 'svg', result_images: [{ filename: 'a.svg', url: SVG_URL, mime_type: 'image/svg+xml', candidate_id: 0, vectorEngineUsed: 'graphviz', sourceCode: { language: 'dot', content: 'digraph { a -> b }', filename: 'figure.dot' } }] };

function running(path = 'svg') {
  let state = newWorkspace('task');
  for (const action of [{ type: 'SET_PATH', path }, { type: 'EDIT_DRAFT', patch: { text: 'Test figure' } },
    { type: 'BEGIN', runId: 'run', at: Date.now() - 5000, execution: { jobId: 'job' } }, { type: 'ACCEPT', runId: 'run' }]) state = workspaceReducer(state, action);
  return state;
}
function sse() {
  let controller;
  const encoder = new TextEncoder(), body = new ReadableStream({ start(c) { controller = c; } });
  return {
    response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    send(event, data) { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)); },
    fail() { try { controller.error(Error('connection reset')); } catch {} },
  };
}
/** Mounts the execution hook against a fetch mock; `stream` decides the SSE response. */
function mount(t, { stream, job = doneJob, onGetJob } = {}) {
  const stateRef = { current: running() }, calls = [], streams = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (String(url).endsWith('/api/jobs/job/stream')) {
      const entry = { url: String(url), options, ...stream() };
      options.signal?.addEventListener('abort', () => entry.fail?.());
      streams.push(entry);
      return entry.response;
    }
    if (!options.body) return Response.json({ executionEnabled: true });
    const action = JSON.parse(options.body).action;
    calls.push(action);
    if (action === 'getJob' && onGetJob) return onGetJob(calls.length);
    return Response.json({ job });
  });
  let execution;
  function Harness() {
    execution = useWorkspaceExecution({ stateRef, dispatch: action => { stateRef.current = workspaceReducer(stateRef.current, action); }, sync: { setState() {} }, userId: 'owner', base: BASE });
    return null;
  }
  const view = render(React.createElement(Harness));
  return { stateRef, calls, streams, view, Harness, get execution() { return execution; } };
}
const versionsOf = state => state.tasks[0].branches.svg.groups.flatMap(g => g.candidates.flatMap(c => c.versions));

test('the selected run streams job events instead of polling, reconciles terminal status via getJob, and keeps engine/source/candidate', async t => {
  const h = mount(t, { stream: sse });
  await waitFor(() => assert.equal(h.streams.length, 1));
  const [stream] = h.streams;
  assert.equal(stream.options.headers.Accept, 'text/event-stream');
  assert.equal(stream.options.headers['X-Workspace-Account'], 'owner');
  await act(async () => { stream.send('snapshot', { id: 'job', status: 'running', stages: [{ type: 'planner', title: '规划已返回' }] }); });
  await waitFor(() => assert.equal(h.execution.progressByRunId.run?.stages[0].title, '规划已返回'));
  await act(() => h.execution.refresh());
  assert.deepEqual(h.calls, [], 'an open stream replaces the poll while running');
  await act(async () => { stream.send('done', doneJob); });
  await waitFor(() => assert.equal(h.stateRef.current.tasks[0].activeRunId, null));
  const [version] = versionsOf(h.stateRef.current);
  assert.equal(version.vectorEngineUsed, 'graphviz');
  assert.deepEqual(version.sourceCode, { language: 'dot', content: 'digraph { a -> b }', filename: 'figure.dot' });
  assert.equal(version.jobCandidateId, 0);
  assert.deepEqual(h.calls, ['getJob'], 'reconciles terminal status once through gateway before finishing');
});

test('a failed terminal getJob reconciliation keeps the run active until a later poll persists completion', async t => {
  let failOnce = true;
  const h = mount(t, {
    stream: sse,
    onGetJob() {
      if (failOnce) {
        failOnce = false;
        return Response.json({ error: '网关暂不可用' }, { status: 503 });
      }
      return Response.json({ job: doneJob });
    },
  });
  await waitFor(() => assert.equal(h.streams.length, 1));
  await act(async () => { h.streams[0].send('snapshot', { id: 'job', status: 'running', stages: [] }); });
  await act(async () => { h.streams[0].send('done', doneJob); });
  await waitFor(() => assert.deepEqual(h.calls, ['getJob']));
  assert.equal(h.stateRef.current.tasks[0].activeRunId, 'run', 'run stays active when gateway lock release fails');
  assert.equal(h.execution.progressByRunId.run?.refreshFailed, true);
  await act(() => h.execution.refresh());
  await waitFor(() => assert.equal(h.stateRef.current.tasks[0].activeRunId, null));
  assert.equal(h.streams.length, 1, 'fallback polls instead of immediately reopening SSE');
  assert.deepEqual(h.calls, ['getJob', 'getJob']);
});

test('a non-SSE response falls back to the 5 s poll at once', async t => {
  const h = mount(t, { stream: () => ({ response: Response.json({ error: 'not here' }, { status: 404 }) }) });
  await waitFor(() => assert.equal(h.stateRef.current.tasks[0].activeRunId, null));
  assert.equal(h.streams.length, 1);
  assert.deepEqual(h.calls, ['getJob']);
  assert.equal(versionsOf(h.stateRef.current)[0].vectorEngineUsed, 'graphviz');
});

test('a disconnect mid-stream falls back to polling and does not reopen before the retry pause', async t => {
  const h = mount(t, { stream: sse, job: { id: 'job', status: 'running', stages: [{ type: 'planner', title: '轮询结果' }] } });
  await waitFor(() => assert.equal(h.streams.length, 1));
  await act(async () => { h.streams[0].send('snapshot', { id: 'job', status: 'running', stages: [] }); });
  await act(async () => { h.streams[0].fail(); });
  await waitFor(() => assert.deepEqual(h.calls, ['getJob']));
  await waitFor(() => assert.equal(h.execution.progressByRunId.run?.stages[0]?.title, '轮询结果'));
  await act(() => h.execution.refresh());
  assert.equal(h.streams.length, 1, 'the next tick polls instead of reopening immediately');
  assert.deepEqual(h.calls, ['getJob', 'getJob']);
});

test('unmounting aborts the open stream', async t => {
  const h = mount(t, { stream: sse });
  await waitFor(() => assert.equal(h.streams.length, 1));
  const { signal } = h.streams[0].options;
  assert.equal(signal.aborted, false);
  h.view.unmount();
  assert.equal(signal.aborted, true);
});

test('switching task aborts the stream of the previous task', async t => {
  const h = mount(t, { stream: sse });
  await waitFor(() => assert.equal(h.streams.length, 1));
  const { signal } = h.streams[0].options;
  h.stateRef.current = { ...h.stateRef.current, tasks: [...h.stateRef.current.tasks, newTask('other')], selectedTaskId: 'other' };
  h.view.rerender(React.createElement(h.Harness));
  await waitFor(() => assert.equal(signal.aborted, true));
  await act(() => h.execution.refresh());
  assert.deepEqual(h.calls, ['getJob'], 'the background task keeps polling');
});

// ---- smart-v2 routing ---------------------------------------------------
const ref = (role, id) => ({ libraryModelId: role, connectionId: 'c', accessProvider: 'openai', modelId: id });
const models = { registryStatus: 'ready', summary: {}, registry: { routeContractVersion: 1, providers: { openai: { models: [{ id: 'text', roles: ['main', 'vision'], capabilities: { referenceImages: true }, selectable: true }, { id: 'image', roles: ['image'], capabilities: { outputFormats: ['png'], imageEditing: true }, selectable: true }] } } }, library: { revision: 1, connections: [{ id: 'c', provider: 'openai', scope: 'account', hasCredential: true }], models: [{ id: 'main', connectionId: 'c', modelId: 'text' }, { id: 'image', connectionId: 'c', modelId: 'image' }] } };
function setup(path = 'svg', settings = {}) {
  let s = newWorkspace('task'); s = workspaceReducer(s, { type: 'SET_PATH', path });
  const d = currentDraft(s);
  s = workspaceReducer(s, { type: 'EDIT_DRAFT', patch: { text: '绘制研究流程图', settings: { ...d.settings, simple: { ...d.settings.simple, figureTypeId: 'method_framework', models: { main: ref('main', 'text'), image: ref('image', 'image') }, ...settings } } } });
  s = workspaceReducer(s, { type: 'BEGIN', runId: 'run', execution: { version: 1, simulation: true } });
  const task = s.tasks[0]; return { task, run: task.runs[0] };
}

test('new SVG figures go through smart-v2 with the chosen engine; PNG and SVG edits stay on model-v1', () => {
  let { task, run } = setup();
  let request = buildWorkspaceRequest({ task, run, models });
  assert.equal(request.generationPath, 'smart-v2'); assert.equal(request.vectorEngine, 'auto');
  ({ task, run } = setup('svg', { vectorEngine: 'graphviz' }));
  request = buildWorkspaceRequest({ task, run, models });
  assert.equal(request.generationPath, 'smart-v2'); assert.equal(request.vectorEngine, 'graphviz');
  assert.deepEqual(Object.keys(request.modelRoutes), ['main']);
  ({ task, run } = setup('png', { vectorEngine: 'graphviz' }));
  request = buildWorkspaceRequest({ task, run, models });
  assert.equal(request.generationPath, 'model-v1'); assert.equal(request.vectorEngine, undefined);
  ({ task, run } = setup('svg', { vectorEngine: 'graphviz' }));
  assert.deepEqual(workspaceVectorRoute(run, { edit: true }), { generationPath: 'model-v1' }, 'SVG modifications keep the editing path');
  ({ task, run } = setup('svg', { vectorEngine: 'not-an-engine' }));
  assert.equal(buildWorkspaceRequest({ task, run, models }).vectorEngine, 'auto', 'unknown engines fall back to auto');
});

test('a data figure without material stays on model-v1 under auto and explains a forced engine', () => {
  let { task, run } = setup('svg', { figureTypeId: 'bar' });
  const request = buildWorkspaceRequest({ task, run, models });
  assert.equal(request.generationPath, 'model-v1'); assert.equal(request.taskName, 'plot');
  ({ task, run } = setup('svg', { figureTypeId: 'bar', vectorEngine: 'plot' }));
  assert.throws(() => buildWorkspaceRequest({ task, run, models }), /CSV、TSV 或 XLSX/);
});

test('Recraft needs a Recraft vector model before anything is sent', () => {
  const { task, run } = setup('svg', { vectorEngine: 'recraft' });
  assert.throws(() => buildWorkspaceRequest({ task, run, models }), /Recraft 矢量引擎需要/);
});

test('publication style becomes figureData.options only for code plots, with every value checked', () => {
  assert.deepEqual(publicationOptions({ palette: 'okabe_ito', orientation: 'horizontal', showGrid: false, showValues: true, transparent: true, dpi: 600, widthMm: 85 }, 'bar'),
    { palette: 'okabe_ito', orientation: 'horizontal', showGrid: false, showValues: true, transparent: true, dpi: 600, widthMm: 85 });
  assert.deepEqual(publicationOptions({ palette: 'neon', orientation: 'horizontal', dpi: 72, widthMm: 9000, showGrid: 'yes' }, 'line'), null);
  assert.equal(publicationOptions(null, 'bar'), null);
  const { task, run } = setup('svg', { vectorEngine: 'plot', figureTypeId: 'line', figureStyle: { palette: 'grayscale', dpi: 300 } });
  run.input.attachments = [{ id: 'data', purpose: 'research', format: 'csv', filename: 'data.csv' }];
  const request = buildWorkspaceRequest({ task, run, models });
  assert.equal(request.generationPath, 'smart-v2'); assert.equal(request.taskName, 'plot');
  assert.deepEqual(request.figureData, { options: { palette: 'grayscale', dpi: 300 } });
});

// ---- sync and result fields ---------------------------------------------
test('engine choices and result source metadata stay local and never look like a sync change', () => {
  assert.deepEqual([...LOCAL_ONLY_FIELDS].sort(), ['customJournal', 'figureStyle', 'jobCandidateId', 'plusImageModel', 'plusMainModel', 'sourceCode', 'sourceDeclaration', 'vectorEngine', 'vectorEngineUsed']);
  let state = workspaceReducer(running(), { type: 'RESULT', runId: 'run', candidateId: 'a', version: { id: 'v1', format: 'svg', url: SVG_URL } });
  const plain = structuredClone(state);
  const version = state.tasks[0].branches.svg.groups[0].candidates[0].versions[0];
  Object.assign(version, vectorResultFields(doneJob.result_images[0]), { jobCandidateId: 0 });
  const draft = currentDraft(state);
  assert.ok(draft?.settings, 'the draft is addressable in place');
  state.tasks[0].customJournal = true;
  draft.settings.simple.sourceDeclaration = { id: 'v1', contentType: 'data' };
  draft.settings.simple.vectorEngine = 'elk';
  draft.settings.simple.figureStyle = { palette: 'nature' };
  assert.ok(equal(plain, state), 'the synced fingerprint ignores local-only fields');
  draft.text = 'changed';
  assert.ok(!equal(plain, state), 'real edits still count');
});

test('result source fields are validated and file names stay plain', () => {
  assert.deepEqual(vectorResultFields({ vectorEngineUsed: 'mermaid', sourceCode: { language: 'mermaid', content: 'graph TD;A-->B' } }), { vectorEngineUsed: 'mermaid', sourceCode: { language: 'mermaid', content: 'graph TD;A-->B' } });
  assert.deepEqual(vectorResultFields({ sourceCode: { language: 'bash', content: 'echo hi' } }), {});
  assert.equal(resultSource({ language: 'python', content: '' }), null);
  assert.equal(sourceFilename({ language: 'tikz', filename: '../../etc/passwd' }, 'stem'), 'passwd');
  assert.equal(sourceFilename({ language: 'tikz', filename: '.env' }, 'stem'), 'stem.tex');
  assert.equal(sourceFilename({ language: 'smiles' }), 'Tuyan-source.smi');
});
