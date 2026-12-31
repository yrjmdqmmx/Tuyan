import './global-origin.mjs';
import test,{afterEach,before} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {act,cleanup,render,renderHook,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {newWorkspace,newDraft,workspaceReducer,currentDraft,currentTask} from '../src/workspace/workspaceState.js';
import useWorkspaceExecution from '../src/workspace/useWorkspaceExecution.js';
import {cleanWorkspace} from '../../../packages/api/src/workspace-sync.mjs';
import {buildWorkspaceRequest,startWorkspaceRun} from '../src/workspace/workspaceExecution.js';
import {plusRunSpec,submitPlusWorkspace} from '../src/plus/plusWorkspace.js';
import {plusTaskSpec,plusPlansForPricing,matchesPlusModelPricing} from '../../../packages/api/src/plus.mjs';
import WorkspaceDrawingSettings,{loadManagedDrawingKit} from '../src/workspace/WorkspaceDrawingSettings.jsx';
import {LOCAL_ONLY_FIELDS,mergeWorkspaces} from '../src/workspace/workspaceSync.js';
import {STATIC_MODEL_REGISTRY} from '../src/lib/staticModelCatalog.js';
import {chooseMenuOption,menuOptions} from './menu-helpers.mjs';
import {plusCatalogFixture,domesticOnly} from './plus-catalog-fixture.mjs';
import PlusTaskConfirm from '../src/plus/PlusTaskConfirm.jsx';
import {poolEntries} from '../src/plus/plusCatalog.js';
afterEach(cleanup);
function fixture(){let state=newWorkspace('plus-task');state=workspaceReducer(state,{type:'SET_PATH',path:'svg'});const draft=currentDraft(state);state=workspaceReducer(state,{type:'EDIT_DRAFT',patch:{text:'绘制本地测试科研流程',settings:{...draft.settings,simple:{...draft.settings.simple,plusMode:'balanced',figureTypeId:'method_framework'}}}});state=workspaceReducer(state,{type:'BEGIN',runId:'plus-run',execution:{version:1,simulation:true,billing:'plus'}});const task=state.tasks[0],run=task.runs[0];return {state,task,run};}
test('Plus workbench builds fixed-path input without personal credentials and survives account sync',async()=>{
 const {state,task,run}=fixture();assert.throws(()=>buildWorkspaceRequest({task,run,models:{}}),/尚未开放/);
 const body=buildWorkspaceRequest({task,run,models:{},plus:true});assert.equal(body.pipelineMode,'full');assert.equal(body.visionMode,'assist');assert.equal(body.modelRoutes,undefined);
 const clean=cleanWorkspace(state);assert.equal(clean.tasks[0].runs[0].execution.billing,'plus');assert.equal(clean.tasks[0].runs[0].input.settings.simple.plusMode,'balanced');
 let prepared;await startWorkspaceRun({base:'',userId:'local-user',task,run,models:{},simulation:false,request:body,dispatchPrepared:async value=>{prepared=value;return {id:'local-only'};}});assert.equal(prepared.apiKeys,undefined);assert.deepEqual(prepared.materialFiles,[]);
});
test('cancel and validation failures occur before submission; timeout never creates a second request',async()=>{
 const {task,run}=fixture(),prepared=buildWorkspaceRequest({task,run,models:{},plus:true}),calls=[];
 const request=async(path,body)=>{calls.push({path,body});if(path==='/quote')return {token:'signed-fixture',credits:120};throw Error('timeout');};
 await assert.rejects(submitPlusWorkspace({request,taskId:task.id,run,prepared,confirm:async()=>false}),e=>e.beforeDispatch===true);assert.equal(calls.filter(c=>c.path==='/jobs').length,0);
 await assert.rejects(submitPlusWorkspace({request,taskId:task.id,run,prepared,confirm:async()=>true}),/timeout/);assert.equal(calls.filter(c=>c.path==='/jobs').length,1);assert.equal(calls.at(-1).body.key,run.id);assert.equal(calls.at(-1).body.workspace.request.workspaceAccount,undefined);
});
test('credit dialog states the reservation and simulation boundary, with explicit confirmation',async()=>{
 let accepted=0,cancelled=0;render(React.createElement(PlusTaskConfirm,{value:{spec:{path:'svg',mode:'balanced',candidates:1,reviews:1},quote:{simulation:true,credits:120}},onConfirm:()=>accepted++,onCancel:()=>cancelled++}));
 assert.ok(screen.getByText('最多预留 120 积分'));assert.ok(screen.getByText(/不作为正式扣分标准/));await userEvent.click(screen.getByRole('button',{name:'确认模拟执行'}));assert.equal(accepted,1);await userEvent.click(screen.getByRole('button',{name:'取消'}));assert.equal(cancelled,1);
});

test('expired confirmation never submits; server rejection is closed only with atomic not-sent proof',async()=>{
 const {task,run}=fixture(),prepared=buildWorkspaceRequest({task,run,models:{},plus:true});let paths=[];
 await assert.rejects(submitPlusWorkspace({request:async path=>{paths.push(path);return {token:'expired',expiresAt:1}},taskId:task.id,run,prepared,confirm:async()=>true}),e=>e.beforeDispatch&&/过期/.test(e.message));assert.deepEqual(paths,['/quote']);
 for(const cancellationUnknown of [false,true]){paths=[];const request=async path=>{paths.push(path);if(path==='/quote')return {token:'fresh'};if(path.endsWith('/cancel')){if(cancellationUnknown)throw Error('timeout');return {status:'released',settlement:{kind:'not_sent'}};}throw Object.assign(Error('expired'),{code:'PLUS_QUOTE_EXPIRED'});};
 await assert.rejects(submitPlusWorkspace({request,taskId:task.id,run,prepared,confirm:async()=>true}),e=>Boolean(e.beforeDispatch)===!cancellationUnknown);assert.deepEqual(paths,['/quote','/jobs','/jobs/'+run.id+'/cancel']);}
});

// ---- five-tier managed mode ------------------------------------------------
function pngFixture(patch={},{edit=false}={}){
 let state=newWorkspace('plus-png');const draft=currentDraft(state);
 state=workspaceReducer(state,{type:'EDIT_DRAFT',patch:{text:'绘制托管模式测试图',settings:{...draft.settings,simple:{...draft.settings.simple,plusMode:'balanced',figureTypeId:'method_framework',ratio:'16:9',...patch}},...(edit?{attachments:[{id:'src',status:'local',purpose:'source',format:'png',filename:'原图.png'}]}:{})}});
 state=workspaceReducer(state,{type:'BEGIN',runId:'png-run',execution:{version:1,simulation:true,billing:'plus'}});
 const task=state.tasks[0],run=task.runs[0];return {task,run,prepared:buildWorkspaceRequest({task,run,models:{},plus:true})};
}
const proMember={status:'active',planId:'pro',cycleId:'c-pro'};
test('managed tasks send the member tier and normalized preset or override keys to quote and jobs',async()=>{
 const catalog=plusCatalogFixture();
 for(const [membership,patch,expected] of [
  [{status:'active'},{},{tier:'plus',mainModel:'bailian:qwen4-max',imageModel:'bailian:qwen-image-3.5'}],
  [proMember,{},{tier:'pro',mainModel:'zenmux:anthropic/claude-sonnet-5.6',imageModel:'runware:openai:gpt-image@2.6-flare'}],
  [{status:'active',planId:'max',cycleId:'c-max'},{plusMainModel:'zenmux:openai/gpt-6.3-astra',plusImageModel:'runware:google:gemini-nano-banana@3',imageSize:'4K'},{tier:'max',mainModel:'zenmux:openai/gpt-6.3-astra',imageModel:'runware:google:gemini-nano-banana@3',imageSize:'4K'}],
 ]){
  const {task,run,prepared}=pngFixture(patch),calls=[];let shown;
  const request=async(path,body)=>{calls.push({path,body});if(path==='/quote')return {token:'q',credits:40,spec:plusTaskSpec(body)};return {jobId:'job-1'};};
  const result=await submitPlusWorkspace({request,taskId:task.id,run,prepared,catalog,membership,confirm:async value=>{shown=value;return true;}});
  assert.equal(result.id,'job-1');
  const quote=calls[0].body,jobs=calls[1].body;
  assert.deepEqual({tier:quote.tier,mainModel:quote.mainModel,imageModel:quote.imageModel,...(expected.imageSize?{imageSize:quote.imageSize}:{})},expected);
  assert.deepEqual({path:quote.path,mode:quote.mode,kind:quote.kind,aspectRatio:quote.aspectRatio},{path:'png',mode:'balanced',kind:'generate',aspectRatio:'16:9'});
  assert.deepEqual(jobs.spec,plusTaskSpec(quote));assert.equal(jobs.key,run.id);assert.equal(shown.catalog,catalog);
 }
});
test('locked, unavailable and size-incompatible managed models fail before any quote',async()=>{
 const catalog=plusCatalogFixture({available:entry=>entry.modelId!=='google:nano-banana@2.1'});
 for(const [membership,patch,message,edit] of [
  [{status:'active'},{plusMainModel:'zenmux:anthropic/claude-opus-5.6'},/Claude Opus 5\.6 需 Pro 及以上方案/],
  [proMember,{plusMainModel:'zenmux:anthropic/claude-fable-5.2'},/Claude Fable 5\.2 需 Max 及以上方案/],
  [proMember,{plusImageModel:'runware:google:nano-banana@2.1'},/Nano Banana 2\.1 暂不可用/],
  [proMember,{plusImageModel:'runware:klingai:kling-image@4.0',imageSize:'1K'},/Kling Image 4\.0 生成支持 2K、4K/],
  [proMember,{plusImageModel:'runware:openai:gpt-image@2.6-flare',ratio:'21:9'},/GPT Image 2\.6 Flare 支持 1:1、16:9/],
  [proMember,{plusImageModel:'runware:recraft:v4.1-pro@0'},/Recraft V4\.1 Pro 仅支持生成/,true],
  [proMember,{plusImageModel:'runware:klingai:kling-image@4.0',refineMask:{id:'mask',sourceId:'src'}},/Kling Image 4\.0 不支持遮罩编辑/,true],
  [{status:'active'},{plusImageModel:'runware:retired@1'},/所选绘图模型已不在模型池/],
 ]){
  const {task,run,prepared}=pngFixture(patch,{edit}),calls=[];
  await assert.rejects(submitPlusWorkspace({request:async path=>{calls.push(path);return {};},taskId:task.id,run,prepared,catalog,membership,confirm:async()=>true}),e=>e.beforeDispatch===true&&message.test(e.message),String(message));
  assert.deepEqual(calls,[],String(message));
 }
 // The same rules run before upload in the executor path.
 const {run,prepared}=pngFixture({plusImageModel:'runware:klingai:kling-image@4.0',imageSize:'1K'});
 assert.throws(()=>plusRunSpec({run,body:prepared,catalog,membership:proMember}),/2K、4K/);
 // Mask-capable models accept a saved mask; the PNG with an uploaded original is an edit.
 const masked=pngFixture({plusImageModel:'runware:openai:gpt-image@2.6-flare',refineMask:{id:'mask',sourceId:'src'}},{edit:true});
 assert.equal(masked.prepared.action,'refineImage');
 assert.equal(plusRunSpec({run:masked.run,body:masked.prepared,catalog,membership:proMember}).kind,'edit');
});
test('the loaded v5 catalog keeps its original presets and stale manual choices never silently migrate',()=>{
 const version='plus-20261214-v5',plans=plusPlansForPricing(version);
 const legacy=plusCatalogFixture({plans,presets:{pro:plans.pro.presets},available:model=>matchesPlusModelPricing(model.key,version)});
 const current=plusCatalogFixture();
 for(const [plusMode,oldModel,newModel] of [
  ['fast','google/gemini-4-hydrogen','google/gemini-helium'],
  ['balanced','anthropic/claude-sonnet-5.5','anthropic/claude-sonnet-5.6'],
  ['extreme','anthropic/claude-opus-5.5','anthropic/claude-opus-5.6'],
 ]){
  const resolve=(catalog,plusMainModel='')=>{
   const {run,prepared}=pngFixture({plusMode,plusMainModel});
   return plusRunSpec({run,body:prepared,catalog,membership:proMember}).mainModel;
  };
  assert.equal(resolve(legacy),'zenmux:'+oldModel);
  assert.equal(resolve(current),'zenmux:'+newModel);
  assert.throws(()=>resolve(current,'zenmux:'+oldModel),/已不在模型池/);
 }
});
// v5 pricing replaces GPT-6.2 Astra with GPT-6.3 Astra; a v4 gateway may still enable 6.2 during rollout.
const ASTRA='zenmux:openai/gpt-6.3-astra',RETIRED_ASTRA='zenmux:openai/gpt-6.2-astra',maxMember={status:'active',planId:'max',cycleId:'c-max'};
const v4Catalog=()=>plusCatalogFixture({available:()=>true});
test('GPT-6.3 Astra is pooled and quoted while a retired GPT-6.2 Astra pick is rejected unless the gateway still enables it',async()=>{
 for(const [catalog,source] of [[plusCatalogFixture(),'v7 gateway'],[null,'offline fallback'],[{enabled:true},'pre-pool gateway']]){
  const text=poolEntries(catalog,'text'),keys=text.map(entry=>entry.key);
  assert.ok(keys.includes(ASTRA),source);assert.equal(keys.includes(RETIRED_ASTRA),false,source);
  assert.equal(text.length+poolEntries(catalog,'image').length,32,source);
  assert.equal(text.find(entry=>entry.key===ASTRA).label,'GPT-6.3 Astra',source);
 }
 const bridge=poolEntries(v4Catalog(),'text').find(entry=>entry.key===RETIRED_ASTRA);
 assert.deepEqual([bridge?.label,bridge?.available,bridge?.retired],['GPT-6.2 Astra',true,true]);
 // A saved 6.2 pick fails before any quote once the gateway drops it.
 const stale=pngFixture({plusMainModel:RETIRED_ASTRA}),calls=[];
 await assert.rejects(submitPlusWorkspace({request:async path=>{calls.push(path);return {};},taskId:stale.task.id,run:stale.run,prepared:stale.prepared,catalog:plusCatalogFixture(),membership:maxMember,confirm:async()=>true}),
  e=>e.beforeDispatch===true&&e.message==='所选文本模型已不在模型池，请在绘图设置改选。');
 assert.deepEqual(calls,[]);
 // The v4 bridge still quotes the exact retired key; Pro cannot use either Astra.
 for(const [catalog,model] of [[plusCatalogFixture(),ASTRA],[v4Catalog(),RETIRED_ASTRA]]){
  const {task,run,prepared}=pngFixture({plusMainModel:model}),sent=[];
  const request=async(path,body)=>{sent.push({path,body});return path==='/quote'?{token:'q',credits:40,spec:plusTaskSpec(body)}:{jobId:'job-astra'};};
  await submitPlusWorkspace({request,taskId:task.id,run,prepared,catalog,membership:maxMember,confirm:async()=>true});
  assert.deepEqual(sent.map(call=>[call.path,call.body.spec?.mainModel??call.body.mainModel]),[['/quote',model],['/jobs',model]]);
  assert.throws(()=>plusRunSpec({run,body:prepared,catalog,membership:proMember}),/需 Max 及以上方案/);
 }
});
test('confirmation names the tier, mode and models with the reservation ceiling',async()=>{
 const catalog=plusCatalogFixture();
 render(React.createElement(PlusTaskConfirm,{value:{catalog,spec:{tier:'pro',path:'png',mode:'extreme',kind:'generate',candidates:2,reviews:1,imageSize:'2K',aspectRatio:'16:9',mainModel:'zenmux:anthropic/claude-opus-5.6',imageModel:'runware:openai:gpt-image@2.6-sunburst'},quote:{simulation:false,credits:1250}},onConfirm(){},onCancel(){}}));
 assert.deepEqual([...screen.getByRole('list',{name:'任务规格'}).children].map(li=>li.textContent),['Pro','PNG','极致','2 个候选','1 轮评审','2K']);
 const models=screen.getByLabelText('使用模型');
 assert.equal(within(models).getByText('文本').nextElementSibling.textContent,'Claude Opus 5.6');
 assert.equal(within(models).getByText('绘图').nextElementSibling.textContent,'GPT Image 2.6 Sunburst');
 assert.ok(screen.getByText('最多预留 1,250 积分'));assert.ok(screen.getByText(/回执缺失或费用待核对时保留预留/));
});

// Managed helpers are an on-demand chunk; the first managed render shows a loading status.
test('drawing settings load the managed kit on demand before showing managed pickers',async()=>{
 // A fresh module instance has an empty kit cache, like the first managed draft in a session.
 const {default:FreshSettings}=await import('../src/workspace/WorkspaceDrawingSettings.jsx?kit-on-demand');
 const {view}=renderManagedSettings({component:FreshSettings});
 assert.equal(screen.getByRole('status').textContent,'正在载入托管模型…');assert.equal(screen.queryByRole('combobox',{name:'文本模型'}),null);
 assert.ok(await screen.findByRole('combobox',{name:'文本模型'}));view.unmount();
});
before(()=>loadManagedDrawingKit());
function renderManagedSettings({patch={},editing=false,membership={status:'active'},catalog=plusCatalogFixture(),path='png',component=WorkspaceDrawingSettings}={}){
 const draft=newDraft();draft.settings.simple={...draft.settings.simple,plusMode:'fast',ratio:'auto',...patch};
 const props={draft,path,editing,models:{registry:{providers:STATIC_MODEL_REGISTRY}},plus:{catalog,membership},onChange:updated=>{draft.settings.simple=updated;}};
 const view=render(React.createElement(component,props));
 return {draft,view,rerender:()=>view.rerender(React.createElement(component,props))};
}
const optionValues=name=>menuOptions(screen.getByRole('combobox',{name})).map(o=>o.value);
test('drawing settings read sizes, ratios and edit limits from the selected managed image model',()=>{
 const seven=['auto','1:1','16:9','9:16','4:3','3:4','3:2','2:3'];
 for(const [model,editing,sizes,ratios] of [
  ['ark:doubao-seedream-5-5-261028',false,['1K','2K'],'registry'],
  ['bailian:wan2.7-image-pro',false,['1K','2K','4K'],'registry'],
  ['bailian:wan2.7-image-pro',true,['1K','2K'],'registry'],
  ['runware:klingai:kling-image@4.0',false,['2K','4K'],seven],
  ['runware:recraft:v4.1-pro@0',false,['2K'],seven],
 ]){
  const {view}=renderManagedSettings({patch:{plusImageModel:model},editing,membership:proMember});
  assert.deepEqual(optionValues('清晰度'),['',...sizes],model);
  assert.equal(menuOptions(screen.getByRole('combobox',{name:'清晰度'}))[0].textContent,'默认 · 2K');
  const ratioList=optionValues('比例');
  if(ratios==='registry'){assert.ok(ratioList.includes('21:9')&&ratioList.length>seven.length,model);}
  else assert.deepEqual(ratioList,ratios,model);
  view.unmount();
 }
 // Qwen Image 3.5 preset (Plus) uses Bailian's card, never a generic list.
 const {view}=renderManagedSettings();
 assert.ok(optionValues('比例').includes('21:9'));assert.deepEqual(optionValues('清晰度'),['','1K','2K']);
 view.unmount();
 // Generate-only Recraft cannot modify an original: no size menu, a clear notice.
 renderManagedSettings({patch:{plusImageModel:'runware:recraft:v4.1-pro@0'},editing:true,membership:proMember});
 assert.equal(screen.queryByRole('combobox',{name:'清晰度'}),null);
 assert.match(screen.getByText(/仅支持生成/).textContent,/Recraft V4\.1 Pro 仅支持生成/);
});
test('drawing settings offer mask editing only for mask-capable managed models',()=>{
 const {view}=renderManagedSettings({patch:{plusImageModel:'runware:openai:gpt-image@2.6-flare'},editing:true,membership:proMember});
 assert.ok(screen.getByText('正在读取原图；缺少本地原件时请补传。'));assert.equal(screen.queryByText('当前型号未开放遮罩编辑。'),null);
 view.unmount();
 renderManagedSettings({editing:true});
 assert.ok(screen.getByText('当前型号未开放遮罩编辑。'));
});
test('drawing settings pick models from the tier pool grouped by vendor, with locked models disabled',()=>{
 const {draft,rerender}=renderManagedSettings({catalog:plusCatalogFixture({available:domesticOnly})});
 const text=screen.getByRole('combobox',{name:'文本模型'}),image=screen.getByRole('combobox',{name:'绘图模型'});
 const textOptions=menuOptions(text);
 assert.equal(textOptions[0].textContent,'按模式自动 · Qwen3.8 Flash');
 assert.deepEqual(textOptions.find(o=>o.value==='zenmux:anthropic/claude-opus-5.6'),{value:'zenmux:anthropic/claude-opus-5.6',textContent:'Claude Opus 5.6 · 需 Pro',disabled:true});
 assert.equal(menuOptions(image)[0].textContent,'按模式自动 · Qwen Image 3.5');
 for(const key of ['ark:doubao-seedream-5-5-261028','bailian:wan2.7-image-pro'])assert.equal(menuOptions(image).find(o=>o.value===key).disabled,false);
 chooseMenuOption(image,'bailian:wan2.7-image-pro');assert.equal(draft.settings.simple.plusImageModel,'bailian:wan2.7-image-pro');
 rerender();assert.deepEqual(optionValues('清晰度'),['','1K','2K','4K']);
 chooseMenuOption(screen.getByRole('combobox',{name:'绘图模型'}),'');assert.equal(draft.settings.simple.plusImageModel,undefined);
 cleanup();
 // A Pro member whose overseas models are not enabled sees them marked and gets a notice for the preset.
 renderManagedSettings({catalog:plusCatalogFixture({available:domesticOnly}),membership:proMember});
 assert.equal(menuOptions(screen.getByRole('combobox',{name:'文本模型'})).find(o=>o.value==='zenmux:anthropic/claude-opus-5.6').textContent,'Claude Opus 5.6 · 暂不可用');
 assert.match(screen.getByRole('status').textContent,/Gemini Helium 暂不可用/);
 cleanup();
 // SVG needs only a text model.
 renderManagedSettings({path:'svg'});
 assert.ok(screen.getByRole('combobox',{name:'文本模型'}));assert.equal(screen.queryByRole('combobox',{name:'绘图模型'}),null);
});
test('drawing settings offer GPT-6.3 Astra, hide the retired GPT-6.2 Astra and name a stale 6.2 pick',()=>{
 for(const catalog of [plusCatalogFixture(),null]){
  const {view}=renderManagedSettings({catalog,membership:maxMember});
  const options=menuOptions(screen.getByRole('combobox',{name:'文本模型'}));
  assert.deepEqual(options.find(o=>o.value===ASTRA),{value:ASTRA,textContent:'GPT-6.3 Astra',disabled:false});
  assert.equal(options.some(o=>o.value===RETIRED_ASTRA),false);
  view.unmount();
 }
 // During the v4 rollout the gateway still lists 6.2, so it remains selectable.
 const bridge=renderManagedSettings({catalog:v4Catalog(),membership:maxMember});
 assert.deepEqual(menuOptions(screen.getByRole('combobox',{name:'文本模型'})).find(o=>o.value===RETIRED_ASTRA),{value:RETIRED_ASTRA,textContent:'GPT-6.2 Astra',disabled:false});
 bridge.view.unmount();
 // Once v5 is live a saved 6.2 pick keeps its name, cannot be chosen again and explains itself.
 renderManagedSettings({patch:{plusMainModel:RETIRED_ASTRA},membership:maxMember});
 const stale=menuOptions(screen.getByRole('combobox',{name:'文本模型'})).find(o=>o.value===RETIRED_ASTRA);
 assert.deepEqual(stale,{value:RETIRED_ASTRA,textContent:'GPT-6.2 Astra · 已下线',disabled:true});
 assert.equal(screen.getByRole('status').textContent,'所选文本模型已不在模型池，请在绘图设置改选。');
});
test('managed model picks stay in the local draft and survive remote sync merges without entering the sync payload',()=>{
 let base=newWorkspace('plus-local');const draft=currentDraft(base);
 base=workspaceReducer(base,{type:'EDIT_DRAFT',patch:{text:'初始草稿',settings:{...draft.settings,simple:{...draft.settings.simple,plusMode:'fast'}}}});
 const baseDraft=currentDraft(base);
 const local=workspaceReducer(base,{type:'EDIT_DRAFT',patch:{settings:{...baseDraft.settings,simple:{...baseDraft.settings.simple,plusMainModel:'bailian:qwen4-max',plusImageModel:'bailian:wan2.7-image-pro'}}}});
 assert.equal(currentDraft(local).settings.simple.plusImageModel,'bailian:wan2.7-image-pro');
 const synced=cleanWorkspace(local).tasks[0].branches.png.draft.settings.simple;
 assert.equal(synced.plusMode,'fast');assert.equal(synced.plusMainModel,undefined);assert.equal(synced.plusImageModel,undefined);
 assert.ok(LOCAL_ONLY_FIELDS.includes('plusMainModel')&&LOCAL_ONLY_FIELDS.includes('plusImageModel'));
 // Remote title edit while local only changed managed model picks (equal(task, before) path)
 const remoteTitle=workspaceReducer(base,{type:'RENAME',taskId:base.tasks[0].id,title:'另一设备改的标题'});
 const mergedTitle=mergeWorkspaces(base,local,remoteTitle).state;
 assert.equal(mergedTitle.tasks[0].title,'另一设备改的标题');
 assert.equal(mergedTitle.tasks[0].branches.png.draft.settings.simple.plusMainModel,'bailian:qwen4-max');
 assert.equal(mergedTitle.tasks[0].branches.png.draft.settings.simple.plusImageModel,'bailian:wan2.7-image-pro');
 // Concurrent local text edit + remote title edit (canonical 3-way mergeValue path)
 const localText=workspaceReducer(local,{type:'EDIT_DRAFT',patch:{text:'初始草稿补充'}});
 const mergedBoth=mergeWorkspaces(base,localText,remoteTitle).state;
 assert.equal(mergedBoth.tasks[0].title,'另一设备改的标题');
 assert.equal(mergedBoth.tasks[0].branches.png.draft.text,'初始草稿补充');
 assert.equal(mergedBoth.tasks[0].branches.png.draft.settings.simple.plusMainModel,'bailian:qwen4-max');
 assert.equal(mergedBoth.tasks[0].branches.png.draft.settings.simple.plusImageModel,'bailian:wan2.7-image-pro');
});
test('managed edits reject a stale refineMask belonging to a replaced source before upload or quote',()=>{
 const catalog=plusCatalogFixture(),membership={planId:'pro',status:'active'};
 let state=newWorkspace('plus-mask-source');const draft=currentDraft(state);
 state=workspaceReducer(state,{type:'EDIT_DRAFT',patch:{text:'把高亮区域改成蓝紫色',attachments:[{id:'orig-b',clientFileId:'orig-b',filename:'b.png',format:'png',purpose:'source',status:'local',browserSaved:true}],settings:{...draft.settings,simple:{...draft.settings.simple,plusMode:'fast',plusImageModel:'runware:openai:gpt-image@2.6-flare',refineMask:{sourceId:'orig-a',clientFileId:'mask-a',filename:'mask.png',format:'png'}}}}});
 state=workspaceReducer(state,{type:'BEGIN',runId:'plus-mask-run',execution:{version:1,simulation:false,billing:'plus'}});
 const task=state.tasks[0],run=task.runs[0];
 assert.throws(()=>buildWorkspaceRequest({task,run,models:{},plus:true}),/遮罩属于另一张原图/);
 assert.throws(()=>plusRunSpec({run,body:{action:'refineImage',imageSize:'2K',aspectRatio:'16:9',numCandidates:1,maxCriticRounds:0},catalog,membership}),/遮罩属于另一张原图/);
});

// ---- admin monthly pilot (2026-12-11) ---------------------------------------
// The production build has no Plus preparation flag: only the live catalog and
// the reconciled cycle decide whether a managed task may be quoted.
const pilotCatalog=extra=>plusCatalogFixture({environment:'live',executionMode:'managed',paidExecutionEnabled:true,paymentConfigured:false,newPurchasesEnabled:false,newTasksEnabled:true,...extra});
const pilotHealth={code:0,ok:true,runtime:'gateway',workspaceExecutionContractVersion:1};
function pilotHook(t,{catalog=pilotCatalog(),account={membership:{planId:'free',status:'inactive',available:0,held:0,spent:0}},check={membership:{status:'active',planId:'pro',cycleId:'pilot-2026-12',available:5000,held:0,spent:0}}}={}){
 let state=newWorkspace('pilot-task');state=workspaceReducer(state,{type:'SET_PATH',path:'svg'});const draft=currentDraft(state);
 state=workspaceReducer(state,{type:'EDIT_DRAFT',patch:{text:'绘制管理员试点流程',settings:{...draft.settings,simple:{...draft.settings.simple,plusMode:'balanced',figureTypeId:'method_framework'}}}});
 const stateRef={current:state},calls=[],synced=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  const path=new URL(String(url)).pathname;
  if(!path.startsWith('/api/plus/'))return Response.json(pilotHealth);
  const route=path.slice('/api/plus'.length),body=init?.body?JSON.parse(init.body):undefined;calls.push({route,body});
  const fixed={'/catalog':catalog,'/account':account,'/membership/check':check}[route],reply=typeof fixed==='function'?fixed():fixed;
  if(reply instanceof Response)return reply;
  if(reply)return Response.json(reply);
  if(route==='/quote')return Response.json({token:'pilot-quote',credits:120,simulation:false,expiresAt:Date.now()+60000,spec:plusTaskSpec(body)});
  if(route==='/jobs')return Response.json({key:body.key,status:'running',jobId:'pilot-job'});
  return Response.json({operation:{status:'running',jobId:'pilot-job'},job:{id:'pilot-job',status:'running',result_images:[]}});
 });
 const options={stateRef,dispatch:action=>{stateRef.current=workspaceReducer(stateRef.current,action);},sync:{ensureSynced:async()=>{}},models:{},userId:'pilot-admin',base:'https://pilot.invalid',onPlusMembership:(...args)=>synced.push(args)};
 const view=renderHook(()=>useWorkspaceExecution(options));
 return {...view,stateRef,calls,synced,routes:()=>calls.map(c=>c.route)};
}
test('production build submits a managed pilot task after reconciling the calendar-month cycle',async t=>{
 const {result,stateRef,calls,synced,routes}=pilotHook(t);
 await waitFor(()=>assert.ok(result.current.health));
 let submitting;act(()=>{submitting=result.current.submit();});
 await waitFor(()=>assert.ok(result.current.plusConfirmation,result.current.error));
 assert.deepEqual(routes().slice(0,2).sort(),['/account','/catalog']);
 assert.deepEqual(routes().slice(2),['/membership/check','/quote']);
 assert.deepEqual(calls[2].body,{},'the pilot tier is decided by the gateway');
 // The reconciled Pro cycle, not the stale inactive read, sets the tier.
 const quote=calls.find(c=>c.route==='/quote').body;assert.equal(quote.tier,'pro');
 assert.equal(result.current.plusConfirmation.spec.tier,'pro');assert.equal(result.current.plusConfirmation.quote.simulation,false);
 assert.deepEqual(synced,[['pilot-admin',{status:'active',planId:'pro',cycleId:'pilot-2026-12',available:5000,held:0,spent:0}]]);
 await act(async()=>{result.current.answerPlus(true);await submitting;});
 assert.equal(result.current.error,'');
 const run=currentTask(stateRef.current).runs[0];
 assert.equal(run.execution.billing,'plus');assert.equal(run.execution.simulation,false);assert.equal(run.execution.jobId,'pilot-job');assert.equal(run.accepted,true);
 assert.equal(calls.filter(c=>c.route==='/jobs').length,1);assert.equal(calls.find(c=>c.route==='/jobs').body.key,run.id);
});
test('an active cycle is not re-checked before quoting',async t=>{
 const {result,routes}=pilotHook(t,{account:{membership:{status:'active',planId:'plus',cycleId:'c1',available:2000,held:0,spent:0}}});
 await waitFor(()=>assert.ok(result.current.health));
 act(()=>{void result.current.submit();});
 await waitFor(()=>assert.ok(result.current.plusConfirmation,result.current.error));
 assert.equal(routes().includes('/membership/check'),false);
 act(()=>result.current.answerPlus(false));
 await waitFor(()=>assert.equal(result.current.busy,false));
 assert.equal(result.current.error,'');
});
for(const [name,options,message,checked] of [
 ['new tasks are paused',{catalog:pilotCatalog({newTasksEnabled:false})},/^托管任务暂未开放/,false],
 ['managed execution has no paid models',{catalog:pilotCatalog({paidExecutionEnabled:false})},/^托管任务暂未开放/,false],
 ['the executor is disabled',{catalog:pilotCatalog({executionMode:'disabled'})},/^托管任务暂未开放/,false],
 ['the gateway refuses a non-admin',{catalog:()=>Response.json({code:'PLUS_ADMIN_ONLY',error:'暂未向该账号开放'},{status:403})},/^暂未向该账号开放$/,false],
 ['the pilot check still reports no cycle',{check:{membership:{planId:'free',status:'inactive'}}},/^会员权益尚未生效/,true],
 ['purchases are open and the member has not paid',{catalog:pilotCatalog({paymentConfigured:true,newPurchasesEnabled:true})},/^会员权益尚未生效/,false],
])test(`managed submission stays blocked before upload or quote when ${name}`,async t=>{
 const {result,stateRef,routes}=pilotHook(t,options);
 await waitFor(()=>assert.ok(result.current.health));
 await act(()=>result.current.submit());
 assert.match(result.current.error,message);
 assert.equal(routes().includes('/quote')||routes().includes('/jobs'),false);
 assert.equal(routes().includes('/membership/check'),checked,'a check that could open checkout never runs');
 assert.equal(currentTask(stateRef.current).runs.length,0);assert.equal(currentTask(stateRef.current).activeRunId,null);
 assert.equal(currentDraft(stateRef.current).text,'绘制管理员试点流程');
});
test('a pilot without Ark or Qwen Image 3.5 names the unavailable preset and accepts an available pick',async()=>{
 const catalog=pilotCatalog({available:entry=>entry.provider==='bailian'&&entry.modelId!=='qwen-image-3.5'});
 const {run,prepared}=pngFixture({plusMode:'fast'});
 assert.throws(()=>plusRunSpec({run,body:prepared,catalog,membership:{status:'active',planId:'plus'}}),/Qwen Image 3\.5 暂不可用，请在绘图设置改选绘图模型/);
 const picked=pngFixture({plusMode:'fast',plusImageModel:'bailian:wan2.7-image-pro'});
 assert.equal(plusRunSpec({run:picked.run,body:picked.prepared,catalog,membership:{status:'active',planId:'plus'}}).imageModel,'bailian:wan2.7-image-pro');
 renderManagedSettings({catalog});
 assert.match(screen.getByRole('status').textContent,/Qwen Image 3\.5 暂不可用/);
 assert.deepEqual(menuOptions(screen.getByRole('combobox',{name:'绘图模型'})).find(o=>o.value==='ark:doubao-seedream-5-5-261028'),{value:'ark:doubao-seedream-5-5-261028',textContent:'Seedream 5.5 · 暂不可用',disabled:true});
 assert.equal(menuOptions(screen.getByRole('combobox',{name:'绘图模型'})).find(o=>o.value==='bailian:wan2.7-image-pro').disabled,false);
});

import {plusWorkspaceRequest} from '../../../packages/api/src/plus-request.mjs';
import {plusVectorStrategyHash} from '../../../packages/api/src/plus-vector.mjs';
import {PLUS_VECTOR_ENGINES} from '../../../packages/api/src/plus.mjs';
const printStyle={stylePreset:'architecture',palette:'okabe_ito',widthMm:175};
function managedSvg(engine='elk',extra={}){
 const context=fixture(),{run,task}=context;
 Object.assign(run.input.settings.simple,{vectorEngine:engine,figureStyle:{...printStyle},...extra});
 if(run.input.settings.simple.figureTypeId==='bar'){
   run.input.attachments.push({id:'material-a',purpose:'data',format:'csv',filename:'input.csv'});
 }
 const prepared=buildWorkspaceRequest({task,run,models:{},plus:true});
 if(run.input.attachments.length)prepared.materialFiles=[{id:'material-a',format:'csv',filename:'input.csv'}];
 return {...context,prepared,taskId:task.id};
}
function serverQuote(body,token){
 const spec=plusTaskSpec(body);
 const normalized=plusWorkspaceRequest(body.workspace,spec).request;
 assert.equal(spec.plusVectorStrategyVersion,1);
 assert.equal(normalized.plusVectorStrategyVersion,1);
 assert.equal(body.mainModel,undefined);assert.equal(body.imageModel,undefined);
 return {token,credits:25,simulation:true,spec};
}

test('managed new SVG admits exactly the shared engine list with server-selected models and one signed snapshot',async()=>{
 for(const engine of PLUS_VECTOR_ENGINES){
   const args=managedSvg(engine,{plusMainModel:'stale-override',plusImageModel:'stale-image',
     ...(engine==='plot'?{figureTypeId:'bar',figureStyle:{...printStyle,orientation:'horizontal',showGrid:false}}:{})});
   const calls=[];
   const request=async(path,body)=>{
     calls.push([path,structuredClone(body)]);
     if(path==='/quote')return serverQuote(body,'original');
     return {jobId:'mock-job'};
   };
   const result=await submitPlusWorkspace({...args,request,catalog:plusCatalogFixture(),membership:proMember,
     confirm:async({vector})=>{assert.equal(vector.settings.vectorEngine,engine);return true;}});
   assert.equal(result.id,'mock-job');
   const [[,quote],[,job]]=calls;
   assert.deepEqual(job.workspace,quote.workspace);
   assert.deepEqual(job.spec,plusTaskSpec(quote));
   const action=plusWorkspaceRequest(job.workspace,job.spec).request;
   assert.equal(action.generationPath,'smart-v2');assert.equal(action.vectorEngine,engine);
   assert.deepEqual(action.figureStyle,printStyle);
   assert.equal(plusVectorStrategyHash(action),plusVectorStrategyHash(plusWorkspaceRequest(quote.workspace,quote).request));
   if(engine==='plot'){
     assert.deepEqual(action.figureData.options,{palette:'okabe_ito',widthMm:175,orientation:'horizontal',showGrid:false});
     assert.deepEqual(action.materialFiles,args.prepared.materialFiles);
   }else assert.equal(action.figureData,undefined);
 }
});

test('changing style, width and engine reprices from the original uploaded input and commits the latest valid quote only',async()=>{
 const args=managedSvg(),quotes=[],jobs=[],events=[];
 let resolveStale;
 const request=async(path,body)=>{
   if(path==='/jobs'){jobs.push(body);events.push('jobs');return {jobId:'priced'};}
   quotes.push(structuredClone(body));
   const quote=serverQuote(body,'q-'+quotes.length);
   return quotes.length===2?new Promise(resolve=>{resolveStale=()=>resolve(quote);}):quote;
 };
 const changes={vectorEngine:'graphviz',figureStyle:{stylePreset:'mechanism',palette:'tuyan',widthMm:120}};
 let revised=args.state;
 await submitPlusWorkspace({...args,request,dispatch:action=>{events.push(action.type);revised=workspaceReducer(revised,action);},
   confirm:async({vector})=>{
     args.prepared.requirements='changed outside the dialog';
     const stale=vector.requote({...vector.settings,vectorEngine:'llm-svg'});
     const fresh=await vector.requote({...vector.settings,...changes});
     assert.equal(fresh.quote.token,'q-3');
     resolveStale();assert.equal(await stale,null);return true;
   }});
 assert.deepEqual(events,['EXECUTION','jobs']);assert.equal(jobs.length,1);
 assert.equal(jobs[0].quote,'q-3');assert.deepEqual(jobs[0].workspace,quotes[2].workspace);
 assert.equal(jobs[0].workspace.request.requirements,quotes[0].workspace.request.requirements);
 assert.deepEqual(jobs[0].workspace.request.figureStyle,changes.figureStyle);
 assert.equal(jobs[0].workspace.request.vectorEngine,'graphviz');
 const selected=revised.tasks[0].runs[0].input.settings.simple;
 assert.deepEqual(selected.figureStyle,changes.figureStyle);assert.equal(selected.vectorEngine,'graphviz');
 assert.equal(args.run.input.settings.simple.vectorEngine,'elk');
});

test('stale or unavailable managed vector choices cannot reuse an older quote or submit a job',async()=>{
 for(const engine of ['recraft','invented'])assert.throws(()=>managedSvg(engine),/不支持/);
 const args=managedSvg(),paths=[];
 assert.throws(()=>plusRunSpec({...args,body:{...args.prepared,vectorEngine:'recraft'}}),/矢量策略/);
 await assert.rejects(submitPlusWorkspace({...args,request:async(path,body)=>{paths.push(path);return serverQuote(body,'previous');},
   confirm:async({vector})=>{await assert.rejects(vector.requote({...vector.settings,vectorEngine:'recraft'}),/不支持/);return true;}}),
   e=>e.beforeDispatch&&/参数已变化/.test(e.message));
 assert.deepEqual(paths,['/quote']);
});

test('recovered, accepted, editing and PNG runs never acquire a new managed vector strategy',()=>{
 for(const patch of [{history:{jobId:'past'}},{accepted:true},{status:'running'},{execution:{jobId:'past'}},{kind:'edit'},{parentId:'old'}]){
   const {run,task}=fixture();Object.assign(run,patch);
   run.input.settings.simple.vectorEngine='recraft';run.input.settings.simple.figureStyle=printStyle;
   const body=buildWorkspaceRequest({task,run,models:{},plus:true});
   assert.equal(body.generationPath,'model-v1');
   for(const key of ['vectorEngine','figureStyle','plusVectorStrategyVersion'])assert.ok(!Object.hasOwn(body,key));
   assert.throws(()=>plusRunSpec({run,body:{...body,generationPath:'smart-v2',vectorEngine:'elk'}}),/矢量策略/);
 }
 const {run,task}=fixture();run.input.attachments=[{purpose:'source',id:'original',format:'svg'}];
 const upload=buildWorkspaceRequest({task,run,models:{},plus:true});
 assert.equal(plusRunSpec({run,body:upload}).kind,'edit');assert.equal(upload.generationPath,'model-v1');
 const png=pngFixture({vectorEngine:'elk',figureStyle:printStyle}).prepared;
 assert.equal(png.generationPath,'model-v1');assert.equal(png.figureStyle,undefined);
});

test('four visual presets and publication controls are available only on the new managed SVG drawing form',async()=>{
 for(const [path,editing] of [['png',false],['svg',true]]){
   const {view}=renderManagedSettings({path,editing});
   assert.equal(screen.queryByRole('group',{name:'视觉风格'}),null);
   view.unmount();
 }
 const {view,draft,rerender}=renderManagedSettings({path:'svg',patch:{vectorEngine:'elk',figureTypeId:'method_framework'}});
 const group=screen.getByRole('group',{name:'视觉风格'});
 const buttons=within(group).getAllByRole('button');
 assert.deepEqual(buttons.map(b=>b.textContent),['简洁期刊','机制图','工程架构','灰阶印刷']);
 assert.equal(buttons.filter(b=>b.querySelector('svg')).length,4);
 assert.deepEqual([...optionValues('引擎'),'graphviz'].sort(),[...PLUS_VECTOR_ENGINES].sort());
 assert.ok(screen.getByText('Graphviz'));assert.equal(screen.queryByText('Recraft 矢量'),null);
 assert.equal(screen.queryByText('网格'),null);
 await userEvent.click(buttons[2]);rerender();
 assert.equal(buttons[2].getAttribute('aria-pressed'),'true');
 assert.deepEqual(optionValues('版面宽度'),['85','120','175','custom']);
 chooseMenuOption(screen.getByRole('combobox',{name:'版面宽度'}),'175');rerender();
 chooseMenuOption(screen.getByRole('combobox',{name:'出版色板'}),'okabe_ito');rerender();
 assert.deepEqual(draft.settings.simple.figureStyle,printStyle);
 Object.assign(draft.settings.simple,{vectorEngine:'plot',figureTypeId:'bar'});rerender();
 assert.ok(screen.getByText('统计图选项'));assert.ok(screen.getByText('网格'));
 assert.ok(screen.getByText('数值标签'));assert.ok(screen.getByText('方向'));
 view.unmount();
});

test('credit confirmation disables submission during reprice and on failure, then displays the retried quote',async()=>{
 const args=managedSvg();
 let shown;
 await assert.rejects(submitPlusWorkspace({...args,request:async(_,body)=>serverQuote(body,'start'),confirm:async value=>{shown=value;return false;}}),/已取消/);
 let rejectFirst,attempts=0,confirmed=0;
 shown.vector.requote=async settings=>{
   attempts++;assert.equal(settings.figureStyle.stylePreset,'grayscale');
   if(attempts===1)return new Promise((_,reject)=>{rejectFirst=reject;});
   return {quote:{token:'new',credits:39,simulation:true},spec:shown.spec};
 };
 render(React.createElement(PlusTaskConfirm,{value:shown,onConfirm:()=>confirmed++,onCancel:()=>{}}));
 await userEvent.click(screen.getByText(/工程架构.*175 mm/));
 await userEvent.click(screen.getByRole('button',{name:'灰阶印刷'}));
 const button=screen.getByRole('button',{name:'确认模拟执行'});
 assert.ok(button.disabled);assert.ok(screen.getByText('正在重新报价…'));
 await act(async()=>rejectFirst(Error('暂时无法报价')));
 assert.ok(button.disabled);assert.match(screen.getByRole('alert').textContent,/暂时无法报价/);
 await userEvent.click(screen.getByRole('button',{name:'重新报价'}));
 assert.ok(screen.getByText('最多预留 39 积分'));assert.equal(button.disabled,false);
 await userEvent.click(button);assert.equal(confirmed,1);
});

test('a rolling Global upgrade quotes exactly the image displayed, including an older versionless catalog',()=>{
 const seed='ark:doubao-seedream-5-5-261028';
 for(const pricingVersion of ['plus-20261225-v6',undefined]){
  const plans=plusPlansForPricing('plus-20261225-v6');
  const catalog=plusCatalogFixture({pricingVersion,plans,presets:{plus:plans.plus.presets}});
  const {view}=renderManagedSettings({catalog});
  assert.equal(menuOptions(screen.getByRole('combobox',{name:'绘图模型'}))[0].textContent,'按模式自动 · Seedream 5.5');
  const {run,prepared}=pngFixture();
  assert.equal(plusRunSpec({run,body:prepared,catalog}).imageModel,seed);
  view.unmount();
 }
 for(const plusImageModel of [seed,'bailian:wan2.7-image-pro']){
  const {run,prepared}=pngFixture({plusImageModel});
  assert.equal(plusRunSpec({run,body:prepared,catalog:plusCatalogFixture()}).imageModel,plusImageModel);
 }
});
