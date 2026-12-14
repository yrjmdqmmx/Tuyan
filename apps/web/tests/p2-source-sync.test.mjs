import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { cleanWorkspace, MAX_VERSION_SOURCE_BYTES, MAX_WORKSPACE_BYTES } from '../../../packages/api/src/workspace-sync.mjs';
import { currentTask, newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';
import { createWorkspaceClient, createWorkspaceCache, equal, versionsOf, WorkspaceSyncController } from '../src/workspace/workspaceSync.js';
import { reconcileSources } from '../src/workspace/workspaceSourceSync.js';

const url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>');
const client=()=>createWorkspaceClient({userId:'owner',fetcher:async()=>{throw Error('unexpected network request');}});
const first=state=>versionsOf(state)[0];
function drawing(...contents) {
  let state=newWorkspace('drawing');
  for(const [i,content] of contents.entries()){
    state=workspaceReducer(state,{type:'SAVE_SVG',url,at:100+i,versionId:'v'+i,runId:'r'+i,parentId:i?'v'+(i-1):null,
      metadata:{vectorEngineUsed:'elk',vectorInputSyntax:'mermaid',sourceCode:{language:'mermaid',content,filename:'graph.mmd'},
        layoutEvidence:{passed:true},jobCandidateId:0}});
    versionsOf(state)[i].resultId=String(i).repeat(64);
  }
  return state;
}
function pad(state,room) {
  const noSources=structuredClone(state);
  for(const v of versionsOf(noSources))delete v.sourceCode;
  let needed=MAX_WORKSPACE_BYTES-Buffer.byteLength(JSON.stringify(cleanWorkspace(noSources)))-room;
  // The aggregate budget is UTF-8 JSON, not JS character count. All fields
  // stay under the per-draft length bound, even with escaped source text.
  for(const branch of Object.values(currentTask(state).branches)){
    for(const d of [branch.draft,...Object.values(branch.refinements)])for(const field of ['text','caption','avoid']){
      const n=Math.min(100000,Math.floor(needed/3));
      if(n>0){d[field]='图'.repeat(n);needed-=n*3;}
      if(needed<3&&n<100000){d[field]+='a'.repeat(needed);return;}
    }
  }
  throw Error('insufficient padding fields');
}
async function session(t,state) {
  const cache=createWorkspaceCache(new IDBFactory());
  let remote=null,revision=0;
  const adapter={...client(),get:async()=>({state:structuredClone(remote),revision}),
    put:async(expected,wire)=>{assert.equal(expected,revision);remote=cleanWorkspace(wire);return {revision:++revision};}};
  const c=new WorkspaceSyncController({client:adapter,cache,key:'owner'});
  t.after(()=>c.dispose());await c.init();clearTimeout(c.timer);
  c.setState(state);
  async function sync() {
    clearTimeout(c.timer);await c.sync();
    assert.equal(c.status,'synced',c.error);assert.equal(c.matchesBase(),true);
  }
  await sync();
  return {c,sync,cache,remote:()=>remote,revision:()=>revision};
}

test('48 KiB UTF-8 is inclusive and the lightweight public fields round-trip without browser-only evidence',async()=>{
  const source='图'.repeat(16384);
  assert.equal(Buffer.byteLength(source),MAX_VERSION_SOURCE_BYTES);
  const s=drawing(source), api=client(), wire=await api.wire(s);
  const v=first(wire);
  assert.deepEqual(v.sourceCode,first(s).sourceCode);assert.equal(v.vectorEngineUsed,'elk');assert.equal(v.vectorInputSyntax,'mermaid');
  for(const field of ['url','layoutEvidence','jobCandidateId','sourceSyncOmitted'])assert.ok(!(field in v));
  assert.equal(equal(wire,s),true);
  const hydrated=await api.hydrate(wire,s);
  assert.equal(first(hydrated).url,url);assert.equal(first(hydrated).sourceCode.content,source);
  assert.deepEqual(await api.wire(hydrated),wire);
});

test('one UTF-8 byte over the limit stays downloadable after PUT, remote rename and reload without a sync loop',async t=>{
  const source='图'.repeat(16384)+'!';
  const s=drawing(source);
  const {c,cache,sync,remote,revision}=await session(t,s);
  assert.equal(first(remote()).sourceCode,undefined);
  assert.equal(first(remote()).vectorEngineUsed,'elk');assert.equal(first(remote()).vectorInputSyntax,'mermaid');
  assert.equal(first(c.state).sourceSyncOmitted,'size');
  assert.equal(first(c.state).sourceCode.content,source);
  assert.equal(first(s).sourceSyncOmitted,undefined);
  await sync();assert.equal(revision(),1);
  remote().tasks[0].title='来自另一台设备';
  await sync();assert.equal(revision(),1);
  assert.equal(currentTask(c.state).title,'来自另一台设备');
  assert.equal(first(c.state).sourceCode.content,source);assert.equal(first(c.state).sourceSyncOmitted,'size');
  await c.flush();const copy=await cache.read('owner');
  assert.equal(first(copy.state).sourceCode.content,source);assert.equal(first(copy.state).sourceSyncOmitted,'size');
  assert.equal(equal(copy.state,copy.base),true);
});

test('total budget includes JSON escaping, allows the exact boundary and prioritizes newer versions with room for smaller ones',async()=>{
  const src='a\n"\\'.repeat(2000);
  const state=drawing(src,src), cost=Buffer.byteLength(',"sourceCode":'+JSON.stringify(first(state).sourceCode));
  pad(state,cost);
  const wire=await client().wire(state), [older,newer]=versionsOf(wire);
  assert.equal(Buffer.byteLength(JSON.stringify(wire)),2_000_000);
  assert.ok(!older.sourceCode);assert.equal(newer.sourceCode.content,src);
  assert.equal(first(state).sourceCode.content,src);
  versionsOf(state)[1].sourceCode.content+='x';
  const next=await client().wire(state);
  assert.equal(first(next).sourceCode.content,src);assert.equal(versionsOf(next)[1].sourceCode,undefined);
  assert.deepEqual(cleanWorkspace(next),next);
});

test('the synced state drops only optional sources, restores them after space frees up and never discards over-budget draft text',async t=>{
  const state=drawing('小图'.repeat(3000));pad(state,128);
  const {c,sync,remote,revision}=await session(t,state);
  assert.equal(first(c.state).sourceSyncOmitted,'workspace');
  assert.equal(first(remote()).sourceCode,undefined);assert.equal(revision(),1);
  const large=structuredClone(c.state);
  currentTask(large).runs[0].input.avoid+='b'.repeat(2000);
  await assert.rejects(client().wire(large),{status:413});
  c.setState(prev=>{const s=structuredClone(prev);currentTask(s).branches.png.draft.text='';return s;});
  await sync();assert.equal(revision(),2);
  assert.equal(first(c.state).sourceSyncOmitted,undefined);
  assert.deepEqual(first(remote()).sourceCode,first(state).sourceCode);
  await sync();assert.equal(revision(),2);
});

test('legacy unsupported metadata and unsafe filenames remain local, and a stale PUT cannot mark a different source omitted',async()=>{
  const source=drawing('legacy','x');
  const [legacy,badName]=versionsOf(source);
  legacy.vectorEngineUsed='tikz';legacy.vectorInputSyntax='old';
  legacy.sourceCode={language:'tikz',content:'legacy'};badName.sourceCode.filename='../graph.mmd';
  const wire=await client().wire(source);
  assert.ok(versionsOf(wire).every(v=>!v.sourceCode));
  assert.equal(first(wire).vectorEngineUsed,undefined);assert.equal(first(wire).vectorInputSyntax,undefined);
  const after=reconcileSources(source,source,wire,versionsOf);
  assert.ok(versionsOf(after).every(v=>v.sourceSyncOmitted==='format'));
  assert.equal(first(after).sourceCode.content,'legacy');assert.ok(equal(after,wire));
  const changed=structuredClone(source);first(changed).sourceCode={language:'dot',content:'graph{}'};
  const live=reconcileSources(changed,source,wire,versionsOf);
  assert.equal(first(live).sourceSyncOmitted,undefined);
  assert.equal(first(live).sourceCode.content,'graph{}');assert.equal(equal(live,wire),false);
});

test('acknowledgments scope repeated version ids by task and only clone a task when its marker changes',async()=>{
  const state=drawing('small source');
  const duplicate=structuredClone(currentTask(state));
  duplicate.id='conflict-copy';state.tasks.push(duplicate);
  const versions=versionsOf(state);
  assert.equal(versions[0].id,versions[1].id);
  versions[1].sourceCode.content='x'.repeat(MAX_VERSION_SOURCE_BYTES+1);
  const wire=await client().wire(state);
  const confirmed=reconcileSources(state,state,wire,versionsOf);
  assert.equal(confirmed.tasks[0],state.tasks[0]);
  assert.equal(versionsOf(confirmed)[0].sourceSyncOmitted,undefined);
  assert.equal(versionsOf(confirmed)[1].sourceSyncOmitted,'size');
  assert.equal(versions[1].sourceSyncOmitted,undefined);
  assert.equal(reconcileSources(confirmed,state,wire,versionsOf),confirmed);
});
