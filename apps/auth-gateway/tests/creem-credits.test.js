import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import express from 'express';
import {memoryDb} from '../../../test-support/memory-db.mjs';
import {fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs';
import {creemCreditsConfig} from '../src/creem-credits.js';
import {createCreemModerator} from '../src/creem-moderation.js';
import {createPlusRouter} from '../src/plus-router.js';
import {createCreemRouter} from '../src/creem-router.js';
import {loadPlusConfig} from '../src/plus-config.js';
import {createPlusStore} from '../src/plus-store.js';
import {createPlusService} from '../src/plus-service.js';
import {plusStoreNamespace} from '../src/plus-admin-pilot.js';

const user='owner', plans=['plus','pro','max','ultra'];
const settings={SITE_EDITION:'global',CREEM_MODERATION_ENABLED:'true',CREEM_CUSTOMER_CREDITS_ENABLED:'true',
  CREEM_API_BASE_URL:'https://mock.invalid',CREEM_API_KEY:'fixture',CREEM_WEBHOOK_SECRET:'fixture-secret',
  PLUS_ENABLED:'true',PLUS_ADMIN_ONLY:'false',PLUS_PAYMENT_ENVIRONMENT:'live',PLUS_LIVE_COMMERCE_READY:'true',
  PLUS_NEW_PURCHASES_ENABLED:'true',...Object.fromEntries(plans.map(name=>['CREEM_PRODUCT_'+name.toUpperCase()+'_ID','prod_fixture_'+name]))};
const pricing=JSON.parse(readFileSync(new URL('../billing/plus-20261225-v6.json',import.meta.url)));
const wallet='/customer-credits/accounts/cca_fixture';
const profile={_id:user,email:['fixture','example.invalid'].join('@'),name:'Example'};
const signed=body=>createHmac('sha256',settings.CREEM_WEBHOOK_SECRET).update(body).digest('hex');

function setup(overrides={},env=settings) {
  const db=memoryDb({user:[profile]});
  const calls=[];
  const fetchMock=async(url,init)=>{
    const path=url.slice('https://mock.invalid/v1'.length);
    const body=init.body&&JSON.parse(init.body);
    calls.push({path,body});
    assert.equal(url,'https://mock.invalid/v1'+path);
    assert.equal(init.headers['x-api-key'],'fixture');
    assert.equal(init.redirect,'error');
    assert.equal(init.method,path.endsWith('/balance')?'GET':'POST');
    if(overrides[path])return overrides[path](body);
    if(path==='/customers')return Response.json({id:'cust_fixture',external_id:user});
    if(path==='/customer-credits/accounts')return Response.json({id:'cca_fixture',status:'active',...body});
    if(path===wallet+'/balance')return Response.json({balance:'2000'});
    if(path==='/checkouts')return Response.json({checkout_url:'https://www.creem.io/payment/fixture'});
    if(path==='/moderation/prompt')return Response.json({object:'moderation_result',id:'mod_fixture',decision:'allow',...body});
    if(path===wallet+'/debit')return Response.json({id:'cct_debit',...body});
    if(path===wallet+'/reverse')return Response.json({id:'cct_reversal',reversal_of:body.transaction_id});
    throw Error('Unexpected path');
  };
  const creem=creemCreditsConfig(env,fetchMock);
  const creditsService=creem.connect(db);
  const config={siteEdition:'global',enabled:true,environment:'live',executionMode:'managed',newTasksEnabled:true,
    modelExecutionEnabled:true,pricing,creem,moderatePrompt:createCreemModerator(env,fetchMock),
    providerApiKeys:{bailian:'fixture',ark:'fixture',zenmux:'fixture',runware:'fixture'}};
  const store=createPlusStore({db,namespace:plusStoreNamespace(config),siteEdition:'global',assertActive:async()=>{}});
  const executor={
    async preflight(){},
    async submit(){calls.push({path:'model'});return {id:'job'};},
    async optimize(){calls.push({path:'model'});return {id:'step',status:'failed',billing:'confirmed_usage',actualCredits:1};},
    async get(){return {status:'failed',billing:'confirmed_usage',actualCredits:1};},
  };
  const service=createPlusService({config,store,creditsService,executor,secret:'fixture'});
  async function prepare(){
    const workspace=fixturePlusWorkspace('png','edit');
    const quote=await service.quote(user,{path:'png',kind:'edit',workspace});
    return {credits:quote.credits,key:workspace.runId,quote:quote.token,spec:quote.spec,workspace};
  }
  return {db,calls,creditsService,store,service,prepare,config,executor};
}

test('credits require Global and moderation, and public purchases require all gates and distinct products',async()=>{
  for(const SITE_EDITION of ['cn',undefined])assert.throws(()=>loadPlusConfig({SITE_EDITION,CREEM_CUSTOMER_CREDITS_ENABLED:'true'}),/GLOBAL_ONLY/);
  assert.throws(()=>loadPlusConfig({...settings,CREEM_MODERATION_ENABLED:'false'}),/MODERATION_REQUIRED/);
  assert.throws(()=>loadPlusConfig({...settings,CREEM_PRODUCT_MAX_ID:''}),/PRODUCTS_NOT_READY/);
  for(const gate of [{PLUS_ENABLED:'false'},{PLUS_ADMIN_ONLY:'true'},{PLUS_LIVE_COMMERCE_READY:'false'},
    {PLUS_NEW_PURCHASES_ENABLED:'false'},{PLUS_PAYMENT_ENVIRONMENT:'sandbox'}]){
    const {creditsService,calls}=setup({},{...settings,...gate});
    await assert.rejects(creditsService.checkout(user,'plus'),{status:403});
    assert.equal(calls.length,0);
  }
});

test('concurrent first use persists one customer and one generation wallet, and all four checkouts bind the owner',async()=>{
  const {db,creditsService,calls}=setup();
  const results=await Promise.all(plans.map(plan=>creditsService.checkout(user,plan)));
  assert.equal(results[0].checkout_url,'https://www.creem.io/payment/fixture');
  const account=await db.collection('creemAccounts').findOne({userId:user});
  assert.equal(account.creemCustomerId,'cust_fixture');
  assert.equal(account.creemWalletId,'cca_fixture');
  assert.equal(account.balance,undefined);
  assert.deepEqual(calls.shift(),{path:'/customers',body:{email:profile.email,name:profile.name,external_id:user}});
  assert.deepEqual(calls.shift(),{path:'/customer-credits/accounts',body:{customer_id:'cust_fixture',name:'generation',unit_label:'credits'}});
  assert.deepEqual(calls.map(row=>row.body.product_id).sort(),plans.map(name=>'prod_fixture_'+name).sort());
  for(const {body} of calls){
    assert.deepEqual(body.customer,{id:'cust_fixture'});
    assert.equal(body.success_url,'https://tuyanlab.com/?view=plus&billing=success');
    assert.deepEqual(body.metadata,{referenceId:user});
  }
  await assert.rejects(creditsService.checkout(user,'constructor'),{status:400});
});

test('balance, moderation, one idempotent debit, then model and exact reversal on terminal failure',async()=>{
  const {db,calls,store,service,prepare}=setup();
  const request=await prepare();
  await service.submit(user,request);
  await service.submit(user,request);
  assert.deepEqual(calls.map(c=>c.path),['/customers','/customer-credits/accounts',wallet+'/balance',wallet+'/balance',
    '/moderation/prompt',wallet+'/debit','model']);
  const debit=calls.at(-2).body;
  assert.equal(debit.moderation_id,'mod_fixture');
  assert.equal(debit.amount,String(request.credits));
  assert.match(debit.reference,/^gen:[a-f0-9]{64}$/);
  assert.equal(debit.idempotency_key,'debit_'+debit.reference.slice(4));
  assert.equal((await store.execution(user,request.key)).moderationId,'mod_fixture');
  assert.equal((await service.poll(user,request.key)).operation.status,'released');
  await service.poll(user,request.key);
  assert.deepEqual(calls.filter(row=>row.path.endsWith('/reverse')),[{path:wallet+'/reverse',body:{transaction_id:'cct_debit'}}]);
  assert.equal((await db.collection('creemSpends').findOne({key:request.key})).state,'reversed');
  assert.equal(await db.collection('plusCycles').countDocuments(),0);
});

test('successful model settlement records the quoted wallet cost without another credit movement',async()=>{
  const {calls,service,prepare,executor}=setup();
  executor.get=async()=>({status:'completed',billing:'confirmed_usage',actualCredits:1});
  const request=await prepare();
  await service.submit(user,request);
  const {operation}=await service.poll(user,request.key);
  assert.equal(operation.settlement.actualCredits,request.credits);
  assert.equal(calls.at(-1).path,'model');
});

test('definite non-dispatch reverses the debit, but uncertain submission remains pending',async()=>{
  for(const confirmedNotSent of [true,false]){
    const {calls,store,service,prepare,executor}=setup();
    executor.submit=async()=>{throw Object.assign(Error('submission'),{confirmedNotSent});};
    const request=await prepare();
    await assert.rejects(service.submit(user,request));
    assert.equal((await store.operation(user,request.key)).status,confirmedNotSent?'released':'unknown');
    assert.equal(calls.at(-1).path,wallet+(confirmedNotSent?'/reverse':'/debit'));
  }
});

test('unconfirmed reversals stay pending until a poll proves the exact transaction was reversed',async()=>{
  let outage=true;
  const {db,service,prepare}=setup({[wallet+'/reverse']:()=>outage?new Response('',{status:500}):
    Response.json({id:'cct_reversal',reversal_of:'cct_debit'})});
  const request=await prepare();
  await service.submit(user,request);
  await assert.rejects(service.poll(user,request.key),/CREEM_REVERSAL_PENDING/);
  assert.equal((await db.collection('creemSpends').findOne({key:request.key})).state,'reverse_pending');
  outage=false;
  assert.equal((await service.poll(user,request.key)).operation.status,'released');
});

test('insufficient credits or uncertain debit never invokes the model',async()=>{
  for(const insufficient of [true,false]){
    const {db,calls,service,prepare}=setup({[wallet+'/debit']:()=>insufficient?
      Response.json({error:{code:'insufficient_balance'}},{status:422}):new Response('',{status:500})});
    const request=await prepare();
    await assert.rejects(service.submit(user,request),{status:insufficient?409:503});
    assert.equal(calls.at(-1).path,wallet+'/debit');
    assert.equal((await db.collection('creemSpends').findOne({key:request.key})).state,insufficient?'rejected':'debit_unknown');
  }
});

test('material-only optimization and SVG edits both screen and reverse failed single-step execution',async()=>{
  const {service,calls}=setup();
  await assert.rejects(service.optimize(user,{key:'opt',target:'methodContent',inputs:{methodContent:'',caption:'',negativePrompt:''},materialFiles:[{id:'file'}]}),/PLUS_OPTIMIZE_FAILED/);
  await assert.rejects(service.patch(user,{key:'patch',instruction:'Rotate',targetIds:['a'],svg:'<svg/>'}),/PLUS_PATCH_FAILED/);
  const screens=calls.filter(c=>c.path==='/moderation/prompt');
  assert.match(screens[0].body.prompt,/supplied materials/);
  assert.equal(screens[1].body.prompt,'Rotate');
  assert.equal(calls.filter(c=>c.path.endsWith('/reverse')).length,2);
});

test('signed raw credit notifications deduplicate by wallet movement and never mint credits',async t=>{
  const {db,creditsService,calls}=setup();
  await creditsService.membership(user);
  const app=express();
  app.use(createCreemRouter({auth:{creemCredits:creditsService},config:{},isMaintenance:()=>false}));
  app.use((error,_req,res,_next)=>res.sendStatus(error.status||500));
  const server=app.listen(0,'localhost');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=async (data,sig=signed(data))=>fetch('http://localhost:'+server.address().port+'/webhook',{
    method:'POST',headers:{'content-type':'application/json','creem-signature':sig},body:data});
  const body=JSON.stringify({eventType:'credits.granted',id:'evt_fixture',object:{
    id:'cct_grant',bucket_name:'generation',customer_id:'cust_fixture',account_id:'cca_fixture'}});
  assert.equal((await post(body+' ',signed(body))).status,400);
  assert.equal((await post(body,'')).status,400);
  for(const data of [body,body,body.replace('evt_fixture','evt_duplicate'),body.replace('credits.granted','checkout.completed'),
    body.replace('credits.granted','subscription.paid')])assert.equal((await post(data)).status,204);
  assert.equal(await db.collection('creemEvents').countDocuments(),1);
  const grant = JSON.parse(body);
  const notify = (fields, id='evt_more') => post(JSON.stringify({...grant,id,object:{...grant.object,...fields}}));
  for (const bucket_name of [null,undefined]) {
    const id = bucket_name === null ? 'cct_null' : 'cct_missing';
    assert.equal((await notify({bucket_name,id})).status,204);
    assert.equal((await notify({bucket_name,id},'evt_repeat')).status,204);
  }
  assert.equal((await notify({bucket_name:'other',id:'cct_ignore'})).status,204);
  for (const field of ['id','customer_id','account_id'])
    assert.equal((await notify({bucket_name:null,[field]:'untrusted'})).status,400);
  assert.equal((await notify({bucket_name:null},'wrong')).status,400);
  for (const ids of [{account_id:'cca_other'},{customer_id:'cust_other'}])
    assert.equal((await notify({bucket_name:null,...ids})).status,503);
  assert.equal(await db.collection('creemEvents').countDocuments(),3);
  assert.equal(calls.length,3);
  assert.equal(await db.collection('plusLedger').countDocuments(),0);
  const disabled=setup({},{...settings,CREEM_WEBHOOK_SECRET:''});
  await assert.rejects(disabled.creditsService.webhook(Buffer.from(body),signed(body)),{status:404});
});

test('upload-only edit signs and screens the same explicit fallback, with no debit when flagged',async()=>{
  const {calls,service,store}=setup({'/moderation/prompt':body=>Response.json({...body,id:'mod_flag',object:'moderation_result',decision:'flag'})});
  const workspace=fixturePlusWorkspace('png','edit');
  workspace.request.editInstruction=' ';
  const quote=await service.quote(user,{path:'png',kind:'edit',workspace});
  await assert.rejects(service.submit(user,{workspace,key:workspace.runId,spec:quote.spec,quote:quote.token}),{status:400});
  assert.equal(calls.at(-1).path,'/moderation/prompt');
  assert.match(calls.at(-1).body.prompt,/Edit or upscale the uploaded/);
  assert.equal(await store.operation(user,workspace.runId),null);
});

test('confirmed non-admission can retry its exact reversal without a job ID or model retry',async()=>{
  let reversals=0;
  const {service,executor,prepare}=setup({[wallet+'/reverse']:()=>++reversals===1?new Response('',{status:500}):
    Response.json({id:'cct_reversal',reversal_of:'cct_debit'})});
  executor.submit=async()=>{throw Object.assign(Error('admission'),{confirmedNotSent:true});};
  const request=await prepare();
  await assert.rejects(service.submit(user,request),/CREEM_REVERSAL_PENDING/);
  assert.equal((await service.poll(user,request.key)).operation.status,'released');
  assert.equal(reversals,2);
});

async function serve(t, fixture) {
  const {creditsService,config,service,store} = fixture;
  const guards = {maintenance:false, deleting:false};
  const auth = {creemCredits:creditsService, plusStore:store, deletionStore:{get:async()=>guards.deleting},
    optionalSession:async req=>req.get('x-session') ? {user:{id:user}} : null};
  const isMaintenance = () => guards.maintenance;
  const app = express();
  app.use('/api/creem',createCreemRouter({auth,config:{plus:config},isMaintenance}));
  app.use('/api/plus',createPlusRouter({auth,config,service,isMaintenance}));
  app.use((error,_req,res,_next)=>res.sendStatus(error.status||500));
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const request = (path, body, headers={})=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
    method:body?'POST':'GET',body:body && JSON.stringify(body),
    headers:{'content-type':'application/json','x-session':'signed-in','x-workspace-account':user,...headers}});
  return {request,guards};
}

test('portal uses only the session customer, including when sales are paused, with every workspace guard',async t=>{
  const link = 'https://creem.io/portal/fixture';
  const fixture = setup({'/customers/billing':()=>Response.json({customer_portal_link:link})},
    {...settings,PLUS_NEW_PURCHASES_ENABLED:'false'});
  const {request,guards} = await serve(t,fixture);
  const open = headers=>request('creem/portal',{customer_id:'cust_other'},headers);
  assert.equal((await open({'x-session':''})).status,401);
  for (const owner of ['', 'other']) assert.equal((await open({'x-workspace-account':owner})).status,409);
  guards.maintenance=true;
  assert.equal((await open()).status,503);
  guards.maintenance=false;
  guards.deleting=true;
  assert.equal((await open()).status,409);
  guards.deleting=false;
  const missing=await open();
  assert.equal(missing.status,404);
  assert.deepEqual(await missing.json(),{code:'CREEM_CUSTOMER_NOT_FOUND'});
  assert.equal(fixture.calls.length,0);
  await fixture.creditsService.membership(user);
  fixture.config.adminOnly=true;
  assert.equal((await request('creem/checkout',{plan:'plus'})).status,403);
  const result = await open();
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.deepEqual(await result.json(),{portal_url:link});
  assert.deepEqual(fixture.calls.at(-1),{path:'/customers/billing',body:{customer_id:'cust_fixture'}});
  fixture.config.enabled=false;
  assert.equal((await open()).status,403);
});

test('neither checkout nor portal sends an unsafe provider redirect to the browser',async t=>{
  const unsafe = 'https://creem.io.attacker.invalid/';
  const fixture = setup({'/customers/billing':()=>Response.json({customer_portal_link:unsafe}),
    '/checkouts':()=>Response.json({checkout_url:'https://other@creem.io/path'})});
  const {request} = await serve(t,fixture);
  await assert.rejects(fixture.creditsService.checkout(user,'max'),{code:'CREEM_RESPONSE_INVALID'});
  const response = await request('creem/portal',{});
  assert.equal(response.status,503);
  assert.ok(!(await response.text()).includes(unsafe));
});

function deliver(credits, type, end, tier='pro', id='sub_test') {
  const body=Buffer.from(JSON.stringify({id:'evt_lifecycle',eventType:'subscription.'+type,object:{
    id,customer:{id:'cust_fixture'},product:{id:'prod_fixture_'+tier},current_period_end_date:new Date(end*1000).toISOString()}}));
  return credits.webhook(body,signed(body));
}

test('Global API serves USD offers, no domestic checkout, read-only Free browsing and live paid balance',async t=>{
  const fixture = setup();
  const {db,config,calls,creditsService} = fixture;
  config.newPurchasesEnabled=true;
  config.pricing=JSON.parse(readFileSync(new URL('../billing/plus-20261231-v7.json',import.meta.url)));
  const {request} = await serve(t,fixture);
  const catalog = await (await request('plus/catalog')).json();
  assert.equal(catalog.pricingVersion,'plus-20261231-v7');
  assert.deepEqual(Object.values(catalog.modelPool).map(pool=>Object.keys(pool).length),[17,15]);
  assert.equal(catalog.modelPool.image['bailian:qwen-image-3.5'].minTier,'plus');
  assert.equal(catalog.modelPool.image['bailian:qwen-image-3.0-pro'],undefined);
  assert.equal(catalog.recommendedTier,'pro');
  assert.deepEqual(catalog.tierOrder,['free',...plans]);
  assert.deepEqual(catalog.tierOrder.map(id=>{
    const p=catalog.plans[id];
    return [p.priceUsd,p.credits,p.maxConcurrent,p.autoRenew];
  }),[[0,0,0,false],[12,2000,1,true],[29,5500,2,true],[69,14000,3,true],[149,32000,5,true]]);
  assert.equal(catalog.product.currency,'USD');
  assert.doesNotMatch(JSON.stringify(catalog),/priceFen|CNY|alipay|wechat|enabledProviders|jsapi/i);
  assert.deepEqual(catalog.capabilities,{canView:true,canManage:true,canInspectAdmin:false,canPurchase:true,canExecute:true,
    creemCheckout:true,creemPortal:true,currency:'USD',billingCycle:'monthly_auto_renew'});
  const account=async()=> (await request('plus/account')).json();
  const free=await account();
  assert.equal(free.membership.hasCreemCustomer,false);
  assert.equal(free.membership.planId,'free');
  assert.equal(free.membership.available,0);
  assert.equal(free.membership.status,'inactive');
  assert.deepEqual(calls,[]);
  assert.equal(await db.collection('creemAccounts').countDocuments(),0);
  assert.equal((await request('creem/checkout',{plan:'pro'})).status,200);
  assert.equal((await account()).tier,'free','wallet balance alone cannot unlock subscription features');
  const end = Math.floor(Date.now()/1000)+3600;
  for (const [idx,tier] of plans.entries()) {
    await deliver(creditsService,'paid',end+idx,tier);
    const result = await account();
    assert.equal(result.tier,tier);
    assert.equal(result.membership.planId,tier);
    assert.equal(result.membership.status,'active');
    assert.equal(result.membership.expiresAt,end+idx);
    assert.equal(result.membership.available,2000);
    assert.equal(result.membership.hasCreemCustomer,true);
    assert.doesNotMatch(JSON.stringify(result),/cust_fixture|cca_fixture/);
  }
  const conflict = await request('creem/checkout',{plan:'pro'});
  assert.equal(conflict.status,409);
  assert.equal((await conflict.json()).code,'CREEM_SUBSCRIPTION_ACTIVE');
  assert.equal(calls.filter(c=>c.path==='/checkouts').length,1);
});

test('signed subscription events preserve access through cancellation and reject stale or premature expiry',async()=>{
  const {creditsService:credits,db,service} = setup();
  await credits.checkout(user,'pro');
  const read = ()=>db.collection('creemAccounts').findOne({userId:user});
  const end = Math.floor(Date.now()/1000);
  await deliver(credits,'paid',end-10);
  await deliver(credits,'expired',end-10);
  assert.equal((await read()).subscriptionStatus,'expired');
  assert.equal((await service.status(user)).membership.status,'expired');
  await deliver(credits,'paid',end+600);
  await deliver(credits,'canceled',end+600,'pro','sub_unrelated');
  assert.equal((await read()).cancelAtPeriodEnd,false);
  await deliver(credits,'canceled',end+600);
  await deliver(credits,'expired',end+600);
  await deliver(credits,'paid',end+600);
  const {membership} = await service.status(user);
  assert.equal(membership.cancelAtPeriodEnd,true);
  assert.equal(membership.expiresAt,end+600);
  assert.equal(membership.status,'active');
  assert.equal(await credits.localTier(user),'pro');
  await deliver(credits,'paid',end+1200,'max');
  await deliver(credits,'canceled',end+600);
  await deliver(credits,'paid',end+600);
  await deliver(credits,'expired',end-10);
  const renewed=await read();
  assert.equal(renewed.cancelAtPeriodEnd,false);
  assert.equal(renewed.subscriptionStatus,'active');
  assert.equal(renewed.expiresAt,end+1200);
  assert.equal(renewed.planId,'max');
  assert.equal(await db.collection('plusLedger').countDocuments(),0);
});

test('failed balance reads preserve billing management without inventing credits or authorizing a generation',async()=>{
  const {creditsService,service} = setup({[wallet+'/balance']:()=>Response.json({balance:'invalid'})});
  await creditsService.checkout(user,'plus');
  const {membership} = await service.status(user);
  assert.equal(membership.available,null);
  assert.equal(membership.hasCreemCustomer,true);
  await assert.rejects(creditsService.membership(user),{code:'CREEM_RESPONSE_INVALID'});
});
