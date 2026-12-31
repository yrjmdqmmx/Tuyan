import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs';
import { parseRunwareImageReceipt, parseZenMuxChatReceipt } from '../../../packages/api/src/overseas-channels.mjs';
import { GLOBAL_PLANS } from '../../../packages/api/src/plus-global.mjs';
import { PLUS_CONTRACT_VERSION, SUBSCRIPTION_TIER_ORDER } from '../../../packages/api/src/plus.mjs';
import { createApp } from '../src/app.js';
import { createEntitlementResolver } from '../src/entitlements.js';
import { adminExecutionConfig, createAdminPilotPayment, plusStoreNamespace } from '../src/plus-admin-pilot.js';
import { validatePlusPricing } from '../src/plus-pricing.js';
import { createPlusService } from '../src/plus-service.js';
import { createPlusStore } from '../src/plus-store.js';

const pricing = validatePlusPricing(JSON.parse(readFileSync(new URL('../billing/plus-20261231-v7.json',import.meta.url))));
const plus = {
  siteEdition:'global', enabled:true, environment:'live', adminOnly:false, creem:{checkoutEnabled:true},
  executionMode:'managed', newPurchasesEnabled:true, paymentConfigured:true, newTasksEnabled:true,
  modelExecutionEnabled:true, pricing, providerApiKeys:{bailian:'mock',ark:'mock',zenmux:'mock',runware:'mock'},
};
const config = {siteEdition:'global',plus};
const pilot = adminExecutionConfig(config);
const ledger = (db,settings,now) => createPlusStore({db,siteEdition:'global',now,
  namespace:plusStoreNamespace(settings),assertActive:async()=>{}});
const user = 'staff';
const allow = {moderationDecision:'allow',moderationId:'mock-screen'};

test('only active, edition-matched commerce derives an isolated monthly Global Ultra grant',async()=>{
  for (const change of [{enabled:false},{siteEdition:'cn'},{creem:undefined},{adminPilotPlan:'pro'}])
    assert.equal(adminExecutionConfig({...config,plus:{...plus,...change}}),undefined);
  assert.equal(adminExecutionConfig({...config,siteEdition:'cn'}),undefined);
  assert.equal(plusStoreNamespace(plus),'creem:live:v1');
  assert.equal(plusStoreNamespace(pilot),'admin-pilot:live:ultra');
  assert.equal(pilot.pricing,pricing);
  assert.equal(pilot.creem,undefined);
  assert.deepEqual([pilot.adminOnly,pilot.newPurchasesEnabled,pilot.paymentConfigured],[true,false,false]);
  assert.deepEqual([pilot.direct,pilot.enabledProviders,pilot.plusBetaUserIds],[{},[],new Set()]);
  let time=Date.parse('2026-12-31T23:59:59Z');
  const now=()=>time, store=ledger(memoryDb(),pilot,now);
  const service=createPlusService({config:pilot,store,now,payment:createAdminPilotPayment({config:pilot,now})});
  const check=async()=> (await service.check(user,{planId:'plus'})).membership;
  const december=await check();
  assert.equal(december.planId,'ultra');
  assert.equal(december.grantedCredits,GLOBAL_PLANS.ultra.credits);
  assert.equal(december.expiresAt,Date.parse('2027-01-01')/1000);
  assert.equal(december.refundable,false);
  assert.deepEqual(await check(),december);
  time+=1000;
  const january=await check();
  assert.notEqual(january.cycleId,december.cycleId);
  assert.equal(january.startsAt,december.expiresAt);
  assert.equal(january.available,GLOBAL_PLANS.ultra.credits);
  const reserve=(key,credits)=>store.reserve(user,{key,credits,planId:'ultra',expectedCycleId:january.cycleId,
    fingerprint:'a'.repeat(64),pricingVersion:pricing.version,spec:{}});
  await reserve('first',100);
  await assert.rejects(reserve('too-much',january.available),/INSUFFICIENT_CREDITS/);
  for (let i=1;i<GLOBAL_PLANS.ultra.maxConcurrent;i++) await reserve('key-'+i,100);
  await assert.rejects(reserve('over-limit',1),/CONCURRENCY_LIMIT/);
});

async function serve(t,{screen=()=>allow}={}) {
  const db=memoryDb(), adminUserIds=new Set([user]), wallet=[], screens=[], submits=[];
  const plusStore=ledger(db,plus), adminPlusStore=ledger(db,pilot);
  const customer={planId:'free',status:'inactive',available:0};
  const creemCredits={
    async localTier(id){wallet.push(['tier',id]);return customer.planId;},
    async membership(id){wallet.push(['balance',id]);return {...customer};},
    async debit(id,key){wallet.push(['debit',id,key]);},
    async reverse(id,key){wallet.push(['reverse',id,key]);},
    async checkout(id){wallet.push(['checkout',id]);return {checkout_url:'https://creem.io/mock'};},
    async portal(id){wallet.push(['portal',id]);return {portal_url:'https://creem.io/mock'};},
  };
  const workspace=fixturePlusWorkspace();
  const auth={plusStore,adminPlusStore,creemCredits,
    resolveUserTier:createEntitlementResolver({siteEdition:'global',plusStore,creemCredits,adminUserIds}),
    webHandler:async()=>Response.json({}),
    optionalSession:async req=>({user:{id:req.get('x-test-session'),isAdmin:true,tier:'ultra'}}),
    workspaceStore:{get:async()=>({state:{tasks:[{id:workspace.taskId,activeRunId:workspace.runId,
      runs:[{id:workspace.runId,status:'submitting'}]}]}})},
  };
  const backend={call:async body=>{
    if(body.action==='health') return {status:200,data:{plusManagedContractVersion:PLUS_CONTRACT_VERSION,plusVectorStrategyVersion:1}};
    if(body.action==='createJob'){
      submits.push(body);
      return {status:200,data:{code:0,jobId:'job-'+submits.length}};
    }
    if(body.action==='resumePlusJob'){
      assert.equal(body.operationKey,submits[0].plusBilling.operationKey);
      return {status:200,data:{code:0,jobId:body.jobId}};
    }
    assert.equal(body.action,'getJob');
    const submitted=submits[Number(body.jobId.slice(4))-1];
    const chat=parseZenMuxChatReceipt(submitted.mainModelName,{id:'mock-chat',usage:{cost:'0.001'}});
    const calls=[{...chat,workflowStepId:'chat'}];
    if(submitted.imageModelName){
      const image=parseRunwareImageReceipt(submitted.imageModelName,{taskUUID:'mock-image',cost:'0.001'});
      calls.push({...image,workflowStepId:'image'});
    }
    return {status:200,data:{job:{id:body.jobId,userId:user,status:'succeeded',plusUsage:{
      complete:true,contractVersion:PLUS_CONTRACT_VERSION,pricingVersion:pricing.version,
      operationKey:submitted.plusBilling.operationKey,calls}}}};
  }};
  const moderatePrompt=async(id,key)=>{screens.push([id,key]);return screen();};
  const app=createApp({auth,backend,isMaintenance:()=>false,config:{...config,plus:{...plus,moderatePrompt},
    adminUserIds,trustProxy:1,frontendOrigins:[],authSecret:'fixture-only'}});
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  async function request(route,body,id=user) {
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{
      method:body?'POST':'GET',body:body&&JSON.stringify(body),headers:{'Content-Type':'application/json',
        'X-Test-Session':id,'X-Workspace-Account':id,'X-Admin':'true','X-Tier':'ultra'}});
    return {status:response.status,data:response.headers.get('content-type')?.includes('json')?await response.json():null};
  }
  const api=(route,body,id)=>request('plus/'+route,body,id);
  return {api,request,workspace,adminUserIds,plusStore,adminPlusStore,wallet,customer,screens,submits,db,
    reconcile:()=>app.locals.plusReconciler.tick()};
}

test('Global staff use v7 Extreme PNG and vector jobs with local reserve, replay and settlement only',async t=>{
  const {api,request,workspace,plusStore,adminPlusStore,wallet,screens,submits,db,reconcile}=await serve(t);
  assert.equal((await request('entitlements')).data.tier,'ultra');
  for(const route of ['catalog','status']){
    const {data}=await api(route);
    assert.equal(data.tier,'ultra');
    assert.equal(data.adminPilot,true);
    assert.equal(data.capabilities.canInspectAdmin,true);
    assert.equal(data.capabilities.canManage,true);
    assert.equal(data.capabilities.canPurchase,false);
    assert.equal(data.capabilities.creemCheckout,false);
    const models=Object.values(data.modelPool).flatMap(pool=>Object.values(pool));
    assert.equal(models.length,32);
    assert.deepEqual(models.filter(m=>m.available).map(m=>m.key).sort(),[...pricing.enabledModels].sort());
    if(route==='catalog'){
      assert.deepEqual(data.tierOrder,SUBSCRIPTION_TIER_ORDER);
      assert.equal(data.plans.ultra.priceUsd,GLOBAL_PLANS.ultra.priceUsd);
      assert.deepEqual(Object.keys(data.presets.ultra),['fast','balanced','extreme']);
    }
  }
  const before=(await api('membership/check',{})).data.membership;
  assert.equal(before.grantSource,'admin_pilot');
  assert.equal(before.available,GLOBAL_PLANS.ultra.credits);
  for(const path of ['png','svg']){
    Object.assign(workspace,fixturePlusWorkspace(path),{runId:'admin-'+path});
    if(path==='svg') Object.assign(workspace.request,{generationPath:'smart-v2',vectorEngine:'llm-svg'});
    const input={mode:'extreme',candidates:3,path,workspace};
    const {data:q}=await api('quote',input);
    assert.equal(q.pricingVersion,pricing.version);
    assert.equal(q.spec.tier,'ultra');
    assert.equal(q.spec.candidates,3);
    assert.equal(q.spec.mode,'extreme');
    const key=workspace.runId, payload={key,quote:q.token,spec:q.spec,workspace};
    const result=await api('jobs',payload);
    assert.equal(result.status,200);
    assert.equal((await adminPlusStore.summary(user)).held,q.credits);
    assert.equal((await api('jobs',payload)).data.jobId,result.data.jobId);
    assert.equal(submits.at(-1).plusBilling.operationKey,'admin-pilot:live:ultra:'+key);
    assert.deepEqual(Object.keys(submits.at(-1).apiKeys),path==='png'?['zenmux','runware']:['zenmux']);
    assert.equal(await plusStore.operation(user,key),null);
    if(path==='png') await reconcile();
    else await api('jobs/'+key);
    assert.equal((await adminPlusStore.operation(user,key)).status,'settled');
  }
  const after=(await api('account')).data.membership;
  assert.equal(after.held,0);
  assert.ok(after.spent>0);
  assert.equal(after.available+after.spent,before.available);
  assert.equal(submits.length,2);
  assert.deepEqual(screens,[[user,'admin-png'],[user,'admin-svg']]);
  assert.equal((await request('creem/checkout',{plan:'ultra'})).status,403);
  assert.equal((await request('creem/balance')).status,403);
  for (const collection of ['plusAccounts','plusCycles','plusOperations','plusLedger','plusRequestLimits'])
    assert.equal(await db.collection(collection).countDocuments({namespace:'creem:live:v1'}),0);
  assert.deepEqual(wallet,[]);
});

test('Global staff still require moderation on dispatch and resume, with the same local reservation',async t=>{
  let approved=false;
  const {api,workspace,adminPlusStore,submits,wallet}=await serve(t,{screen:()=>approved?allow:null});
  const {data:q}=await api('quote',{path:'svg',mode:'extreme',workspace});
  const key=workspace.runId,payload={key,spec:q.spec,quote:q.token,workspace};
  assert.equal((await api('jobs',payload)).data.code,'PROMPT_MODERATION_UNAVAILABLE');
  assert.equal(await adminPlusStore.operation(user,key),null);
  assert.equal(submits.length,0);
  approved=true;
  assert.equal((await api('jobs',payload)).status,200);
  await adminPlusStore.setPaused(user,key);
  approved=false;
  const resume=()=>api('jobs/'+key+'/resume',{});
  assert.equal((await resume()).data.code,'PROMPT_MODERATION_UNAVAILABLE');
  assert.equal((await adminPlusStore.summary(user)).held,q.credits);
  approved=true;
  assert.equal((await resume()).data.operation.status,'settled');
  assert.equal((await adminPlusStore.summary(user)).held,0);
  assert.equal(submits.length,1);
  assert.deepEqual(wallet,[]);
});

test('Global promotion retains existing Creem keys and revocation restores only the real customer tier',async t=>{
  const {api,request,adminUserIds,workspace,customer,wallet,submits,adminPlusStore}=await serve(t);
  const input={mode:'extreme',path:'svg',candidates:3,workspace};
  const forged=await api('quote',{...input,isAdmin:true,tier:'ultra'},'customer');
  assert.equal(forged.status,403);
  assert.equal((await api('catalog',undefined,'customer')).data.capabilities.canInspectAdmin,false);
  assert.equal((await request('creem/checkout',{plan:'pro'},'customer')).status,200);
  assert.equal((await request('creem/portal',{},'customer')).status,200);
  adminUserIds.delete(user);
  assert.equal((await request('entitlements')).data.tier,'free');
  Object.assign(customer,{planId:'pro',status:'active',available:5500,cycleId:'paid',expiresAt:Math.floor(Date.now()/1000)+86400});
  const {data:q}=await api('quote',{path:'svg',mode:'fast',workspace});
  const key=workspace.runId,payload={key,spec:q.spec,quote:q.token,workspace};
  assert.equal((await api('jobs',payload)).status,200);
  assert.equal(submits[0].plusBilling.operationKey,'creem:live:v1:'+key);
  assert.equal(wallet.filter(([action])=>action==='debit').length,1);
  adminUserIds.add(user);
  wallet.length=0;
  assert.equal((await api('membership/check',{})).data.membership.planId,'ultra');
  assert.equal((await api('jobs',payload)).data.jobId,'job-1');
  assert.equal((await api('jobs/'+key)).data.operation.status,'settled');
  assert.equal(await adminPlusStore.operation(user,key),null);
  assert.equal(submits.length,1);
  assert.deepEqual(wallet,[]);
  adminUserIds.delete(user);
  assert.equal((await request('entitlements')).data.tier,'pro');
  assert.equal((await api('catalog')).data.capabilities.canPurchase,true);
  assert.equal((await api('account')).data.membership.cycleId,'paid');
  Object.assign(customer,{planId:'free',status:'inactive',available:0});
  assert.equal((await request('entitlements')).data.tier,'free');
  assert.equal((await api('quote',input)).status,403);
});
