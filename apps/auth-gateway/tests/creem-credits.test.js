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
    assert.equal(body.success_url,'https://tuyanlab.com/');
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
