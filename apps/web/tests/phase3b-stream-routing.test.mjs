// Phase 3B: SSE job stream with polling fallback, smart-v2 vector routing and
// the local-only fields that must not disturb account sync.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
function mount(t, { stream, job = doneJob, onGetJob, managed } = {}) {
  const stateRef = { current: running() }, calls = [], streams = [];
  if(managed)stateRef.current.tasks[0].runs[0].execution.billing='plus';
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if(String(url).endsWith('/api/plus/jobs/run')){
      calls.push('managed');
      assert.equal(options.method,'GET');
      assert.equal(options.headers['X-Workspace-Account'],'owner');
      return Response.json(managed(calls.length));
    }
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
test('vector result metadata syncs while engine preferences, journal provenance, candidate index and layout evidence stay local', () => {
  assert.deepEqual([...LOCAL_ONLY_FIELDS].sort(), ['customJournal', 'figureStyle', 'jobCandidateId', 'layoutEvidence', 'plusImageModel', 'plusMainModel', 'sourceDeclaration', 'sourceSyncOmitted', 'vectorEngine']);
  let state = workspaceReducer(running(), { type: 'RESULT', runId: 'run', candidateId: 'a', version: { id: 'v1', format: 'svg', url: SVG_URL } });
  const plain = structuredClone(state);
  const version = state.tasks[0].branches.svg.groups[0].candidates[0].versions[0];
  Object.assign(version, { jobCandidateId: 0, layoutEvidence: { candidateCount: 8 } });
  const draft = currentDraft(state);
  assert.ok(draft?.settings, 'the draft is addressable in place');
  state.tasks[0].customJournal = true;
  draft.settings.simple.sourceDeclaration = { id: 'v1', contentType: 'data' };
  draft.settings.simple.vectorEngine = 'elk';
  draft.settings.simple.figureStyle = { palette: 'nature' };
  assert.ok(equal(plain, state), 'the synced fingerprint ignores local-only fields');
  Object.assign(version, vectorResultFields(doneJob.result_images[0]));
  assert.ok(!equal(plain, state), 'lightweight version metadata must reach the account');
  Object.assign(plain, structuredClone(state));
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

test('automatic and historical Mermaid requests use ELK with the original syntax and TikZ is rejected before dispatch',()=>{
  for(const vectorEngine of [undefined,'mermaid','elk']){
    const {task,run}=setup('svg',{vectorEngine});
    const text=run.input.text='flowchart LR\n A-->B';
    const body=buildWorkspaceRequest({task,run,models});
    assert.equal(body.vectorEngine,'elk');assert.equal(body.requirements,text);
  }
  for(const [vectorEngine,text] of [['tikz','普通说明'],[undefined,'\\begin{tikzpicture}\n\\end{tikzpicture}']]){
    const {task,run}=setup('svg',{vectorEngine});
    run.input.text=text;
    for(const plus of [false,true])assert.throws(()=>buildWorkspaceRequest({task,run,models,plus}),/TikZ.*下线/);
  }
  const {task,run}=setup('svg',{vectorEngine:'graphviz'});
  run.input.text='graph TD;A-->B';
  assert.throws(()=>buildWorkspaceRequest({task,run,models}),/不兼容/);
});
test('the engine picker has five primary choices, optional advanced engines and a disabled TikZ migration prompt',async()=>{
  const {default:Settings}=await import('../src/workspace/WorkspaceVectorSettings.jsx');
  const {fireEvent,screen}=await import('@testing-library/react');
  const {chooseMenuOption}=await import('./menu-helpers.mjs');
  let value;
  const field=vectorEngine=>React.createElement(Settings,{settings:{figureTypeId:'method_framework',vectorEngine},onChange:next=>{value=next.vectorEngine;}});
  const view=render(field(undefined));
  const select=()=>screen.getByRole('combobox',{name:'引擎'});
  fireEvent.click(select());
  assert.deepEqual(screen.getAllByRole('option').map(o=>o.dataset.value),['auto','plot','elk','smiles','llm-svg']);
  chooseMenuOption(select(),'elk');assert.equal(value,'elk');
  const details=screen.getByText('高级引擎').closest('details');
  assert.equal(details.open,false);
  fireEvent.click(screen.getByText('高级引擎'));
  for(const [label,id] of [['Graphviz','graphviz'],['Recraft 矢量','recraft']]){
    fireEvent.click(screen.getByRole('button',{name:label}));
    assert.equal(value,id);
    view.rerender(field(value));
    assert.equal(screen.getByRole('button',{name:label}).getAttribute('aria-pressed'),'true');
  }
  view.rerender(field('mermaid'));
  assert.equal(select().value,'elk');
  view.rerender(field('tikz'));
  assert.match(screen.getByRole('alert').textContent,/TikZ.*下线/);
  chooseMenuOption(select(),'auto');assert.equal(value,undefined);
});
test('workspace and editor use the exact publication palette IDs, names, swatches and alias normalization',async()=>{
  const {PUBLICATION_PALETTES,normalizePublicationPaletteId}=await import('../../../packages/figure-taxonomy/src/publication-style.js');
  const {PUBLICATION_PALETTES:menu}=await import('../src/workspace/publicationPalettes.js');
  const {JOURNAL_PALETTES,paletteById}=await import('../src/lib/journalPalettes.js');
  assert.deepEqual(menu,PUBLICATION_PALETTES.map(({id,name})=>[id,name]));
  assert.equal(JOURNAL_PALETTES,PUBLICATION_PALETTES);
  for(const id of ['cell','okabe_ito','tol_bright']){
    assert.equal(paletteById(id).id,id);
    assert.deepEqual(paletteById(id).colors,PUBLICATION_PALETTES.find(p=>p.id===id).colors);
  }
  assert.equal(normalizePublicationPaletteId('okabe-ito'),'okabe_ito');
  assert.equal(paletteById('okabe-ito'),paletteById('okabe_ito'));
  assert.equal(publicationOptions({palette:'okabe-ito'}).palette,'okabe_ito');
});

test('terminal compiler metadata enriches a streamed asset without fetching it again or appending a version',async()=>{
  const {applyJobSnapshot}=await import('../src/workspace/workspaceExecution.js');
  const stateRef={current:running()},task=stateRef.current.tasks[0],run=task.runs[0];
  const dispatch=action=>{stateRef.current=workspaceReducer(stateRef.current,action);};
  const apply=job=>applyJobSnapshot(task,run,job,{live:{current:true},stateRef,base:BASE,userId:'owner',dispatch,terminal:['completed','failed']});
  const image={filename:'a.svg',candidate_id:0,mime_type:'image/svg+xml'};
  await apply({status:'running',result_images:[{...image,url:SVG_URL}]});
  const [first]=versionsOf(stateRef.current);
  assert.ok(first.url);assert.equal(first.vectorEngineUsed,undefined);
  const sourceCode={language:'mermaid',content:'flowchart LR\nA-->B'};
  await apply({status:'completed',vectorEngineUsed:'elk',vectorInputSyntax:'mermaid',sourceCode,result_images:[image]});
  const results=versionsOf(stateRef.current);
  assert.equal(results.length,1);
  assert.deepEqual(results[0],{...first,vectorEngineUsed:'elk',vectorInputSyntax:'mermaid',sourceCode});
  assert.equal(stateRef.current.tasks[0].activeRunId,null);
});
test('the last job error distinguishes capacity from a model or syntax failure',async()=>{
  const {applyJobSnapshot}=await import('../src/workspace/workspaceExecution.js');
  const stateRef={current:running()},task=stateRef.current.tasks[0],run=task.runs[0];
  const dispatch=action=>{stateRef.current=workspaceReducer(stateRef.current,action);};
  await applyJobSnapshot(task,run,{status:'failed',error:'PLOT_WORKER_BUSY: 容量已满'},{live:{current:true},stateRef,dispatch,terminal:['failed']});
  assert.match(stateRef.current.tasks[0].runs[0].error,/执行器繁忙.*无需修改代码/);
});

test('non-plot engines inherit publication style without stale chart toggles; plots retain compatible normalized options',()=>{
  const common={stylePreset:'mechanism',palette:'okabe_ito',widthMm:120};
  const figureStyle={...common,palette:'okabe-ito',showGrid:true,showValues:false,orientation:'horizontal',dpi:300};
  for(const engine of ['auto','elk','smiles','graphviz','llm-svg']){
    const {task,run}=setup('svg',{vectorEngine:engine,figureStyle});
    const body=buildWorkspaceRequest({task,run,models});
    assert.equal(body.generationPath,'smart-v2');
    assert.deepEqual(body.figureStyle,common);assert.equal(body.figureData,undefined);
  }
  const {task,run}=setup('svg',{vectorEngine:'plot',figureTypeId:'bar',figureStyle});
  run.input.attachments=[{id:'m',purpose:'research',format:'csv',filename:'rows.csv'}];
  const request=buildWorkspaceRequest({task,run,models});
  assert.deepEqual(request.figureStyle,common);
  assert.deepEqual(request.figureData.options,{palette:common.palette,widthMm:common.widthMm,orientation:'horizontal',showGrid:true,showValues:false,dpi:300});
  assert.equal(request.figureData.options.stylePreset,undefined);
  const png=setup('png',{vectorEngine:'graphviz',figureStyle});
  assert.equal(buildWorkspaceRequest({...png,models}).figureStyle,undefined);
});

test('the journal width is the single layout width; a drawing width applies only without a journal',()=>{
  const journalSelection={widthMm:175};
  const {task,run}=setup('svg',{vectorEngine:'elk',journalSelection});
  assert.deepEqual(buildWorkspaceRequest({task,run,models}).figureStyle,{stylePreset:'journal',palette:'tuyan',widthMm:175});
  run.input.settings.simple.figureStyle={widthMm:85,stylePreset:'grayscale'};
  assert.deepEqual(buildWorkspaceRequest({task,run,models}).figureStyle,{stylePreset:'grayscale',palette:'tuyan',widthMm:175});
  assert.equal(run.input.settings.simple.journalSelection.widthMm,175);
  run.input.settings.simple.journalSelection=null;
  assert.deepEqual(buildWorkspaceRequest({task,run,models}).figureStyle,{stylePreset:'grayscale',palette:'tuyan',widthMm:85});
});

test('readability warnings arriving after a streamed SVG attach to the existing version and deduplicate panel messages',async()=>{
  const {applyJobSnapshot}=await import('../src/workspace/workspaceExecution.js');
  const stateRef={current:running()},task=stateRef.current.tasks[0],run=task.runs[0];
  const dispatch=action=>{stateRef.current=workspaceReducer(stateRef.current,action);};
  const apply=job=>applyJobSnapshot(task,run,job,{live:{current:true},stateRef,base:BASE,userId:'owner',dispatch,terminal:['completed']});
  const image={filename:'a.svg',candidate_id:0,mime_type:'image/svg+xml'};
  await apply({status:'running',result_images:[{...image,url:SVG_URL}]});
  const [first]=versionsOf(stateRef.current);
  const warning='85 mm 下最小字号低于目标';
  const review={topology:{layout:{diagnostics:[{message:warning}]}},composition:{panels:[{review:{readabilityWarnings:[warning,'请检查分面 B 的标注']}}]}};
  await apply({status:'completed',result_images:[{...image,review}]});
  const versions=versionsOf(stateRef.current);
  assert.equal(versions.length,1);assert.equal(versions[0].id,first.id);assert.equal(versions[0].url,first.url);
  assert.equal(versions[0].review.split(warning).length,2);
  assert.match(versions[0].review,/请检查分面 B 的标注/);
});

const sha = value => createHash('sha256').update(Buffer.from(value.split(',')[1],'base64')).digest('hex');
const draftJob = {
  id:'job',status:'running',stages:[{type:'render',title:'Draft'}],
  candidateProgress:[{candidateId:0,status:'running',draft:{
    version:1,provisional:true,sha256:sha(SVG_URL),filename:'draft.svg',url:SVG_URL,mimeType:'image/svg+xml',
  }}],
};
test('Plus shows a verified draft, keeps it selected on v2 and waits for settlement after the terminal stream', async t=>{
  const result={...doneJob,candidate_progress:draftJob.candidateProgress,result_images:[{
    ...doneJob.result_images[0],url:'data:image/svg+xml;base64,'+Buffer.from('<svg width="21"/>').toString('base64'),
    review:{status:'modified_unreviewed',deliveredVersion:2},
  }]};
  let settled=false;
  const h=mount(t,{stream:sse,managed:()=>({operation:{jobId:'job',status:settled?'settled':'running'},job:result})});
  await waitFor(()=>assert.equal(h.streams.length,1));
  assert.deepEqual(h.calls,[]);
  const [stream]=h.streams;
  await act(async()=>stream.send('snapshot',draftJob));
  await waitFor(()=>assert.equal(versionsOf(h.stateRef.current)[0]?.provisional,true));
  const first=versionsOf(h.stateRef.current)[0];
  assert.equal(first.url,SVG_URL);
  assert.equal(first.jobCandidateId,undefined);
  await act(async()=>stream.send('stage',draftJob));
  await act(async()=>{stream.send('update',doneJob);stream.send('done',doneJob);});
  await waitFor(()=>assert.equal(versionsOf(h.stateRef.current).length,2));
  assert.equal(h.stateRef.current.tasks[0].activeRunId,'run');
  assert.ok(h.calls.length>0&&h.calls.every(c=>c==='managed'));
  settled=true;
  await act(()=>h.execution.refresh());
  await waitFor(()=>assert.equal(h.stateRef.current.tasks[0].activeRunId,null));
  const branch=h.stateRef.current.tasks[0].branches.svg;
  assert.equal(branch.versionId,first.id);
  assert.equal(branch.unreadVersionId,versionsOf(h.stateRef.current)[1].id);
  assert.equal(versionsOf(h.stateRef.current)[1].parentId,first.id);
  assert.equal(versionsOf(h.stateRef.current).length,2);
});
test('Plus stream disconnect falls back to managed polling, promotes v1 in place, never trusts damaged draft bytes',async t=>{
  const draft=draftJob.candidateProgress[0].draft;
  const h=mount(t,{stream:sse,managed:()=>({operation:{jobId:'job',status:'settled'},job:{
    ...doneJob,candidate_progress:[{candidateId:0,draft:{...draft,provisional:false}}],
    result_images:[{...doneJob.result_images[0],review:{status:'passed'}}],
  }})});
  await waitFor(()=>assert.equal(h.streams.length,1));
  const [stream]=h.streams;
  await act(async()=>stream.send('snapshot',{...draftJob,candidateProgress:[{candidateId:0,draft:{...draft,sha256:'0'.repeat(64)}}]}));
  await waitFor(()=>assert.equal(h.execution.progressByRunId.run?.stages[0].title,'Draft'));
  assert.equal(versionsOf(h.stateRef.current).length,0);
  await act(async()=>stream.send('update',draftJob));
  await waitFor(()=>assert.equal(versionsOf(h.stateRef.current).length,1));
  const id=versionsOf(h.stateRef.current)[0].id;
  await act(async()=>stream.fail());
  await waitFor(()=>assert.equal(h.stateRef.current.tasks[0].activeRunId,null));
  const versions=versionsOf(h.stateRef.current);
  assert.equal(versions.length,1);assert.equal(versions[0].id,id);assert.equal(versions[0].provisional,undefined);
  assert.match(versions[0].review,/通过/);assert.equal(versions[0].vectorEngineUsed,'graphviz');
  assert.deepEqual(h.calls,['managed']);
});
for(const status of ['completed','failed','cancelled'])test('Plus reconciles '+status+' through the operation exactly once',async t=>{
  const h=mount(t,{stream:sse,managed:()=>({operation:{jobId:'job',status:'settled'},job:{...doneJob,status}})});
  await waitFor(()=>assert.equal(h.streams.length,1));
  await act(async()=>{h.streams[0].send('update',{id:'job',status});h.streams[0].send('done',{id:'job',status});});
  await waitFor(()=>assert.equal(h.stateRef.current.tasks[0].activeRunId,null));
  assert.deepEqual(h.calls,['managed']);
  assert.equal(h.stateRef.current.tasks[0].runs[0].status,status==='completed'?'succeeded':'failed');
});
