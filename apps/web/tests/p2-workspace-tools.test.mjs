import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React, { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { indexedDB } from 'fake-indexeddb';
import JSZip from 'jszip';
import { selectedPanels } from '../../../packages/api/src/figure-actions.js';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { saveBrowserMaterial } from '../src/lib/browserMaterials.js';
import { MAX_SVG_BYTES, parseFigureOutput, parsePublicationSvg, parseSvg } from '../src/lib/svgDocument.js';
import { ORIGINAL_SCOPE, versionsOf } from '../src/workspace/workspaceSync.js';
import { currentDraft, currentTask, newWorkspace, selectedVersion, workspaceReducer } from '../src/workspace/workspaceState.js';
import { saveWorkspaceSvg } from '../src/workspace/saveWorkspaceSvg.js';
import { compositionDocument } from '../src/workspace/compositionPublication.js';
import { defaultJournalSelection } from '../../../packages/api/src/journal-rules.js';
import WorkspacePanelComposer, { compositionPayload, panelChoices } from '../src/workspace/WorkspacePanelComposer.jsx';
import WorkspaceTablePlot, { mappedPayload } from '../src/workspace/WorkspaceTablePlot.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import TaskComposer from '../src/workspace/TaskComposer.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import WorkspaceExecutionDetails from '../src/workspace/WorkspaceExecutionDetails.jsx';

const h = React.createElement;
const base = 'https://workspace.test', userId = 'owner';
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 12"><rect width="6" height="4"/></svg>';
const url = 'data:image/svg+xml,' + encodeURIComponent(svg);
const resultId = 'a'.repeat(64);
const originalFetch = globalThis.fetch;
globalThis.indexedDB = window.indexedDB = indexedDB;
globalThis.DOMParser = window.DOMParser;
window.matchMedia = media => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });
afterEach(cleanup);

function context(state) {
  const stateRef = {current:state};
  const dispatch = action => { stateRef.current = workspaceReducer(stateRef.current, action); };
  const ctx = {stateRef, dispatch, alive:{ current:true }, sync:{ flush:async () => {} }};
  return { ...ctx, state:() => stateRef.current, saveSvg:(svg, meta) => saveWorkspaceSvg(ctx, svg, meta) };
}
function paper() {
  const ctx = context(newWorkspace('first'));
  const send = ctx.dispatch;
  send({type:'CREATE_PROJECT',id:'paper',patch:{title:'代谢研究',widthMm:120,paletteId:'okabe_ito'}});
  send({type:'ASSIGN_TASK_PROJECT',projectId:'paper'});
  send({type:'RENAME',title:'甲图'});
  send({type:'SAVE_SVG',versionId:'v1',runId:'r1',url});
  send({type:'CREATE_TASK',id:'second',projectId:'paper'});
  send({type:'RENAME',title:'乙图'});
  send({type:'SET_PATH',path:'png'});
  send({type:'EDIT_DRAFT',patch:{text:'研究图'}});
  send({type:'BEGIN',runId:'r2'});
  send({type:'ACCEPT',runId:'r2'});
  send({type:'RESULT',runId:'r2',candidateId:'ui-id',version:{id:'v2',format:'png',url:'data:image/png;base64,AQID',jobCandidateId:0}});
  send({type:'FINISH',runId:'r2'});
  send({type:'CREATE_TASK',id:'third'});
  send({type:'RENAME',title:'丙图'});
  send({type:'SAVE_SVG',versionId:'v3',runId:'r3',url});
  const versions = versionsOf(ctx.state());
  versions.find(v=>v.id==='v1').resultId = resultId;
  const run = ctx.state().tasks.find(t=>t.id==='second').runs[0];
  run.execution = {jobId:'original-job',simulation:false};
  return ctx;
}
function mount(Component, ctx, props = {}) {
  let closed = false;
  const args = {state:ctx.state(),base,userId,saveSvg:ctx.saveSvg,dispatch:ctx.dispatch,onClose:()=>{closed=true;},...props};
  render(h(Suspense, {fallback:'loading'}, h(Component,args)));
  return () => closed;
}
const button = name => screen.getByRole('button',{name});
const choose = (name,option) => {
  fireEvent.click(screen.getByRole('combobox',{name}));
  fireEvent.click(screen.getByRole('option',{name:option}));
};
function intercept(t, answer) {
  const calls=[];
  t.mock.method(globalThis,'fetch',async (address,options)=>{
    if(String(address).startsWith('data:'))return originalFetch(address,options);
    assert.equal(address,base+'/paperbanana-api');
    assert.equal(options.headers['X-Workspace-Account'],userId);
    assert.equal(options.headers['X-Tuyan-Figure-Export'],'1');
    assert.ok(options.signal instanceof AbortSignal);
    const body=JSON.parse(options.body);calls.push(body);
    return Response.json({code:0,...await answer(body)});
  });
  return calls;
}

test('project entries and canvas open the same composer for the current paper',async()=>{
  const ctx=paper(), opened=[];
  ctx.dispatch({type:'SELECT_TASK',id:'first'});
  render(h(EntitlementProvider,{tier:'plus'},h(TaskWorkspace,{state:ctx.state(),dispatch:ctx.dispatch,onComposePanels:id=>opened.push(id)})));
  const folder = await screen.findByRole('group',{name:'代谢研究'});
  fireEvent.click(within(folder).getByRole('button',{name:'论文拼版'}));
  fireEvent.click(button('论文项目：代谢研究'));
  fireEvent.click(await screen.findByRole('menuitem',{name:'论文拼版'}));
  assert.deepEqual(opened,['paper','paper']);
  cleanup();
  render(h(WorkspaceSvgEditor,{tier:'plus',taskId:'first',version:selectedVersion(ctx.state()),base,userId,onComposePanels:()=>opened.push('canvas')}));
  await screen.findByLabelText('SVG 直接编辑画布');
  fireEvent.click(button('画布与拼版'));fireEvent.click(button('论文拼版'));
  assert.equal(opened.at(-1),'canvas');
});

test('project selection resolves account and job sources, replaces one panel across tasks, then saves to that project',async t=>{
  const ctx=paper(), before=structuredClone(ctx.state().tasks);
  const calls=intercept(t,()=>({svg,warnings:['核对坐标单位','低于 300 DPI'],degradations:['含位图','低于 300 DPI'],
    composition:{layout:'1x2',widthMm:120,kind:'mixed',panels:[{label:'(a)'},{label:'(b)',effectiveDpi:152}]}}));
  const closed=mount(WorkspacePanelComposer,ctx,{projectId:'paper'});
  const first=await screen.findByRole('checkbox',{name:/甲图/});
  fireEvent.click(first);fireEvent.click(screen.getByRole('checkbox',{name:/乙图/}));
  choose('面板标号','(a) / (b) / (c)');
  fireEvent.click(button('拼版预览'));
  await screen.findByRole('img',{name:'拼版结果'});
  assert.equal(calls[0].action,'composeFigurePanels');
  assert.equal(calls[0].labelStyle,'paren');
  assert.equal(calls[0].projectId,'paper');
  assert.equal(calls[0].widthMm,120);
  assert.deepEqual(calls[0].panels,[{resultId},{jobId:'original-job',candidateId:0}]);
  assert.match(screen.getByRole('alert').textContent,/核对坐标单位.*低于 300 DPI.*含位图/);
  assert.equal(screen.getByRole('alert').textContent.match(/300 DPI/g).length,1);
  assert.deepEqual(ctx.state().tasks,before);
  choose(/替换面板 \(b\).*152 DPI/,/其他任务 · 丙图/);
  await waitFor(()=>assert.equal(calls.length,2));
  assert.equal(calls[1].replaceIndex,1);
  assert.deepEqual(selectedPanels(calls[1]),[{resultId},{svg}]);
  await waitFor(()=>assert.equal(button('保存并进入画布').disabled,false));
  fireEvent.click(button('保存并进入画布'));
  await waitFor(()=>assert.ok(closed()));
  const saved=ctx.state(), task=currentTask(saved), v=selectedVersion(saved);
  assert.equal(task.projectId,'paper');assert.equal(task.path,'svg');
  assert.equal(saved.projects[0].figureOrder.at(-1),task.id);
  assert.equal(v.origin,'论文拼版');assert.equal(v.vectorEngineUsed,'composition');
  assert.equal(currentDraft(saved).settings.simple.figureStyle.widthMm,120);
  assert.equal(v.parentId,null);assert.deepEqual(saved.tasks.slice(1),before);
  assert.match(task.runs[0].input.text,/152 DPI/);
});

test('anonymous panel fallback ignores account ids, display thumbnails and simulated job ids',async()=>{
  const ctx=paper(), choices=panelChoices(ctx.state());
  for(const item of choices.values()){
    item.version.thumbUrl='data:image/png;base64,AAAA';
    if(item.run.execution)item.run.execution.simulation=true;
  }
  const payload=await compositionPayload({layout:'1x2',panels:[{id:'first:v1'},{id:'second:v2'}]},choices,{base});
  assert.deepEqual(payload.panels,[{svg},{pngBase64:'AQID'}]);
  await assert.rejects(compositionPayload({panels:[{id:'gone'}]},choices,{base}),/不可用/);
});

test('a 2–5 MiB composition keeps its original bytes and offers publication export without mounting the editor',async t=>{
  const large=svg.replace('</svg>','<!--'+'x'.repeat(MAX_SVG_BYTES)+'--></svg>');
  assert.throws(()=>parseSvg(large),/2 MiB/);
  assert.throws(()=>parsePublicationSvg(large+' '.repeat(3*1024*1024)),/5 MiB/);
  assert.throws(()=>parsePublicationSvg(large.replace('<rect','<rect onclick="bad()"')),/事件/);
  const ctx=paper();intercept(t,()=>({svg:large,warnings:['超过 Web 编辑器 2 MiB 上限，可下载 SVG 原件。'],degradations:[]}));
  const closed=mount(WorkspacePanelComposer,ctx,{projectId:'paper'});
  fireEvent.click(await screen.findByRole('checkbox',{name:/甲图/}));
  fireEvent.click(screen.getByRole('checkbox',{name:/乙图/}));fireEvent.click(button('拼版预览'));
  await screen.findByText(/2 MiB.*下载 SVG.*出版级导出/);
  assert.equal(screen.getByRole('alert').textContent.match(/2 MiB/g).length,1);
  fireEvent.click(button('保存至工作区'));
  await waitFor(()=>assert.ok(closed()));
  cleanup();
  const v=selectedVersion(ctx.state());
  assert.equal(decodeURIComponent(v.url.split(',')[1]),large);
  render(h(WorkspaceSvgEditor,{version:v,base,userId,taskId:currentTask(ctx.state()).id}));
  await screen.findByRole('region',{name:'出版用 SVG'});
  assert.equal(screen.queryByLabelText('SVG 直接编辑画布'),null);
  fireEvent.click(button('出版级导出'));
  await screen.findByRole('dialog',{name:'出版级导出'});
});

test('oversize mixed publication sends the exact PNG separately, keeping fitted bounds, journal defaults, vector labels and paint order',async t=>{
  // Real 100x100 PNG header (24 bytes -> 32 base64 chars) padded past MAX_SVG_BYTES.
  const pngHeader=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,100,0,0,0,100]).toString('base64');
  const bytes=pngHeader+'A'.repeat(MAX_SVG_BYTES)+'=';
  const source='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="175mm" height="70mm" viewBox="0 0 1600 640">'+
    '<rect width="100%" height="100%" fill="white"/><g data-panel="a" data-tuyan-id="panel-0"><text x="32" y="70">a</text>'+
    '<image x="32" y="82" width="756" height="544" preserveAspectRatio="xMidYMid meet" xlink:href="data:image/png;base64,'+bytes+'"/></g>'+
    '<g data-panel="b" data-tuyan-id="panel-1"><text>b</text>'+svg+'</g><text>Independent scales</text></svg>';
  const version={id:'mixed',format:'svg',vectorEngineUsed:'composition',origin:'论文拼版',url:'data:image/svg+xml,'+encodeURIComponent(source)};
  const calls=intercept(t,()=>({file:{filename:'paper.pdf',mimeType:'application/pdf',base64:'AA=='},widthMm:175,heightMm:70}));
  t.mock.method(URL,'createObjectURL',()=>'blob:paper');
  t.mock.method(window.HTMLAnchorElement.prototype,'click',()=>{});
  const journalSelection={...defaultJournalSelection('nature'),widthMm:175};
  render(h(WorkspaceSvgEditor,{tier:'pro',version,base,userId,taskId:'paper',figureTools:{defaults:{widthMm:175,journalSelection}}}));
  await screen.findByRole('region',{name:'出版用 SVG'});
  fireEvent.click(button('出版级导出'));
  const dialog=within(await screen.findByRole('dialog',{name:'出版级导出'}));
  const exportBtn=await dialog.findByRole('button',{name:/^导出 (PDF|EPS|SVG)$/});
  await waitFor(()=>assert.equal(exportBtn.disabled,false));
  fireEvent.click(exportBtn);
  await dialog.findByText(/已下载 paper\.pdf/);
  assert.equal(calls.length,1);
  const [call]=calls;
  assert.equal(call.action,'exportFigure');assert.equal(call.widthMm,175);assert.equal(call.source.kind,'layered');
  assert.deepEqual(call.journalSelection,journalSelection);
  const {layers,width,height}=call.source.layeredDocument;
  assert.deepEqual([width,height],[1600,640]);
  assert.deepEqual(layers.map(l=>l.kind),['svg','raster','svg']);
  assert.equal(layers[1].imageBase64,bytes);
  // 100x100 square PNG fitted inside 756x544 slot with xMidYMid meet -> 544x544 centered at x = 32 + (756 - 544)/2 = 138.
  assert.deepEqual(['x','y','width','height'].map(k=>layers[1][k]),[138,82,544,544]);
  assert.match(layers[0].svgContent,/>a<\/text>/);
  assert.match(layers[2].svgContent,/>b<\/text>.*<rect.*Independent scales/);
  assert.ok(!layers.some(layer=>layer.svgContent?.includes('data:image')));
  // Never detach a raster whose position, dimensions or effects cannot be reproduced.
  const small=source.replace(bytes,pngHeader);
  assert.equal(compositionDocument(source.replace(bytes,'AQID')),undefined);
  assert.equal(compositionDocument(small.replace('<g ','<g transform="translate(1 2)" ')),undefined);
  assert.equal(compositionDocument(small.replace('<image ','<image opacity=".2" ')),undefined);
  assert.throws(()=>compositionDocument(small.replace('<g ','<g onclick="bad()" ')),/事件/);
});

function table(file, path='svg') {
  const ctx=context(newWorkspace('chart'));
  ctx.dispatch({type:'SET_PATH',path});
  ctx.dispatch({type:'EDIT_DRAFT',patch:{text:'原来的绘图意图',attachments:[{...file,purpose:'research'}]}});
  return ctx;
}
const plot = {svg,vectorEngineUsed:'plot',sourceCode:{language:'python',content:'print(1)',filename:'figure.py'},
  summary:{usedRows:7,inputRows:8,droppedRows:1,svgHash:'svg-hash',codeHash:'code-hash'},warnings:['缺失值已跳过']};

test('SVG or data figure with a local table gets a non-submitting direct-plot action, including mobile',()=>{
  const ctx=table({format:'csv',filename:'data.csv',id:'local'},'png');
  let opened=0,submitted=0;
  const app=mobile=>h(TaskComposer,{state:ctx.state(),dispatch:ctx.dispatch,onMapTable:()=>opened++,onSubmit:()=>submitted++,mobile});
  const view=render(app(false));assert.equal(screen.queryByRole('button',{name:/表格快速绘图/}),null);
  currentDraft(ctx.state()).settings.simple.figureTypeId='bar';
  view.rerender(app(false));fireEvent.click(button('表格快速绘图（零模型费）'));
  ctx.dispatch({type:'SET_PATH',path:'svg'});view.rerender(app(true));
  assert.equal(screen.queryByRole('button',{name:/表格快速绘图/}),null);
  ctx.dispatch({type:'ADD_ATTACHMENTS',attachments:[{id:'a',format:'xlsx',filename:'new.xlsx'}]});
  view.rerender(app(true));fireEvent.click(button('表格快速绘图（零模型费）'));
  assert.equal(opened,2);assert.equal(submitted,0);
});

test('verified browser CSV supplies all rows, saves Python and provenance into the same task and preserves the prior draft',async t=>{
  const text='组别,温度\n'+Array.from({length:8},(_,i)=>'组'+i+','+(i===3?'':i)).join('\n');
  const file=await saveBrowserMaterial(ORIGINAL_SCOPE,new File([text],'实验.csv'));
  const ctx=table(file,'png');
  const calls=intercept(t,()=>plot);
  const closed=mount(WorkspaceTablePlot,ctx);
  fireEvent.click(await screen.findByRole('button',{name:'零模型费直出矢量图'}));
  await waitFor(()=>assert.ok(closed()));
  assert.equal(calls.length,1);
  assert.equal(calls[0].action,'renderMappedPlot');assert.equal(calls[0].table.rows.length,8);
  assert.deepEqual(calls[0].table.rows[7],['组7','7']);
  assert.deepEqual(Object.keys(calls[0]).sort(),['action','mapping','table']);
  const state=ctx.state(), v=selectedVersion(state), task=currentTask(state);
  assert.equal(task.path,'svg');assert.equal(task.id,'chart');assert.equal(v.vectorEngineUsed,'plot');
  assert.equal(v.origin,'表格绘图');assert.equal(v.sourceCode.content,'print(1)');
  assert.equal(task.branches.png.draft.text,'原来的绘图意图');
  assert.equal(currentDraft(state).settings.simple.figureTypeId,'bar');assert.match(v.review,/7 \/ 8 行/);
  versionsOf(state)[0].resultId=resultId;
  assert.equal(selectedVersion(cleanWorkspace(state)).sourceCode.filename,'figure.py');
  cleanup();render(h(WorkspaceExecutionDetails,{task,userId}));
  assert.match(screen.getByText(/code-hash/).textContent,/横轴 组别.*纵轴 温度/);
  assert.ok(button('下载 Python 源码'));
});

test('TSV and remote sheet references use disjoint payloads, and AI customization updates only the targeted draft',async t=>{
  const material={id:'local',text:'时间\t数值\t组\n1\t3\tA\n2\t2\tB',format:'tsv',filename:'进度.tsv'};
  const ctx=table(material);
  const mapping={xColumn:'时间',yColumn:'数值',figureTypeId:'line'};
  assert.deepEqual((await mappedPayload(material,mapping)).table.rows[1],['2','2','B']);
  assert.deepEqual(await mappedPayload({...material,status:'uploaded',id:'uploaded-id'},mapping,'汇总'),
    {materialFileId:'uploaded-id',mapping,sheet:'汇总'});
  const calls=intercept(t,()=>plot);
  const closed=mount(WorkspaceTablePlot,ctx);
  await screen.findByRole('region',{name:'表格列映射'});
  choose('图型','折线图');choose('横轴列','时间');choose('纵轴列','数值');choose('分组列','组');
  choose('目标栏宽','双栏 175 mm');choose('出版色板',/Okabe/i);
  fireEvent.click(button('切到 AI 深度定制'));
  await waitFor(()=>assert.ok(closed()));
  assert.equal(calls.length,0);
  const draft=currentDraft(ctx.state()), settings=draft.settings.simple;
  assert.match(draft.text,/原来的绘图意图\n进度.tsv.*折线图.*横轴 时间.*纵轴 数值.*分组 组.*175 mm/);
  assert.equal(draft.attachments[0].id,'local');assert.equal(settings.figureTypeId,'line');
  assert.equal(settings.figureStyle.widthMm,175);assert.equal(settings.figureStyle.palette,'okabe_ito');
  assert.equal(settings.vectorEngine,'plot');
});

test('real multi-sheet XLSX selector supplies the chosen full worksheet rather than the first preview',async t=>{
  const zip=new JSZip();
  zip.file('xl/workbook.xml','<workbook xmlns:r="urn:rel"><sheets><sheet name="甲" r:id="one"/><sheet name="乙" r:id="two"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="one" Target="worksheets/1.xml"/><Relationship Id="two" Target="worksheets/2.xml"/></Relationships>');
  for(const i of [1,2])zip.file('xl/worksheets/'+i+'.xml','<worksheet><c r="A1"><v>样本</v></c><c r="B1"><v>分数</v></c><c r="A2"><v>x</v></c><c r="B2"><v>'+i+'</v></c></worksheet>');
  const file=await saveBrowserMaterial(ORIGINAL_SCOPE,new File([await zip.generateAsync({type:'uint8array'})],'记录.xlsx'));
  const ctx=table(file), calls=intercept(t,()=>plot);
  const closed=mount(WorkspaceTablePlot,ctx);
  await screen.findByRole('combobox',{name:'工作表'});choose('工作表','乙');
  fireEvent.click(button('零模型费直出矢量图'));
  await waitFor(()=>assert.ok(closed()));
  assert.deepEqual(calls[0].table,{headers:['样本','分数'],rows:[['x','2']]});
  assert.ok(!('sheet' in calls[0]));assert.match(currentTask(ctx.state()).runs[0].input.text,/工作表 乙/);
});

test('the first uploaded sheet is named in provenance, and workbook actions remain locked in flight',async t=>{
  const text=['初稿','修订'].map(name=>'[工作表：'+name+']\nA1: "时间"\nB1: "值"\nA2: "1"\nB2: "20"').join('\n');
  const ctx=table({id:'local',format:'xlsx',filename:'初验.xlsx',text,materialFileId:'original-book'});
  const {promise,resolve}=Promise.withResolvers();
  const calls=intercept(t,()=>promise);
  const closed=mount(WorkspaceTablePlot,ctx);
  const renderButton=await screen.findByRole('button',{name:'零模型费直出矢量图'});
  fireEvent.click(renderButton);
  await waitFor(()=>assert.equal(calls.length,1));
  assert.equal(calls[0].sheet,'初稿');
  assert.equal(calls[0].materialFileId,'original-book');
  assert.ok(!('table' in calls[0]));
  assert.ok(screen.getByRole('combobox',{name:'工作表'}).disabled);
  assert.ok(button('切到 AI 深度定制').disabled);
  assert.ok(renderButton.disabled);
  fireEvent.click(renderButton);
  await act(async()=>resolve(plot));
  await waitFor(()=>assert.ok(closed()));
  assert.equal(calls.length,1);
  assert.match(currentTask(ctx.state()).runs[0].input.text,/工作表 初稿/);
});

test('closing the mapping dialog aborts a pending plot without writing to a different task',async t=>{
  const ctx=table({id:'local',format:'csv',filename:'实验.csv',text:'x,y\n1,2\n2,3'});
  const {promise,resolve}=Promise.withResolvers();
  let signal;
  t.mock.method(globalThis,'fetch',async (_,options)=>{signal=options.signal;return promise;});
  mount(WorkspaceTablePlot,ctx);
  fireEvent.click(await screen.findByRole('button',{name:'零模型费直出矢量图'}));
  await waitFor(()=>assert.ok(signal));
  cleanup();
  ctx.dispatch({type:'CREATE_PROJECT',id:'p',patch:{title:'新项目'}});
  ctx.dispatch({type:'CREATE_TASK',id:'second',projectId:'p'});
  assert.equal(signal.aborted,true);
  await act(async()=>resolve(Response.json({code:0,...plot})));
  assert.equal(versionsOf(ctx.state()).length,0);
  assert.equal(ctx.state().selectedTaskId,'second');
});

test('server references survive missing thumbnails and replacement never fetches a discarded local original',async t=>{
  const ctx=paper(), versions=versionsOf(ctx.state());
  const account=versions.find(v=>v.id==='v1');
  account.loadError='本机副本不可用';delete account.url;
  const local=versions.find(v=>v.id==='v3');
  local.url='blob:gone';
  assert.equal(panelChoices(ctx.state()).has('first:v1'),false);
  const items=panelChoices(ctx.state(),null,userId);
  assert.equal(items.has('first:v1'),true);
  t.mock.method(globalThis,'fetch',async()=>assert.fail('discarded source must not be read'));
  const payload=await compositionPayload({layout:'1x2',panels:[{id:'first:v1'},{id:'third:v3'}],
    replaceIndex:1,replacement:{id:'second:v2'}},items,{base,userId});
  assert.deepEqual(selectedPanels(payload),[{resultId},{jobId:'original-job',candidateId:0}]);
});

test('dense outputs use the publication cap without relaxing the editor or skipping the last element safety check',()=>{
  const dense=svg.replace('<rect width="6" height="4"/>','<g/>'.repeat(11999));
  const add=more=>dense.replace('</svg>',more+'</svg>');
  // The SVG root counts too. Only publishing may exceed 12,000 elements.
  assert.throws(()=>parseSvg(add('<g/>')),/元素过多/);
  assert.throws(()=>parseFigureOutput(add('<g onclick="bad()"/>')),/事件/);
  const full=parseFigureOutput(add('<g/>'.repeat(8000)));
  assert.match(full.editorLimit,/12,000/);
  assert.equal(full.svg.match(/<g\b/g).length,19999);
  assert.throws(()=>parseFigureOutput(add('<g/>'.repeat(8001))),/20,000/);
});
