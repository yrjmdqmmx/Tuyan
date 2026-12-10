import assert from 'node:assert/strict';
import test from 'node:test';
import {fixtureOverseasPricing, fixturePlusPricing, fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs';
import {memoryDb} from '../../../test-support/memory-db.mjs';
import {DOMESTIC_PLUS_MODEL_KEYS,SUBSCRIPTION_PLANS,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {parseRunwareImageReceipt,parseZenMuxChatReceipt} from '../../../packages/api/src/overseas-channels.mjs';
import {enabledPlusModels,validatePlusPricing} from '../src/plus-pricing.js';
import {createPlusCoreExecutor} from '../src/plus-executor.js';
import {createPlusService} from '../src/plus-service.js';
import {createPlusStore} from '../src/plus-store.js';

const now=()=>2000_000;
const granted={access:'granted',startsAt:1000,expiresAt:1000+30*86400};
const makeStore=()=>createPlusStore({db:memoryDb(),now,assertActive:async()=>{}});
for(const [planId,slots] of [['plus',1],['pro',2],['max',3],['ultra',5]]){
  test(planId+' grants once, enforces its concurrency limit and prorates a refund',async()=>{
    const store=makeStore(), plan=SUBSCRIPTION_PLANS[planId];
    const membership=await store.reconcile('owner',{...granted,planId});
    assert.equal(membership.available,plan.credits);
    assert.deepEqual(await store.reconcile('owner',{...granted,planId}),membership);
    const reserve=i=>store.reserve('owner',{key:'key-'+i,expectedCycleId:membership.cycleId,planId,
      fingerprint:'a'.repeat(64),credits:100,pricingVersion:'test',spec:{}});
    for(let i=0;i<slots;i++)await reserve(i);
    await assert.rejects(reserve(slots),/CONCURRENCY_LIMIT/);
    for(let i=0;i<slots;i++){
      await store.claimDispatch('owner','key-'+i);
      await store.acceptJob('owner','key-'+i,'job-'+i);
      await store.settle('owner','key-'+i,{kind:'success',actualCredits:50,evidenceId:'job-'+i});
    }
    assert.equal((await store.requestRefund('owner')).refundFen,Math.round(plan.priceFen*(plan.credits-slots*50)/plan.credits));
  });
}
test('domestic defaults need no FX; overseas models require reviewed FX and upper bounds for every supported size',()=>{
  assert.deepEqual(enabledPlusModels(validatePlusPricing(fixturePlusPricing)),DOMESTIC_PLUS_MODEL_KEYS);
  const {mainModel,imageModel}=plusTaskSpec({tier:'pro'});
  for(const mutate of [
    p=>delete p.tariff.usdExchangeRates.zenmux,p=>p.tariff.usdExchangeRates.runware.microsPerUsd=1.5,
    p=>p.tariff.usdExchangeRates.zenmux.source='http://example.invalid',p=>p.tariff.usdExchangeRates.runware.checkedAt='2026-02-30',
    p=>delete p.tariff.rates[mainModel].output_total,p=>p.tariff.rates[mainModel].input_non_cached.priceMicros=0,
    p=>delete p.tariff.rates[imageModel].runware_image_2k]){
    const pricing=fixtureOverseasPricing();mutate(pricing);assert.throws(()=>validatePlusPricing(pricing),/NOT_VALIDATED/);
  }
  const pricing=fixtureOverseasPricing();
  pricing.tariff.rates[imageModel]={charged_images:pricing.tariff.rates[imageModel].runware_image_2k};
  assert.deepEqual(validatePlusPricing(pricing),pricing);
});
for(const tier of ['pro','max','ultra'])test(tier+' quotes, dispatches and settles its signed models; missing receipt keeps the hold',async()=>{
  const store=makeStore(), pricing=fixtureOverseasPricing(), workspace=fixturePlusWorkspace('png');
  const providerApiKeys={zenmux:'fixture-z',runware:'fixture-r',bailian:'fixture-b',ark:'fixture-a'};
  const config={enabled:true,executionMode:'managed',modelExecutionEnabled:true,newTasksEnabled:true,pricing,providerApiKeys};
  let submitted,missing=false,version=3,sends=0;
  const backend={call:async body=>{
    if(body.action==='health')return {status:200,data:{plusManagedContractVersion:3}};
    if(body.action==='createJob'){submitted=body;sends++;return {status:200,data:{jobId:workspace.runId}};}
    const chat=parseZenMuxChatReceipt(submitted.mainModelName,{id:'chat',usage:{cost:'0.0001'}});
    const image=parseRunwareImageReceipt(submitted.imageModelName,{taskUUID:'task',cost:missing?undefined:'0.001'});
    return {status:200,data:{job:{id:workspace.runId,userId:'owner',status:'succeeded',plusUsage:{
      complete:true,contractVersion:version,pricingVersion:pricing.version,operationKey:workspace.runId,
      calls:[{...chat,workflowStepId:'chat-step'},{...image,workflowStepId:'image-step'}]}}}};
  }};
  const executor=createPlusCoreExecutor({backend,config,workspaceStore:{get:async()=>({state:{tasks:[
    {id:workspace.taskId,activeRunId:workspace.runId,runs:[{id:workspace.runId,status:'submitting'}]}]}})}});
  const hints=[],service=createPlusService({config,store,executor,now,secret:'test-only',
    payment:{access:async(user,{planId})=>{hints.push(planId);return {...granted,planId:tier};}}});
  const catalog=service.catalog();
  assert.deepEqual(Object.keys(catalog.presets),['plus','pro','max','ultra']);
  for(const kind of ['confirmed','unknown']){
    workspace.runId='op-'+kind;
    const q=await service.quote('owner',{workspace,mode:'extreme',tier:'ultra'});
    assert.equal(q.spec.tier,tier);assert.equal(q.spec.mainModel,catalog.presets[tier].extreme.mainModel);
    const args={key:workspace.runId,quote:q.token,spec:{mode:'extreme'},workspace};
    await service.submit('owner',args);await service.submit('owner',args);
    assert.deepEqual(submitted.plusPreset,{version:catalog.presetVersion,tier,mode:'extreme',mainModel:q.spec.mainModel,imageModel:q.spec.imageModel});
    assert.deepEqual(Object.keys(submitted.apiKeys),['zenmux','runware']);
    missing=kind==='unknown';
    if(!missing){
      version=2;assert.equal((await service.poll('owner',workspace.runId)).operation.status,'unknown');version=3;
    }
    const {operation}=await service.poll('owner',workspace.runId);
    assert.equal(operation.status,missing?'unknown':'settled');
    if(missing)assert.equal((await store.summary('owner')).held,q.credits);
    else assert.equal(operation.settlement.modelCostMicros,7700);
  }
  assert.equal(sends,2);assert.deepEqual(hints,['plus',tier,tier,tier]);
});

test('a SKU lookup uses adapter evidence, protects a different active cycle and hides unsellable checkout links',async()=>{
  const store=makeStore(),calls=[];
  const service=createPlusService({config:{newPurchasesEnabled:true},store,now,secret:'test-only',payment:{
    async access(user,{planId}){calls.push(planId);return planId==='pro'?{...granted,planId}:{access:'purchase_required',purchaseUrl:'https://example.invalid/checkout'};}
  }});
  const {membership}=await service.check('owner',{planId:'pro'});
  assert.equal(membership.planId,'pro');
  const missing=await service.check('owner',{planId:'max'});
  assert.equal(missing.purchaseUrl,undefined);
  assert.deepEqual(missing.membership,membership);
  assert.deepEqual(await store.summary('owner'),membership);
  assert.equal((await service.check('owner')).membership.planId,'pro');
  await assert.rejects(service.check('owner',{planId:'constructor'}),/INVALID_TIER/);
  assert.deepEqual(calls,['pro','max','pro']);
});
