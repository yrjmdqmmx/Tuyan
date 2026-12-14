import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanWorkspace} from '../../../packages/api/src/workspace-sync.mjs';
import {currentTask,locateVersion,newWorkspace,selectedVersion,workspaceReducer} from '../src/workspace/workspaceState.js';
import {equal,mergeWorkspaces,versionsOf} from '../src/workspace/workspaceSync.js';
import {saveWorkspaceSvg} from '../src/workspace/saveWorkspaceSvg.js';

const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect width="8" height="7"/></svg>';
const derived={taskId:'t',runId:'r2',versionId:'v2',parentId:null,derivedFromVersionId:'png',origin:'位图拆层'};
function workspace(){
  let state=newWorkspace('t');
  const actions=[
    {type:'EDIT_DRAFT',patch:{text:'plot'}},
    {type:'BEGIN',runId:'r1',execution:{version:1,simulation:true}},
    {type:'ACCEPT',runId:'r1'},
    {type:'RESULT',runId:'r1',candidateId:'A',version:{id:'png',format:'png',url:'data:image/png;base64,AA=='}},
    {type:'FINISH',runId:'r1'},
    {type:'EDIT_DRAFT',patch:{text:'preserve PNG draft'}},
    {type:'SET_PATH',path:'svg'},
    {type:'SAVE_SVG',versionId:'v1',runId:'initial',url:'data:image/svg+xml,'+encodeURIComponent(svg)},
    {type:'EDIT_DRAFT',patch:{text:'preserve SVG draft'}},
    {type:'SET_PATH',path:'png'},
  ];
  for(const action of actions)state=workspaceReducer(state,action);
  return state;
}
function context(state,flush=async()=>{}){
  const stateRef={current:state},alive={current:true};
  return {stateRef,alive,sync:{flush},dispatch:action=>{stateRef.current=workspaceReducer(stateRef.current,action);}};
}
function accountSnapshot(state){
  const snapshot=structuredClone(state);
  versionsOf(snapshot).forEach((v,i)=>{v.resultId=String(i+1).repeat(64);});
  return cleanWorkspace(snapshot);
}
test('a PNG derivative starts a separate SVG group and syncs its provenance, ordinary edits stay in the new candidate',async()=>{
  const original=workspace(),ctx=context(original);
  const before=currentTask(original).branches;
  Object.assign(currentTask(original).runs[0].input.settings.simple,{figureTypeId:'bar',journalSelection:{journalId:'nature',version:'1',stage:'initial',purpose:'main',contentType:'data',widthMm:85,rasterKind:'color'}});
  before.svg.draft.settings.simple.figureTypeId='method_framework';
  await saveWorkspaceSvg(ctx,svg,derived);
  const state=ctx.stateRef.current,t=currentTask(state),v=selectedVersion(state);
  assert.equal(t.id,'t');assert.equal(t.path,'svg');assert.equal(t.branches.svg.groups.length,2);
  assert.equal(v.id,'v2');assert.equal(v.parentId,null);assert.equal(v.derivedFromVersionId,'png');assert.equal(v.number,1);
  assert.equal(t.runs.at(-1).input.settings.simple.figureTypeId,'bar');
  assert.equal(t.branches.svg.refinements.v2.text,'');
  assert.equal(t.branches.svg.refinements.v2.settings.simple.figureTypeId,'bar');
  assert.equal(v.origin,'位图拆层');assert.notEqual(v.candidateId,locateVersion(t,'v1').candidateId);
  assert.deepEqual(t.branches.png.groups,before.png.groups);
  assert.deepEqual(t.branches.png.refinements,before.png.refinements);
  assert.deepEqual(t.branches.svg.refinements.v1,before.svg.refinements.v1);
  assert.deepEqual(t.branches.svg.groups[0],before.svg.groups[0]);
  await saveWorkspaceSvg(ctx,svg.replace('width="8"','width="9"'),{taskId:'t',parentId:'v2',runId:'r3',versionId:'v3'});
  const snapshot=accountSnapshot(ctx.stateRef.current),saved=currentTask(snapshot);
  assert.equal(locateVersion(saved,'v2').derivedFromVersionId,'png');
  assert.equal(locateVersion(saved,'v3').parentId,'v2');
  assert.equal(locateVersion(saved,'v3').derivedFromVersionId,undefined);
  assert.equal(locateVersion(saved,'v3').number,2);
  const detached=structuredClone(snapshot);
  delete versionsOf(detached).find(v=>v.id==='v2').derivedFromVersionId;
  assert.equal(equal(snapshot,detached),false,'provenance participates in sync');
});
test('no cross-task, cyclic or stale SVG provenance and no save during an active run or after a switch',async()=>{
  const s=workspace();
  for(const patch of [{parentId:'v1'},{derivedFromVersionId:'other-task-result'},{derivedFromVersionId:'v2'},{parentId:'png',derivedFromVersionId:null}]){
    assert.equal(workspaceReducer(s,{type:'SAVE_SVG',...derived,...patch}),s);
  }
  const ctx=context(s);
  ctx.alive.current=false;await assert.rejects(saveWorkspaceSvg(ctx,svg,derived),/账号已切换/);
  ctx.alive.current=true;currentTask(s).activeRunId='busy';
  await assert.rejects(saveWorkspaceSvg(ctx,svg,derived),/活动执行/);
  assert.equal(locateVersion(currentTask(s),'v2'),null);
});
test('an interrupted flush can be retried without adding a duplicate paid derivative',async()=>{
  let fail=true;
  const ctx=context(workspace(),async()=>{if(fail)throw Error('local write failed');});
  await assert.rejects(saveWorkspaceSvg(ctx,svg,derived),/write failed/);
  assert.equal(selectedVersion(ctx.stateRef.current).id,'png');
  fail=false;await saveWorkspaceSvg(ctx,svg,derived);
  assert.equal(currentTask(ctx.stateRef.current).branches.svg.groups.length,2);
  assert.equal(selectedVersion(ctx.stateRef.current).id,'v2');
});
test('an ecosystem canvas creates its own task instead of reusing an unfinished composer',async()=>{
  const s=workspaceReducer(newWorkspace('draft'),{type:'EDIT_DRAFT',patch:{text:'draft content'}});
  const ctx=context(s);
  const input={taskId:'new',versionId:'eco',runId:'eco-run',newTaskTitle:'Semiotic · 实验图'};
  await saveWorkspaceSvg(ctx,svg,input);
  const next=ctx.stateRef.current;
  assert.equal(next.tasks.length,2);
  assert.deepEqual(next.tasks[1],currentTask(s));
  assert.equal(selectedVersion(next).origin,'生态画布');
  assert.equal(currentTask(next).title,input.newTaskTitle);
  assert.equal(selectedVersion(accountSnapshot(next)).id,'eco');
});
test('merging a remote rename preserves both engine and input syntax on the local version',()=>{
  const s=workspace();
  const base=accountSnapshot(s),local=structuredClone(base),other=structuredClone(base);
  Object.assign(versionsOf(local).find(v=>v.id==='v1'),{vectorInputSyntax:'mermaid',vectorEngineUsed:'elk',sourceCode:{language:'mermaid',content:'graph TD; A-->B'}});
  currentTask(local).branches.svg.draft.settings.simple.vectorEngine='elk';
  currentTask(other).title='renamed';
  const merged=mergeWorkspaces(base,local,other);
  const v=locateVersion(currentTask(merged.state),'v1');
  assert.equal(v.vectorEngineUsed,'elk');assert.equal(v.vectorInputSyntax,'mermaid');
  assert.equal(v.sourceCode.language,'mermaid');
  assert.equal(currentTask(merged.state).branches.svg.draft.settings.simple.vectorEngine,'elk');
  assert.equal(merged.conflicts,0);
  assert.equal(currentTask(merged.state).title,'renamed');
  assert.equal(equal(merged.state,other),false,'the remote still needs the newly arrived source');
  assert.equal(equal(merged.state,cleanWorkspace(merged.state)),true,'the projected source now round-trips');
});
