import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { afterEach } from 'node:test';
import { createElement as h, Suspense, useReducer } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { indexedDB } from 'fake-indexeddb';
import { defaultJournalSelection } from '../../../packages/api/src/journal-rules.js';
import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx';
import { newWorkspace, currentDraft, selectedVersion, workspaceReducer } from '../src/workspace/workspaceState.js';
import { generationProgressSnapshot } from '../src/workspace/generationProgress.js';
import WorkspaceFrame, { WorkspaceFooterSlot } from '../src/workspace/WorkspaceFrame.jsx';
import WorkspaceFigureTool from '../src/workspace/WorkspaceFigureTool.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import WorkspacePanelComposer from '../src/workspace/WorkspacePanelComposer.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import ResultWorkspace from '../src/workspace/ResultWorkspace.jsx';
import GenerationCanvas from '../src/workspace/GenerationCanvas.jsx';
import CaptionConsistencyDialog from '../src/components/CaptionConsistencyDialog.jsx';
import PublicationExportDialog from '../src/components/PublicationExportDialog.jsx';
import JournalEntry from '../src/components/JournalEntry.jsx';
import { confirmDownload } from '../src/components/DownloadConfirmation.jsx';

window.matchMedia = media => ({ media, matches:false, addEventListener(){}, removeEventListener(){} });
window.indexedDB = indexedDB;
afterEach(cleanup);
const css = name => readFileSync(new URL('../src/workspace/' + name + '.css', import.meta.url),'utf8');
const button = name => screen.getByRole('button',{name});
const click = name => fireEvent.click(button(name));
const escape = () => fireEvent.keyDown(document,{key:'Escape'});
const timeout = {timeout:5000};
const reduce = (state, ...actions) => actions.reduce(workspaceReducer,state);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 160"><rect id="sample" width="80" height="40" fill="rgb(12,34,56)" stroke="#abc"/></svg>';
function completed(path='png') {
  const url = path === 'svg' ? 'data:image/svg+xml,'+encodeURIComponent(svg) : 'data:image/png;base64,AA==';
  const state = newWorkspace('paper');
  currentDraft(state).settings.simple.candidates=2;
  return reduce(state, {type:'SET_PATH',path}, {type:'EDIT_DRAFT',patch:{text:'Methods'}},
    {type:'BEGIN',runId:'first'}, {type:'ACCEPT',runId:'first'},
    ...['A','B'].map(label => ({type:'RESULT',runId:'first',candidateId:label,label,version:{id:label,url,format:path}})),
    {type:'FINISH',runId:'first'}, {type:'VIEW',versionId:'B'});
}
function Workspace({initial, ...props}) {
  const [state,dispatch] = useReducer(workspaceReducer,initial);
  return h(EntitlementProvider,{tier:'pro'}, h(TaskWorkspace,{state,dispatch,onFiles(){},onSubmit:assert.fail,
    renderFigureTool:(kind,version,run,onClose,options)=>h(WorkspaceFigureTool,{kind,version,run,onClose,...options}),
    ...props}));
}

test('F05: 390px figure fit uses a reserved preview and tool row on both sites, also after a failed revision', async t => {
  const results = css('workspaceResults');
  assert.doesNotMatch(results,/:has\(\.tw-download-choices\)/);
  assert.match(results,/\.tw-result-toolbar \.tw-result-actions>button,[^{]+\{ min-height:42px; min-width:42px/);
  assert.doesNotMatch(results,/button:nth-child\([^)]+\)\s*\{[^}]*min-width:36px/);
  assert.match(results,/\.tw-main>\.tw-results:not\(\.is-editing\)[^{]*\{[^}]*flex:1 0 auto/);
  // Feed the real fit calculation a 390px viewport minus the two gutters,
  // with the minimum height minus its toolbar. Chrome checks actual hit testing.
  const reserved = Number(results.match(/\.tw-results \.tw-canvas\.is-generating \{[^}]*min-height:(\d+)px/)[1]);
  const gutters = Number(css('workspace').match(/\.tw-results\{padding:0 (\d+)px 5px/)[1]);
  t.mock.getter(HTMLElement.prototype,'clientWidth',()=>390-2*gutters);
  t.mock.getter(HTMLElement.prototype,'clientHeight',()=>reserved-46);
  const failed = reduce(completed(),{type:'EDIT_DRAFT',patch:{text:'Revise'}},{type:'BEGIN',runId:'failed'},
    {type:'ACCEPT',runId:'failed'},{type:'FINISH',runId:'failed',error:'Failure'});
  render(h(Workspace,{initial:failed}));
  await screen.findByRole('button',{name:'全屏预览'},timeout);
  const img=document.querySelector('.tw-figure-stage img');
  Object.defineProperties(img,{naturalWidth:{value:2000},naturalHeight:{value:1160}});
  fireEvent.load(img);
  assert.ok(parseFloat(img.style.width)>=300);
  assert.ok(document.querySelector('.tw-run-status.is-error'));
  assert.ok(button('全屏预览').closest('.tw-results').nextElementSibling.classList.contains('tw-docked'));
  click('全屏预览');
  assert.ok(screen.getByRole('dialog'));
});

test('P0-3: one completed bar, inline target and explicit versus confirmed CN downloads',async()=>{
  const records=[];
  render(h(Workspace,{initial:completed(),onDownload:async(v,mode)=>{
    if(mode==='explicit'||await confirmDownload())records.push([v.id,mode]);
  }}));
  const bar = await screen.findByRole('button',{name:'导出 / 下载'},timeout);
  assert.equal(document.querySelectorAll('.tw-result-toolbar').length,1);
  assert.equal(document.querySelector('.tw-run-status,.tw-target'),null);
  assert.ok(button('执行详情').closest('.tw-result-toolbar'));
  assert.ok(screen.getByLabelText('当前修改对象').closest('.tw-composer-topline'));
  assert.ok(screen.getByAltText('修改目标缩略图'));
  assert.equal(screen.queryByRole('button',{name:'无显式水印原图'}),null);
  fireEvent.click(bar);
  click('带 AI 标识下载');
  await waitFor(()=>assert.deepEqual(records,[['B','explicit']]));
  fireEvent.click(bar);
  click('无显式水印原图');
  const accept=await screen.findByRole('button',{name:'确认下载原图'});
  assert.equal(accept.disabled,true);
  assert.equal(records.length,1);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(accept);
  await waitFor(()=>assert.deepEqual(records,[['B','explicit'],['B','none']]));
});

test('P2-10: only an active Global canvas hides the footer, CN retains both filings',()=>{
  for(const [origin,global] of [['https://tuyansci.cn',false],['https://tuyanlab.com',true]]) {
    const frame = activeCanvas=>h(WorkspaceFrame,{origin},h(WorkspaceFooterSlot,{activeCanvas}));
    const view=render(frame(false));
    assert.ok(screen.getByRole('contentinfo'));
    view.rerender(frame(true));
    assert.equal(!!screen.queryByRole('contentinfo'),!global);
    if(!global) for(const name of [/浙ICP备/,/浙公网安备/]) assert.ok(screen.getByRole('link',{name}));
    view.rerender(frame(false));
    assert.ok(screen.getByRole('contentinfo'));
    view.unmount();
  }
});

test('F21: fresh vector task starts with the prompt and enters the flex editor only on request',async()=>{
  const initial=workspaceReducer(newWorkspace('blank'),{type:'SET_PATH',path:'svg'});
  render(h(Workspace,{initial,renderSvgEditor:()=>h('div',null,'Vector editor')}));
  assert.ok(screen.getByLabelText('绘图要求'));
  assert.equal(screen.queryByText('Vector editor'),null);
  click('打开空白矢量画布');
  await screen.findByText('Vector editor');
  assert.ok(screen.getByLabelText('绘图要求').closest('.tw-docked'));
  assert.match(css('workspaceSvg'),/\.tw-canvas\.is-editing \.svg-viewport \{[^}]*flex:1; min-height:280px; height:auto/);
});

test('F21 / P2-9: live SVG header, RGB normalization without a write, named swatches and prompt insertion',async()=>{
  const state=completed('svg');
  const entityBindings=[{id:'iron',color:'#0072B2',label:'Fe-N4'}];
  state.projects=[{id:'project',title:'Paper',kind:'paper',visualProfile:{entityBindings,palettes:{categorical:'okabe_ito'}}}];
  state.tasks[0].projectId='project';
  let saves=0;
  render(h(Workspace,{initial:state,projectLock:true,renderSvgEditor:(version,{entityBindings})=>
    h(WorkspaceSvgEditor,{version,entityBindings,figureTools:{},taskId:'paper',base:'https://example.test',onSave(){saves++;}})}));
  await screen.findByLabelText('SVG 直接编辑画布',{},timeout);
  assert.equal(document.querySelector('.tw-editor-actions'),null);
  assert.ok(button('投稿预检').closest('.tw-result-toolbar'));
  click('导出 / 下载');
  assert.ok(button('导出当前稿'));
  assert.ok(button('出版级导出'));
  escape();
  click('图层 / 对象'); click('对象：矩形 · sample');
  assert.equal(screen.getByRole('textbox',{name:'填充'}).value,'#0C2238');
  assert.equal(screen.getByRole('textbox',{name:'描边'}).value,'#AABBCC');
  fireEvent.blur(screen.getByRole('textbox',{name:'填充'}));
  assert.equal(saves,0);
  for(const field of ['填充','描边'])assert.ok(button(field+' · Fe-N4 #0072B2'));
  click('已锁定 1 个对象配色');
  fireEvent.click(screen.getByRole('menuitem',{name:'Fe-N4'}));
  assert.match(screen.getByLabelText('修改要求').value,/Fe-N4/);
});

test('P1-6: four evidence-based steps, non-live timer and immediate preview handoff',()=>{
  const run={id:'live',accepted:true,createdAt:Date.now()-12500};
  const props=stages=>({run,taskId:'t',progress:generationProgressSnapshot({status:'running',stages},{taskId:'t',runId:run.id})});
  const view=render(h(GenerationCanvas,props([{type:'planner',duration_ms:4500}])));
  assert.equal(screen.getAllByRole('listitem').length,4);
  assert.ok(screen.getByText('4.5 s'));
  assert.equal(screen.getByRole('timer').getAttribute('aria-live'),'off');
  assert.equal(screen.getByText('构图规划').parentElement.getAttribute('aria-current'),'step');
  view.rerender(h(GenerationCanvas,props([{type:'render',image:{url:'/image.png'}}])));
  assert.equal(document.querySelector('.tw-figure-stage img').getAttribute('src'),'/image.png');
  assert.equal(screen.queryByRole('timer'),null);
});

test('F13: inspecting A does not rename the running B v2 target',()=>{
  const state=reduce(completed(),{type:'EDIT_DRAFT',patch:{text:'Revise'}},{type:'BEGIN',runId:'revision'},
    {type:'ACCEPT',runId:'revision'},{type:'RESULT',runId:'revision',version:{id:'B2',format:'png',url:'/B2.png'}},
    {type:'FINISH',runId:'revision'},{type:'VIEW',versionId:'B2'},{type:'EDIT_DRAFT',patch:{text:'Recolor'}},
    {type:'BEGIN',runId:'live'},{type:'ACCEPT',runId:'live'},{type:'VIEW',versionId:'A'});
  const executionProgress=generationProgressSnapshot({stages:[{type:'rendering'}]},{taskId:'paper',runId:'live'});
  render(h(ResultWorkspace,{state,executionProgress,dispatch(){}}));
  assert.equal(document.querySelector('.tw-running-target').textContent,'B v2 · 渲染中');
  assert.match(document.querySelector('.tw-version-label').textContent,/查看中 A v1/);
  assert.match(css('workspaceResults'),/\.tw-run-status>\.tw-running-target \{[^}]*flex:none; white-space:nowrap/);
});

test('F14: caption edits survive Escape, stay with their version and undo regeneration without storing the manuscript',async()=>{
  render(h(Workspace,{initial:completed()}));
  async function open(){
    click('图注与核对');
    return screen.findByRole('textbox',{name:'English Caption'},timeout);
  }
  const original=await open();
  fireEvent.change(original,{target:{value:'Edited B'}});
  fireEvent.change(screen.getByLabelText('中文图注'),{target:{value:'修改图注 B'}});
  fireEvent.change(screen.getByLabelText('正文引用段落'),{target:{value:'Do not retain'}});
  escape();
  await waitFor(()=>assert.equal(screen.queryByRole('dialog'),null));
  assert.equal((await open()).value,'Edited B');
  assert.equal(screen.getByLabelText('正文引用段落').value,'');
  click('重新生成草稿');
  click('重新生成草稿');
  click('撤销重新生成');
  assert.equal(screen.getByLabelText('中文图注').value,'修改图注 B');
  escape();
  click('查看候选 A · v1');
  assert.notEqual((await open()).value,'Edited B');
});

test('F14: unread, invalid and empty local SVG evidence never passes; retry reads again',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async()=>new Response(++calls===1?'broken':svg));
  for(const [url,status] of [['https://example.test/a.svg','未读取'],['blob:local','读取失败（可重试）']]){
    const view=render(h(CaptionConsistencyDialog,{version:{format:'svg',url},onClose(){}}));
    await screen.findByText(status);
    assert.equal(screen.queryByText('通过'),null);
    if(url.startsWith('blob:')){
      click('重试');
      await screen.findByText(/无可核矢量文字/);
      assert.equal(screen.queryByText('通过'),null);
    }
    view.unmount();
  }
  assert.equal(calls,2);
});

test('F23: a replaced source invalidates the previous preflight even when the version id is unchanged',()=>{
  function renderFigureTool(kind, version, run, close, options){
    return kind==='preflight' ? h('button',{onClick:()=>options.onExport('tiff',175,{dpi:600})},'Apply preset')
      : h('output',null,JSON.stringify(options.exportPreset));
  }
  const make=state=>h(ResultWorkspace,{state,dispatch(){},renderFigureTool});
  const view=render(make(completed()));
  click('投稿预检');
  click('Apply preset');
  assert.deepEqual(JSON.parse(document.querySelector('output').textContent),{format:'tiff',widthMm:175,dpi:600});
  const replaced=completed();
  replaced.tasks[0].branches.png.groups[0].candidates[1].versions[0].url='data:image/png;base64,AQ==';
  view.rerender(make(replaced));
  assert.equal(document.querySelector('output'),null);
  click('导出 / 下载');
  click('出版级导出');
  assert.equal(document.querySelector('output').textContent,'null');
});

test('F15: raster formats disclose embedding including on upgrade and offer the layering handoff',()=>{
  let clicked=false;
  render(h(PublicationExportDialog,{tier:'free',initialFormat:'pptx',target:{version:{format:'png'}},onEditLayers:()=>{clicked=true;},onClose(){}}));
  assert.equal(screen.getAllByText('整图嵌入').length,4);
  assert.doesNotMatch(document.body.textContent,/矢量|分层|可编辑/);
  click(/图层编辑/);
  assert.ok(clicked);
});

test('F20: compare is read-only until a side is chosen, with surviving drafts on both sides',async()=>{
  const initial = reduce(completed(),{type:'EDIT_DRAFT',patch:{text:'keep B'}},{type:'VIEW',versionId:'A'},
    {type:'EDIT_DRAFT',patch:{text:'keep A'}},{type:'VIEW',versionId:'B'});
  render(h(Workspace,{initial}));
  click('比较');
  escape();
  assert.equal(screen.getByLabelText('修改要求').value,'keep B');
  for(const prompt of ['keep A','keep B']){
    click('比较');
    const panels=within(screen.getByRole('dialog')).getAllByRole('figure');
    assert.equal(panels.length,2);
    assert.equal(document.querySelectorAll('.tw-compare .tw-figure-viewport').length,2);
    fireEvent.click(within(panels[1]).getByRole('button',{name:'以此版修改'}));
    assert.equal(screen.getByLabelText('修改要求').value,prompt);
  }
});

test('F22: multi-panel assembly starts with the exact current task and version, requiring a second panel',async()=>{
  const state=completed();
  render(h(Suspense,null,h(WorkspacePanelComposer,{state,initialId:'paper:'+selectedVersion(state).id,onClose(){}})));
  const checked=await screen.findByRole('checkbox',{checked:true,name:/B · v1/},timeout);
  assert.match(checked.closest('li').textContent,/PNG/);
  assert.ok(checked.closest('details').open);
  assert.equal(document.querySelector('.mp-dialog .tw-figure-primary').disabled,true);
});

test('P2-9: opening a journal with a visual style shows its specimen and all five palette roles',async()=>{
  render(h(JournalEntry,{value:defaultJournalSelection('nature'),initialJournalId:'nature',onChange(){}}));
  fireEvent.click(document.querySelector('.journal-entry'));
  await waitFor(()=>assert.equal(document.querySelectorAll('.jsg-entry .jsg-swatches').length,5),timeout);
  assert.match(document.querySelector('.jsg-entry img').src,/^data:image\/svg\+xml/);
});
