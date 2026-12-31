import test, {afterEach} from 'node:test';
import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx';
import assert from 'node:assert/strict';
import React from 'react';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {categories, palettes, templates} from '../src/infographic/templates.js';
import {FONT, renderInfographic} from '../src/infographic/render.js';
import {sanitizeInfographic} from '../src/infographic/safeSvg.js';
import {parseSvg, selectionOwner} from '../src/lib/svgDocument.js';
import {layeredDocumentToSvg, svgToLayeredDocument} from '../src/lib/layeredDocument.js';
import {SCIENTIFIC_ICONS, searchScientificIcons} from '../src/lib/scientificIcons.js';
import {currentDraft, newWorkspace, workspaceReducer, selectedVersion} from '../src/workspace/workspaceState.js';
import {saveWorkspaceSvg} from '../src/workspace/saveWorkspaceSvg.js';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import InfographicStudio from '../src/infographic/InfographicStudio.jsx';

window.matchMedia=query=>({matches:false,media:query,addEventListener(){},removeEventListener(){}});
afterEach(cleanup);
const metadata=root=>JSON.parse(decodeURIComponent(root.getAttribute('data-tuyan-infographic')));
const mixed='荧光信号 α/β · 5 μm ± SD · CO₂ Ca²⁺';
const draft=id=>structuredClone(templates.find(t=>t.id===id).spec);
const click=name=>fireEvent.click(screen.getByRole('button',{name}));
const input=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const canvas=()=>parseSvg(decodeURIComponent(screen.getByAltText('信息图预览').src.split(',')[1])).root;

test('six pairs of AntV templates emit real, self-contained, editable scientific panels offline', async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('Network is forbidden');});
  assert.deepEqual(Object.keys(categories),['graphical-abstract','process-steps','comparison','timeline','hierarchy','key-metrics']);
  assert.equal(templates.length,12);
  assert.equal(new Set(templates.map(t=>t.id)).size,12);
  assert.deepEqual(palettes.map(p=>p.label),['Nature','Science','Cell','Lancet','Classic Academic']);
  for(const id of Object.keys(categories))assert.equal(templates.filter(t=>t.category===id).length,2);
  for(const template of templates) {
    const spec={...template.spec,subtitle:mixed};
    const svg=renderInfographic(spec);
    const {root,box}=parseSvg(svg);
    assert.ok(box.slice(2).every(n=>n>0&&Number.isFinite(n)));
    assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg',''),/https?:|javascript:|@import|<script|<image|<use |foreignObject|\son\w+=|data:image|\bNaN\b/i);
    assert.equal(root.querySelectorAll('[data-tuyan-layer="panel"]').length,spec.items.length);
    assert.equal(root.querySelectorAll('[data-tuyan-icon]').length,spec.items.length);
    assert.ok(root.querySelector('path'));
    assert.ok(root.textContent.includes(mixed));
    assert.equal(root.querySelector('text').getAttribute('font-family'),FONT);
    assert.deepEqual(metadata(root),spec);
    for (const icon of root.querySelectorAll('[data-tuyan-icon]')) assert.equal(selectionOwner(root,icon.firstElementChild),icon);
    const doc=await svgToLayeredDocument(svg);
    assert.ok(doc.layers.every(layer=>layer.kind!=='raster'));
    const copy=parseSvg(layeredDocumentToSvg(doc)).root;
    assert.deepEqual(metadata(copy),spec);
    assert.equal(copy.querySelectorAll('[data-tuyan-icon]').length,spec.items.length);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('layouts handle both slot limits and long CJK fields without dropping content',()=>{
  for(const template of templates) for(const count of [2,8]){
    const spec=draft(template.id);
    spec.title=spec.subtitle='';
    spec.items=Array.from({length:count},(_,i)=>({...spec.items[0],label:'α²基因重复'.repeat(6),desc:'测量结果β'.repeat(20),value:String(i)}));
    const {root,box}=parseSvg(renderInfographic(spec));
    assert.ok(box.slice(2).every(n=>n>0&&Number.isFinite(n)));
    const panels=root.querySelectorAll('[data-tuyan-layer="panel"]');
    assert.equal(panels.length,count);
    for(const panel of panels)assert.ok(panel.textContent.includes(spec.items[0].desc));
  }
});

test('malicious SVG is reduced to static shapes and local paint servers before editing',()=>{
  const clean=sanitizeInfographic(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50" onload="steal()">
    <style>@import url(https://example.invalid/x)</style><script>steal()</script>
    <defs><marker id="end"><path d="M0 0L3 3"/></marker></defs>
    <foreignObject><script>steal()</script></foreignObject>
    <image href="https://example.invalid/file"/><use href="http://example.invalid/icon"/>
    <a href="javascript:steal()"><text>危险</text></a>
    <g onclick="steal()"><path d="M1 1L3 3" marker-end="url(#end)" fill="url(//example.invalid)"/>
    <text onmouseover="steal()" style="fill:url(javascript:steal())">保留</text></g></svg>`);
  assert.doesNotMatch(clean,/steal|@import|example\.invalid|<image|<use|<script|foreignObject|危险|\son\w+=/i);
  assert.match(clean,/marker-end="url\(#end\)"/);
  assert.match(clean,/保留/);
  assert.throws(()=>sanitizeInfographic('<!DOCTYPE svg><svg/>'));
  assert.throws(()=>renderInfographic({...draft('protocol'),items:[{icon:'https://example.invalid/a'},{}]}),/本地图标/);
  const spec={...draft('protocol'),title:'α <script> & β',subtitle:'url(实验)'};
  const {root}=parseSvg(renderInfographic(spec));
  assert.equal(root.querySelector('script'),null);
  assert.deepEqual(metadata(root),spec);
});

test('metrics start empty, preserve explicit zero and cannot revive cleared measurements',()=>{
  for(const id of ['measurements','cohort']){
    const spec=draft(id);
    const labels=()=>parseSvg(renderInfographic(spec)).root.textContent;
    assert.doesNotMatch(labels(),/\d|NaN|undefined|数值与单位/);
    spec.items[0].value='0';
    assert.match(labels(),/0/);
    spec.items[0].value='3.2 ± 0.4 μm';
    assert.match(labels(),/3.2 ± 0.4 μm/);
    for(const empty of ['','  ',undefined,null]) {
      spec.items[0].value=empty;
      assert.doesNotMatch(labels(),/\d|NaN|undefined|数值与单位/);
    }
  }
});

test('both pickers resolve the same bilingual library including original editor-only drawings',()=>{
  for(const [zh,en,id] of [['显微镜','microscope','microscope'],['血细胞','blood cells','blood-cells'],['散点','chart scatter','chart-scatter'],['神经网络','neural network','neural-network'],['培养皿','petri','petri']]){
    for(const term of [zh,en.toUpperCase()])assert.ok(searchScientificIcons(term).some(i=>i.id===id),term);
  }
  for(const icon of SCIENTIFIC_ICONS){
    assert.ok(icon.nameZh && icon.nameEn && icon.attribution && icon.source && icon.tagsZh.length && icon.tagsEn.length);
    assert.ok(['MIT','Apache-2.0','CC0-1.0'].includes(icon.license));
  }
});

test('workspace entry, hub categories and home showcase open the requested template without submitting',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('No requests');});
  const state=newWorkspace('original');
  render(React.createElement(EntitlementProvider,{tier:'pro'},React.createElement(TaskWorkspace,{state,dispatch:()=>assert.fail('changed draft'),onSubmit:()=>assert.fail('submitted'),onFiles(){}})));
  fireEvent.click(await screen.findByRole('button',{name:'信息图模板'}));
  await screen.findByRole('button',{name:'编辑四步实验流程'},{timeout:8000});
  assert.equal(screen.getByRole('tab',{name:'信息图模板'}).getAttribute('aria-selected'),'true');
  assert.equal(screen.getAllByRole('button',{name:/^编辑/}).length,12);
  click('核心指标');
  click('编辑队列与性能看板');
  await screen.findByLabelText('指标数值 1',{},{timeout:8000});
  input('指标数值 1','51');
  assert.match(canvas().textContent,/51/);
  input('指标数值 1','');
  assert.doesNotMatch(canvas().textContent,/51/);
  click('关闭信息图工作室');
  click('参考图库');
  fireEvent.click(await screen.findByRole('tab',{name:'信息图模板'}));
  fireEvent.click(await screen.findByRole('button',{name:'编辑四步实验流程'},{timeout:8000}));
  await screen.findByLabelText('标题',{},{timeout:8000});
  assert.equal(metadata(canvas()).template,'protocol');
  assert.equal(fetch.mock.callCount(),0);
});

test('direct Save as vector task creates a separate SVG task without entering refinement or changing the source',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('No requests');});
  const stateRef={current:newWorkspace('origin')};
  currentDraft(stateRef.current).text='My original';
  const store={alive:{current:true},stateRef,dispatch:a=>{stateRef.current=workspaceReducer(stateRef.current,a)},sync:{flush:async()=>{}}};
  const onClose=t.mock.fn();
  render(React.createElement(InfographicStudio,{tier:'pro',templateId:'protocol',ownerTaskId:'origin',onClose,onBack(){},
    onSaveSvg:(svg,identity)=>saveWorkspaceSvg(store,svg,identity)}));
  input('标题','实验流程');
  click('存为矢量任务');
  await waitFor(()=>assert.equal(onClose.mock.callCount(),1));
  const {tasks,selectedTaskId}=stateRef.current;
  assert.equal(tasks.length,2);
  assert.equal(tasks.find(t=>t.id==='origin').branches.png.draft.text,'My original');
  assert.equal(tasks.find(t=>t.id===selectedTaskId).path,'svg');
  assert.equal(selectedVersion(stateRef.current).format,'svg');
  assert.equal(fetch.mock.callCount(),0);
});

test('edit slots, choose a palette and icon, refine a native group and save a separate SVG task',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('No requests');});
  const stateRef={current:newWorkspace('original')};
  currentDraft(stateRef.current).text='原始草稿';
  const store={alive:{current:true},stateRef,dispatch:action=>{stateRef.current=workspaceReducer(stateRef.current,action)},sync:{flush:async()=>{}}};
  let saved;
  render(React.createElement(InfographicStudio,{tier:'pro',templateId:'protocol',drafts:new Map(),onClose(){},onBack(){},
    onSaveSvg:async(svg,identity)=>{await saveWorkspaceSvg(store,svg,identity);saved=svg;}}));
  input('标题','更新后的实验流程');
  input('副标题',mixed);
  click('Cell');
  click('添加节点');
  input('节点名称 5','重复验证');
  click('上移节点 5');
  assert.equal(screen.getByLabelText('节点名称 4').value,'重复验证');
  click('移除节点 5');
  click(/更换图标 1/);
  input('搜索素材','血细胞');
  click('插入素材：血细胞');
  const original=metadata(canvas());
  assert.equal(original.theme,'cell');
  assert.equal(original.items[0].icon,'blood-cells');
  click('放大');
  assert.equal(screen.getByLabelText('适合画布').textContent,'125%');
  click('在矢量编辑器中精修');
  await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:8000});
  for(const name of ['投稿预检','出版级导出','导出当前稿'])assert.ok(screen.getByRole('button',{name}));
  click('科研素材'); input('搜索素材','atom'); click('插入素材：原子');
  click('关闭素材库');
  click('返回信息图');
  assert.ok(canvas().querySelector('g[data-tuyan-icon="atom"]'));
  click('在矢量编辑器中精修');
  await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:8000});
  click('保存为工作区新任务');
  await waitFor(()=>assert.ok(saved),{timeout:8000});
  const {root}=parseSvg(saved);
  assert.deepEqual(metadata(root),original);
  assert.equal(root.querySelectorAll('[data-tuyan-layer="panel"]').length,4);
  assert.ok(root.querySelector('g[data-tuyan-icon="atom"] path'));
  assert.ok(root.textContent.includes(mixed));
  assert.equal(stateRef.current.tasks.length,2);
  assert.equal(stateRef.current.tasks.find(task=>task.id==='original').branches.png.draft.text,'原始草稿');
  assert.equal(selectedVersion(stateRef.current).origin,'信息图');
  assert.equal(fetch.mock.callCount(),0);
});

test('the signed-out workbench can mount before the template gallery loads',async()=>{
  const {renderToString}=await import('react-dom/server');
  const {default:WorkspaceHost}=await import('../src/workspace/WorkspaceHost.jsx');
  const html=renderToString(React.createElement(WorkspaceHost,{account:{user:null},beforeExit:{current:null},preview:false}));
  assert.match(html,/role="status"/);
});

test('project infographics use the active categorical palette without storing bindings or replacing saved choices', async () => {
  const state=newWorkspace('original');
  const visualProfile={version:1,palettes:{categorical:'tol_muted'},entityBindings:[
    {id:'ref',label:'Local-only label',role:'categorical',color:'#112233'},
  ]};
  state.projects=[{id:'paper',title:'Paper',kind:'paper',visualProfile,figureOrder:['original']}];
  state.tasks[0].projectId='paper';
  render(React.createElement(EntitlementProvider,{tier:'pro'},React.createElement(TaskWorkspace,{state,dispatch(){},onFiles(){}})));
  const open=async()=>{
    fireEvent.click(await screen.findByRole('button',{name:'信息图模板'}));
    fireEvent.click(await screen.findByRole('button',{name:'编辑四步实验流程'},{timeout:8000}));
    await screen.findByAltText('信息图预览',{},{timeout:8000});
  };
  await open();
  assert.equal(metadata(canvas()).theme,'tol_muted');
  assert.match(canvas().outerHTML,/#332288/);
  assert.doesNotMatch(JSON.stringify(metadata(canvas())),/Local-only label|entityBindings/);
  assert.equal(screen.getByRole('button',{name:'Tol Muted'}).getAttribute('aria-pressed'),'true');
  click('Cell');
  click('关闭信息图工作室');
  await open();
  assert.equal(metadata(canvas()).theme,'cell');
  assert.equal(draft('protocol').theme,'nature');
  assert.throws(()=>renderInfographic({...draft('protocol'),theme:'crameri_vik'}),/无效/);
});
