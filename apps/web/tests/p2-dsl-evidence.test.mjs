import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { indexedDB } from 'fake-indexeddb';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import WorkspaceExecutionDetails from '../src/workspace/WorkspaceExecutionDetails.jsx';
import WorkspaceRunEvidence from '../src/workspace/WorkspaceRunEvidence.jsx';
import { compileSource } from '../src/workspace/workspaceVectorDsl.js';
import { saveWorkspaceSvg } from '../src/workspace/saveWorkspaceSvg.js';
import { currentTask, newWorkspace, selectedVersion, workspaceReducer } from '../src/workspace/workspaceState.js';
import { versionsOf } from '../src/workspace/workspaceSync.js';
import { vectorErrorMessage } from '../src/workspace/vectorErrors.js';

const h=React.createElement, userId='owner', base='https://workspace.test';
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80"><rect width="25" height="40" fill="#123456"/></svg>';
const url='data:image/svg+xml,'+encodeURIComponent(svg);
const originalFetch=globalThis.fetch;
const layoutEvidence={candidateCount:10,winningStrategy:{direction:'DOWN',layering:'LONGEST_PATH',layerSpacing:20,nodeSpacing:14},
  target:{widthMm:115,minFontPt:6,minStrokePt:0.25},passed:false};
const button=name=>screen.getByRole('button',{name});
const tab=name=>screen.getByRole('tab',{name});
window.indexedDB=indexedDB;
window.matchMedia=media=>({media,matches:false,addEventListener(){},removeEventListener(){}});
afterEach(cleanup);

function fakeCompiler(t,reply) {
  const calls=[];
  t.mock.method(globalThis,'fetch',async(address,options)=>{
    if(String(address).startsWith('data:'))return originalFetch(address,options);
    assert.equal(address,base+'/paperbanana-api');
    assert.equal(options.headers['X-Workspace-Account'],userId);
    assert.equal(options.headers['X-Tuyan-Figure-Export'],'1');
    assert.ok(options.signal instanceof AbortSignal);
    const body=JSON.parse(options.body);
    assert.equal(body.action,'compileVectorDsl');
    calls.push(body);
    return reply(body,calls.length);
  });
  return calls;
}
async function sourceEditor(props) {
  render(h(WorkspaceSvgEditor,{base,userId,taskId:'drawing',...props}));
  await screen.findByLabelText('SVG 直接编辑画布');
  fireEvent.click(button('SVG 源码'));
  assert.equal(tab('SVG 源码').getAttribute('aria-selected'),'true');
  fireEvent.keyDown(tab('SVG 源码'),{key:'ArrowRight'});
  assert.equal(tab('生成源码').getAttribute('aria-selected'),'true');
  assert.ok(document.activeElement===tab('生成源码'));
  return screen.findByRole('textbox',{name:/源码内容/});
}

test('generated source tab receives the original style, surfaces error.details.line and saves an independent compiled candidate',async t=>{
  const calls=fakeCompiler(t,({content},n)=>n===1
    ?Response.json({code:400,businessCode:'VECTOR_DSL_INVALID',error:'请检查边的端点',line:2},{status:400})
    :Response.json({code:0,svg:svg.replace('#123456','#654321'),vectorEngineUsed:'elk',
      sourceCode:{language:'elk-json',content,filename:'figure.json'},warnings:['核对端点'],layoutEvidence}));
  const stateRef={current:newWorkspace('drawing')};
  const dispatch=action=>{stateRef.current=workspaceReducer(stateRef.current,action);};
  const ctx={stateRef,dispatch,alive:{current:true},sync:{flush:async()=>{}}};
  dispatch({type:'SET_PATH',path:'svg'});
  const metadata={sourceCode:{language:'elk-json',content:'{"children":[]}'},vectorEngineUsed:'elk'};
  await saveWorkspaceSvg(ctx,svg,{taskId:'drawing',runId:'r',versionId:'original',metadata});
  await saveWorkspaceSvg(ctx,svg.replace('#123456','#336699'),{taskId:'drawing',runId:'r2',versionId:'manual',parentId:'original'});
  dispatch({type:'EDIT_DRAFT',patch:{text:'待做的修改'}});
  const before=structuredClone(versionsOf(stateRef.current)),saved=[];
  const source=await sourceEditor({version:selectedVersion(stateRef.current),
    figureTools:{sourceSettings:{figureTypeId:'causal_dag',figureStyle:{widthMm:115,palette:'okabe_ito'}}},
    onSave:(text,identity)=>{saved.push(identity);return saveWorkspaceSvg(ctx,text,{...identity,taskId:'drawing'});}});
  assert.equal(source.value,metadata.sourceCode.content);
  const content='{\n  "children":[{"id":"new"}]\n}';
  fireEvent.change(source,{target:{value:content}});fireEvent.click(button('编译预览'));
  await screen.findByText('第 2 行 · 请检查边的端点');
  assert.equal(screen.queryByRole('button',{name:'存为新版本'}),null);
  fireEvent.click(button('编译预览'));
  await screen.findByAltText('编译预览');
  assert.deepEqual(calls[1],{action:'compileVectorDsl',engine:'elk-json',content,figureTypeId:'causal_dag',
    figureStyle:{stylePreset:'journal',widthMm:115,palette:'okabe_ito'}});
  assert.ok(screen.getByText('核对端点'));
  assert.ok(screen.getByText(/10 个候选/));assert.ok(screen.getByText(/胜出策略 向下 · 最长路径/));
  assert.ok(screen.getByText(/未通过物理目标，请人工复核/));
  assert.equal(saved.length,0);
  fireEvent.click(tab('SVG 源码'));const raw=screen.getByLabelText('SVG 源码内容');
  fireEvent.change(raw,{target:{value:raw.value+' '}});
  fireEvent.click(tab('生成源码'));assert.ok(button('存为新版本').disabled);
  fireEvent.click(tab('SVG 源码'));fireEvent.click(button('放弃源码修改'));fireEvent.click(tab('生成源码'));
  fireEvent.click(button('存为新版本'));
  await waitFor(()=>assert.equal(saved.length,1));
  await screen.findByText('已存为独立新版本，原手工画布稿已保留。');
  const task=currentTask(stateRef.current),v=selectedVersion(stateRef.current);
  assert.deepEqual(versionsOf(stateRef.current).slice(0,2),before);
  assert.equal(task.branches.svg.groups.length,2);
  assert.equal(task.branches.svg.refinements.manual.text,'待做的修改');
  assert.equal(v.parentId,null);assert.equal(v.derivedFromVersionId,'manual');assert.equal(v.origin,'源码重编译');
  assert.equal(v.sourceCode.content,content);assert.equal(v.sourceCode.filename,'figure.json');
  assert.equal(v.vectorEngineUsed,'elk');assert.deepEqual(v.layoutEvidence,layoutEvidence);
  assert.match(decodeURIComponent(v.url),/#654321/);
  versionsOf(stateRef.current).forEach((item,i)=>{item.resultId=String(i).repeat(64);});
  assert.equal(selectedVersion(cleanWorkspace(stateRef.current)).derivedFromVersionId,'manual');
  cleanup();render(h(WorkspaceExecutionDetails,{task,userId}));
  assert.ok(screen.getByText(/10 个候选/));assert.ok(screen.getByText(/请人工复核/));assert.ok(screen.getByText(/核对端点/));
});

for(const [language,syntax] of [['python'],['mermaid'],['elk-json','mermaid']])test(language+' with '+(syntax||'original')+' syntax is read-only through the drawer and compiler boundary',async t=>{
  const calls=fakeCompiler(t,()=>{throw Error('cannot compile');});
  const version={id:'original',format:'svg',url,vectorInputSyntax:syntax,sourceCode:{language,content:'original'},sourceSyncOmitted:'workspace'};
  const input=await sourceEditor({version});
  assert.ok(input.readOnly);assert.ok(button('复制源码'));assert.ok(button('下载源码'));
  assert.ok(screen.getByText(/工作区达到 2 MB 同步上限，仅本机可下载/));
  assert.equal(screen.queryByRole('button',{name:'编译预览'}),null);
  fireEvent.keyDown(input,{key:'Enter',ctrlKey:true});
  for(const engine of [language,'dot','elk-json','smiles'])await assert.rejects(
    compileSource({version,base,userId},{engine,content:'x'}),/仅供查看/);
  assert.equal(calls.length,0);
});

test('DOT and SMILES use the lazy compiler, but mismatched sources, 48,001 bytes and 501 lines are blocked',async t=>{
  const calls=fakeCompiler(t,({engine,content})=>Response.json({code:0,svg,vectorEngineUsed:engine==='dot'?'graphviz':'smiles',
    sourceCode:{language:content==='mismatch'?'python':engine,content}}));
  const settings={figureTypeId:'causal_dag'};
  for(const [engine,content] of [['dot','digraph {A -> B}'],['smiles','CCO']]){
    const ctx={version:{sourceCode:{language:engine}},base,userId,settings};
    const send=content=>compileSource(ctx,{engine,content},new AbortController().signal);
    assert.equal((await send(content)).sourceCode.language,engine);
    assert.equal(calls.at(-1).figureTypeId,undefined);
    await assert.rejects(send('图'.repeat(16000)+'x'),/48,000/);
    await assert.rejects(send('c\n'.repeat(500)),/500 行/);
    await assert.rejects(send('mismatch'),/不匹配/);
  }
  assert.equal(calls.length,4);
});

test('run evidence reads stage JSON, avoids duplicate result evidence and explains causes and retry times',async()=>{
  const run={id:'r',execution:{jobId:'job'}};
  let job={status:'failed',businessCode:'CAUSAL_DAG_CYCLE',error:'invalid',candidateProgress:[{status:'failed',error:'PYTHON_RECOMPILE_UNAVAILABLE'}],
    stages:[{type:'render',title:'布局记录',text:JSON.stringify({layoutEvidence})},{text:'layoutEvidence unavailable'}]};
  render(h(WorkspaceRunEvidence,{userId,run,taskId:'t',read:async()=>job}));
  fireEvent.click(button('查看渠道与评审记录'));
  await screen.findByText(/因果图存在循环/);
  assert.ok(screen.getByText(/Python 源码仅供复制或下载/));
  assert.ok(screen.getByText(/胜出策略 向下/));assert.ok(screen.getByText(/人工复核/));
  job={...job,result_images:[{filename:'figure.svg',layoutEvidence:{...layoutEvidence,passed:true}}]};
  fireEvent.click(button('刷新渠道与评审记录'));
  await screen.findByText(/已达标/);assert.equal(screen.queryByText(/未通过物理目标/),null);
  assert.equal(screen.getAllByText('布局评估').length,1);
  assert.match(vectorErrorMessage({status:429,headers:new Headers({'Retry-After':'11'})}),/11 秒/);
  assert.match(vectorErrorMessage({status:429,details:{businessCode:'FIGURE_RATE_LIMIT',retryAfterSeconds:4}}),/4 秒/);
});

test('the gateway rate-limit payload survives the SDK and keeps the unsaved code visible',async t=>{
  const calls=fakeCompiler(t,()=>Response.json({code:429,businessCode:'FIGURE_RATE_LIMIT',retryAfterSeconds:19},{status:429,headers:{'Retry-After':'19'}}));
  const version={id:'limited',format:'svg',url,sourceCode:{language:'dot',content:'digraph { a -> b }'}};
  const input=await sourceEditor({version});
  fireEvent.change(input,{target:{value:'digraph { b -> a }'}});
  fireEvent.click(button('编译预览'));await screen.findByText(/19 秒后重试/);
  assert.equal(input.value,'digraph { b -> a }');assert.equal(calls.length,1);
});
