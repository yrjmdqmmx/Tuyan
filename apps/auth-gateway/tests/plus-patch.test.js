import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import express from 'express';
import {createBackendClient} from '../src/backend-client.js';
import {createPlusCoreExecutor} from '../src/plus-executor.js';
import {createPlusService} from '../src/plus-service.js';
import {createPlusStore} from '../src/plus-store.js';
import {createPlusRouter} from '../src/plus-router.js';

const requireCore=createRequire(new URL('../../paperbanana-api/package.json',import.meta.url));
const {tsImport}=requireCore('tsx/esm/api');
const pricing=JSON.parse(readFileSync(new URL('../billing/plus-20261211-v4.json',import.meta.url)));
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><rect data-tuyan-id="box" width="20" height="10" fill="blue"/></svg>';
const request={key:'patch-first',svg,targetIds:['box'],instruction:'Recolor',mainModel:'zenmux:google/gemini-4-hydrogen'};
const now=()=>2000000;

async function fixture(t,planId='pro'){
  const cwd=process.cwd();
  process.chdir((await import('node:url')).fileURLToPath(new URL('../../paperbanana-api/',import.meta.url)));
  t.after(()=>process.chdir(cwd));
  const {createProviderWorkflow}=await tsImport('../../paperbanana-api/src/provider-workflow.ts',import.meta.url);
  const {createRefineRuntime}=await tsImport('../../../test-support/refine-runtime.mjs',import.meta.url);
  const r=await createRefineRuntime({tokenDance:true});
  t.after(()=>r.close());
  const workflow=createProviderWorkflow({db:r.db,service:r.tokenDanceService,plusEnabled:true});
  r.legacy.configureProviderWorkflow(workflow);
  await workflow.ensureIndexes();
  const wires=[], dispatches=[], behavior={};
  // Every model request is intercepted in memory. Only loopback HTTP is used.
  r.legacy.configureRuntimeFetch(async(url,init)=>{
    assert.equal(url,'https://zenmux.ai/api/v1/chat/completions');
    const wire=JSON.parse(init.body);
    wires.push(wire);
    assert.equal(wire.model,behavior.model??'google/gemini-4-hydrogen');
    assert.equal(wire.max_tokens,4096);
    assert.equal(wire.messages.length,2);
    const content=JSON.stringify({operations:[{op:'setFill',targetId:behavior.bad?'other':'box',value:'#334455'}],summary:'Recolored'});
    return Response.json({id:'local-receipt-'+wires.length,usage:{cost:'0.003'},choices:[{message:{content},finish_reason:'stop'}]});
  });
  const client=createBackendClient({mode:'node',url:r.baseUrl+'/core/paperbanana-api',gatewayToken:'local-refine-gateway',timeoutMs:3000});
  const backend={async call(body,context,options){
    const result=await client.call(body,context,options);
    if(body.action==='health'&&behavior.old)delete result.data.plusPatchPrepared;
    if(body.action==='patchSvgElements'){
      dispatches.push({limits:body.plusBilling.limits,userId:body.userId,status:result.status,code:result.data?.code,
        businessCode:result.data?.businessCode,step:result.data?.plusUsage?.calls[0]?.workflowStepId});
      if(behavior.ambiguous)throw Error('lost response');
      if(behavior.wrongReceipt)result.data.plusUsage.calls[0].workflowStepId=result.data.id+':optimize:0';
    }
    return result;
  }};
  const config={enabled:true,newTasksEnabled:true,modelExecutionEnabled:true,executionMode:'managed',pricing,providerApiKeys:{zenmux:'fixture'}};
  const store=createPlusStore({db:r.db,now,assertActive:async()=>{}});
  const payment={access:async()=>({access:'granted',startsAt:1000,expiresAt:1000+30*86400,planId})};
  const service=createPlusService({store,payment,config,now,executor:createPlusCoreExecutor({backend,config}),secret:'fixture'});
  const app=express();
  app.use('/api/plus',createPlusRouter({config,service,auth:{optionalSession:async req=>req.get('identity')?{user:{id:req.get('identity')}}:null}}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const call=async (payload=request,headers={})=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/plus/patch',{method:'POST',
      headers:{'Content-Type':'application/json','X-Workspace-Account':'owner',identity:'owner',...headers},body:JSON.stringify(payload)});
    assert.equal(response.headers.get('cache-control'),'no-store');
    return {status:response.status,data:await response.json()};
  };
  return {call,store,client,wires,dispatches,behavior,service,config};
}

test('Plus Patch HTTP + Core + encrypted replay meter exactly one v4 receipt and protect the owner',async t=>{
  const {call,store,client,wires,dispatches,behavior,service}=await fixture(t);
  assert.equal((await call(request,{identity:''})).status,401);
  assert.equal((await call(request,{'X-Workspace-Account':'other'})).status,409);
  assert.equal((await call(request,{origin:'https://other.test'})).status,403);
  for(const extra of [{operations:[]},{userId:'other'},{apiKeys:{}},{plusBilling:{}},{key:'!'},{previewPngBase64:'broken'}])
    assert.equal((await call({...request,...extra})).status,400);
  behavior.old=true;
  assert.equal((await call()).data.code,'PLUS_CORE_NOT_PREPARED');
  assert.equal(await store.operation('owner',request.key),null);
  assert.equal(wires.length,0);
  behavior.old=false;
  const previewPngBase64=(await requireCore('sharp')({create:{width:20,height:20,channels:3,background:'red'}}).png().toBuffer()).toString('base64');
  const payload={...request,previewPngBase64,svg:svg.replace('<rect','<!--'+'a'.repeat(170000)+'--><rect')};
  const {status,data}=await call(payload);
  assert.equal(status,200,JSON.stringify({code:data.code,dispatches}));
  assert.equal(data.mode,'operations');assert.equal(data.appliedOps,1);assert.deepEqual(data.patchedIds,['box']);
  assert.equal(data.svg,payload.svg.replace('blue','#334455'));
  assert.equal(data.actualCredits,3);assert.equal(data.membership.held,0);assert.equal(data.simulation,false);
  assert.equal(data.plusUsage,undefined);assert.equal(data.apiKey,undefined);
  assert.equal(dispatches[0].limits.maxImages,1);
  assert.match(dispatches[0].step,/^patch:[a-f0-9]{64}:patch:0$/);
  assert.match(JSON.stringify(wires[0].messages),/data:image\/png;base64,/);
  const op=await store.operation('owner',request.key);
  assert.ok(op.credits>data.actualCredits);
  assert.equal(op.settlement.modelCostMicros,21000);
  assert.deepEqual((await call(payload)).data,data);
  assert.equal((await call({...payload,instruction:'Different'})).data.code,'PLUS_IDEMPOTENCY_CONFLICT');
  await assert.rejects(service.optimize('owner',{key:payload.key,target:'methodContent',inputs:{methodContent:'draw',caption:'',negativePrompt:''}}),/IDEMPOTENCY/);
  assert.equal((await client.call({action:'getPlusOperation',userId:'owner',operationKey:request.key},{},{authUserId:'other'})).status,403);
  assert.equal((await client.call({action:'patchSvgElements',userId:'owner',plusBilling:{}},{},{authUserId:'other'})).status,403);
  assert.equal(wires.length,1);assert.equal(dispatches.length,1);
});

test('Plus Patch releases unsent requests, settles failed paid edits, and reconciles unknown receipts without replay',async t=>{
  const {call,store,wires,dispatches,behavior}=await fixture(t);
  const locked={...request,key:'locked',svg:svg.replace('<rect','<rect data-tuyan-locked="true"')};
  const denied=await call(locked);
  assert.equal(denied.status,400,JSON.stringify({code:denied.data.code,dispatches}));
  assert.equal(wires.length,0);
  const noSend=await store.operation('owner','locked');
  assert.equal(noSend.status,'released');assert.equal(noSend.settlement.actualCredits,0);
  behavior.bad=true;
  assert.equal((await call({...request,key:'bad'})).data.code,'PLUS_PATCH_FAILED');
  const bad=await store.operation('owner','bad');
  assert.equal(bad.settlement.kind,'partial_failure');assert.equal(bad.settlement.actualCredits,3);
  behavior.bad=false;
  for (const key of ['ambiguous','wrongReceipt']){
    behavior[key]=true;
    const before=wires.length;
    const lost=await call({...request,key});
    assert.equal(lost.data.code,'PLUS_SUBMISSION_UNKNOWN');
    assert.equal(lost.data.svg,undefined);
    assert.ok((await store.summary('owner')).held>0);
    behavior[key]=false;
    const replay=await call({...request,key});
    assert.equal(replay.status,200);
    assert.equal(replay.data.actualCredits,3);assert.equal(replay.data.membership.held,0);
    assert.equal(wires.length,before+1);
  }
  assert.equal(wires.length,3);
});

test('Patch settles an interrupted v4 operation under v5, blocks v3 and gates retired Astra before reserving',async t=>{
  const {config,call,wires,behavior,store}=await fixture(t,'max');
  const current=JSON.parse(readFileSync(new URL('../billing/plus-20261214-v5.json',import.meta.url)));
  const old={...request,key:'v4-reconcile',mainModel:'zenmux:openai/gpt-6.2-astra'};
  const next={...request,key:'v5-edit',mainModel:'zenmux:openai/gpt-6.3-astra'};
  behavior.model='openai/gpt-6.2-astra';
  behavior.ambiguous=true;
  assert.equal((await call(old)).data.code,'PLUS_SUBMISSION_UNKNOWN');
  config.pricing=current;
  behavior.ambiguous=false;
  assert.equal((await call(old)).data.actualCredits,3);
  assert.equal((await store.operation('owner',old.key)).settlement.tariffVersion,pricing.tariff.version);
  assert.equal((await call({...old,key:'retired'})).data.code,'PLUS_MODEL_NOT_AVAILABLE');
  assert.equal(await store.operation('owner','retired'),null);
  behavior.model='openai/gpt-6.3-astra';
  const result=await call(next);
  assert.equal(result.status,200,result.data.code);
  assert.equal(result.data.actualCredits,3);
  assert.deepEqual(await call(next),result);
  const op=await store.operation('owner',next.key);
  assert.equal(op.settlement.tariffVersion,current.tariff.version);
  assert.equal(op.settlement.modelCostMicros,21000);
  config.pricing=JSON.parse(readFileSync(new URL('../billing/plus-20261211-v3.json',import.meta.url)));
  assert.equal((await call({...request,key:'v3-denied'})).data.code,'PLUS_PRICING_NOT_VALIDATED');
  assert.equal(await store.operation('owner','v3-denied'),null);
  config.executionMode='simulation';
  assert.equal((await call({...old,key:'sim-retired'})).data.code,'PLUS_MODEL_NOT_AVAILABLE');
  assert.equal((await call({...next,key:'sim-current'})).data.simulation,true);
  assert.deepEqual(wires.map(w=>w.model),['openai/gpt-6.2-astra','openai/gpt-6.3-astra']);
  assert.equal((await store.summary('owner')).held,0);
});
