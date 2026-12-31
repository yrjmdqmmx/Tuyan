import test from 'node:test';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadPlusConfig} from '../src/plus-config.js';
import assert from 'node:assert/strict';
import {DOMESTIC_PLUS_MODEL_KEYS,PLUS_MODEL_POOL,PLUS_PRODUCT,SUBSCRIPTION_PLANS,SUBSCRIPTION_TIER_ORDER,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {plusModelRequest} from '../../../packages/api/src/plus-request.mjs';
import {plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs';
import {meterPlusUsage} from '../../../packages/api/src/plus-metering.mjs';
import {validatePlusPricing,plusPreparedQuote} from '../src/plus-pricing.js';
import {createPlusStore} from '../src/plus-store.js';
import {createPlusService} from '../src/plus-service.js';
import {fixturePlusPricing as pricing,fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs';
import {memoryDb} from '../../../test-support/memory-db.mjs';

const flash='bailian:qwen3.8-flash',max='bailian:qwen4-max',seed='ark:doubao-seedream-5-5-261028';
const qima35='bailian:qwen-image-3.5';
const wan='bailian:wan2.7-image-pro',qima='bailian:qwen-image-3.0-pro';
test('model defaults, aliases, dimensions and tier contracts are deterministic',()=>{
  assert.equal(plusTaskSpec().mainModel,flash);
  for(const mode of ['balanced','extreme'])assert.deepEqual([plusTaskSpec({mode}).mainModel,plusTaskSpec({mode}).imageModel],[max,qima35]);
  assert.equal(JSON.stringify(plusTaskSpec({mainModel:'qwen4-max',imageModel:'wan2.7-image-pro',imageSize:'4K'})),JSON.stringify(plusTaskSpec({imageSize:'4K',imageModel:wan,mainModel:max})));
  for(const kind of ['generate','edit'])for(const imageModel of [seed,qima,qima35])assert.throws(()=>plusTaskSpec({kind,imageModel,imageSize:'4K'}),/UNSUPPORTED_MODEL_DIMENSIONS/);
  assert.throws(()=>plusTaskSpec({kind:'edit',imageModel:wan,imageSize:'4K'}),/UNSUPPORTED_MODEL_DIMENSIONS/);
  for(const mainModel of ['bailian:qwen4-35b-a3b','ark:doubao-seed-2-1-pro-260915','ark:doubao-seed-2-1-lite-260915',seed,'constructor',null])assert.throws(()=>plusTaskSpec({mainModel}),/PLUS_UNSUPPORTED_MODEL/);
  assert.throws(()=>plusTaskSpec({imageModel:flash}),/PLUS_UNSUPPORTED_MODEL/);
  assert.equal(Object.hasOwn(plusTaskSpec({path:'svg',imageModel:seed}),'imageModel'),false);
  assert.deepEqual(SUBSCRIPTION_TIER_ORDER,['free','plus','pro','max','ultra']);
  assert.deepEqual(Object.keys(PLUS_PRODUCT),['id','name','priceFen','currency','credits','creditCostMicros','period','rollover','autoRenew']);
  assert.equal(SUBSCRIPTION_PLANS.free.managedExecution,false);
  for(const [tier,price,credits] of [['pro',9900,5000],['max',24900,13000],['ultra',59900,32000]])assert.deepEqual([SUBSCRIPTION_PLANS[tier].priceFen,SUBSCRIPTION_PLANS[tier].credits,SUBSCRIPTION_PLANS[tier].sellable],[price,credits,true]);
});
test('managed requests carry only selected provider credentials and role options',()=>{
  const apiKeys={bailian:'fixture-b',ark:'fixture-a'};
  for(const [path,mainModel,imageModel,providers] of [
    ['svg',max,undefined,['bailian']],['png',flash,qima,['bailian']],['png',max,seed,['bailian','ark']],['png',flash,wan,['bailian']],
  ]){
    const body=plusModelRequest(fixturePlusWorkspace(path),{path,mode:'balanced',mainModel,imageModel},{apiKeys,operationKey:'test',budget:{}});
    assert.deepEqual(Object.keys(body.apiKeys),providers);
    assert.deepEqual(body.modelRoutes.main,body.modelRoutes.vision);
    assert.deepEqual(body.thinkingConfig.roles.main.options,{mode:true,budget:1024});
    assert.equal(body.plusPreset.mainModel,mainModel);assert.equal(body.plusPreset.imageModel,imageModel);
  }
  assert.throws(()=>plusModelRequest(fixturePlusWorkspace('png'),{imageModel:seed},{apiKey:'only-bailian',budget:{}}),/NOT_CONFIGURED/);
});
const meter=(call,tariff=pricing.tariff)=>meterPlusUsage({calls:[call],tariff,creditCostMicros:1,maxCredits:1000000});
function receipt(key,usage,meta={}){
  const [provider,model]=key.split(':');
  return plusProviderUsage({provider,model,requestId:'receipt',workflowStepId:'step',usage,...meta});
}
test('Bailian defaults omitted cache counts to zero; other channels require explicit evidence and prefer qualified tariffs',()=>{
  for(const key of [max,flash]){
    const data={prompt_tokens:20,completion_tokens:10,prompt_tokens_details:{cached_tokens:10}};
    const call=receipt(key,data);
    assert.equal(call.receiptId,key.split(':')[0]+':receipt');
    assert.equal(meter(call).modelCostMicros,31);
    assert.equal(meter(receipt(key,{...data,prompt_tokens_details:{}})).billing,key.startsWith('bailian:')?'confirmed_usage':'unknown');
    assert.equal(receipt(key,{...data,prompt_tokens:9}).state,'unknown');
  }
  const rates=structuredClone(pricing.tariff.rates);
  rates[flash]={...rates['qwen3.8-flash'],output_total:{...rates['qwen3.8-flash'].output_total,priceMicros:5}};
  const call=receipt(flash,{prompt_tokens:0,completion_tokens:10,prompt_tokens_details:{cached_tokens:0}});
  assert.equal(meter(call,{...pricing.tariff,rates}).modelCostMicros,50);
});
test('image charges use exact pixel boundaries, receipt counts and reported billing units',()=>{
  for(const [size,unit,cost] of [['1x2601123','std',120000],['2601124*1','hd',220000],['1x4624220','hd',220000],['1x4624221','uhd',320000]]){
    const call=receipt(seed,{generated_images:2},{inputImageCount:2,size});
    assert.equal(call.items[1].unit,'seedream_output_'+unit);
    assert.equal(meter(call).modelCostMicros,cost);
  }
  for(const meta of [{size:'1K',inputImageCount:0},{size:'2x2'},{size:'2x2',inputImageCount:-1}])assert.equal(receipt(seed,{generated_images:1},meta).state,'unknown');
  for(const generated_images of [undefined,0,1.2])assert.equal(receipt(seed,{generated_images},{size:'2x2',inputImageCount:0}).state,'unknown');
  for(const usage of [{image_count:1},{output_image_count:1}])assert.equal(meter(receipt(wan,usage)).modelCostMicros,100000);
  assert.equal(meter(receipt(wan,{output_image_count:0})).billing,'unknown');
  assert.equal(meter(receipt(qima,{input_image_count:1,input_image_type:'qima_input_1k',output_image_count:1,output_image_type:'qima_output_2k'})).modelCostMicros,110000);
});
test('reviewed prices enforce complete rate ladders, route caps, enablement and safe arithmetic',()=>{
  const subset={...pricing,enabledModels:[flash,max,seed,qima35]};
  assert.throws(()=>plusPreparedQuote({imageModel:wan},subset),/NOT_AVAILABLE/);
  assert.throws(()=>validatePlusPricing({...pricing,enabledModels:[flash,max]}),/NOT_VALIDATED/);
  for(const [key,field] of [[seed,'seedream_output_hd'],['qwen3.8-flash','input_cached'],['qwen-image-3.0-pro','qima_input_1k'],['qwen-image-3.5','qima_input_1k']]){
    const broken=structuredClone(pricing);
    if(key==='qwen-image-3.0-pro')broken.version='plus-cn-20261225-v7';
    broken.tariff.rates[key][field].priceMicros=99999999;
    assert.throws(()=>validatePlusPricing(broken),/NOT_VALIDATED/);
  }
  const caps=structuredClone(pricing.taskCaps.png);
  caps.fast.generate=37;
  const override={...pricing,modelTaskCaps:{[max+'|'+wan]:caps,[max]:caps}};
  assert.equal(plusPreparedQuote({mainModel:max,imageModel:wan,candidates:2,reviews:3},override).credits,222);
  assert.equal(plusPreparedQuote({path:'svg',mainModel:max},override).credits,37);
  assert.equal(plusPreparedQuote({mainModel:max,imageModel:qima},{...override,version:'plus-cn-20261225-v7'}).credits,400);
  assert.equal(plusPreparedQuote({mainModel:max,imageModel:qima35},override).credits,400);
  assert.throws(()=>plusPreparedQuote({mainModel:max,imageModel:qima},override),/NOT_AVAILABLE/);
  caps.fast.generate=Number.MAX_SAFE_INTEGER;
  assert.throws(()=>validatePlusPricing(override),/NOT_VALIDATED/);
});
test('cycle migration, plan restrictions and quote binding survive provider changes',async()=>{
  const db=memoryDb(),now=()=>2000*1000,store=createPlusStore({db,now,assertActive:async()=>{}});
  const config={enabled:true,environment:'sandbox',entitlementId:'fixture-plan',executionMode:'managed',newTasksEnabled:true,modelExecutionEnabled:true,pricing,providerApiKeys:{ark:'fixture-a',bailian:'fixture-b'}};
  const payment={access:async()=>({access:'granted',startsAt:1000,expiresAt:1000+30*86400})};
  const service=createPlusService({config,store,payment,now,secret:'fixture-only',executor:{submit:async()=>({id:'fixture-job'})}});
  assert.equal((await store.summary('owner')).planId,'free');
  const {membership}=await service.check('owner');
  const cycles=db.collection('plusCycles');
  assert.equal((await cycles.findOne({_id:membership.cycleId})).planId,'plus');
  await cycles.updateOne({_id:membership.cycleId},{$unset:{planId:''}});
  assert.equal((await store.summary('owner')).planId,'plus');
  const catalog=service.catalog();assert.deepEqual(catalog.plans,SUBSCRIPTION_PLANS);assert.equal(catalog.modelPool.image[seed].available,true);
  const workspace=fixturePlusWorkspace('png'),input={workspace,mainModel:max,imageModel:seed};
  const quote=await service.quote('owner',input),submit=spec=>service.submit('owner',{key:workspace.runId,quote:quote.token,workspace,spec});
  await assert.rejects(submit({...input,imageModel:wan}),/QUOTE_MISMATCH/);
  await assert.rejects(submit({...input,mainModel:flash}),/QUOTE_MISMATCH/);
  delete config.providerApiKeys.ark;
  assert.equal(service.catalog().modelPool.image[seed].available,false);
  await assert.rejects(submit(input),/MODEL_NOT_AVAILABLE/);
  config.providerApiKeys.ark='fixture-a';
  await cycles.updateOne({_id:membership.cycleId},{$set:{planId:'pro'}});
  await assert.rejects(service.quote('owner',input),/PERIOD_CHANGED_REVIEW_REQUIRED/);
  await cycles.updateOne({_id:membership.cycleId},{$set:{planId:'plus'}});
  const op=await submit(input);
  assert.equal(op.spec.mainModel,max);assert.equal(op.spec.imageModel,seed);assert.equal(op.planId,'plus');
});

test('optional overseas credentials preserve domestic-only managed startup',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'plus-overseas-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'pricing.json');
  await writeFile(file,JSON.stringify({...pricing,creditCostMicros:PLUS_PRODUCT.creditCostMicros}));
  const env={SITE_EDITION:'global',PLUS_ENABLED:'true',PLUS_EXECUTION_MODE:'managed',PLUS_MODEL_EXECUTION_ENABLED:'true',PLUS_PRICING_FILE:file,
    PLUS_BAILIAN_API_KEY:randomUUID(),PLUS_ARK_API_KEY:randomUUID()};
  const domestic=loadPlusConfig(env);
  assert.equal(domestic.modelExecutionEnabled,true);
  assert.deepEqual(domestic.providerApiKeys,{bailian:env.PLUS_BAILIAN_API_KEY,ark:env.PLUS_ARK_API_KEY,zenmux:'',runware:''});
  const optional={PLUS_ZENMUX_API_KEY:randomUUID(),PLUS_RUNWARE_API_KEY:randomUUID()};
  const withOverseas=loadPlusConfig({...env,...optional});
  assert.deepEqual(withOverseas.providerApiKeys,{...domestic.providerApiKeys,zenmux:optional.PLUS_ZENMUX_API_KEY,runware:optional.PLUS_RUNWARE_API_KEY});
  assert.throws(()=>loadPlusConfig({...env,...optional,PLUS_ARK_API_KEY:''}),/PLUS_MODEL_NOT_CONFIGURED/);
  assert.deepEqual(DOMESTIC_PLUS_MODEL_KEYS,[max,flash,'bailian:deepseek-v4.1-flash','ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215',seed,qima35,wan]);
  assert.equal(Object.values(PLUS_MODEL_POOL.text).filter(model=>!model.retired).length,17);
  assert.equal(Object.values(PLUS_MODEL_POOL.image).filter(model=>!model.retired).length,15);
});

test('signed PNG retries retain the original image and pricing snapshot across a tariff switch',async()=>{
  const load=version=>JSON.parse(readFileSync(new URL('../billing/'+version+'.json',import.meta.url)));
  for(const version of ['plus-cn-20261225-v7','plus-20261211-v3','plus-20261211-v4','plus-20261214-v5','plus-20261225-v6',
    'plus-cn-20261231-v8','plus-20261231-v7']){
    const domestic=version.startsWith('plus-cn-');
    // The same active tariffs previously issued Seedream as the default.
    const earlierChoice=version.includes('20261231')?[{imageModel:seed}]:[{},{imageModel:qima},{imageModel:wan}];
    for(const spec of earlierChoice){
      const now=()=>2000000, calls=[];
      const config={enabled:true,siteEdition:domestic?'cn':undefined,environment:'sandbox',entitlementId:'fixture-plan',
        executionMode:'managed',newTasksEnabled:true,modelExecutionEnabled:true,pricing:load(version),providerApiKeys:{ark:'fixture',bailian:'fixture'}};
      const store=createPlusStore({db:memoryDb(),now,siteEdition:config.siteEdition,assertActive:async()=>{}});
      const payment={access:async()=>({access:'granted',startsAt:1000,expiresAt:1000+30*86400})};
      const service=createPlusService({config,store,payment,now,secret:'fixture-only',
        executor:{submit:async request=>{calls.push(request);return {id:'job'};}}});
      const workspace=fixturePlusWorkspace('png'), key=workspace.runId;
      const quote=await service.quote('owner',{workspace,...spec});
      assert.equal(quote.spec.imageModel,spec.imageModel??seed);
      const submit=input=>service.submit('owner',{key,workspace,quote:quote.token,spec:input});
      const job=await submit(spec);
      config.pricing=load(domestic?'plus-cn-20261231-v8':'plus-20261231-v7');
      assert.equal((await service.quote('owner',{workspace})).spec.imageModel,qima35);
      for(const input of [{},{imageModel:undefined},quote.spec]){
        const retry=await submit(input);
        assert.equal(retry.jobId,job.jobId);
        assert.equal(retry.spec.imageModel,quote.spec.imageModel);
        assert.equal(retry.pricingVersion,version);
      }
      await assert.rejects(submit({...spec,imageModel:qima35}),/QUOTE_MISMATCH/);
      assert.equal(calls.length,1);
      assert.equal(calls[0].spec.imageModel,quote.spec.imageModel);
      assert.equal(calls[0].pricing.version,version);
    }
  }
});
