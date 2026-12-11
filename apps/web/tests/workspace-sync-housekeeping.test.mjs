import test from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {historyJob} from '../../../packages/api/src/workspace-history.mjs';
import {newWorkspace,newTask} from '../../../packages/api/src/workspace-defaults.mjs';
import {mergeAccountHistory} from '../src/workspace/workspaceHistory.js';
import {workspaceReducer,currentDraft} from '../src/workspace/workspaceState.js';
import {createWorkspaceCache,createWorkspaceClient,WorkspaceSyncController,BACKUP_MAX_AGE_MS,HISTORY_SCAN_TTL_MS,versionsOf} from '../src/workspace/workspaceSync.js';

const HOUR=60*60*1000;
// Rows written as older clients (or other tabs) left them, bypassing the cache API.
async function rawPut(indexed,...rows){
  const db=await new Promise((resolve,reject)=>{const r=indexed.open('tuyan-account-workspaces-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots',{keyPath:'key'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  await new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readwrite');for(const row of rows)tx.objectStore('snapshots').put(row);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  db.close();
}
const withInlineResult=()=>{const s=newWorkspace('t');s.tasks[0].branches.png.groups=[{id:'g',number:1,runId:'r',expected:1,candidates:[{id:'c',label:'A',viewedVersionId:'v',versions:[{id:'v',format:'png',number:1,url:'data:image/png;base64,'+'A'.repeat(64)}]}]}];return s;};
const row=(key,extra={})=>({key,state:newWorkspace('t'),base:null,revision:0,...extra});
const typed=(text,taskId)=>s=>workspaceReducer(s,{type:'EDIT_DRAFT',taskId,patch:{text}});

test('backups are dated; pruning drops legacy, inline, expired and surplus copies but keeps the live tab and other accounts',async()=>{
  const indexed=new IDBFactory(),cache=createWorkspaceCache(indexed),now=Date.now();
  await cache.write('acct',0,{state:newWorkspace('t'),base:null,revision:0});
  await cache.backup('acct:tab:dated',{state:newWorkspace('t'),base:null,revision:0});
  const dated=await cache.read('acct:tab:dated');
  assert.ok(Number.isFinite(dated.savedAt)&&Math.abs(dated.savedAt-now)<5000,'cache.backup stamps savedAt');
  await rawPut(indexed,
    row('acct:tab:legacy',{state:withInlineResult()}),
    row('acct:tab:inline',{savedAt:now,cacheBase:withInlineResult()}),
    row('acct:tab:expired',{savedAt:now-BACKUP_MAX_AGE_MS-HOUR}),
    ...[1,2,3,4].map(n=>row(`acct:tab:n${n}`,{savedAt:now-n*60_000})),
    row('acct:tab:mine'),row('other:tab:legacy'));
  await cache.delete('acct:tab:dated');
  assert.equal(await cache.read('acct:tab:dated'),undefined,'cache.delete removes one key');
  const removed=await cache.pruneBackups('acct',['acct:tab:mine'],{maxAgeMs:BACKUP_MAX_AGE_MS,maxKeep:3,now});
  assert.deepEqual(removed.sort(),['acct:tab:expired','acct:tab:inline','acct:tab:legacy','acct:tab:n4']);
  for(const key of ['acct','acct:tab:mine','acct:tab:n1','acct:tab:n2','acct:tab:n3','other:tab:legacy'])assert.ok(await cache.read(key),key);
  for(const key of removed)assert.equal(await cache.read(key),undefined,key);
  assert.deepEqual(await cache.pruneBackups('acct',['acct:tab:mine'],{now}),[],'a second pass has nothing left to remove');
});

test('init removes the restored copy and stale copies after a durable write; a clean exit removes its own copy',async()=>{
  const indexed=new IDBFactory(),cache=createWorkspaceCache(indexed);
  // The previous page of this tab saved a draft and was reloaded without unmounting.
  const previous=new WorkspaceSyncController({cache,key:'g',recoveryId:'old-tab',legacy:()=>newWorkspace('t')});
  await previous.init();previous.setState(typed('restored draft'));await previous.flush();
  assert.equal(currentDraft((await cache.read('g:tab:old-tab')).state).text,'restored draft');
  await rawPut(indexed,row('g:tab:ancient',{state:withInlineResult()}));
  const c=new WorkspaceSyncController({cache,key:'g',recoveryId:'new-tab',restoreId:'old-tab',legacy:()=>newWorkspace('t')});
  await c.init();await c.housekeeping;
  assert.equal(currentDraft(c.state).text,'restored draft');
  assert.equal(currentDraft((await cache.read('g')).state).text,'restored draft','the main snapshot holds the restored state');
  assert.equal(await cache.read('g:tab:old-tab'),undefined,'the superseded restore copy is removed');
  assert.equal(await cache.read('g:tab:ancient'),undefined,'a legacy bloated copy is removed');
  assert.ok(await cache.read('g:tab:new-tab'),'the live tab keeps its own copy');
  c.setState(typed('final edit'),{deferPersist:true});c.dispose();await c.queue;await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(currentDraft((await cache.read('g')).state).text,'final edit','the deferred edit drains to the main snapshot');
  assert.equal(await cache.read('g:tab:new-tab'),undefined,'a clean exit removes the redundant copy');
});

test('a failed final write keeps the recovery copy',async()=>{
  const cache=createWorkspaceCache(new IDBFactory());
  const c=new WorkspaceSyncController({cache,key:'g',recoveryId:'tab',legacy:()=>newWorkspace('t')});
  await c.init();await c.housekeeping;
  const write=cache.write;cache.write=async()=>{throw Error('quota');};
  try{c.setState(typed('unsaved'),{deferPersist:true});c.dispose();await c.queue;await new Promise(resolve=>setTimeout(resolve,0));}
  finally{cache.write=write;}
  assert.equal(c.blocked,true);
  assert.equal(currentDraft((await cache.read('g:tab:tab')).state).text,'unsaved');
});

test('a second edit arriving during a pending write keeps the recovery copy on dispose',async()=>{
  const cache=createWorkspaceCache(new IDBFactory());
  const c=new WorkspaceSyncController({cache,key:'g',recoveryId:'tab',legacy:()=>newWorkspace('t')});
  await c.init();await c.housekeeping;
  const realWrite=cache.write;
  let releaseWrite,inWrite;
  const entered=new Promise(resolve=>{inWrite=resolve;});
  const gate=new Promise(resolve=>{releaseWrite=resolve;});
  let intercept=true;
  cache.write=async(...args)=>{
    if(intercept){intercept=false;inWrite();await gate;}
    return realWrite.apply(cache,args);
  };
  try{
    c.setState(typed('first edit'));
    await entered;
    c.setState(typed('second edit'));
    c.dispose();
    releaseWrite();
    await c.queue;
    await new Promise(resolve=>setTimeout(resolve,0));
  }finally{cache.write=realWrite;}
  assert.equal(currentDraft((await cache.read('g')).state).text,'first edit');
  assert.ok(await cache.read('g:tab:tab'),'the recovery copy is retained when dispose interrupts a newer edit');
});

test('cache.write rescans recovery copies only for a new deletion and rewrites only copies holding a removed task',async()=>{
  const indexed=new IDBFactory(),cache=createWorkspaceCache(indexed);
  const state=newWorkspace('keep');state.tasks.push(newTask('x'),newTask('y'));
  let revision=await cache.write('acct',0,{state:{...state,purgedTasks:[{id:'x',jobIds:[]}]},base:null,revision:1});
  const holding={...newWorkspace('keep'),tasks:[newTask('keep'),newTask('x'),newTask('y')]};
  await rawPut(indexed,row('acct:tab:holding',{savedAt:Date.now(),state:holding}),row('acct:tab:clean',{savedAt:Date.now(),state:newWorkspace('keep')}));
  // Same deletion markers, other content: no copy is read or rewritten.
  const edited=typed('edit','keep')({...state,purgedTasks:[{id:'x',jobIds:[]}]});
  revision=await cache.write('acct',revision,{state:edited,base:null,revision:1});
  assert.deepEqual((await cache.read('acct:tab:holding')).state.tasks.map(t=>t.id),['keep','x','y'],'unchanged markers skip the copies');
  // A new deletion scrubs the copy that holds removed tasks and leaves the clean copy untouched.
  await cache.write('acct',revision,{state:{...edited,purgedTasks:[{id:'x',jobIds:[]},{id:'y',jobIds:[]}]},base:null,revision:1});
  const scrubbed=await cache.read('acct:tab:holding');
  assert.deepEqual(scrubbed.state.tasks.map(t=>t.id),['keep']);
  assert.deepEqual(scrubbed.state.purgedTasks.map(p=>p.id),['x','y']);
  assert.equal((await cache.read('acct:tab:clean')).state.purgedTasks,undefined,'a copy without removed tasks is not rewritten');
});

test('hydrate reuses a recent complete history scan for jobs it did not return',async()=>{
  const job=id=>historyJob({id,userId:'owner',status:'completed',methodContent:'m',caption:'c',createdAt:'2026-12-11T10:00:00Z',aspectRatio:'16:9',numCandidates:1,maxCriticRounds:1,resultImages:[{url:`https://assets.example.test/${id}.png`,filename:`${id}.png`}]},'production','owner');
  const realNow=Date.now;let now=realNow.call(Date);Date.now=()=>now;
  try{
    const calls=[];
    const client=createWorkspaceClient({userId:'owner',fetcher:async(url,options)=>{
      calls.push(`${options?.method||'GET'} ${new URL(url,'https://x.test').pathname}`);
      if(options?.method==='DELETE')return Response.json({revision:2,state:null});
      return Response.json({jobs:[job('kept')],nextOffset:null});
    }});
    const scans=()=>calls.filter(call=>call==='GET /api/workspace/history').length;
    // `gone` was deleted on the server long ago; every sync used to rescan all pages for it.
    const wire=await client.wire(mergeAccountHistory(newWorkspace('draft'),[job('kept'),job('gone')]));
    let result=await client.hydrate(wire);
    assert.equal(scans(),1);
    assert.equal(versionsOf(result).find(v=>v.history.jobId==='kept').url,'https://assets.example.test/kept.png');
    assert.match(versionsOf(result).find(v=>v.history.jobId==='gone').loadError,/暂不可用/);
    now+=60_000; // past the 30 s page cache, inside the scan TTL
    result=await client.hydrate(wire);await client.hydrate(wire);
    assert.equal(scans(),1,'a job missing from a recent full scan does not trigger another scan');
    assert.match(versionsOf(result).find(v=>v.history.jobId==='gone').loadError,/暂不可用/);
    // A job referenced only after the scan (another device imported it) still rescans once.
    const newer=await client.wire(mergeAccountHistory(newWorkspace('draft'),[job('kept'),job('gone'),job('newer')]));
    await client.hydrate(newer);await client.hydrate(newer);
    assert.equal(scans(),2);
    now+=HISTORY_SCAN_TTL_MS+1;
    await client.hydrate(newer);
    assert.equal(scans(),3,'an expired scan is repeated');
    await client.deleteTask('draft',1);
    await client.hydrate(newer);
    assert.equal(scans(),4,'deletion clears the scan record');
  }finally{Date.now=realNow;}
});
