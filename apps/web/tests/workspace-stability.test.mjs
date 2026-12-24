import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { createWorkspaceCache } from '../src/workspace/workspaceSync.js';
import { createWorkspaceAssetStore } from '../src/workspace/workspaceAssets.js';
import { createPlusClient } from '../src/plus/plusClient.js';
import { newTask, newWorkspace } from '../src/workspace/workspaceState.js';
import useWorkspaceExecution from '../src/workspace/useWorkspaceExecution.js';

afterEach(cleanup);

for (const [label,create,read] of [
  ['snapshots',createWorkspaceCache,cache=>cache.read('test')],
  ['assets',createWorkspaceAssetStore,cache=>cache.collect(new Set())],
]) test(label + ' retries on the same instance after blocked/error, closes late opens and yields version changes',async()=>{
  const factory = new IDBFactory();
  let attempts=0, blocked, handle, closed=0;
  const indexed = {open(name,version){
    attempts++;
    if(attempts===1){
      blocked={};
      queueMicrotask(()=>blocked.onblocked());
      return blocked;
    }
    if(attempts===2){
      const failed={error:Error('open failed')};
      queueMicrotask(()=>failed.onerror());
      return failed;
    }
    const request=factory.open(name,version);
    request.addEventListener('success',()=>{
      handle=request.result;
      const close=handle.close.bind(handle);
      handle.close=()=>{closed++;close();};
    });
    return request;
  }};
  const cache=create(indexed);
  await assert.rejects(read(cache),/占用/);
  await assert.rejects(read(cache),/open failed/);
  await read(cache);
  blocked.result={close(){closed++;}};
  blocked.onsuccess();
  await read(cache);
  assert.equal(closed,1);
  assert.equal(attempts,3);
  handle.onversionchange();
  assert.equal(closed,2);
  await read(cache);
  assert.equal(attempts,4);
  handle.close();
});

test('Plus submits outlive the gateway deadline and propagate 429 Retry-After without a retry',async t=>{
  const deadlines=[];
  t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return new AbortController().signal;});
  t.mock.method(globalThis,'fetch',async()=>Response.json({error:'slow down',code:'LIMIT'},{status:429,headers:{'Retry-After':'15'}}));
  await assert.rejects(createPlusClient('','sample')('/jobs',{}),{status:429,code:'LIMIT',retryAfter:'15'});
  assert.deepEqual(deadlines,[45000]);
});

test('missing managed job cannot starve later tasks; hidden intervals stop and resume only once',async t=>{
  const state=newWorkspace('empty'), calls=[];
  for(const id of ['one','two']){
    const task=newTask(id);
    task.activeRunId=id;
    task.runs=[{id,execution:{jobId:id,billing:'plus'}}];
    state.tasks.push(task);
  }
  let visibility='hidden';
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visibility});
  t.after(()=>delete document.visibilityState);
  t.mock.method(globalThis,'fetch',async url=>{
    if(!String(url).includes('/plus/jobs/'))return Response.json({code:0,runtime:'gateway'});
    const id=String(url).split('/').at(-1);
    calls.push(id);
    return Response.json({operation:{jobId:id,status:'running'},job:null});
  });
  const intervals = new Set();
  const set = globalThis.setInterval, clear = globalThis.clearInterval;
  t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{
    if (ms !== 5000) return set(fn,ms,...args);
    intervals.add(fn);
    return fn;
  });
  t.mock.method(globalThis,'clearInterval',timer=>{if(!intervals.delete(timer))clear(timer);});
  const stateRef={current:state};
  renderHook(()=>useWorkspaceExecution({stateRef,userId:'sample',dispatch(){},models:{}}));
  const change=next=>act(()=>{visibility=next;document.dispatchEvent(new Event('visibilitychange'));});
  assert.equal(intervals.size,0);
  assert.deepEqual(calls,[]);
  change('visible');
  assert.equal(intervals.size,1);
  await waitFor(()=>assert.deepEqual(calls,['one','two']),{timeout:8000});
  act(()=>window.dispatchEvent(new Event('online')));
  change('visible');
  change('hidden');
  assert.equal(intervals.size,0);
  assert.deepEqual(calls,['one','two']);
});

test('guest workspace can receive health before any account has been selected',async t=>{
  const {useWorkspaceAdmin}=await import('../src/workspace/WorkspacePages.jsx');
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('guest must not request account capabilities'));
  const {result,rerender}=renderHook(health=>useWorkspaceAdmin(undefined,health));
  rerender({runtime:'gateway'});
  assert.equal(result.current,false);
  assert.equal(fetch.mock.callCount(),0);
});
