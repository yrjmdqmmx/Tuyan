import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OVERSEAS_TEXT_MODELS, OVERSEAS_IMAGE_MODELS, OVERSEAS_DEFAULT_IMAGE_MODEL, OVERSEAS_EXTREME_IMAGE_MODEL,
  OVERSEAS_TIER_PRESETS, OVERSEAS_TIER_PLANS, parseUsdCost, parseZenMuxChatReceipt, parseRunwareImageReceipt,
  resolveOverseasTextModel, resolveOverseasImageModel, runwareDimensionsFor,
} from './overseas-channels.mjs';

test('USD receipts preserve exact decimal digits, including the safe integer boundary', () => {
  for (const [value,costUsd,costNanoUsd,costMicroUsdCeil] of [
    ['0.0413235','0.0413235',41323500,41324], ['0.000152','0.000152',152000,152],
    [0.052995,'0.052995',52995000,52995], ['0.0000000010','0.000000001',1,1],
    [1e-8,'0.00000001',10,1], ['100e-11','0.000000001',1,1], [0,'0',0,0],
    ['9007199.254740991','9007199.254740991',Number.MAX_SAFE_INTEGER,9007199254741],
  ]) assert.deepEqual(parseUsdCost(value), {costUsd,costNanoUsd,costMicroUsdCeil});
  for (const value of [null, undefined, {}, [], true, '', 'USD 0.4', NaN, Infinity, -1, '-0.01',
    '9007199.254740992','0.0000000001','1e999999','1e-999999','1.0000000001','0x10']) {
    assert.equal(parseUsdCost(value), null);
  }
});

test('ZenMux receipts preserve cache creation windows, reasoning and itemized cost evidence', () => {
  const usage = {prompt_tokens:91, completion_tokens:10, total_tokens:101, cost:'0.000152',
    cost_details:{upstream_inference_cost:'0.000152'},
    prompt_tokens_details:{cached_tokens:16, ephemeral_5m_input_tokens:4, ephemeral_1h_input_tokens:5},
    completion_tokens_details:{reasoning_tokens:7}};
  assert.deepEqual(parseZenMuxChatReceipt('example',{id:'chat-a',usage}), {
    state:'confirmed', provider:'zenmux', modelId:'example', requestId:'chat-a',
    usage:{promptTokens:91,completionTokens:10,totalTokens:101,cachedTokens:16,cacheWrite5mTokens:4,cacheWrite1hTokens:5,reasoningTokens:7},
    reportedCost:{costUsd:'0.000152',costNanoUsd:152000,costMicroUsdCeil:152,details:usage.cost_details},
  });
  const partial = parseZenMuxChatReceipt('example',{id:'chat-b',usage:{prompt_tokens:0,cost:'bad'}});
  assert.equal(partial.state,'unknown');
  assert.equal(partial.reportedCost,null);
  assert.equal(partial.usage.promptTokens,0);
  assert.equal(partial.usage.cachedTokens,null);
  assert.equal(parseZenMuxChatReceipt('example',{usage}).state,'unknown');
});

test('Runware receipts attribute image and reasoning tokens and preserve missing evidence', () => {
  const row = {taskUUID:'task-a', imageUUID:'image-a', seed:0, imageURL:'https://images.example.org/result',
    cost:0.0413235, usage:{promptTokens:45, completionTokens:212, totalTokens:257,
      promptTokensDetails:{textTokens:40,imageTokens:5}, completionTokensDetails:{imageTokens:200,reasoningTokens:10,textTokens:2}}};
  assert.deepEqual(parseRunwareImageReceipt('example',row), {
    state:'confirmed', provider:'runware', modelId:'example', requestId:'task-a', imageUUID:'image-a', imageURL:row.imageURL, seed:0,
    usage:{promptTokens:45,completionTokens:212,totalTokens:257,textInputTokens:40,imageInputTokens:5,imageOutputTokens:200,reasoningTokens:10},
    reportedCost:{costUsd:'0.0413235',costNanoUsd:41323500,costMicroUsdCeil:41324},
  });
  assert.equal(parseRunwareImageReceipt('example',{taskUUID:'b',cost:0}).state,'confirmed');
  assert.equal(parseRunwareImageReceipt('example',{taskUUID:'b',cost:0}).usage,null);
  assert.equal(parseRunwareImageReceipt('example',{taskUUID:'b',usage:row.usage}).state,'unknown');
});

test('hidden catalogs resolve only qualified or exact native identities and are deeply frozen', () => {
  for (const [catalog,resolve,count] of [[OVERSEAS_TEXT_MODELS,resolveOverseasTextModel,16],[OVERSEAS_IMAGE_MODELS,resolveOverseasImageModel,12]]) {
    assert.equal(Object.keys(catalog).length,count);
    assert.equal(Object.values(catalog).filter(entry => !entry.retired).length,12);
    assert.ok(Object.isFrozen(catalog));
    for (const [key,entry] of Object.entries(catalog)) {
      assert.ok(Object.isFrozen(entry));
      assert.equal(entry.hiddenFromPublicByok,true);
      assert.equal(resolve(key),entry);
      assert.equal(resolve(entry.modelId),entry);
      if (entry.generateSizes) assert.ok(Object.isFrozen(entry.generateSizes) && Object.isFrozen(entry.editSizes));
    }
    for (const value of ['constructor','__proto__','unknown',null,{},'']) assert.throws(() => resolve(value), {code:'OVERSEAS_UNSUPPORTED_MODEL',requestState:'not_sent'});
  }
  assert.throws(() => resolveOverseasTextModel('google/gemini-3.8-flash'), {code:'OVERSEAS_UNSUPPORTED_MODEL',requestState:'not_sent'});
  assert.equal(resolveOverseasTextModel('anthropic/claude-fable-5.2').minTier,'max');
  const astra = resolveOverseasTextModel('openai/gpt-6.3-astra');
  const previous = resolveOverseasTextModel('openai/gpt-6.2-astra');
  assert.deepEqual([astra.label,astra.minTier,astra.vision,astra.reasoning],['GPT-6.3 Astra','max',true,true]);
  assert.deepEqual([previous.label,previous.minTier,previous.retired,previous.replacedBy],['GPT-6.2 Astra','max',true,astra.key]);
  assert.equal(resolveOverseasTextModel('openai/gpt-6-luna').minTier,'pro');
  for (const model of ['google/gemini-4-carbon','google/gemini-4-neon','google/gemini-4-hydrogen','google/gemini-helium']) {
    assert.equal(resolveOverseasTextModel(model).minMaxTokens,2048);
  }
  assert.equal(resolveOverseasImageModel('openai:gpt-image@2.5-flare').supportsSvg,undefined);
  assert.equal(resolveOverseasImageModel('openai:gpt-image@2.6-flare').supportsSvg,true);
  assert.equal(resolveOverseasImageModel('bfl:flux@3.1-image').maxMaskReferenceImages,9);
  assert.equal(OVERSEAS_DEFAULT_IMAGE_MODEL,'runware:openai:gpt-image@2.6-flare');
  assert.equal(OVERSEAS_EXTREME_IMAGE_MODEL,'runware:openai:gpt-image@2.6-sunburst');

  assert.ok(Object.isFrozen(OVERSEAS_TIER_PRESETS) && Object.isFrozen(OVERSEAS_TIER_PLANS));
  for (const [tier,priceFen,credits,maxConcurrent] of [['pro',9900,5000,2],['max',24900,13000,3],['ultra',59900,32000,5]]) {
    const plan = OVERSEAS_TIER_PLANS[tier];
    assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.presets));
    assert.deepEqual([plan.id,plan.priceFen,plan.credits,plan.maxConcurrent,plan.creditCostMicros,plan.sellable],
      ['tuyan-' + tier,priceFen,credits,maxConcurrent,10000,true]);
    for (const mode of ['fast','balanced','extreme']) {
      const entry = plan.presets[mode];
      assert.ok(Object.isFrozen(entry));
      const text = resolveOverseasTextModel(entry.mainModel);
      const image = resolveOverseasImageModel(entry.imageModel);
      assert.equal(entry.mainModel,text.key);
      assert.equal(entry.imageModel,image.key);
      if (tier === 'pro') assert.equal(text.minTier,'pro');
    }
  }
  assert.equal(OVERSEAS_TIER_PRESETS.pro.fast.mainModel,'zenmux:google/gemini-helium');
  assert.equal(OVERSEAS_TIER_PRESETS.pro.balanced.imageModel,OVERSEAS_DEFAULT_IMAGE_MODEL);
  assert.equal(OVERSEAS_TIER_PRESETS.pro.extreme.imageModel,OVERSEAS_EXTREME_IMAGE_MODEL);
  assert.equal(OVERSEAS_TIER_PRESETS.max.extreme.mainModel,'zenmux:anthropic/claude-fable-5.2');
});

test('Runware dimensions resolve standard ratios, aliases and only declared size tiers', () => {
  for (const model of Object.values(OVERSEAS_IMAGE_MODELS)) {
    for (const size of model.generateSizes) {
      for (const ratio of ['1:1','16:9','9:16','4:3','3:4','3:2','2:3']) {
        const {width,height} = runwareDimensionsFor(model,ratio,size);
        assert.ok(width > 0 && height > 0);
        if (model.sizeMode === 'dimensions') {
          const step = model.modelId === 'xai:grok-imagine@image-2.0' ? 16 : 32;
          assert.ok(width % step === 0 && height % step === 0);
        }
        const [w,h] = ratio.split(':').map(Number);
        assert.ok(Math.abs(width/height/(w/h)-1) < 0.04);
        if (model.modelId.startsWith('openai:')) assert.ok(width*height >= 655360 && width <= 3840 && height <= 3840);
        if (model.modelId === 'bfl:flux@3.1-image') assert.ok(width*height >= 250000 && width*height <= 16822272);
      }
    }
    for (const [alias,ratio] of [['landscape','16:9'],['portrait','9:16'],['square','1:1']]) {
      assert.deepEqual(runwareDimensionsFor(model.key,alias,'2K'),runwareDimensionsFor(model.modelId,ratio,'2K'));
    }
  }
  assert.deepEqual(runwareDimensionsFor('recraft:v4.1-pro@0','16:9','2K'),{width:2688,height:1536});
  assert.deepEqual(runwareDimensionsFor('google:gemini-nano-banana@3','16:9','1K'),{width:1344,height:756});
  assert.deepEqual(runwareDimensionsFor('google:nano-banana@2.1','16:9','1K'),{width:1376,height:768});
  assert.deepEqual(runwareDimensionsFor('klingai:kling-image@4.0','16:9','2K'),{width:2720,height:1536});
  assert.deepEqual(runwareDimensionsFor('klingai:kling-image@4.0','9:16','4K'),{width:3072,height:5440});
  assert.deepEqual(runwareDimensionsFor('xai:grok-imagine@image-2.0','9:16','1K'),{width:720,height:1280});
  assert.deepEqual(runwareDimensionsFor('xai:grok-imagine@image-2.0','3:4','2K'),{width:1776,height:2368});
  assert.deepEqual(runwareDimensionsFor('xai:grok-imagine@image-2.0','2:3','2K'),{width:1664,height:2496});
  assert.deepEqual(runwareDimensionsFor('ideogram:4.6@0','9:16','4K'),{width:2304,height:4096});
  assert.throws(() => runwareDimensionsFor('recraft:v4.1-pro@0','16:9','1K'),/DIMENSIONS/);
  assert.throws(() => runwareDimensionsFor('klingai:kling-image@4.0','16:9','1K'),/DIMENSIONS/);
  assert.throws(() => runwareDimensionsFor('xai:grok-imagine@image-2.0','16:9','4K'),/DIMENSIONS/);
  assert.throws(() => runwareDimensionsFor('openai:gpt-image@2.6-flare','16:9','4K'),/DIMENSIONS/);
  assert.throws(() => runwareDimensionsFor('openai:gpt-image@2.5-sunburst','16:9','4K'),/DIMENSIONS/);
  assert.throws(() => runwareDimensionsFor('ideogram:4.6@0','5:0','1K'),/DIMENSIONS/);
});
