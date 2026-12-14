import { memoryDb } from '../../../test-support/memory-db.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createWorkspaceStore, createWorkspaceRouter } from '../src/workspace-sync.js';
import { newWorkspace } from '../../web/src/workspace/workspaceState.js';
const png={format:'png',base64:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')};
test('CAS, account isolation, clean metadata, malformed requests and result ownership',async()=>{
 const store=createWorkspaceStore({db:memoryDb()});const s=newWorkspace('task');s.apiKey='secret';
 assert.deepEqual(await store.get('A'),{state:null,revision:0});assert.deepEqual(await store.put('A',0,s),{revision:1});
 assert.equal((await store.get('A')).state.apiKey,undefined);assert.equal((await store.get('B')).state,null);
 await assert.rejects(store.put('A',0,newWorkspace()),{status:409});await assert.rejects(store.put('A',-1,s),{status:400});
 await assert.rejects(store.put('A',1,{...s,selectedTaskId:'unknown'}),{status:400});
 const asset=await store.saveResult('A',png);assert.deepEqual(await store.saveResult('A',png),asset);assert.deepEqual(await store.result('A',asset.resultId),{...asset,...png});await assert.rejects(store.result('B',asset.resultId),{status:404});
 await assert.rejects(store.saveResult('A',{format:'png',base64:Buffer.from('bad image').toString('base64')}),{status:400});
 for(const source of ['<svg onload="alert(1)"/>','<svg><script/></svg>','<svg><image href="https://other.test/secret"/></svg>'])await assert.rejects(store.saveResult('A',{format:'svg',base64:Buffer.from(source).toString('base64')}),{status:400});
});
test('result quota counts deduplicated assets once; lifecycle closure denies writes and reads',async()=>{
 const db=memoryDb();let active=true;const store=createWorkspaceStore({db,assertActive:async()=>{if(!active)throw Object.assign(Error('closed'),{status:403});}});
 await store.saveResult('A',png);await store.saveResult('A',png);
 const {createHash}=await import('node:crypto');const owner=createHash('sha256').update('A').digest('hex');assert.equal((await db.collection('workspaceQuotas').findOne({_id:owner})).bytes,8);
 await db.collection('workspaceQuotas').updateOne({_id:owner},{$set:{bytes:100000000}});
 await assert.rejects(store.saveResult('A',{format:'svg',base64:Buffer.from('<svg/>').toString('base64')}),{status:413});
 active=false;await assert.rejects(store.get('A'),{status:403});await assert.rejects(store.put('A',0,newWorkspace()),{status:403});
});
test('HTTP routes require live identity, matching account header and trusted write origin',async()=>{
 const app=express(),store=createWorkspaceStore({db:memoryDb()});const origin='http://127.0.0.1:5191';
 app.use('/api/workspace',createWorkspaceRouter({store,frontendOrigins:[origin],auth:{optionalSession:async req=>req.headers.cookie==='fixture=A'?{user:{id:'A'}}:null}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api/workspace`;
 const request=(method='GET',extra={},body)=>fetch(base,{method,headers:{Origin:origin,'X-Workspace-Account':'A',Cookie:'fixture=A','Content-Type':'application/json',...extra},...(body?{body:JSON.stringify(body)}:{})});
 try{
  assert.equal((await request('GET',{Cookie:''})).status,401);assert.equal((await request('GET',{'X-Workspace-Account':'B'})).status,409);
  assert.equal((await request('PUT',{Origin:'http://evil.test'},{revision:0,state:newWorkspace()})).status,403);
  const state = newWorkspace('a');
  state.tasks.push(...['b','c'].map(id => newWorkspace(id).tasks[0]));
  state.tasks[0].done = true;
  state.tasks[1].done = false;
  assert.equal((await request('PUT', {}, {revision:0, state})).status, 200);
  for (const invalid of [1, 'true', null]) {
    state.tasks[0].done = invalid;
    assert.equal((await request('PUT', {}, {revision:1, state})).status, 400);
  }
  const r = await request();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const saved = await r.json();
  assert.equal(saved.revision, 1);
  assert.equal(saved.state.tasks[0].done, true);
  assert.equal(saved.state.tasks[1].done, false);
  assert.equal(Object.hasOwn(saved.state.tasks[2], 'done'), false);
 }finally{await new Promise(r=>server.close(r));}
});

test('server history backfill preserves drafts, is idempotent across transports, and handles a concurrent writer',async()=>{
 const {historyJob}=await import('../../../packages/api/src/workspace-history.mjs');
 const store=createWorkspaceStore({db:memoryDb()});const draft=newWorkspace('draft');draft.tasks[0].branches.png.draft.text='keep this draft';await store.put('A',0,draft);
 const job=source=>historyJob({id:'legacy-job',userId:'A',status:'completed',methodContent:'old input',outputFormat:'svg',resultImages:[{filename:'old.svg',url:'data:image/svg+xml;base64,PHN2Zy8+'}]},source,'A');
 const first=await store.importHistory('A',[job('production')]);assert.equal(first.imported,1);assert.deepEqual(first.state.tasks[0],draft.tasks[0]);assert.doesNotMatch(JSON.stringify(first.state),/data:image/);
 const again=await store.importHistory('A',[job('server')]);assert.equal(again.imported,0);assert.equal(again.revision,first.revision);assert.equal(again.state.tasks.length,2);
 const put=store.put.bind(store);let raced=false;store.put=async(id,revision,state)=>{if(!raced){raced=true;const latest=await store.get(id);latest.state.tasks[0].branches.png.draft.avoid='concurrent change';await put(id,latest.revision,latest.state);}return put(id,revision,state);};
 const second={...job('server'),id:'another-job'};await store.importHistory('A',[second]);const saved=await store.get('A');assert.equal(saved.state.tasks[0].branches.png.draft.avoid,'concurrent change');assert.equal(saved.state.tasks.length,3);assert.equal((await store.get('B')).state,null);
});

test('offline pre-import skips closed and unknown accounts; repeated apply preserves its original before-image',async()=>{
 const {backfillHistory}=await import('../src/workspace-backfill.js');
 const {historyJob}=await import('../../../packages/api/src/workspace-history.mjs');
 const db=memoryDb(),mongoClient={startSession:()=>({withTransaction:fn=>fn(),endSession:async()=>{}})};await db.collection('user').insertOne({_id:'A'});await db.collection('user').insertOne({_id:'closed'});await db.collection('accountDeletionOperations').insertOne({_id:'closed'});
 const job=id=>historyJob({id:'job-'+id,userId:id,status:'completed',outputFormat:'svg',methodContent:'old request',resultImages:[{filename:'a.svg'}]},'server',id);
 const groups=['A','closed','unknown'].map(userId=>({userId,jobs:[job(userId)]}));
 const store=createWorkspaceStore({db}),before=newWorkspace('existing');before.tasks[0].branches.png.draft.text='untouched';await store.put('A',0,before);
 const dry=await backfillHistory({db,mongoClient,groups});assert.equal(dry.accounts,1);assert.equal(dry.skippedAccounts,2);assert.equal((await store.get('A')).revision,1);
 const first=await backfillHistory({db,mongoClient,groups,apply:true});assert.equal(first.added,1);const saved=await store.get('A');assert.deepEqual(saved.state.tasks[0],before.tasks[0]);
 const again=await backfillHistory({db,mongoClient,groups,apply:true});assert.equal(again.added,0);assert.equal((await store.get('A')).revision,saved.revision);
 assert.equal((await db.collection('workspaceMigrationBackups').findOne({_id:'history-v1:A'})).revision,1);
 assert.equal((await store.get('unknown')).state,null);assert.equal((await store.get('closed')).state,null);
});

test('revision-only reads work across trusted origins with the same account and preserve CAS',async()=>{
 const app=express(),store=createWorkspaceStore({db:memoryDb()}),origins=['http://origin-a.test','http://origin-b.test'];
 app.use('/api/workspace',createWorkspaceRouter({store,frontendOrigins:origins,auth:{optionalSession:async()=>({user:{id:'A'}})}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api/workspace`;
 try{
 const state=newWorkspace('task');state.tasks[0].deleted=true;state.tasks[0].syncConflict={taskId:'source',fields:['branches.png.draft.text']};await store.put('A',0,state);
 const get=(origin,revision,user='A')=>fetch(base+'?revision='+revision,{headers:{Origin:origin,'X-Workspace-Account':user}});
 assert.deepEqual(await(await get(origins[1],1)).json(),{revision:1,unchanged:true});assert.equal((await get(origins[1],1,'B')).status,409);
 const next=await(await get(origins[0],0)).json();assert.equal(next.state.tasks[0].deleted,true);assert.deepEqual(next.state.tasks[0].syncConflict,state.tasks[0].syncConflict);
 next.state.tasks[0].deleted=false;await store.put('A',1,next.state);await assert.rejects(store.put('A',1,state),{status:409});assert.equal((await(await get(origins[1],1)).json()).state.tasks[0].deleted,false);
 }finally{await new Promise(r=>server.close(r));}
});

test('unchanged polls project revision and result delivery preserves ownership and no-store', async () => {
  const db = memoryDb();
  const signed = { delivery:'url', format:'png', size:8, url:'https://oss.invalid/orig', thumbUrl:'https://oss.invalid/thumb', expiresAt:'2026-12-09T00:00:00Z' };
  const imageLibrary = {read:async(user,id,delivery)=>{
    if (user !== 'A' || id !== 'f'.repeat(64)) throw Object.assign(Error('RESULT_NOT_FOUND'),{status:404});
    return delivery === 'url' ? {...signed,code:0} : {...png,id};
  }};
  const store = createWorkspaceStore({db,imageLibrary});
  const local = createWorkspaceStore({db});
  const {resultId} = await local.saveResult('A',png);
  await store.put('A',0,newWorkspace('draft'));
  const documents = db.collection('workspaceDocuments');
  const findOne = documents.findOne.bind(documents);
  const reads = [];
  documents.findOne = (...args)=>{reads.push(args[1]);return findOne(...args)};
  assert.deepEqual(await store.get('A','1'), {revision:1,unchanged:true});
  assert.deepEqual(reads.map(read=>read?.projection), [{_id:0,revision:1}]);
  const app = express();
  app.use('/api/workspace',createWorkspaceRouter({store,frontendOrigins:[],auth:{optionalSession:async req=>({user:{id:req.get('cookie')}})}}));
  const server = app.listen(0,'127.0.0.1'); await new Promise(resolve=>server.once('listening',resolve));
  const read = (id,query,user='A')=>fetch(`http://127.0.0.1:${server.address().port}/api/workspace/results/${id}${query}`,{headers:{Cookie:user,'X-Workspace-Account':user}});
  try {
    assert.deepEqual(await (await read(resultId,'')).json(),{resultId,...png});
    assert.deepEqual(await (await read(resultId,'?delivery=url')).json(),{delivery:'inline',...png,size:8});
    const direct = await read('f'.repeat(64),'?delivery=url');
    assert.equal(direct.headers.get('cache-control'),'no-store');
    assert.deepEqual(await direct.json(),signed);
    assert.equal((await read('f'.repeat(64),'?delivery=url','B')).status,404);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test('same-task PNG to SVG provenance is retained only with owned results',async()=>{
 const store=createWorkspaceStore({db:memoryDb()});
 const state=newWorkspace('task'), task=state.tasks[0];
 const assets=[png,{format:'svg',base64:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>').toString('base64')}];
 for(const asset of assets){
   const path=asset.format, b=task.branches[path], {resultId}=await store.saveResult('A',asset);
   task.runs.push({id:path,path,kind:'generate',status:'succeeded',accepted:true,groupId:path,candidateId:null,parentId:null,input:b.draft,draftRevision:0,navRevision:0,stage:'',createdAt:1});
   b.groups.push({id:path,runId:path,number:1,expected:1,candidates:[{id:path,label:'A',viewedVersionId:path,versions:[
     {id:path,format:path,resultId,number:1,parentId:null,runId:path,origin:'layering',review:'',createdAt:1,...(path==='svg'?{derivedFromVersionId:'png'}:{})}
   ]}]});
 }
 await store.put('A',0,state);
 const saved=await store.get('A');
 assert.equal(saved.state.tasks[0].branches.svg.groups[0].candidates[0].versions[0].derivedFromVersionId,'png');
 await assert.rejects(store.put('B',0,state),/RESULT_NOT_SAVED/);
});
