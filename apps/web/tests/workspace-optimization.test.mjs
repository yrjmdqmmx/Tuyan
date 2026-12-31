import { changeControl } from './menu-helpers.mjs';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { useReducer, useRef, StrictMode } from 'react';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import WorkspaceOptimize from '../src/workspace/WorkspaceOptimize.jsx';
import { withOptimizationMaterials } from '../src/workspace/workspaceOptimization.js';
import { newWorkspace, workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';
import TaskComposer from '../src/workspace/TaskComposer.jsx';
import { IDBFactory } from 'fake-indexeddb';
import { File as NodeFile } from 'node:buffer';
import { saveBrowserMaterial } from '../src/lib/browserMaterials.js';
import { ORIGINAL_SCOPE } from '../src/workspace/workspaceSync.js';
window.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
const originalFetch = globalThis.fetch, originalConfirm = window.confirm;
afterEach(() => { cleanup(); globalThis.fetch = originalFetch; window.confirm = originalConfirm; });
const models = { library: { revision: 1, connections: [{ id: 'c', provider: 'channel', hasCredential: true }], models: [{ id: 'm', connectionId: 'c', modelId: 'text' }] }, registry: { providers: { channel: { models: [{ id: 'text', roles: ['main'], selectable: true, inputModalities: ['text'] }] } } } };
function initial() {
 const s = newWorkspace('optimization'); const d = currentDraft(s); d.text = '原始要求'; d.settings.simple.models = { main: { libraryModelId: 'm' } }; return s;
}
function Harness() {
 const [state, dispatch] = useReducer(workspaceReducer, undefined, initial), stateRef = useRef(state); stateRef.current = state;
 return React.createElement(TaskWorkspace, { state, dispatch, renderOptimize: children => React.createElement(WorkspaceOptimize, { stateRef, dispatch, models, userId: 'u', health: { simulation: true }, sync: { ensureSynced: async () => {} } }, children) });
}
const click = name => fireEvent.click(screen.getByRole('button', { name, exact: true }));
test('one click starts once in StrictMode without a dialog; adoption and undo retain manual edits', async () => {
 let calls = 0, resolve; globalThis.fetch = async () => { calls++; return new Promise(r => { resolve = r; }); };
 render(React.createElement(StrictMode, null, React.createElement(Harness)));
 assert.equal(calls, 0); click('优化输入');
 await waitFor(() => assert.equal(calls, 1)); assert.equal(screen.queryByRole('dialog'), null);
 assert.equal(screen.getByRole('button', { name: '优化中…', exact: true }).disabled, true);
 fireEvent.change(screen.getByLabelText('绘图要求'), { target: { value: '等待期间的新要求' } });
 await act(async () => resolve(Response.json({ target: 'methodContent', optimizedText: '优化后的要求' })));
 await screen.findByText('优化稿'); click('采用优化稿');
 assert.equal(screen.getByLabelText('绘图要求').value, '等待期间的新要求'); assert.ok(screen.getByRole('alert'));
 fireEvent.change(screen.getByLabelText('绘图要求'), { target: { value: '原始要求' } }); click('采用优化稿');
 assert.equal(screen.getByLabelText('绘图要求').value, '优化后的要求'); click('撤销采用'); assert.equal(screen.getByLabelText('绘图要求').value, '原始要求');
});
test('switching paths while a request is pending discards its late result and does not start another call', async () => {
 let calls = 0, resolve; globalThis.fetch = async () => { calls++; return new Promise(r => { resolve = r; }); };
 render(React.createElement(Harness)); click('优化输入'); await waitFor(() => assert.equal(calls, 1));
 click('矢量绘图'); await act(async () => resolve(Response.json({ target: 'methodContent', optimizedText: '过期优化稿' })));
 assert.equal(screen.queryByLabelText('优化后的绘图要求'), null); assert.equal(screen.getByLabelText('绘图要求').value, ''); assert.equal(calls, 1);
});
test('failure stays inline and never auto retries', async () => {
 let calls = 0; globalThis.fetch = async () => { calls++; return Response.json({ error: '模型暂时不可用' }, { status: 503 }); };
 render(React.createElement(Harness)); click('优化输入'); await screen.findByText('模型暂时不可用');
 assert.equal(calls, 1); assert.equal(screen.queryByRole('dialog'), null); assert.equal(screen.getByLabelText('绘图要求').value, '原始要求');
});
test('all attachment bytes are loaded, uploaded by identity, then cleaned after success', async () => {
 const events = []; const opts = { base: '', attachments: [{ id: 'a' }, { id: 'b' }], simulation: false, isCurrent: () => true, onProgress() {} };
 const io = { read: async a => { events.push('read:' + a.id); return new File(['content-' + a.id], a.id + '.txt'); }, upload: async f => { events.push(await f.text()); return { id: f.name }; }, remove: async id => events.push('remove:' + id) };
 await withOptimizationMaterials(opts, async refs => { assert.deepEqual(refs, [{ id: 'a.txt' }, { id: 'b.txt' }]); events.push('submit'); }, io);
 assert.deepEqual(events, ['read:a', 'read:b', 'content-a', 'content-b', 'submit', 'remove:a.txt', 'remove:b.txt']);
});
test('missing originals and navigation stop before inference; unknown responses retain temporary inputs', async () => {
 const opts = { attachments: [{ id: 'a' }], isCurrent: () => true, onProgress() {} }; let uploads = 0, calls = 0, removed = 0;
 const io = { read: async () => { throw Error('原件缺失'); }, upload: async () => { uploads++; return { id: 'a' }; }, remove: async () => removed++ };
 await assert.rejects(withOptimizationMaterials(opts, async () => calls++, io), /原件缺失/); assert.equal(uploads, 0);
 io.read = async () => new File(['content'], 'a.txt');
 await assert.rejects(withOptimizationMaterials({ ...opts, isCurrent: () => false }, async () => calls++, io), /切换/); assert.equal(calls, 0);
 await assert.rejects(withOptimizationMaterials(opts, async () => { calls++; throw Error('lost'); }, io), /lost/); assert.equal(removed, 0); assert.equal(calls, 1);
});
test('changing the selected source clears an old optimization offer without remounting the textbox',async()=>{
 function Ready(){let s=initial();for(const a of [{type:'BEGIN',runId:'r'},{type:'ACCEPT',runId:'r'},...['a','b'].map(id=>({type:'RESULT',runId:'r',candidateId:id,version:{id,format:'png',url:'data:image/png;base64,AA=='}})),{type:'FINISH',runId:'r'},{type:'EDIT_DRAFT',patch:{text:'change color'}}])s=workspaceReducer(s,a);return s;}
 function Sources(){const [state,dispatch]=useReducer(workspaceReducer,undefined,Ready),stateRef=useRef(state);stateRef.current=state;return React.createElement(TaskWorkspace,{state,dispatch,renderOptimize:children=>React.createElement(WorkspaceOptimize,{stateRef,dispatch,models,userId:'u',health:{simulation:true},sync:{ensureSynced:async()=>{}}},children)});}
 globalThis.fetch=async()=>Response.json({target:'editInstruction',optimizedText:'更精确的修改要求'});
 render(React.createElement(Sources));const textbox=screen.getByLabelText('修改要求');click('优化输入');await screen.findByText('优化稿');
 changeControl(screen.getByLabelText('当前修改对象'),{target:{value:'b'}});
 assert.equal(screen.queryByRole('button',{name:'采用优化稿',exact:true}),null);assert.equal(screen.getByLabelText('修改要求'),textbox);
});

// Plus managed optimization: credits instead of personal model routes.
function plusInitial({ mode = 'fast', mainModel, attachments } = {}) {
 const s = newWorkspace('plus-optimization'), d = currentDraft(s); d.text = '原始要求'; d.settings.simple.plusMode = mode;
 if (mainModel) d.settings.simple.plusMainModel = mainModel; if (attachments) d.attachments = attachments; return s;
}
function PlusHarness({ init = () => plusInitial(), plusEnabled = true, health = { simulation: true }, plusSimulation = false, onPlusMembership, onPlusRefresh }) {
 const [state, dispatch] = useReducer(workspaceReducer, undefined, init), stateRef = useRef(state); stateRef.current = state;
 return React.createElement(TaskWorkspace, { state, dispatch, plusEnabled, renderOptimize: children => React.createElement(WorkspaceOptimize, { stateRef, dispatch, models: {}, userId: 'u', health, plusEnabled, plusPlanName: 'Pro', plusSimulation, onPlusMembership, onPlusRefresh, sync: { ensureSynced: async () => { throw Error('托管优化不应同步任务'); } } }, children) });
}
function plusFetch(respond) {
 const calls = [];
 globalThis.fetch = async (url, options = {}) => {
  const call = { url: String(url), options, body: typeof options.body === 'string' ? JSON.parse(options.body) : options.body }; calls.push(call);
  return respond(call, calls);
 };
 return calls;
}
const optimizeCalls = calls => calls.filter(c => c.url.endsWith('/api/plus/optimize'));
const success = (extra = {}) => Response.json({ target: 'methodContent', optimizedText: '托管优化稿', materialWarnings: [], actualCredits: 3, membership: { planId: 'pro', credits: 97 }, simulation: true, ...extra });

test('Plus shows input optimization on desktop and mobile toolbars while model configuration stays hidden', () => {
 const { unmount } = render(React.createElement(PlusHarness));
 assert.ok(screen.getByRole('button', { name: '优化输入', exact: true }));
 assert.equal(screen.queryAllByRole('button', { name: '模型配置', exact: true }).length, 0);
 unmount();
 const { container } = render(React.createElement(TaskComposer, { state: plusInitial(), dispatch() {}, plusEnabled: true, mobile: true, onSubmit() {}, onFiles() {}, onOptimize() {} }));
 const optimize = container.querySelector('[data-composer-action="optimize"]');
 assert.equal(optimize?.getAttribute('aria-label'), '优化输入'); assert.equal(optimize.disabled, false);
 assert.equal(container.querySelector('button[aria-label="模型配置"]'), null);
});

test('Plus optimization bills credits without personal models, never touches the BYOK endpoint, and supports adopt and undo', async () => {
 const memberships = [], calls = plusFetch(() => success());
 render(React.createElement(PlusHarness, { onPlusMembership: (...args) => memberships.push(args) }));
 click('优化输入'); await screen.findByText('优化稿 · 3 积分');
 assert.equal(calls.length, 1); assert.equal(calls.some(c => c.url.includes('/paperbanana-api')), false);
 const [call] = optimizeCalls(calls);
 assert.equal(call.options.method, 'POST'); assert.equal(call.options.credentials, 'include'); assert.equal(call.options.headers['X-Workspace-Account'], 'u');
 assert.match(call.body.key, /^opt-[A-Za-z0-9._:-]{3,156}$/); assert.equal(call.body.mode, 'fast'); assert.equal('mainModel' in call.body, false);
 assert.equal(call.body.target, 'methodContent'); assert.deepEqual(call.body.inputs, { methodContent: '原始要求', caption: '', negativePrompt: '' }); assert.equal('materialFiles' in call.body, false);
 assert.deepEqual(memberships, [['u', { planId: 'pro', credits: 97 }]]);
 click('采用优化稿'); assert.equal(screen.getByLabelText('绘图要求').value, '托管优化稿'); assert.ok(screen.getByText('已采用优化稿 · 3 积分'));
 click('撤销采用'); assert.equal(screen.getByLabelText('绘图要求').value, '原始要求');
});

test('Plus sends an explicit main model override and omits it on auto', async () => {
 let calls = plusFetch(() => success());
 const { unmount } = render(React.createElement(PlusHarness, { init: () => plusInitial({ mode: 'balanced', mainModel: 'qwen3-max' }) }));
 click('优化输入'); await screen.findByText('优化稿 · 3 积分');
 assert.equal(optimizeCalls(calls)[0].body.mode, 'balanced'); assert.equal(optimizeCalls(calls)[0].body.mainModel, 'qwen3-max');
 unmount(); calls = plusFetch(() => success());
 render(React.createElement(PlusHarness, { init: () => plusInitial({ mode: 'extreme' }) }));
 click('优化输入'); await screen.findByText('优化稿 · 3 积分');
 assert.equal(optimizeCalls(calls)[0].body.mode, 'extreme'); assert.equal('mainModel' in optimizeCalls(calls)[0].body, false);
});

test('Plus optimization of an existing version sends the edit instruction target', async () => {
 function Ready() {
  let s = plusInitial();
  for (const a of [{ type: 'BEGIN', runId: 'r' }, { type: 'ACCEPT', runId: 'r' }, { type: 'RESULT', runId: 'r', candidateId: 'a', version: { id: 'a', format: 'png', url: 'data:image/png;base64,AA==' } }, { type: 'FINISH', runId: 'r' }]) s = workspaceReducer(s, a);
  const d = currentDraft(s); return workspaceReducer(s, { type: 'EDIT_DRAFT', patch: { text: 'change color', settings: { ...d.settings, [d.mode]: { ...d.settings[d.mode], plusMode: 'fast' } } } });
 }
 const calls = plusFetch(() => success({ target: 'editInstruction', optimizedText: '更精确的修改要求' }));
 render(React.createElement(PlusHarness, { init: Ready })); click('优化输入'); await screen.findByText('优化稿 · 3 积分');
 const { body } = optimizeCalls(calls)[0];
 assert.equal(body.target, 'editInstruction'); assert.equal(body.inputs.editInstruction, 'change color'); assert.equal(body.inputs.methodContent, 'change color');
});

function checked(url) {
 const key=url.split('/').at(-1);
 return Response.json({operation:{key,spec:{kind:'optimize'},status:'settled',settlement:{kind:'success',actualCredits:3}},
   job:{target:'methodContent',optimizedText:'托管优化稿'}});
}
test('Plus checks transient outcomes with GET and only creates a fresh key after a confirmed result or terminal failure', async () => {
 let polls=0, submissions=0;
 const calls = plusFetch(({url}) => {
   if (url.includes('/api/plus/jobs/')) {
     polls++;
     if (polls===1) return Response.json({}, {status:429});
     if (polls===2) throw TypeError('offline');
     return checked(url);
   }
   submissions++;
   if (submissions===1) return Response.json({code:'PLUS_SUBMISSION_UNKNOWN'}, {status:503});
   if (submissions===2) return Response.json({code:'PLUS_OPTIMIZE_FAILED',error:'优化未完成，积分已按实际用量结算。'}, {status:422});
   return success({actualCredits:2});
 });
 render(React.createElement(PlusHarness));
 for (let i=0;i<3;i++) {
   click('优化输入');
   // The previous recovery button remains visible during the async scope digest.
   // Wait for this iteration's GET before observing its settled UI.
   await waitFor(()=>assert.equal(polls,i));
   await screen.findByText('核对结果');
   assert.equal(submissions,1);
   assert.equal(polls,i);
 }
 click('核对结果'); await screen.findByText('优化稿 · 3 积分');
 for (const {url,options} of calls.slice(1)) {
   assert.ok(url.endsWith('/api/plus/jobs/'+calls[0].body.key));
   assert.equal(options.method || 'GET','GET');
 }
 click('优化输入'); await screen.findByText('优化未完成，积分已按实际用量结算。');
 click('优化输入'); await screen.findByText('优化稿 · 2 积分');
 assert.equal(new Set(optimizeCalls(calls).map(c=>c.body.key)).size,3);
 assert.equal(calls.some(c => c.url.includes('/paperbanana-api')), false);
});

test('Plus recovery checks the existing upload without posting the materials again', async t => {
 t.mock.method(window,'confirm',()=>true);
 const previous = { indexedDB: globalThis.indexedDB, File: globalThis.File };
 Object.assign(globalThis, { indexedDB: new IDBFactory(), File: NodeFile });
 try {
  const material = await saveBrowserMaterial(ORIGINAL_SCOPE, new NodeFile(['private-fixture-original'], 'research.txt', { type: 'text/plain' }));
  let pending = true, refreshes = 0;
  const calls = plusFetch(({ url, body }) => {
   if (url.includes('/api/plus/jobs/')) return checked(url);
   if (url.endsWith('/api/plus/optimize')) {
    if (pending) { pending = false; return Response.json({ code: 'PLUS_RESULT_PENDING', error: '优化结果尚在核对。' }, { status: 503 }); }
    return success({ materialWarnings: [] });
   }
   if (url === 'https://upload.test/m1') return new Response(null, { status: 200 });
   if (body?.action === 'prepareMaterialUpload') return Response.json({ uploads: [{ id: 'm1', uploadUrl: 'https://upload.test/m1', mimeType: 'text/plain' }] });
   if (body?.action === 'finalizeMaterialUpload') return Response.json({ file: { id: 'm1' } });
   if (body?.action === 'deleteMaterial') return Response.json({ ok: true });
   throw Error('unexpected ' + url);
  });
  window.confirm = () => true;
  render(React.createElement(PlusHarness, { init: () => plusInitial({ attachments: [{ ...material, purpose: 'research' }] }), health: { inputOptimizationMaterialsVersion: 1 }, onPlusRefresh: () => refreshes++ }));
  const actions = name => calls.filter(c => c.body?.action === name).length;
  click('优化输入'); await screen.findByText('核对结果');
  assert.equal(actions('prepareMaterialUpload'), 1); assert.equal(actions('deleteMaterial'), 0); assert.equal(refreshes, 1);
  click('优化输入'); await screen.findByText('优化稿 · 3 积分');
  const [first] = optimizeCalls(calls);
  assert.deepEqual(first.body.materialFiles, [{ id: 'm1' }]); assert.equal(optimizeCalls(calls).length,1); assert.ok(calls.some(c=>c.url.endsWith('/jobs/'+first.body.key)));
  assert.equal(first.options.signal instanceof AbortSignal, true);
  assert.equal(actions('prepareMaterialUpload'), 1); assert.equal(actions('deleteMaterial'), 1);
 } finally { Object.assign(globalThis, previous); }
});

test('ordinary mode never calls the managed endpoint, even when Plus is available', async () => {
 const withPersonalModel = s => { currentDraft(s).settings.simple.models = { main: { libraryModelId: 'm' } }; return s; };
 for (const props of [{ plusEnabled: false, init: () => withPersonalModel(plusInitial()) }, { plusEnabled: true, init: initial }]) {
  const calls = plusFetch(() => Response.json({ target: 'methodContent', optimizedText: '个人模型优化稿' }));
  function Byok() {
   const [state, dispatch] = useReducer(workspaceReducer, undefined, props.init), stateRef = useRef(state); stateRef.current = state;
   return React.createElement(TaskWorkspace, { state, dispatch, plusEnabled: props.plusEnabled, renderOptimize: children => React.createElement(WorkspaceOptimize, { stateRef, dispatch, models, userId: 'u', health: { simulation: true }, plusEnabled: props.plusEnabled, onPlusRefresh: () => assert.fail('no Plus refresh'), sync: { ensureSynced: async () => {} } }, children) });
  }
  const view = render(React.createElement(Byok)); click('优化输入'); await screen.findByText('优化稿');
  assert.equal(optimizeCalls(calls).length, 0); assert.equal(calls.filter(c => c.url.endsWith('/paperbanana-api')).length, 1);
  assert.equal(calls[0].body.action, 'optimizeInputs'); assert.equal('key' in calls[0].body, false);
  view.unmount();
 }
});

test('paid Pro confirmation precedes any request and PNG → SVG → PNG recovers only the original operation after 503', async () => {
  const confirmations = [];
  window.confirm = message => { confirmations.push(message); return confirmations.length > 1; };
  let resolved = false;
  const calls = plusFetch(({ url }) => resolved ? checked(url) : Response.json({}, { status: 503 }));
  render(React.createElement(PlusHarness, { health: { executionEnabled: true } }));
  assert.ok(screen.getByText('优化输入 · Pro 积分'));
  click('优化输入');
  await waitFor(() => assert.equal(confirmations.length, 1));
  assert.match(confirmations[0], /绘图要求.*图注.*消耗 Pro 积分/);
  assert.equal(calls.length, 0);
  click('优化输入');
  await screen.findByText('核对结果');
  const key = calls[0].body.key;
  const persisted = JSON.stringify(window.sessionStorage);
  assert.ok(persisted.includes(key));
  assert.doesNotMatch(persisted, /原始要求|plus-optimization/);
  click('矢量绘图');
  click('图像创作');
  await screen.findByText('核对结果');
  assert.equal(calls.length, 2);
  resolved = true;
  click('优化输入');
  await screen.findByText('优化稿 · 3 积分');
  assert.equal(confirmations.length, 2);
  assert.equal(optimizeCalls(calls).length, 1);
  assert.equal(calls.length, 3);
  for (const { url, options } of calls.slice(1)) {
    assert.equal(options.method || 'GET', 'GET');
    assert.ok(url.endsWith('/api/plus/jobs/' + key));
  }
  assert.ok(!JSON.stringify(window.sessionStorage).includes(key));
});
