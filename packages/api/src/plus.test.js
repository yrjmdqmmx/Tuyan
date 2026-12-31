import assert from 'node:assert/strict';
import test from 'node:test';
import {LEGACY_CN_V7_MODEL_KEYS,DOMESTIC_PLUS_MODEL_KEYS,PLUS_MODEL_POOL,PLUS_PRESETS,PLUS_PRODUCT,PLUS_PRESET_VERSION,CN_PLANS,SUBSCRIPTION_PLANS,plusPlansForPricing,matchesPlusModelPricing,plusOptimizeSpec,plusTaskSpec,resolvePlusTextModel} from './plus.mjs';
import {OVERSEAS_TIER_PRESETS,parseRunwareImageReceipt,parseZenMuxChatReceipt} from './overseas-channels.mjs';
import {plusModelRequest} from './plus-request.mjs';
import {plusProviderUsage} from './plus-usage.mjs';
import {meterPlusUsage} from './plus-metering.mjs';

test('five tier plans resolve their own presets and enforce the image and text model floors',()=>{
  assert.equal(SUBSCRIPTION_PLANS.plus.presets,PLUS_PRESETS);
  assert.equal(PLUS_PRODUCT.id,'tuyan-plus');
  assert.equal(DOMESTIC_PLUS_MODEL_KEYS.length,8);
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

test('v6 tier defaults, grants and exact historical ZenMux identities',()=>{
  const helium='zenmux:google/gemini-helium', sonnet='zenmux:anthropic/claude-sonnet-5.6';
  const opus='zenmux:anthropic/claude-opus-5.6', fable='zenmux:anthropic/claude-fable-5.2';
  for(const [tier,price,credits,models] of [
    ['plus',3900,2000,['bailian:qwen3.8-flash','bailian:qwen4-max','bailian:qwen4-max']],
    ['pro',9900,5000,[helium,sonnet,opus]],
    ['max',24900,13000,[sonnet,opus,fable]],
    ['ultra',59900,32000,[sonnet,opus,fable]],
  ]){
    const plan=SUBSCRIPTION_PLANS[tier];
    assert.deepEqual([plan.priceFen,plan.credits,plan.creditCostMicros],[price,credits,10000]);
    for(const spec of [plusTaskSpec,plusOptimizeSpec])
      assert.deepEqual(['fast','balanced','extreme'].map(mode=>spec({tier,mode}).mainModel),models);
  }
  for(const [current,old,label,floor] of [
    [helium,'zenmux:google/gemini-4-hydrogen','Gemini Helium',2048],
    [sonnet,'zenmux:anthropic/claude-sonnet-5.5','Claude Sonnet 5.6',4096],
    [opus,'zenmux:anthropic/claude-opus-5.5','Claude Opus 5.6',4096],
  ]){
    const active=resolvePlusTextModel(current),retired=resolvePlusTextModel(old);
    assert.deepEqual([active.label,active.defaultReasoningAware,active.minMaxTokens,active.retired],[label,true,floor,undefined]);
    assert.deepEqual([retired.retired,retired.replacedBy],[true,current]);
    for(const version of ['plus-20261211-v3','plus-20261211-v4','plus-20261214-v5','plus-20261225-v6','unknown']){
      assert.equal(matchesPlusModelPricing(current,version),version==='plus-20261225-v6');
      assert.equal(matchesPlusModelPricing(old,version),version!=='plus-20261225-v6'&&version!=='unknown');
    }
    for(const model of [active,retired]){
      const receipt=parseZenMuxChatReceipt(model.modelId,{id:'chat',usage:{cost:'0.001'}});
      assert.equal(plusProviderUsage({...receipt,workflowStepId:'step'}).modelKey,model.key);
    }
  }
});

test('hosted selectors pin the domestic slice and overseas identities to the signed tariff',()=>{
  const old='bailian:qwen-image-3.0-pro', current='bailian:qwen-image-3.5';
  assert.equal(PLUS_MODEL_POOL.image[old].retired,true);
  assert.deepEqual(PLUS_MODEL_POOL.image[current].editSizes,['1K','2K']);
  assert.equal(PLUS_MODEL_POOL.image['runware:alibaba:qwen-image@3.5'],undefined);
  const entries=[...Object.values(PLUS_MODEL_POOL.text),...Object.values(PLUS_MODEL_POOL.image)];
  for(const version of ['plus-20261211-v3','plus-20261211-v4','plus-20261214-v5','plus-20261225-v6',
      'plus-cn-20261225-v7','plus-20261231-v7','plus-cn-20261231-v8']){
    const modern=version.includes('20261231');
    const enabled=entries.filter(entry=>matchesPlusModelPricing(entry.key,version));
    assert.deepEqual(enabled.filter(entry=>entry.minTier==='plus').map(entry=>entry.key),
      modern?DOMESTIC_PLUS_MODEL_KEYS:LEGACY_CN_V7_MODEL_KEYS);
    assert.equal(enabled.length,(modern?8:5)+(version.startsWith('plus-cn-')?0:24));
    assert.equal(matchesPlusModelPricing(old,version),!modern);
    assert.equal(matchesPlusModelPricing(current,version),modern);
    assert.equal(matchesPlusModelPricing('unknown',version),false);
  }
});

test('only omitted managed image choices follow the tariff, independently of text presets',()=>{
  const seed='ark:doubao-seedream-5-5-261028', qwen='bailian:qwen-image-3.5';
  for(const version of [undefined,'plus-20261211-v3','plus-20261211-v4','plus-20261214-v5','plus-20261225-v6',
    'plus-20261231-v7','plus-cn-20261225-v7','plus-cn-20261231-v8']){
    const domestic=version?.startsWith('plus-cn-'), current=!version||version.includes('20261231');
    const plans=plusPlansForPricing(version);
    for(const tier of ['plus','pro','max','ultra'])for(const mode of Object.keys(PLUS_PRESETS)){
      const preset=plans[tier].presets[mode], input={tier,mode};
      const expected=domestic||tier==='plus' ? (current && tier!=='ultra' ? qwen : seed) : OVERSEAS_TIER_PRESETS[tier][mode].imageModel;
      assert.equal(plusTaskSpec(input,version).imageModel,expected);
      assert.equal(plusTaskSpec({...input,kind:'edit'},version).imageModel,expected);
      assert.equal(plusTaskSpec(input,version).mainModel,plusOptimizeSpec(input,version).mainModel);
      if(domestic||tier==='plus')assert.equal(preset.imageProvider+':'+preset.imageModel,expected);
      if(domestic&&current&&tier!=='ultra')assert.equal(preset,CN_PLANS[tier].presets[mode]);
      for(const imageModel of [seed,'bailian:wan2.7-image-pro',current?qwen:'bailian:qwen-image-3.0-pro']){
        const signed=plusTaskSpec({...input,imageModel},version);
        assert.equal(signed.imageModel,imageModel);
        assert.deepEqual(plusTaskSpec(signed),signed);
      }
    }
  }
});
