import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {fixtureOverseasPricing, fixturePlusPricing, fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs';
import {memoryDb} from '../../../test-support/memory-db.mjs';
import {DOMESTIC_PLUS_MODEL_KEYS,SUBSCRIPTION_PLANS,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {parseRunwareImageReceipt,parseZenMuxChatReceipt} from '../../../packages/api/src/overseas-channels.mjs';
import {enabledPlusModels,validatePlusPricing} from '../src/plus-pricing.js';
import {createPlusCoreExecutor} from '../src/plus-executor.js';
import {createPlusService} from '../src/plus-service.js';
import {createPlusStore} from '../src/plus-store.js';
import {createApp} from '../src/app.js';
import {loadPlusConfig} from '../src/plus-config.js';
import {plusStoreNamespace} from '../src/plus-admin-pilot.js';

const now=()=>2000_000;
const granted={access:'granted',startsAt:1000,expiresAt:1000+30*86400};
const makeStore=()=>createPlusStore({db:memoryDb(),now,assertActive:async()=>{}});
for(const [planId,slots] of [['plus',1],['pro',2],['max',3],['ultra',5]]){
  test(planId+' grants once, enforces its concurrency limit and prorates a refund',async()=>{
    const store=makeStore(), plan=SUBSCRIPTION_PLANS[planId];
    const membership=await store.reconcile('owner',{...granted,planId,paidFen:plan.priceFen});
    assert.equal(membership.available,plan.credits);
    assert.deepEqual(await store.reconcile('owner',{...granted,planId,paidFen:plan.priceFen}),membership);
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
  const store=makeStore(), pricing=JSON.parse(readFileSync(new URL('../billing/plus-20261225-v6.json',import.meta.url))), workspace=fixturePlusWorkspace('png');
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

test('live pilot HTTP routes grant, quote, recover and settle in a separate ledger for each tier', async () => {
  const db = memoryDb(), user = 'pilot-owner', jobs = new Map(), cycles = new Set();
  const workspace = fixturePlusWorkspace('svg');
  const storeFor = config => createPlusStore({db, namespace:plusStoreNamespace(config), assertActive:async () => {}});
  const paidConfig = {environment:'live', applicationId:'original-app', entitlementId:'original-entitlement'};
  assert.equal(plusStoreNamespace(paidConfig), 'live:original-app:original-entitlement');
  const paid = storeFor(paidConfig);
  const start = Math.floor(Date.now() / 1000) - 100;
  const paidCycle = await paid.reconcile(user, {access:'granted', startsAt:start, expiresAt:start + 30 * 86400});

  for (const tier of ['plus', 'pro', 'max', 'ultra']) {
    const plus = loadPlusConfig({
      SITE_EDITION:'global',
      NODE_ENV:'production', PLUS_ENABLED:'true', PLUS_ADMIN_ONLY:'true', PLUS_ADMIN_PILOT_PLAN:tier,
      PLUS_PAYMENT_ENVIRONMENT:'live', PLUS_EXECUTION_MODE:'managed', PLUS_NEW_TASKS_ENABLED:'true',
      PLUS_MODEL_EXECUTION_ENABLED:'true', PLUS_BAILIAN_API_KEY:'fixture-bailian', PLUS_ZENMUX_API_KEY:'fixture-zenmux',
      PLUS_PRICING_FILE:fileURLToPath(new URL('../billing/plus-20261211-v3.json', import.meta.url)),
    });
    const screens=[], debits=[];
    plus.creem={checkoutEnabled:false};
    plus.moderatePrompt=async (owner,key,prompt)=>{
      screens.push({owner,key,prompt});
      return {moderationId:'mod-fixture',moderationDecision:'allow'};
    };
    const store = storeFor(plus);
    const backend = {async call(body) {
      if (body.action === 'health') return {status:200, data:{plusManagedContractVersion:3}};
      if (body.action === 'createJob') {
        const key = body.plusBilling.operationKey;
        assert.ok(!jobs.has(key), 'Core operation key must be unique across pilot tiers');
        const receipt = tier === 'plus'
          ? {provider:'bailian', model:body.mainModelName, requestId:'fixture-call',
            usage:{prompt_tokens:100, completion_tokens:50, prompt_tokens_details:{cached_tokens:0}}}
          : parseZenMuxChatReceipt(body.mainModelName, {id:'fixture-call', usage:{cost:'0.001'}});
        jobs.set(key, {id:'job-' + tier, userId:user, status:'succeeded', plusUsage:{
          contractVersion:3, complete:true, pricingVersion:plus.pricing.version, operationKey:key,
          calls:[{...receipt, workflowStepId:'fixture-step'}],
        }});
        // Core accepted the job; the response was lost. Recovery must find this tier's original.
        throw Error('fixture response lost');
      }
      assert.ok(['getPlusOperation', 'getJob'].includes(body.action));
      const job = body.action === 'getPlusOperation' ? jobs.get(body.operationKey)
        : [...jobs.values()].find(job => job.id === body.jobId);
      return {status:200, data:{job}};
    }};
    const auth = {
      creemCredits:{
        membership:async()=>({available:SUBSCRIPTION_PLANS[tier].credits}),
        debit:async (...args)=>{debits.push(args);},
      },
      webHandler:async () => { throw Error('unexpected auth route'); },
      plusStore:store, optionalSession:async req => ({user:{id:req.get('X-Test-User')}}),
      workspaceStore:{get:async () => ({state:{tasks:[{id:workspace.taskId, activeRunId:workspace.runId,
        runs:[{id:workspace.runId, status:'submitting'}]}]}})},
    };
    const app = createApp({auth, backend, isMaintenance:() => false,
      config:{trustProxy:1, frontendOrigins:[], adminUserIds:new Set([user]), authSecret:'signed-fixture', plus}});
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = async (path, body, identity=user) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/plus/${path}`, {
        method:body ? 'POST' : 'GET',
        headers:{'X-Test-User':identity, 'X-Workspace-Account':identity, 'Content-Type':'application/json'},
        body:body && JSON.stringify(body),
      });
      return {status:response.status, data:await response.json()};
    };
    try {
      assert.equal((await request('membership/check', {planId:'ultra'}, 'ordinary-user')).status, 403);
      assert.equal((await store.history('ordinary-user')).entries.length, 0);
      const catalog = (await request('catalog')).data;
      assert.equal(catalog.paymentConfigured, false);
      assert.equal(catalog.newPurchasesEnabled, false);
      assert.equal(catalog.modelPool.image['runware:ideogram:4.6@0'].available, false);
      assert.equal(catalog.modelPool.text['zenmux:openai/gpt-6.2-sol'].available, true);
      const grant = await request('membership/check', {planId:'ultra'});
      assert.equal(grant.status, 200);
      assert.equal(grant.data.purchaseUrl, undefined);
      assert.equal(grant.data.membership.planId, tier);
      assert.equal(grant.data.membership.available, SUBSCRIPTION_PLANS[tier].credits);
      cycles.add(grant.data.membership.cycleId);
      if (tier !== 'plus') {
        const unavailable = await request('quote', {workspace:fixturePlusWorkspace('png'), imageModel:'runware:ideogram:4.6@0'});
        assert.equal(unavailable.data.code, 'PLUS_MODEL_NOT_AVAILABLE');
      }
      const spec = {path:'svg', mode:'fast'};
      const quote = await request('quote', {workspace, ...spec});
      assert.equal(quote.status, 200);
      assert.equal(quote.data.spec.tier, tier);
      const args = {key:workspace.runId, quote:quote.data.token, workspace, spec};
      const submit = await request('jobs', args);
      assert.equal(submit.data.code, 'PLUS_SUBMISSION_UNKNOWN');
      assert.equal((await store.summary(user)).held, quote.data.credits);
      const settled = await request('jobs/' + workspace.runId);
      assert.equal(settled.status, 200);
      assert.equal(settled.data.operation.jobId, 'job-' + tier);
      assert.equal(settled.data.operation.status, 'settled');
      assert.equal((await request('jobs', args)).data.status, 'settled');
      assert.equal(screens.length,1);
      assert.deepEqual(debits,[[user,'pilot:'+tier+':'+workspace.runId,quote.data.credits,
        {moderationId:'mod-fixture',moderationDecision:'allow'}]]);
      const membership = await store.summary(user);
      assert.equal(membership.held, 0);
      assert.equal(membership.spent, 1);
      assert.equal(membership.available, SUBSCRIPTION_PLANS[tier].credits - 1);
      assert.deepEqual((await store.history(user)).entries.map(row => row.kind).sort(), ['grant','reserve','settle']);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
  assert.equal(cycles.size, 4);
  assert.ok(!cycles.has(paidCycle.cycleId));
  assert.equal(jobs.size, 4);
  assert.deepEqual(await paid.summary(user), paidCycle);
  assert.equal((await paid.history(user)).entries.length, 1);
});
