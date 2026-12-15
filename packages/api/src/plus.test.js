import assert from 'node:assert/strict';
import test from 'node:test';
import {DOMESTIC_PLUS_MODEL_KEYS,PLUS_MODEL_POOL,PLUS_PRESETS,PLUS_PRODUCT,PLUS_PRESET_VERSION,SUBSCRIPTION_PLANS,plusOptimizeSpec,plusTaskSpec,resolvePlusTextModel} from './plus.mjs';
import {OVERSEAS_TIER_PRESETS,parseRunwareImageReceipt,parseZenMuxChatReceipt} from './overseas-channels.mjs';
import {plusModelRequest} from './plus-request.mjs';
import {plusProviderUsage} from './plus-usage.mjs';
import {meterPlusUsage} from './plus-metering.mjs';

test('five tier plans resolve their own presets and enforce the image and text model floors',()=>{
  assert.equal(SUBSCRIPTION_PLANS.plus.presets,PLUS_PRESETS);
  assert.equal(PLUS_PRODUCT.id,'tuyan-plus');
  assert.equal(DOMESTIC_PLUS_MODEL_KEYS.length,5);
  for(const tier of ['pro','max','ultra'])for(const mode of Object.keys(PLUS_PRESETS)){
    const spec=plusTaskSpec({tier,mode});
    assert.equal(spec.mainModel,OVERSEAS_TIER_PRESETS[tier][mode].mainModel);
    assert.equal(spec.imageModel,OVERSEAS_TIER_PRESETS[tier][mode].imageModel);
  }
  for(const tier of ['free','PLUS',null,'constructor'])assert.throws(()=>plusTaskSpec({tier}),/INVALID_TIER/);
  for(const mainModel of ['zenmux:anthropic/claude-fable-5.2','zenmux:openai/gpt-6.3-astra','zenmux:openai/gpt-6.2-astra']){
    assert.throws(()=>plusTaskSpec({tier:'pro',mainModel}),/UNSUPPORTED_MODEL/);
    assert.equal(plusTaskSpec({tier:'max',mainModel}).mainModel,mainModel);
  }
  for(const image of Object.values(PLUS_MODEL_POOL.image).filter(m=>m.provider==='runware')){
    assert.ok(image.label&&image.hiddenFromPublicByok);
    assert.throws(()=>plusTaskSpec({imageModel:image.key}),/UNSUPPORTED_MODEL/);
    for(const kind of ['generate','edit'])for(const imageSize of ['1K','2K','4K']){
      const run=()=>plusTaskSpec({tier:'pro',imageModel:image.key,kind,imageSize});
      if((kind==='generate'?image.generateSizes:image.editSizes).includes(imageSize))assert.equal(run().imageModel,image.key);
      else assert.throws(run,/DIMENSIONS/);
    }
  }
});
test('Astra tasks, optimizations and receipts retain the exact current or historical identity',()=>{
  const current=resolvePlusTextModel('zenmux:openai/gpt-6.3-astra');
  const previous=resolvePlusTextModel('zenmux:openai/gpt-6.2-astra');
  assert.equal(current.retired,undefined);
  assert.equal(previous.retired,true);
  assert.equal(previous.replacedBy,current.key);
  for(const model of [current,previous]){
    assert.equal(resolvePlusTextModel(model.modelId),model);
    assert.equal(model.billingKind,'usd_receipt');
    for(const spec of [plusTaskSpec,plusOptimizeSpec]){
      for(const tier of ['plus','pro'])assert.throws(()=>spec({tier,mainModel:model.key}),/UNSUPPORTED_MODEL/);
      for(const tier of ['max','ultra'])assert.equal(spec({tier,mainModel:model.modelId}).mainModel,model.key);
    }
    const receipt=parseZenMuxChatReceipt(model.modelId,{id:'chat',usage:{cost:'0.001'}});
    assert.equal(plusProviderUsage({...receipt,workflowStepId:'step'}).modelKey,model.key);
  }
});
test('managed requests isolate credentials for mixed providers and pin the tier and protocol',()=>{
  const apiKeys={zenmux:'fixture-z',runware:'fixture-r',bailian:'fixture-b',ark:'fixture-a'};
  for(const imageModel of [undefined,'ark:doubao-seedream-5-5-261028'])for(const mainModel of [undefined,'bailian:qwen4-max']){
    const spec=plusTaskSpec({tier:'pro',mainModel,imageModel});
    const workspace={taskId:'task',runId:'run',request:{action:'createJob',outputFormat:'png',requirements:'fixture'}};
    const req=plusModelRequest(workspace,spec,{apiKeys,budget:{},operationKey:'run'});
    const text=PLUS_MODEL_POOL.text[spec.mainModel],image=PLUS_MODEL_POOL.image[spec.imageModel];
    assert.deepEqual(Object.keys(req.apiKeys),[text.provider,image.provider]);
    assert.deepEqual(req.modelRoutes,{main:{accessProvider:text.provider,modelId:text.modelId},vision:{accessProvider:text.provider,modelId:text.modelId},image:{accessProvider:image.provider,modelId:image.modelId}});
    assert.deepEqual(req.plusPreset,{version:PLUS_PRESET_VERSION,mode:'fast',tier:'pro',mainModel:text.key,imageModel:image.key});
    assert.deepEqual(req.thinkingConfig.roles.main.options,text.provider==='zenmux'?{}:{mode:true,budget:1024});
  }
});
test('USD receipts round up per call in integer micro-CNY and overflow remains unknown',()=>{
  const spec=plusTaskSpec({tier:'pro'}), model=PLUS_MODEL_POOL.text[spec.mainModel].modelId;
  const receipt=parseZenMuxChatReceipt(model,{id:'chat',usage:{cost:'9007199.254740991'}});
  const normalize=r=>plusProviderUsage({...r,workflowStepId:'step'});
  const measure=(calls,fx)=>meterPlusUsage({calls,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER,tariff:{
    version:'fixture',validated:true,usdExchangeRates:Object.fromEntries(['zenmux','runware'].map(p=>[p,{microsPerUsd:fx,source:'https://example.invalid',checkedAt:'2026-12-10'}]))}});
  assert.equal(measure([normalize(receipt)],7123456).modelCostMicros,Number((BigInt(Number.MAX_SAFE_INTEGER)*7123456n+999999999n)/1000000000n));
  assert.equal(measure([normalize(receipt)],Number.MAX_SAFE_INTEGER).billing,'unknown');
  const image=parseRunwareImageReceipt(PLUS_MODEL_POOL.image[spec.imageModel].modelId,{taskUUID:'image',cost:'0.000000001'});
  assert.equal(measure([normalize(image),normalize({...image,requestId:'second'})],1).modelCostMicros,2);
  for(const change of [{requestId:''},{reportedCost:null},{reportedCost:{costNanoUsd:0.5}},{state:'unknown'}])
    assert.equal(measure([normalize({...image,...change})],1).billing,'unknown');
});
