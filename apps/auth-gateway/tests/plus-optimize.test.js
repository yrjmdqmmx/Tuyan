import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import express from 'express';
import {plusOptimizeSpec,PLUS_PRESET_VERSION,PLUS_MODEL_POOL,PLUS_PRESETS,SUBSCRIPTION_PLANS} from '../../../packages/api/src/plus.mjs';
import {plusOptimizeRequest} from '../../../packages/api/src/plus-request.mjs';
import {meterPlusUsage} from '../../../packages/api/src/plus-metering.mjs';
import {parseZenMuxChatReceipt} from '../../../packages/api/src/overseas-channels.mjs';
import {memoryDb} from '../../../test-support/memory-db.mjs';
import {createPlusCoreExecutor} from '../src/plus-executor.js';
import {createPlusService,createPlusSimulationExecutor} from '../src/plus-service.js';
import {createPlusStore} from '../src/plus-store.js';
import {createPlusReconciler} from '../src/plus-reconciler.js';
import {createPlusRouter} from '../src/plus-router.js';
import {plusOptimizeQuote} from '../src/plus-pricing.js';

const requireCore=createRequire(new URL('../../paperbanana-api/package.json',import.meta.url));
const {tsImport}=requireCore('tsx/esm/api');
const {boundedPlusTransport}=await tsImport('../../paperbanana-api/src/plus-budget.ts',import.meta.url);
const v4=JSON.parse(readFileSync(new URL('../billing/plus-20261211-v4.json',import.meta.url)));
const v5=JSON.parse(readFileSync(new URL('../billing/plus-20261214-v5.json',import.meta.url)));
const v6=JSON.parse(readFileSync(new URL('../billing/plus-20261225-v6.json',import.meta.url)));
const payload={key:'opt-123',target:'methodContent',inputs:{methodContent:'draw a flow',caption:'',negativePrompt:''}};
const now=()=>2000000;
function fixture({tier='plus',simulation=false,behavior='success',pricing=v6}={}){
  const store=createPlusStore({db:memoryDb(),now,assertActive:async()=>{}});
  const config={enabled:true,newTasksEnabled:true,executionMode:simulation?'simulation':'managed',modelExecutionEnabled:true,
    providerApiKeys:{bailian:'fixture',zenmux:'fixture'},pricing};
  const calls=[];let saved;
  const backend={call:async(body,_,options)=>{
    calls.push({body,options});
    if(body.action==='health')return {status:200,data:{plusManagedContractVersion:3,plusOptimizePrepared:behavior!=='old-core'}};
    if(body.action==='getPlusOperation')return {status:200,data:{job:saved}};
    assert.equal(body.action,'optimizeInputs');
    const {accessProvider,modelId}=body.mainRoute;
    const call=accessProvider==='zenmux'?parseZenMuxChatReceipt(modelId,{id:'zen',usage:{cost:'0.001'}}):
      {provider:'bailian',model:modelId,requestId:'bai',usage:{prompt_tokens:40,completion_tokens:10,prompt_tokens_details:{cached_tokens:0}}};
    const id='opt:fixture',step=id+':optimize:0',unbilled=['material','timeout-material'].includes(behavior);
    const manifest={contractVersion:3,operationKey:body.plusBilling.operationKey,pricingVersion:body.plusBilling.pricingVersion,complete:true,
      confirmedUnbilled:unbilled,calls:unbilled?[]:[{...call,workflowStepId:step}]};
    if(behavior==='missing-receipt')delete manifest.calls[0].usage;
    if(behavior==='wrong-model')manifest.calls[0].model='qwen4-max';
    if(behavior==='wrong-key')manifest.operationKey='other-key';
    if(behavior==='wrong-pricing')manifest.pricingVersion='other-price';
    if(behavior==='wrong-contract')manifest.contractVersion=1;
    if(behavior==='two-calls')manifest.calls.push({...manifest.calls[0],requestId:'another'});
    const data=unbilled?{id,code:404,businessCode:'MATERIAL_READ_ERROR',error:'private detail',requestState:'not_sent'}:
      behavior==='bad-output'?{id,code:422,businessCode:'INPUT_OPTIMIZATION_NO_CHANGE'}:{id,code:0,target:body.target,optimizedText:'A clear workflow.',materialWarnings:[]};
    saved={...data,userId:body.userId,status:data.code?'failed':'succeeded',plusUsage:manifest};
    if(behavior.startsWith('timeout'))throw Error('network timeout');
    return {status:200,data:{...data,plusUsage:manifest}};
  }};
  const executor=simulation?createPlusSimulationExecutor():createPlusCoreExecutor({backend,config});
  const payment={access:async()=>({access:'granted',startsAt:1000,expiresAt:1000+30*86400,planId:tier})};
  const service=createPlusService({config,store,executor,payment,secret:'fixture',now});
  return {service,store,config,calls};
}

const globalV7=JSON.parse(readFileSync(new URL('../billing/plus-20261231-v7.json',import.meta.url)));
const cnV8=JSON.parse(readFileSync(new URL('../billing/plus-cn-20261231-v8.json',import.meta.url)));
for(const pricing of [v4,v5,v6,globalV7,cnV8])test(pricing.version+' single-call ceilings are exact across models, modes and attachment limits',()=>{
  const models=Object.values(PLUS_MODEL_POOL.text).filter(model=>pricing.enabledModels.includes(model.key));
  for(const model of models)for(const mode of Object.keys(PLUS_PRESETS))for(const hasMaterials of [true,false]){
    const spec=plusOptimizeSpec({tier:model.minTier,mainModel:model.key,mode});
    const request=plusOptimizeRequest({...payload,materialFiles:hasMaterials?[{id:'file'}]:[]});
    const {credits,limits,maxCostMicros}=plusOptimizeQuote(spec,request,pricing);
    assert.equal(limits.maxInputBytes,hasMaterials?pricing.transportLimits.maxInputBytes:32768);
    assert.equal(limits.maxImages,hasMaterials?pricing.transportLimits.maxImages:0);
    const {modelCostMicros}=meterPlusUsage({tariff:pricing.tariff,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER,
      calls:[{state:'confirmed',receiptId:'bound',evidence:'provider_usage',modelKey:model.key,items:[
        {unit:'input_non_cached',quantity:limits.maxInputBytes+2048+limits.maxImages*limits.maxImageInputTokens},
        {unit:'output_total',quantity:4096+(model.thinkingControl==='budget'?1024:0)}]}]});
    assert.equal(credits,Math.max(1,Math.ceil(modelCostMicros/pricing.creditCostMicros)));
    // Fill the real Core wire up to the reviewed byte and image limits.
    const images=Array.from({length:limits.maxImages},()=>({type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}));
    const messages=[{role:'system',content:''},{role:'user',content:[{type:'text',text:'test'},...images]}];
    const baseBytes=Buffer.byteLength(JSON.stringify(messages,(_,v)=>v?.type==='image_url'?{type:'image_url',image_url:'[IMAGE]'}:v))+2;
    messages[0].content='x'.repeat(limits.maxInputBytes-baseBytes);
    const overseas=model.provider==='zenmux';
    const url=overseas?'https://zenmux.ai/api/v1/chat/completions':model.provider==='ark'?'https://ark.cn-beijing.volces.com/api/v3/chat/completions':'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
    const wire={model:model.modelId,messages,stream:!overseas,max_tokens:8192,...(model.thinkingControl==='budget'?{enable_thinking:true,thinking_budget:1024}:{})};
    const core=boundedPlusTransport(url,{method:'POST',body:JSON.stringify(wire)},{
      action:'optimizeInputs',mainRoute:{accessProvider:model.provider,modelId:model.modelId},
      plusPreset:{...spec,version:PLUS_PRESET_VERSION},plusBilling:{limits,tariff:pricing.tariff,maxCostMicros}});
    assert.equal(core.upperMicros,modelCostMicros);
    assert.ok(maxCostMicros>=core.upperMicros);
    assert.ok(credits<=SUBSCRIPTION_PLANS[spec.tier].credits);
  }
  for(const tier of ['plus','pro','max','ultra'])assert.equal(plusOptimizeSpec({tier}).kind,'optimize');
  assert.throws(()=>plusOptimizeSpec({tier:'plus',mainModel:'zenmux:openai/gpt-6-luna'}),/UNSUPPORTED_MODEL/);
  assert.throws(()=>plusOptimizeQuote({},plusOptimizeRequest(payload),{...pricing,transportLimits:{...pricing.transportLimits,validated:false}}),/NOT_VALIDATED/);
});

for(const tier of ['plus','pro'])test(tier+' optimizes once and immediately returns unused credits',async()=>{
  const {service,store,calls}=fixture({tier});
  const request=tier==='pro'?{...payload,target:'editInstruction',inputs:{...payload.inputs,editInstruction:'move the box'},materialFiles:[{id:'owned-file',url:'ignored'}]}:payload;
  const result=await service.optimize('owner',request);
  assert.equal(result.actualCredits,1);assert.equal(result.membership.held,0);assert.equal(result.membership.available,SUBSCRIPTION_PLANS[tier].credits-1);
  assert.equal(result.simulation,false);assert.equal(result.target,request.target);
  const dispatch=calls.find(c=>c.body.action==='optimizeInputs');
  assert.equal(dispatch.options.timeoutMs,tier==='plus'?75000:120000);
  assert.equal(dispatch.body.apiKey,undefined);
  assert.deepEqual(dispatch.body.materialFiles,tier==='plus'?[]:[{id:'owned-file'}]);
  const op=await store.operation('owner',payload.key);
  assert.ok(op.credits>1);assert.equal(op.settlement.tariffVersion,v6.tariff.version);
  if(tier==='pro')assert.equal(op.settlement.modelCostMicros,7000);
  assert.deepEqual(await service.optimize('owner',request),result);
  await assert.rejects(service.optimize('owner',{...request,inputs:{...request.inputs,methodContent:'changed'}}),/IDEMPOTENCY_CONFLICT/);
  assert.equal(calls.filter(c=>c.body.action==='optimizeInputs').length,1);
});

test('a lost v4 Astra result settles once on its original tariff after switching to v5',async()=>{
  const {service,store,config,calls}=fixture({tier:'max',behavior:'timeout',pricing:v4});
  const request={...payload,mainModel:'zenmux:openai/gpt-6.2-astra'};
  await assert.rejects(service.optimize('owner',request),/SUBMISSION_UNKNOWN/);
  assert.ok((await store.summary('owner')).held>0);
  config.pricing=v5;
  await assert.rejects(service.optimize('owner',{...request,key:'new-v5'}),/MODEL_NOT_AVAILABLE/);
  for(let i=0;i<2;i++)assert.equal((await service.optimize('owner',request)).actualCredits,1);
  const operation=await store.operation('owner',request.key);
  assert.equal(operation.spec.mainModel,request.mainModel);
  assert.equal(operation.settlement.tariffVersion,v4.tariff.version);
  assert.equal(operation.settlement.modelCostMicros,7000);
  assert.equal((await store.summary('owner')).spent,1);
  assert.equal((await store.summary('owner')).held,0);
  assert.equal(calls.filter(c=>c.body.action==='optimizeInputs').length,1);
});

test('v5 implicit and explicit flagship retries settle once on their original key and tariff after v6',async()=>{
  for(const [mode,mainModel] of [
    ['fast','zenmux:google/gemini-4-hydrogen'],
    ['balanced','zenmux:anthropic/claude-sonnet-5.5'],
    ['extreme','zenmux:anthropic/claude-opus-5.5'],
  ])for(const explicit of [false,true]){
    const {service,store,config,calls}=fixture({tier:'pro',behavior:'timeout',pricing:v5});
    const request={...payload,mode,...(explicit?{mainModel}:{})};
    await assert.rejects(service.optimize('owner',request),/SUBMISSION_UNKNOWN/);
    config.pricing=v6;
    await assert.rejects(service.optimize('owner',{...request,key:'fresh',mainModel}),/MODEL_NOT_AVAILABLE/);
    await assert.rejects(service.optimize('owner',{...request,mainModel:PLUS_MODEL_POOL.text[mainModel].replacedBy}),/IDEMPOTENCY_CONFLICT/);
    for(let i=0;i<2;i++)assert.equal((await service.optimize('owner',request)).actualCredits,1);
    const operation=await store.operation('owner',request.key);
    assert.equal(operation.spec.mainModel,mainModel);
    assert.equal(operation.pricingVersion,v5.version);
    assert.equal(operation.settlement.tariffVersion,v5.tariff.version);
    assert.equal(operation.settlement.modelCostMicros,7000);
    assert.equal((await store.summary('owner')).spent,1);
    assert.equal((await store.summary('owner')).held,0);
    assert.equal(calls.filter(c=>c.body.action==='optimizeInputs').length,1);
  }
});

test('simulation denies new retired Astra requests even when a v4 fixture is present',async()=>{
  const {service,store}=fixture({tier:'max',simulation:true,pricing:v4});
  const request={...payload,mainModel:'zenmux:openai/gpt-6.2-astra'};
  await assert.rejects(service.optimize('owner',request),/MODEL_NOT_AVAILABLE/);
  await assert.rejects(service.quote('owner',{mainModel:request.mainModel}),/MODEL_NOT_AVAILABLE/);
  assert.equal(await store.operation('owner',request.key),null);
  assert.equal((await service.optimize('owner',{...request,mainModel:'zenmux:openai/gpt-6.3-astra'})).actualCredits,1);
});

test('preflight, validation and insufficient balance create no reservation or upstream call',async()=>{
  const {service,store,calls,config}=fixture({behavior:'old-core'});
  for(const bad of [{key:'x'},{target:'other'},{inputs:{...payload.inputs,methodContent:' '}},{inputs:{...payload.inputs,caption:'x'.repeat(1001)}},
    {materialFiles:[{id:'../other'}]},{materialFiles:Array(11).fill({id:'file'})},{target:'editInstruction'}])
    await assert.rejects(service.optimize('owner',{...payload,...bad}),/INVALID_INPUT/);
  await assert.rejects(service.optimize('owner',payload),/CORE_NOT_PREPARED/);
  config.providerApiKeys={};
  await assert.rejects(service.optimize('owner',payload),/MODEL_NOT_AVAILABLE/);
  config.providerApiKeys={bailian:'fixture'};
  const {cycleId}=await store.summary('owner');
  await store.reserve('owner',{key:'other',planId:'plus',expectedCycleId:cycleId,fingerprint:'a'.repeat(64),credits:2000,spec:{}});
  await assert.rejects(service.optimize('owner',payload),/INSUFFICIENT_CREDITS/);
  assert.equal(await store.operation('owner',payload.key),null);
  assert.deepEqual(calls.map(c=>c.body.action),['health']);
});

test('local rejection releases the entire hold and unusable paid output settles partial usage',async()=>{
  for(const behavior of ['material','bad-output']){
    const {service,store}=fixture({behavior});
    await assert.rejects(service.optimize('owner',payload),behavior==='material'?/MATERIAL_READ_ERROR/:/PLUS_OPTIMIZE_FAILED/);
    const op=await store.operation('owner',payload.key);
    assert.equal(op.settlement.kind,behavior==='material'?'unbilled':'partial_failure');
    assert.equal((await store.summary('owner')).held,0);
  }
});

test('ambiguous receipts retain the reservation; reconciler recovers a dropped response without redispatch',async()=>{
  for(const behavior of ['missing-receipt','wrong-model','two-calls','wrong-pricing','wrong-key','wrong-contract','timeout','timeout-material']){
    const {service,store,calls}=fixture({behavior});
    await assert.rejects(service.optimize('owner',payload),/SUBMISSION_UNKNOWN/);
    assert.equal((await store.operation('owner',payload.key)).status,'unknown');
    assert.ok((await store.summary('owner')).held>0);
    await createPlusReconciler({service,store,now}).tick();
    assert.equal((await store.operation('owner',payload.key)).status,behavior==='timeout'?'settled':behavior==='timeout-material'?'released':'unknown');
    if(behavior==='timeout')assert.equal((await service.optimize('owner',payload)).actualCredits,1);
    assert.equal(calls.filter(c=>c.body.action==='optimizeInputs').length,1);
  }
});

test('HTTP optimization enforces all gates and rate limits; simulation replay spends exactly one local credit',async t=>{
  const {service,config,calls}=fixture({simulation:true});
  let maintenance=false,rateLimited=false;
  const app=express();config.adminOnly=true;
  const rate=service.rateLimit;
  service.rateLimit=async(user,bucket)=>{assert.equal(bucket,'write');if(rateLimited)throw Object.assign(Error('PLUS_RATE_LIMIT'),{status:429});return rate(user,bucket)};
  app.use('/api/plus',createPlusRouter({service,config,frontendOrigins:['https://app.test'],isMaintenance:()=>maintenance,
    auth:{optionalSession:async req=>req.get('identity')?{user:{id:req.get('identity')}}:null},isAllowed:user=>user.id==='owner'}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=(headers={})=>fetch('http://127.0.0.1:'+server.address().port+'/api/plus/optimize',{method:'POST',headers:{
    'Content-Type':'application/json',identity:'owner','X-Workspace-Account':'owner',...headers},body:JSON.stringify(payload)});
  config.enabled=false;assert.equal((await post()).status,404);config.enabled=true;
  for(const [headers,status] of [[{identity:''},401],[{identity:'ordinary'},403],[{origin:'https://other.test'},403],[{'X-Workspace-Account':'other'},409]])
    assert.equal((await post(headers)).status,status);
  maintenance=true;assert.equal((await post()).status,503);maintenance=false;
  rateLimited=true;assert.equal((await post()).status,429);rateLimited=false;
  const result=await (await post()).json();assert.equal(result.simulation,true);assert.equal(result.actualCredits,1);
  assert.deepEqual(await (await post()).json(),result);
  assert.equal(result.membership.spent,1);assert.equal(calls.length,0);
});

test('simulated Plus patch never fabricates a changed SVG and shares operation identity with optimization',async()=>{
  const {service,calls}=fixture({simulation:true});
  const input={key:'patch-simulation',svg:'<svg><rect data-tuyan-id="box"/></svg>',targetIds:['box'],instruction:'blue'};
  const result=await service.patch('owner',input);
  assert.equal(result.simulation,true);
  assert.equal(result.mode,'simulation');
  assert.equal(result.svg,undefined);
  assert.equal(result.membership.spent,1);
  assert.deepEqual(await service.patch('owner',input),result);
  await assert.rejects(service.optimize('owner',{...payload,key:input.key}),{message:'PLUS_IDEMPOTENCY_CONFLICT'});
  assert.equal(calls.length,0);
});

test('the real Plus HTTP route uses the authenticated Core transport and reconciles the v4 receipt',async t=>{
  const {createProviderWorkflow}=await tsImport('../../paperbanana-api/src/provider-workflow.ts',import.meta.url);
  const {createRefineRuntime}=await tsImport('../../../test-support/refine-runtime.mjs',import.meta.url);
  const {createBackendClient}=await import('../src/backend-client.js');
  let database,client;
  if(process.env.PLUS_TEST_MONGO_URI){
    assert.match(process.env.PLUS_TEST_MONGO_URI,/^mongodb:\/\/127\.0\.0\.1:\d+\//);
    const {MongoClient,ObjectId}=await import('mongodb');
    client=new MongoClient(process.env.PLUS_TEST_MONGO_URI);await client.connect();
    database=client.db('plus_optimize_'+new ObjectId().toHexString());
    t.after(async()=>{await database.dropDatabase();await client.close()});
  }
  const r=await createRefineRuntime({tokenDance:true,database});
  t.after(()=>r.close());
  r.legacy.configureProviderWorkflow(createProviderWorkflow({db:r.db,service:r.tokenDanceService,plusEnabled:true}));
  let sends=0;
  r.legacy.configureRuntimeFetch(async(url,init)=>{
    assert.equal(url,'https://zenmux.ai/api/v1/chat/completions');
    const wire=JSON.parse(init.body);assert.equal(wire.model,'google/gemini-4-hydrogen');assert.equal(wire.max_tokens,4096);
    sends++;
    return Response.json({id:'local-receipt',usage:{cost:'0.003'},choices:[{message:{content:'Draw a clear flow.'},finish_reason:'stop'}]});
  });
  const backend=createBackendClient({mode:'node',url:r.baseUrl+'/core/paperbanana-api',gatewayToken:'local-refine-gateway',timeoutMs:3000});
  const config={enabled:true,newTasksEnabled:true,modelExecutionEnabled:true,executionMode:'managed',pricing:v4,providerApiKeys:{zenmux:'fixture'}};
  const {accountWorkspaceStore}=await import('../src/workspace-lifecycle.js');
  const {PLUS_MUTATIONS}=await import('../src/plus-store.js');
  if(database)await database.collection('user').insertOne({_id:'owner'});
  const store=database?accountWorkspaceStore({db:database,mongoClient:client,
    factory:opts=>createPlusStore({...opts,now}),mutations:PLUS_MUTATIONS}):createPlusStore({db:r.db,now,assertActive:async()=>{}});
  const payment={access:async()=>({access:'granted',startsAt:1000,expiresAt:1000+30*86400,planId:'pro'})};
  const service=createPlusService({store,payment,config,now,executor:createPlusCoreExecutor({backend,config}),secret:'fixture'});
  const app=express();app.use('/api/plus',createPlusRouter({config,service,auth:{optionalSession:async()=>({user:{id:'owner'}})}}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>new Promise(resolve=>server.close(resolve)));
  const call=()=>fetch('http://127.0.0.1:'+server.address().port+'/api/plus/optimize',{method:'POST',
    headers:{'Content-Type':'application/json','X-Workspace-Account':'owner'},body:JSON.stringify(payload)});
  const response=await call(),data=await response.json();
  assert.equal(response.status,200,JSON.stringify(data));
  assert.equal(data.actualCredits,3);assert.equal(data.membership.held,0);assert.equal(data.simulation,false);
  assert.deepEqual(await (await call()).json(),data);assert.equal(sends,1);
  const op=await store.operation('owner',payload.key);
  assert.equal(op.settlement.modelCostMicros,21000);
  assert.equal((await backend.call({action:'getPlusOperation',userId:'owner',operationKey:payload.key},{},{authUserId:'other'})).status,403);
});
