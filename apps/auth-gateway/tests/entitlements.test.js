import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { fixturePlusPricing } from '../../../test-support/plus-fixture.mjs';
import { ENTITLEMENT_TIERS, TIER_ENTITLEMENT_ERROR_CODE } from '../../../packages/api/src/entitlements.mjs';
import { defaultJournalSelection } from '../../../packages/api/src/journal-rules.js';
import { plusSimulationQuote, plusTaskSpec } from '../../../packages/api/src/plus.mjs';
import { newTask, newWorkspace } from '../../../packages/api/src/workspace-defaults.mjs';
import { historyJob } from '../../../packages/api/src/workspace-history.mjs';
import { createApp } from '../src/app.js';
import { creemCreditsConfig } from '../src/creem-credits.js';
import { createEntitlementResolver } from '../src/entitlements.js';
import { createPlusCoreExecutor } from '../src/plus-executor.js';
import { createPlusService } from '../src/plus-service.js';
import { createPlusStore } from '../src/plus-store.js';
import { createWorkspaceStore } from '../src/workspace-sync.js';

const origin = 'https://example.invalid';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const nowSeconds = () => Math.floor(Date.now() / 1000);
const grant = planId => ({access:'granted', planId, startsAt:nowSeconds()-60, expiresAt:nowSeconds()+86400, paidFen:100});
const job = {action:'createJob', provider:'bailian', numCandidates:1, maxCriticRounds:1, imageSize:'2K',
  journalSelection:defaultJournalSelection('preprint-arxiv')};
const figure = (format, dpi = 300) => ({action:'exportFigure', format, dpi, source:{kind:'svg',svg:'<svg/>'}});
const compose = {action:'composeFigurePanels', layout:'1x2', panels:[{svg:'<svg/>'},{svg:'<svg/>'}]};
const profile = count => ({version:1, lockMode:'strict', palettes:{categorical:'okabe_ito'},
  entityBindings:Array.from({length:count}, (_,i) => ({id:'id'+i,label:'Item '+i,role:'categorical',color:'#223344'}))});

async function gateway(t, {siteEdition='cn', db=memoryDb(), plus={}, creemCredits, now=Date.now} = {}) {
  const calls = [];
  const plusStore = createPlusStore({db, siteEdition, now, assertActive:async () => {}});
  const adminUserIds = new Set(['admin']);
  const adminPlusStore = createPlusStore({db, siteEdition, now, namespace:'admin-pilot:sandbox:ultra',assertActive:async()=>{}});
  const resolveUserTier = createEntitlementResolver({plusStore, creemCredits, now, siteEdition, adminUserIds});
  const workspaceStore = createWorkspaceStore({db, siteEdition, resolveTier:resolveUserTier});
  const auth = {plusStore, adminPlusStore, workspaceStore, creemCredits, resolveUserTier,
    webHandler:async () => Response.json({}),
    optionalSession:async req => req.get('x-test-user') ? {user:{id:req.get('x-test-user')}} : null};
  const config = {
    siteEdition, trustProxy:1, frontendOrigins:[origin], adminUserIds,
    authSecret:'test-signing-key', backend:{mode:'node'}, requireLogin:false,
    guestCookie:{name:'fixture',secret:'local-only-guest-cookie-secret-for-test',ttlSeconds:3600,secure:false},
    plus:{siteEdition, enabled:true, newTasksEnabled:true, executionMode:'simulation',
      ...(siteEdition === 'cn' && {enabledProviders:['alipay']}),
      moderatePrompt:async () => { calls.push('moderate'); return {moderationDecision:'allow',moderationId:'mock'}; },
      ...plus},
  };
  const backend = {call:async body => { calls.push(body.action); return {status:200,data:{code:0}}; }};
  const server = createApp({auth,config,backend,isMaintenance:()=>false,logger:{}}).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function request(path, {user='owner', account=user, body, method=body?'POST':'GET'} = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, body:body && JSON.stringify(body),
      headers:{origin,'content-type':'application/json','x-test-user':user,'x-workspace-account':account,
        ...(['composeFigurePanels','preflightFigure','exportFigure'].includes(body?.action) && {'x-tuyan-figure-export':'1'})},
    });
    return {status:response.status, data:await response.json(), cache:response.headers.get('cache-control')};
  }
  const post = (body,user) => request('/paperbanana-api',{body,user});
  const save = (revision,state,extra) => request('/api/workspace',{method:'PUT',body:{revision,state,...extra}});
  return {request,post,save,calls,plusStore,adminPlusStore,workspaceStore,resolveUserTier,config,db};
}

function denied({status,data}, feature, currentTier, requiredTier, code=403) {
  assert.equal(status,403);
  assert.deepEqual(data,{code,businessCode:TIER_ENTITLEMENT_ERROR_CODE,error:data.error,
    feature,currentTier,requiredTier,requestState:'not_sent'});
  assert.match(data.error,requiredTier === 'plus' ? /Plus/ : /Pro/);
}

test('Global gates reject spoofed roles while allowlisted admins retain Ultra even with Plus disabled', async t => {
  const {request,post,calls} = await gateway(t,{siteEdition:'global',plus:{enabled:false}});
  const guest = await request('/api/entitlements',{user:''});
  assert.equal(guest.cache,'no-store');
  assert.deepEqual(guest.data,{code:0,contractVersion:1,tier:'free',recommendedTier:'pro',entitlements:ENTITLEMENT_TIERS.free});
  assert.equal((await request('/api/entitlements',{account:'stale'})).status,409);
  assert.equal((await post(job,'')).status,200);
  assert.deepEqual(calls.splice(0),['moderate','createJob']);
  for (const [body,feature,required] of [
    [{...job,numCandidates:2,workspaceExecution:{}},'candidate_count','plus'],
    [{...job,maxCriticRounds:2},'review_rounds','plus'],
    [{...job,imageSize:'4K'},'image_size_4k','pro'],
    [{...job,action:'refineImage',imageSize:'4K'},'image_size_4k','pro'],
    [{...job,journalSelection:{journalId:'nature'}},'journal_preset','pro'],
    [{...job,projectVisualProfile:profile(1)},'project_entity_lock','pro'],
  ]) {
    const result = await post({...body,isAdmin:true,tier:'ultra'},'');
    denied(result,feature,'free',required);
    assert.match(result.data.error,/^This feature requires/);
  }
  for (const user of ['owner','other']) {
    denied(await post(figure('pdf'),user),'export_format','free','plus');
    denied(await post(figure('pptx'),user),'export_format','free','pro');
    denied(await post(figure('svg',600),user),'export_dpi_600','free','pro');
    denied(await post(compose,user),'panel_composer','free','plus');
    denied(await post({action:'preflightFigure',journalId:'nature'},user),'journal_preset','free','pro');
  }
  assert.deepEqual(calls,[]);
  assert.equal((await request('/api/entitlements',{user:'admin'})).data.tier,'ultra');
  assert.equal((await post({...job,outputFormat:'svg',numCandidates:3},'admin')).status,200);
  assert.deepEqual(calls,['moderate','createJob']);
  denied(await post({...job,numCandidates:3,userId:'admin',tier:'ultra',isAdmin:true},'owner'),'candidate_count','free','pro');
});

test('invalid counts return 400 on every tier before moderation, without a misleading upgrade', async t => {
  const {post,plusStore,calls} = await gateway(t,{siteEdition:'global'});
  await plusStore.reconcile('owner',grant('pro'));
  for (const user of ['','owner']) {
    for (const invalid of [{numCandidates:7},{numCandidates:0},{maxCriticRounds:6},{maxCriticRounds:-1}]) {
      const result = await post({...job,...invalid},user);
      assert.equal(result.status,400);
      assert.equal(result.data.code,400);
      assert.equal(result.data.requestState,'not_sent');
    }
  }
  assert.deepEqual(calls,[]);
});

test('Plus admits two candidates, two reviews, panels and print formats, retains Pro gates',async t => {
  const {plusStore,post,request} = await gateway(t,{siteEdition:'global',plus:{adminOnly:true}});
  await plusStore.reconcile('owner',grant('plus'));
  assert.equal((await request('/api/plus/status')).status,403);
  assert.equal((await request('/api/entitlements')).data.tier,'plus');
  for (const journalId of ['neurips','elsevier-general'])
    assert.equal((await post({...job,numCandidates:2,maxCriticRounds:2,journalSelection:{journalId}})).status,200);
  for (const body of [compose,figure('pdf'),figure('eps'),figure('tiff')]) assert.equal((await post(body)).status,200);
  for (const [body,feature] of [
    [figure('pptx'),'export_format'],[figure('svg',600),'export_dpi_600'],[{...job,imageSize:'4K'},'image_size_4k'],
    [{...job,journalSelection:{journalId:'nature'}},'journal_preset'],[{...job,projectVisualProfile:profile(1)},'project_entity_lock'],
  ]) denied(await post(body),feature,'plus','pro');
});

test('zero-credit CN cycle authorizes BYOK until expiry, never managed spend', async t => {
  let time = Date.now();
  const {request,post,plusStore} = await gateway(t,{now:()=>time});
  const cycle = await plusStore.reconcile('owner',grant('pro'));
  await plusStore.reserve('owner',{key:'spend-all',expectedCycleId:cycle.cycleId,planId:'pro',fingerprint:'a'.repeat(64),
    credits:cycle.available,pricingVersion:'fixture',spec:{}});
  assert.equal((await plusStore.summary('owner')).available,0);
  assert.equal((await request('/api/plus/quote',{body:{path:'svg'}})).data.code,'PLUS_INSUFFICIENT_CREDITS');
  const large = {...job,numCandidates:4,imageSize:'4K',journalSelection:{journalId:'nature'},projectVisualProfile:profile(24)};
  assert.equal((await post(large)).status,200);
  assert.equal((await post(figure('pptx',600))).status,200);
  time = cycle.expiresAt * 1000;
  assert.equal((await request('/api/entitlements')).data.tier,'free');
  denied(await post(large),'candidate_count','free','pro');
});

test('resolver takes the highest local tier, ends refund and pilot entitlements immediately',async () => {
  for (const pilot of [false,true]) {
    const plusStore = createPlusStore({db:memoryDb(),assertActive:async()=>{},namespace:pilot?'admin-pilot:test:pro':'sandbox'});
    await plusStore.reconcile('owner',grant('pro'));
    const resolve = createEntitlementResolver({plusStore});
    assert.equal(await resolve('owner'),'pro');
    const other = tier => createEntitlementResolver({plusStore,creemCredits:{localTier:async()=>tier}})('owner');
    assert.equal(await other('plus'),'pro');
    assert.equal(await other('max'),'max');
    if (pilot) await plusStore.endPilot('owner');
    else {
      const refund = await plusStore.requestRefund('owner');
      assert.equal(await resolve('owner'),'free');
      await plusStore.refundConfirmed('owner',{...refund,evidenceId:'test-refund',actor:'fixture'});
    }
    assert.equal(await resolve('owner'),'free');
  }
});

test('Global zero-credit membership stays active, local reads never provision or query a wallet',async t => {
  const expiresAt = nowSeconds()+3600;
  const row = {_id:digest(['sandbox','owner']),planId:'pro',expiresAt,creemWalletId:'cca_mock'};
  const db = memoryDb({user:[{_id:'owner'}],creemAccounts:[row]});
  const http = [];
  let balance = '0';
  const creem = creemCreditsConfig({SITE_EDITION:'global', CREEM_CUSTOMER_CREDITS_ENABLED:'true',
    CREEM_MODERATION_ENABLED:'true',CREEM_API_BASE_URL:origin,CREEM_API_KEY:'fixture'}, async url => {
    http.push(url);
    assert.equal(url,origin+'/v1/customer-credits/accounts/cca_mock/balance');
    return Response.json({balance});
  });
  const creemCredits = creem.connect(db);
  const {post,request,save} = await gateway(t,{db,siteEdition:'global',creemCredits,plus:{creem}});
  assert.equal(await creemCredits.localTier('unknown'),'free');
  assert.equal(await creemCredits.localTier('owner',expiresAt*1000),'free');
  for (const path of ['/api/entitlements','/api/workspace','/api/plus/catalog','/api/plus/plans'])
    assert.equal((await request(path)).data.tier,'pro');
  assert.equal((await save(0,newWorkspace('first'))).data.tier,'pro');
  assert.equal((await post({...job,numCandidates:6})).status,200);
  assert.deepEqual(http,[]);
  for (const path of ['account','status','summary']) {
    const {data} = await request('/api/plus/'+path);
    assert.equal(data.membership.status,'active');
    assert.equal(data.membership.available,0);
    assert.equal(data.tier,'pro');
    assert.deepEqual(data.entitlements,ENTITLEMENT_TIERS.pro);
  }
  assert.equal(http.length,3);
  await db.collection('creemAccounts').updateOne({_id:row._id},{$unset:{expiresAt:'',planId:''}});
  assert.equal((await creemCredits.membership('owner')).status,'inactive');
  balance='200';
  assert.equal((await creemCredits.membership('owner')).planId,'plus');
  assert.equal(await creemCredits.localTier('owner'),'free');
});

test('workspace downgrade preserves existing content, blocks new IDs and edits to locked settings, permits backfill',async t => {
  let time = Date.now();
  const {request,save,workspaceStore,plusStore} = await gateway(t,{now:()=>time});
  const cycle = await plusStore.reconcile('owner',grant('pro'));
  const state = newWorkspace('t0');
  for (let i=1;i<25;i++) state.tasks.push(newTask('t'+i));
  state.projects = [1,2,3].map(i => ({id:'p'+i,title:'Project '+i,createdAt:1,updatedAt:1}));
  Object.assign(state.projects[0],{visualProfile:profile(4),paletteId:'nature',
    journalSelection:defaultJournalSelection('nature'),figureOrder:['t0','t1']});
  assert.equal((await save(0,state)).data.tier,'pro');
  time = cycle.expiresAt*1000;
  const {data} = await request('/api/workspace');
  assert.equal(data.tier,'free');
  assert.deepEqual(data.entitlements,ENTITLEMENT_TIERS.free);
  assert.deepEqual(data.state,state);
  assert.deepEqual((await request('/api/workspace?revision=1')).data,{revision:1,unchanged:true});
  for (const [change,feature,required] of [
    [s=>s.projects.push({...s.projects[2],id:'new'}),'project_quota','plus'],
    [s=>s.tasks.push(newTask('new')),'task_quota','plus'],
    [s=>s.projects[0].visualProfile=profile(5),'project_entity_lock','pro'],
    [s=>s.projects[1].visualProfile=profile(1),'project_entity_lock','pro'],
  ]) {
    const edited=structuredClone(state);
    change(edited);
    denied(await save(1,edited,{skipQuotaCheck:true,tier:'ultra'}),feature,'free',required,TIER_ENTITLEMENT_ERROR_CODE);
  }
  state.projects[0].title='Updated';
  state.projects[0].figureOrder.reverse();
  state.tasks[0].branches.png.draft.text='Still editable';
  assert.equal((await save(1,state)).status,200);
  state.tasks[24].deleted=true;
  state.projects.pop();
  assert.equal((await save(2,state)).status,200);
  const old = historyJob({id:'legacy',userId:'owner',status:'completed',methodContent:'old input',outputFormat:'svg'},'server','owner');
  assert.equal((await workspaceStore.importHistory('owner',[old])).imported,1);
  const saved = await workspaceStore.get('owner');
  assert.equal(saved.state.tasks.length,26);
  assert.deepEqual(saved.state.projects,state.projects);
  assert.equal(saved.revision,4);
});

// A valid, unexpired quote from before the rollout. Its signature alone must
// neither admit a new Plus extreme run nor invalidate an existing reservation.
function previousQuote(cycle, config) {
  const price = plusSimulationQuote({tier:'plus',mode:'extreme',path:'svg'});
  const spec = plusTaskSpec(price);
  const meta = {planId:'plus',credits:price.credits,pricingVersion:price.pricingVersion,
    cycleId:cycle.cycleId,workspaceHash:digest(null),pricingHash:null};
  const encoded = Buffer.from(JSON.stringify({user:'owner',...price,...meta,expiresAt:Date.now()+60000})).toString('base64url');
  const signature = createHmac('sha256',config.authSecret).update('tuyan-plus-quote-v1\0'+encoded).digest('base64url');
  return {payload:{key:'existing-extreme',spec,quote:encoded+'.'+signature},
    reservation:{spec,expectedCycleId:cycle.cycleId,planId:'plus',credits:price.credits,
      pricingVersion:price.pricingVersion,fingerprint:digest({spec,...meta})}};
}

test('managed gate precedes moderation and reservation, existing Plus extreme submissions are replayable',async t => {
  const {request,plusStore,calls,config} = await gateway(t);
  const cycle = await plusStore.reconcile('owner',grant('plus'));
  const api = (path,body) => request('/api/plus/'+path,{body});
  for (const path of ['plans','catalog']) {
    const {data} = await api(path);
    assert.equal(data.tier,'plus');
    assert.equal(data.recommendedTier,'pro');
    assert.equal(data.entitlementContractVersion,1);
    assert.deepEqual(data.entitlements,ENTITLEMENT_TIERS);
  }
  for (const path of ['status','account','summary']) assert.deepEqual((await api(path)).data.entitlements,ENTITLEMENT_TIERS.plus);
  for (const mode of ['fast','balanced']) {
    const {data} = await api('quote',{mode,path:'svg'});
    const key = 'task-'+mode;
    assert.equal((await api('jobs',{key,quote:data.token,spec:data.spec})).status,200);
    assert.equal((await api('jobs/'+key)).data.operation.status,'settled');
  }
  assert.deepEqual(calls.splice(0),['moderate','moderate']);
  const {payload,reservation} = previousQuote(cycle,config);
  const extreme = {mode:'extreme',key:'new-extreme'};
  for (const [path,body] of [
    ['quote',extreme], ['jobs',payload],
    ['optimize',{...extreme,target:'methodContent',inputs:{methodContent:'test',caption:'',negativePrompt:''}}],
    ['patch',{...extreme,targetIds:['title'],instruction:'move',svg:'<svg/>'}],
  ]) {
    const result = await api(path,body);
    denied(result,'managed_mode_extreme','plus','pro',TIER_ENTITLEMENT_ERROR_CODE);
    assert.match(result.data.error,/此功能需开通 Pro/);
  }
  for (const [body,feature] of [
    [{candidates:3},'candidate_count'], [{reviews:3},'review_rounds'],
    [{imageSize:'4K',imageModel:'bailian:wan2.7-image-pro'},'image_size_4k'],
    [{workspace:{taskId:'task',runId:'run',request:{action:'createJob',outputFormat:'png',requirements:'test',
      journalSelection:defaultJournalSelection('nature')}}},'journal_preset'],
  ]) denied(await api('quote',body),feature,'plus','pro',TIER_ENTITLEMENT_ERROR_CODE);
  assert.equal((await plusStore.summary('owner')).held,0);
  assert.deepEqual(await plusStore.pending('owner'),[]);
  await plusStore.reserve('owner',{key:payload.key,...reservation});
  await plusStore.claimDispatch('owner',payload.key);
  await plusStore.acceptJob('owner',payload.key,'original');
  assert.equal((await api('jobs',payload)).data.jobId,'original');
  assert.equal((await api('jobs/'+payload.key)).data.operation.status,'settled');
  assert.deepEqual(calls,[]);
});

test('historical extreme operation recovers and meters its stored tariff after expiry',async () => {
  let time = Date.now();
  const now = () => time;
  const store = createPlusStore({db:memoryDb(),now,assertActive:async()=>{}});
  const cycle = await store.reconcile('owner',grant('plus'));
  const key = 'historic', spec = plusTaskSpec({path:'svg',mode:'extreme'});
  const pricing = fixturePlusPricing;
  await store.reserve('owner',{key,spec,expectedCycleId:cycle.cycleId,credits:400,pricing,
    fingerprint:'a'.repeat(64),pricingVersion:pricing.version});
  await store.claimDispatch('owner',key);
  await store.acceptJob('owner',key,'original');
  time=cycle.expiresAt*1000;
  const calls=[];
  const backend={call:async ({action,jobId})=>{
    calls.push(action);
    if(action==='resumePlusJob')return {status:200,data:{code:0,jobId}};
    return {status:200,data:{job:{id:jobId,userId:'owner',status:'succeeded',
      plusUsage:{contractVersion:3,complete:true,operationKey:key,pricingVersion:pricing.version,
        calls:[{provider:'bailian',model:'qwen4-max',workflowStepId:'original-step',requestId:'original-receipt',
          usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:200}}]}}}};
  }};
  const config={siteEdition:'cn',executionMode:'managed',newTasksEnabled:true};
  const executor=createPlusCoreExecutor({backend,config});
  const service=createPlusService({config,store,executor,now});
  const {operation,job}=await service.recover('owner',key);
  assert.equal(job.billing,'confirmed_usage');
  assert.equal(operation.status,'settled');
  assert.equal(operation.settlement.actualCredits,1);
  assert.equal((await service.poll('owner',key)).operation.settlement.actualCredits,1);
  assert.deepEqual(calls,['resumePlusJob','getJob','getJob']);
});

test('CN server admins alone get Ultra workspace and managed execution outside direct checkout',async t => {
  const {request,post,plusStore,adminPlusStore,config} = await gateway(t,{plus:{environment:'sandbox',newPurchasesEnabled:true}});
  const user='admin';
  const api=(path,body)=>request('/api/plus/'+path,{user,body});
  assert.equal((await request('/api/entitlements',{user})).data.entitlements.bilingualCaptionCheck,true);
  assert.equal((await post({...job,outputFormat:'svg',numCandidates:3},user)).status,200);
  denied(await post({...job,numCandidates:3,isAdmin:true,userId:user,tier:'ultra'},'owner'),'candidate_count','free','pro');
  const catalog=(await api('catalog')).data;
  assert.equal(catalog.tier,'ultra');
  assert.equal(catalog.capabilities.canPurchase,false);
  assert.equal(catalog.adminPilot,true);
  assert.equal((await api('account')).data.tier,'ultra');
  const before=(await api('membership/check',{})).data.membership;
  assert.equal(before.grantSource,'admin_pilot');
  const input={mode:'extreme',path:'svg',candidates:3};
  const {data:quote}=await api('quote',input);
  assert.equal(quote.spec.tier,'ultra');
  const key='admin-vector';
  const payload={key,quote:quote.token,spec:quote.spec};
  assert.equal((await api('jobs',payload)).status,200);
  assert.equal((await api('jobs/'+key)).data.operation.status,'settled');
  assert.equal((await api('jobs',payload)).status,200);
  const after=(await api('account')).data.membership;
  assert.equal(after.cycleId,before.cycleId);
  assert.ok(after.spent>0);
  assert.equal(after.held,0);
  assert.equal((await plusStore.summary(user)).available,0);
  assert.equal(await plusStore.operation(user,key),null);
  assert.equal((await adminPlusStore.operation(user,key)).status,'settled');
  assert.equal((await request('/api/plus/quote',{body:{...input,isAdmin:true,tier:'ultra'}})).status,403);
  config.adminUserIds.delete(user);
  assert.equal((await request('/api/entitlements',{user})).data.tier,'free');
  assert.equal((await api('quote',input)).status,403);
  assert.notEqual((await api('jobs',payload)).status,200);
  assert.equal((await adminPlusStore.summary(user)).spent,after.spent);
});
