import test from 'node:test';
import assert from 'node:assert/strict';
import {plusWorkspaceRequest,plusModelRequest} from '../../../packages/api/src/plus-request.mjs';
import {createPlusCoreExecutor} from '../src/plus-executor.js';
import {loadPlusConfig} from '../src/plus-config.js';
import {validatePlusPricing} from '../src/plus-pricing.js';
import {fixturePlusPricing as pricing,fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs';
const spec={path:'svg',mode:'extreme',kind:'generate',candidates:1,reviews:1,mainModel:'bailian:qwen4-max'},workspace=fixturePlusWorkspace();
test('workspace policy is optional, validated at load, scoped to managed Bailian and requires capable Core', async()=>{
  for(const env of [{},{PLUS_BAILIAN_WORKSPACE_ID:'   ',PLUS_BAILIAN_REGION:'ignored'}])
    assert.equal(loadPlusConfig(env).bailianWorkspace,undefined);
  const settings={PLUS_BAILIAN_WORKSPACE_ID:' ws-fixture '};
  assert.deepEqual(loadPlusConfig(settings).bailianWorkspace,{workspaceId:'ws-fixture',region:'cn-beijing'});
  for(const change of [{PLUS_BAILIAN_REGION:'unsupported'},{PLUS_BAILIAN_WORKSPACE_ID:'ws.invalid'},
    {PLUS_BAILIAN_WORKSPACE_ID:'ws-'},{PLUS_BAILIAN_WORKSPACE_ID:'a'.repeat(64)}])
    assert.throws(()=>loadPlusConfig({...settings,...change}),{businessCode:'BAILIAN_WORKSPACE_INVALID'});
  assert.throws(()=>loadPlusConfig({...settings,PLUS_BAILIAN_REGION:'ap-southeast-1'}),/DOMESTIC_REGION_REQUIRED/);
  const config={...loadPlusConfig({...settings,SITE_EDITION:'global',PLUS_BAILIAN_REGION:'ap-southeast-1'}),
    modelExecutionEnabled:true,providerApiKeys:{bailian:'fixture'}};
  const workspaceStore={get:async()=>({state:{tasks:[{id:workspace.taskId,activeRunId:workspace.runId,
    runs:[{id:workspace.runId,status:'submitting'}]}]}})};
  const health={plusManagedContractVersion:3},requests=[];
  const backend={call:async body=>{
    if(body.action==='health')return {status:200,data:health};
    requests.push(body);
    return {status:200,data:{code:0,id:'opt:fixture',jobId:'job'}};
  }};
  const executor=createPlusCoreExecutor({workspaceStore,backend,config});
  const args={workspace,spec,pricing,userId:'owner',operationKey:'fixture',credits:120};
  await assert.rejects(executor.preflight(args),/CORE_NOT_PREPARED/);
  health.plusBailianWorkspacePrepared=true;
  await executor.preflight(args);
  await executor.submit(args);
  await executor.optimize({...args,spec:{...spec,tier:'plus',kind:'optimize'},request:{}});
  for(const body of requests)assert.deepEqual(body.plusBilling.bailianWorkspace,{workspaceId:'ws-fixture',region:'ap-southeast-1'});
  await createPlusCoreExecutor({workspaceStore,backend,config:{...config,bailianWorkspace:undefined}}).submit(args);
  assert.equal(Object.hasOwn(requests.at(-1).plusBilling,'bailianWorkspace'),false);
});
test('a permission label cannot override conflicting billing, stage or recovery evidence',async()=>{
  const job={id:'job',userId:'owner',status:'failed',failure:{code:'MODEL_PERMISSION',requestState:'not_sent'},
    plusUsage:{version:1,contractVersion:3,complete:true,confirmedUnbilled:true,calls:[],operationKey:'op',pricingVersion:pricing.version}};
  for(const conflict of [{providerCalls:[{}]},{stages:[{}]},{recovery:{requestState:'unknown'}},
    {failure:{code:'MODEL_PERMISSION',requestState:'unknown'}}]){
    const backend={call:async()=>({status:200,data:{job:{...job,...conflict}}})};
    const executor=createPlusCoreExecutor({backend,config:{}});
    const read=await executor.get({id:'job',userId:'owner',operationKey:'op',spec,pricing,credits:120});
    assert.equal(read.billing,'unknown');
  }
});
test('managed request pins models and keeps browser controls outside billing authority',()=>{
 for(const key of ['provider','apiKeys','thinkingConfig','plusBilling'])assert.throws(()=>plusWorkspaceRequest({...workspace,request:{...workspace.request,[key]:'forged'}},spec));
 assert.throws(()=>plusWorkspaceRequest({...workspace,request:{action:'refineImage',outputFormat:'png',editInstruction:'x'.repeat(2001)}},{...spec,path:'png',kind:'edit'}),/PLUS_EDIT_INSTRUCTION_TOO_LONG/);
 const request=plusModelRequest(workspace,spec,{apiKey:'fixture-secret',operationKey:'fixture-run',budget:{maxCostMicros:400000}});
 assert.equal(request.mainModelName,'qwen4-max');assert.equal(request.modelRoutes.vision.modelId,request.mainModelName);assert.equal(request.plusPreset.mode,'extreme');assert.equal(request.apiKeys.bailian,'fixture-secret');
 assert.equal(request.thinkingConfig.roles.main.options.budget,4096);assert.equal(request.pipelineMode,'full');
});
test('Core adapter requires owned active run and capability, and meters only its bound manifest',async()=>{
 const calls=[],backend={call:async body=>{calls.push(body);if(body.action==='health')return {status:200,data:{plusManagedContractVersion:3}};if(body.action==='createJob')return {status:200,data:{code:0,jobId:'core-fixture'}};return {status:200,data:{code:0,job:{id:'core-fixture',userId:'fixture-owner',status:'succeeded',resultImages:[{candidateId:2,mimeType:'image/svg+xml',filename:'fixture.svg',url:'https://example.invalid/fixture.svg',libraryId:'fixture-library'}],plusUsage:{version:1,complete:true,operationKey:'fixture-run',pricingVersion:pricing.version,calls:[{provider:'bailian',model:'qwen4-max',workflowStepId:'step-1',requestId:'receipt-1',usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:200}}]}}}};}};
 const workspaceStore={get:async()=>({state:{tasks:[{id:'fixture-task',activeRunId:'fixture-run',runs:[{id:'fixture-run',status:'submitting'}]}]}})},executor=createPlusCoreExecutor({backend,workspaceStore,config:{modelExecutionEnabled:true,bailianApiKey:'fixture-secret'}});
 await executor.preflight({userId:'fixture-owner',workspace,pricing});await assert.rejects(executor.preflight({userId:'fixture-owner',workspace:{...workspace,runId:'other-run'},pricing}),/WORKSPACE_CHANGED/);
 const result=await executor.submit({userId:'fixture-owner',operationKey:'fixture-run',spec,workspace,credits:400,pricing});assert.equal(result.id,'core-fixture');assert.equal(calls[1].plusBilling.tariff.version,pricing.tariff.version);
 const measured=await executor.get({userId:'fixture-owner',id:result.id,spec,credits:400,pricing,operationKey:'fixture-run'});assert.equal(measured.actualCredits,1);assert.equal(measured.modelCostMicros,500);assert.equal(measured.status,'completed');assert.equal(measured.result_images[0].candidate_id,2);assert.equal(measured.result_images[0].mime_type,'image/svg+xml');assert.equal(measured.result_images[0].library_id,'fixture-library');
 assert.equal((await executor.get({userId:'fixture-owner',id:result.id,spec,credits:400,pricing,operationKey:'wrong'})).billing,'unknown');await assert.rejects(executor.get({userId:'different-user',id:result.id,spec,credits:400,pricing}),/PENDING/);
 assert.ok(validatePlusPricing(pricing));assert.throws(()=>validatePlusPricing({...pricing,creditCostMicros:Number.MAX_SAFE_INTEGER}));assert.throws(()=>validatePlusPricing({...pricing,transportLimits:{validated:false}}));
});

test('admission requires v3 while v1 and v2 stored operations can settle their original manifests',async()=>{
  const workspaceStore={get:async()=>({state:{tasks:[{id:workspace.taskId,activeRunId:workspace.runId,runs:[{id:workspace.runId,status:'submitting'}]}]}})};
  let model='qwen4-max';
  const backend={call:async ({action})=>action==='health'?{status:200,data:{plusManagedContractVersion:2}}:{status:200,data:{job:{
    id:'old',status:'succeeded',userId:'owner',plusUsage:{version:1,complete:true,operationKey:'op',pricingVersion:pricing.version,
      calls:[{provider:'bailian',model,workflowStepId:'step',requestId:'original',usage:{prompt_tokens:1,completion_tokens:1,prompt_tokens_details:{cached_tokens:0}}}]}
  }}}};
  const executor=createPlusCoreExecutor({workspaceStore,backend,config:{modelExecutionEnabled:true,bailianApiKey:'fixture-only'}});
  await assert.rejects(executor.preflight({workspace,spec,pricing,userId:'owner'}),/CORE_NOT_PREPARED/);
  const oldPrices=structuredClone(pricing);
  oldPrices.tariff.rates['qwen3.8-max-0902']=oldPrices.tariff.rates['qwen4-max'];
  const read=spec=>executor.get({userId:'owner',id:'old',spec,credits:10,pricing:oldPrices,operationKey:'op'});
  assert.equal((await read(spec)).billing,'confirmed_usage');
  model='qwen3.8-max-0902';
  assert.equal((await read({path:'svg',mode:'extreme'})).billing,'confirmed_usage');
  assert.equal((await read({...spec,tier:'plus'})).billing,'unknown');
});
