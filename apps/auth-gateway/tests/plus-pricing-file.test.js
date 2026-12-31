import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {LEGACY_CN_V7_MODEL_KEYS, DOMESTIC_PLUS_MODEL_KEYS, PLUS_MODEL_POOL, PLUS_PRESETS, PLUS_PRODUCT, SUBSCRIPTION_PLANS} from '../../../packages/api/src/plus.mjs';
import {OVERSEAS_TEXT_MODELS, OVERSEAS_IMAGE_MODELS, OVERSEAS_IMAGE_ENDPOINT, parseRunwareImageReceipt} from '../../../packages/api/src/overseas-channels.mjs';
import {plusModelRequest} from '../../../packages/api/src/plus-request.mjs';
import {plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs';
import {meterPlusUsage} from '../../../packages/api/src/plus-metering.mjs';
import {memoryDb} from '../../../test-support/memory-db.mjs';
import {loadPlusConfig} from '../src/plus-config.js';
import {isPlusModelEnabled, plusPreparedQuote, validatePlusPricing} from '../src/plus-pricing.js';
import {createPlusService} from '../src/plus-service.js';

const pricingFile = version => fileURLToPath(new URL('../billing/' + version + '.json', import.meta.url));
const load = version => JSON.parse(readFileSync(pricingFile(version)));
const v3 = load('plus-20261211-v3'), v4 = load('plus-20261211-v4'), v5 = load('plus-20261214-v5');
const v6 = load('plus-20261225-v6');
const globalV7 = load('plus-20261231-v7'), cnV7 = load('plus-cn-20261225-v7'), cnV8 = load('plus-cn-20261231-v8');
const replacements = new Map([
  ['zenmux:anthropic/claude-opus-5.5','zenmux:anthropic/claude-opus-5.6'],
  ['zenmux:anthropic/claude-sonnet-5.5','zenmux:anthropic/claude-sonnet-5.6'],
  ['zenmux:google/gemini-4-hydrogen','zenmux:google/gemini-helium'],
]);
const previousAstra = 'zenmux:openai/gpt-6.2-astra', currentAstra = 'zenmux:openai/gpt-6.3-astra';
const activeTextKeys = Object.values(OVERSEAS_TEXT_MODELS).filter(model => !model.retired).map(model => model.key);
const pricedTextModels = pricing => Object.values(PLUS_MODEL_POOL.text).filter(model => isPlusModelEnabled(pricing, model.key));
const pricedImageModels = pricing => Object.values(PLUS_MODEL_POOL.image).filter(model => isPlusModelEnabled(pricing, model.key));
const coreRequire = createRequire(new URL('../../paperbanana-api/package.json', import.meta.url));
const {tsImport} = coreRequire('tsx/esm/api');
const {boundedPlusTransport, createPlusBudget} = await tsImport('../../paperbanana-api/src/plus-budget.ts', import.meta.url);
const domestic = new Set(LEGACY_CN_V7_MODEL_KEYS);
const modes = Object.keys(PLUS_PRESETS);
const kinds = ['generate', 'edit'];

for (const [version, pricing] of [['v3', v3], ['v4', v4], ['v5', v5], ['v6', v6]]) {
  test(version + ' loads all 29 models and covers each generated image size at its own rate', () => {
    assert.deepEqual(validatePlusPricing(pricing), pricing);
    const date = version === 'v6' ? '2026-12-25' : version === 'v5' ? '2026-12-14' : '2026-12-11';
    const suffix = date.replaceAll('-', '') + '-' + version;
    assert.equal(pricing.version, 'plus-' + suffix);
    // v3 recorded review dates on individual rates only.
    if (version !== 'v3') assert.equal(pricing.checkedAt, date);
    assert.equal(pricing.validated, true);
    assert.equal(pricing.tariff.version, 'tariff-' + suffix);
    assert.equal(pricing.creditCostMicros, 10000);
    assert.equal(pricing.creditCostMicros, PLUS_PRODUCT.creditCostMicros);
    assert.equal(pricing.enabledModels.length, 29);
    const textKeys = activeTextKeys.map(key => {
      if (pricing === v6) return key;
      if (pricing !== v5 && key === currentAstra) return previousAstra;
      return [...replacements].find(([,current]) => current === key)?.[0] ?? key;
    });
    assert.deepEqual(pricing.enabledModels, [...domestic, ...textKeys, ...Object.keys(OVERSEAS_IMAGE_MODELS)]);
    assert.deepEqual(new Set(Object.keys(pricing.tariff.rates)), new Set(pricing.enabledModels));
    for (const [key, rates] of Object.entries(pricing.tariff.rates)) {
      for (const rate of Object.values(rates)) assert.equal(rate.checkedAt, [...replacements.values()].includes(key) ? '2026-12-25' : key === currentAstra ? '2026-12-14' : '2026-12-11');
    }
    for (const {key, generateSizes} of Object.values(OVERSEAS_IMAGE_MODELS)) {
      assert.deepEqual(Object.keys(pricing.tariff.rates[key]), generateSizes.map(size => 'runware_image_' + size.toLowerCase()));
    }
  });

  test(version + ' single-candidate tier presets quote on both paths and keep domestic default caps', () => {
    const expected = {png:[120, 220, 350], svg:[60, 180, 300]};
    for (const tier of ['plus', 'pro', 'max', 'ultra']) {
      for (const path of ['svg', 'png']) {
        for (const [i, mode] of modes.entries()) {
          for (const kind of kinds) {
            const quote = plusPreparedQuote({tier, path, mode, kind}, pricing);
            assert.equal(quote.pricingVersion, pricing.version);
            assert.equal(quote.simulation, false);
            assert.ok(quote.credits <= SUBSCRIPTION_PLANS[tier].credits);
            if (tier === 'plus') assert.equal(quote.credits, expected[path][i]);
          }
        }
      }
    }
  });
}

test('v5 replaces only Astra and retains all v4 limits, exchange rates and route caps', () => {
  const rate = priceMicros => ({priceMicros, perUnits:1000000, source:'https://zenmux.ai/api/v1/models', checkedAt:'2026-12-14'});
  const expectedRates = {...v4.tariff.rates};
  delete expectedRates[previousAstra];
  expectedRates[currentAstra] = {input_non_cached:rate(112000000), output_total:rate(420000000)};
  assert.deepEqual(v5.tariff.rates, expectedRates);
  assert.deepEqual(v5.tariff.usdExchangeRates, v4.tariff.usdExchangeRates);
  assert.deepEqual(v5.transportLimits, v4.transportLimits);
  assert.deepEqual(v5.taskCaps, v4.taskCaps);
  assert.deepEqual(v5.modelTaskCaps, Object.fromEntries(Object.entries(v4.modelTaskCaps)
    .map(([route, caps]) => [route.replace(previousAstra, currentAstra), caps])));
  assert.equal(Object.keys(v5.modelTaskCaps).filter(key => key.startsWith(currentAstra)).length, 16);
});

test('v6 matches the December 25 ZenMux catalog and preserves every v5 route cap', () => {
  // USD per million tokens. Tiered entries use the highest published price for reservations.
  const usd = {
    'anthropic/claude-opus-5.6':[4,20,0.20], 'anthropic/claude-sonnet-5.6':[2,10,0.10],
    'anthropic/claude-haiku-5.5':[0.5,2.5], 'anthropic/claude-fable-5.2':[8,40],
    'openai/gpt-6.2-sol':[4,15], 'openai/gpt-6.3-astra':[16,60],
    'openai/gpt-6.1-terra':[2,7.5], 'openai/gpt-6-luna':[0.2,0.75],
    'google/gemini-4-carbon':[4,20], 'google/gemini-4-neon':[3,15],
    'google/gemini-helium':[1.5,7.5,0.075], 'x-ai/grok-4.7':[4,12],
  };
  assert.equal(v6.tariff.usdExchangeRates.zenmux.microsPerUsd, 7000000);
  for (const [id, prices] of Object.entries(usd)) {
    const rates = v6.tariff.rates['zenmux:' + id];
    for (const [index, price] of prices.entries()) {
      const rate = rates[['input_non_cached','output_total','input_cached'][index]];
      assert.equal(rate.priceMicros, price * 7000000);
      assert.equal(rate.perUnits, 1000000);
      assert.equal(rate.source, 'https://zenmux.ai/api/v1/models');
    }
  }
  assert.deepEqual(v6.enabledModels, v5.enabledModels.map(key => replacements.get(key) ?? key));
  for (const key of v5.enabledModels) {
    if (!replacements.has(key)) assert.deepEqual(v6.tariff.rates[key], v5.tariff.rates[key]);
  }
  assert.deepEqual(v6.tariff.usdExchangeRates, v5.tariff.usdExchangeRates);
  assert.deepEqual(v6.transportLimits, v5.transportLimits);
  assert.deepEqual(v6.taskCaps, v5.taskCaps);
  assert.deepEqual(v6.modelTaskCaps, Object.fromEntries(Object.entries(v5.modelTaskCaps)
    .map(([route, caps]) => [route.split('|').map(key => replacements.get(key) ?? key).join('|'), caps])));
  for (const key of replacements.values()) {
    assert.equal(Object.keys(v6.modelTaskCaps).filter(route=>route.startsWith(key)).length, 16);
    const invalid = structuredClone(v6);
    invalid.tariff.rates[key].input_cached.priceMicros = invalid.tariff.rates[key].input_non_cached.priceMicros + 1;
    assert.throws(() => validatePlusPricing(invalid), /PLUS_PRICING_NOT_VALIDATED/);
  }
});

test('managed startup follows the loaded tariff and simulation excludes retired models', () => {
  const env = {SITE_EDITION:'global', PLUS_ENABLED:'true', PLUS_NEW_TASKS_ENABLED:'true', PLUS_EXECUTION_MODE:'managed', PLUS_MODEL_EXECUTION_ENABLED:'true',
    PLUS_BAILIAN_API_KEY:'fixture', PLUS_ARK_API_KEY:'fixture', PLUS_ZENMUX_API_KEY:'fixture', PLUS_RUNWARE_API_KEY:'fixture'};
  for (const pricing of [v3, v4, v5, v6]) {
    const config = loadPlusConfig({...env, PLUS_PRICING_FILE:pricingFile(pricing.version)});
    const service = createPlusService({config});
    const {plans, presets, modelPool:{text, image}} = service.catalog();
    for (const tier of ['pro','max','ultra']) for (const mode of modes) {
      const {mainModel} = plusPreparedQuote({tier, mode}, pricing);
      assert.equal(presets[tier][mode].mainModel, mainModel);
      assert.equal(plans[tier].presets[mode].mainModel, mainModel);
      assert.equal(text[mainModel].available, true);
    }
    for (const [previous,current] of replacements) {
      assert.equal(text[current].available, pricing === v6);
      if (pricing === v6) assert.equal(Object.hasOwn(text,previous),false);
      else assert.equal(text[previous].available,true);
      const mainModel = pricing === v6 ? previous : current;
      assert.throws(() => plusPreparedQuote({tier:'pro',mainModel},pricing), /PLUS_MODEL_NOT_AVAILABLE/);
    }
    const available = [...Object.values(text), ...Object.values(image)].filter(model => model.available);
    assert.deepEqual(new Set(available.map(model => model.key)), new Set(pricing.enabledModels));
    assert.equal(text[currentAstra].available, pricing === v5 || pricing === v6);
    if (pricing === v5 || pricing === v6) assert.equal(Object.hasOwn(text, previousAstra), false);
    else assert.equal(text[previousAstra].available, true);
    const disabled = pricing === v5 || pricing === v6 ? previousAstra : currentAstra;
    assert.throws(() => plusPreparedQuote({tier:'max', mainModel:disabled}, pricing), /PLUS_MODEL_NOT_AVAILABLE/);
    config.providerApiKeys.zenmux = '';
    const missingKey = service.catalog().modelPool.text;
    assert.equal(missingKey[currentAstra].available, false);
    assert.equal(Object.hasOwn(missingKey, previousAstra), false);
  }
  const config = loadPlusConfig({...env, PLUS_EXECUTION_MODE:'simulation'});
  const {text, image} = createPlusService({config}).catalog().modelPool;
  assert.equal(text[currentAstra].available, true);
  assert.equal(Object.hasOwn(text, previousAstra), false);
  assert.deepEqual(new Set([...Object.keys(text), ...Object.keys(image)]), new Set(globalV7.enabledModels));
});

// Mirror Core's request envelope: up to two messages, input bytes plus image tokens.
// A managed ZenMux request sets max_tokens=8192. Bailian also meters the thinking budget.
function textCost(model, mode) {
  const limits = v3.transportLimits;
  const input = limits.maxInputBytes + 2 * 1024 + limits.maxImages * limits.maxImageInputTokens;
  const output = model.provider === 'zenmux' ? 8192 : limits.maxOutputTokens + PLUS_PRESETS[mode].pngThinkingBudget;
  const rates = v3.tariff.rates[model.key];
  return Math.ceil(input * rates.input_non_cached.priceMicros / rates.input_non_cached.perUnits
    + output * rates.output_total.priceMicros / rates.output_total.perUnits);
}

function imageCost(pricing, model, size) {
  if (!model) return 0;
  const rates = pricing.tariff.rates[model.key];
  const refs = pricing.transportLimits.maxImages;
  switch (model.billingKind) {
    case 'usd_receipt': return rates['runware_image_' + size.toLowerCase()].priceMicros;
    case 'bailian_qima': return rates.qima_input_2k.priceMicros * refs + rates.qima_output_2k.priceMicros;
    case 'bailian_charged_images': return rates.charged_images.priceMicros;
    case 'ark_seedream_55': return rates.seedream_input_image.priceMicros * refs + rates.seedream_output_uhd.priceMicros;
    default: throw Error('Missing image cost for ' + model.key);
  }
}

test('v3 legacy routes retain their original reservations', () => {
  const pricing = v3;
  assert.equal(pricedTextModels(pricing).length * (1 + pricedImageModels(pricing).length), 224);
  for (const text of pricedTextModels(pricing)) {
    for (const image of [null, ...pricedImageModels(pricing)]) {
      const route = image ? text.key + '|' + image.key : text.key;
      const path = image ? 'png' : 'svg';
      const domesticRoute = domestic.has(text.key) && (!image || domestic.has(image.key));
      const tier = text.minTier === 'plus' && image ? image.minTier : text.minTier;
      const override = pricing.modelTaskCaps[route];
      if (domesticRoute && route !== 'bailian:qwen4-max') assert.equal(override, undefined, route);
      if (route === 'bailian:qwen4-max') assert.equal(override?.fast?.generate, 120);
      if (!image && !domesticRoute) assert.ok(override, route);
      for (const mode of modes) {
        for (const kind of kinds) {
          const credits = (override ?? pricing.taskCaps[path])[mode][kind];
          assert.ok(credits <= SUBSCRIPTION_PLANS[tier].credits * 0.8, route);
          if (domesticRoute) continue;
          // Eight text stages for PNG (planning, styling, observation, decision and input handling).
          // SVG adds first and revised code. PNG generation can render twice, edit once.
          // Complex materials can introduce more calls; Core enforces the remaining budget per call.
          const textMicros = textCost(text, mode) * (image ? 8 : 10);
          for (const size of image?.[kind + 'Sizes'] ?? ['2K']) {
            const imageMicros = imageCost(pricing, image, size) * (kind === 'generate' ? 2 : 1);
            assert.ok(credits * pricing.creditCostMicros >= (textMicros + imageMicros) * 1.125, route);
          }
        }
      }
    }
  }
  const custom = {tier:'max', mainModel:previousAstra, imageModel:'runware:ideogram:4.6@0', imageSize:'4K'};
  const one = plusPreparedQuote(custom, pricing);
  assert.equal(one.credits, pricing.modelTaskCaps[custom.mainModel + '|' + custom.imageModel].fast.generate);
  assert.equal(plusPreparedQuote({...custom, candidates:2, reviews:3}, pricing).credits, 6 * one.credits);
});

function budgetBody(pricing, selection) {
  const quote = plusPreparedQuote(selection, pricing);
  const request = {action:'createJob', outputFormat:quote.path, requirements:'test figure'};
  return plusModelRequest({taskId:'task', runId:'run', request}, quote, {
    apiKeys:{bailian:'fixture', zenmux:'fixture', runware:'fixture'}, operationKey:'test-operation',
    budget:{maxCostMicros:quote.credits * pricing.creditCostMicros, pricingVersion:pricing.version,
      tariff:pricing.tariff, limits:pricing.transportLimits},
  });
}

test('v4 admits a 64 KiB managed Critic through the Core budget and enforces the 128 KiB ceiling', () => {
  assert.equal(v3.transportLimits.maxInputBytes, 32768);
  assert.deepEqual(v4.transportLimits, {...v3.transportLimits, maxInputBytes:131072});
  assert.deepEqual(v4.taskCaps, v3.taskCaps);
  assert.deepEqual(v4.modelTaskCaps['bailian:qwen4-max'], v3.modelTaskCaps['bailian:qwen4-max']);
  const url = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
  for (const path of ['png','svg']) {
    for (const model of ['qwen3.8-flash','qwen4-max']) {
      const selection = {path, mainModel:'bailian:' + model, imageModel:'bailian:qwen-image-3.0-pro'};
      const current = budgetBody(v4, selection), legacy = budgetBody(v3, selection);
      const request = {model, thinking_budget:path === 'png' ? 1024 : 512,
        messages:[{role:'system', content:path === 'png' ? 'PNG visual review AFTER generation' : 'SVG visual AND code review'},
          {role:'user', content:''}]};
      const wire = () => ({method:'POST', body:JSON.stringify(request)});
      const formatted = JSON.parse(boundedPlusTransport(url, wire(), current).init.body);
      assert.equal(formatted.response_format.type, 'json_schema');
      const overhead = Buffer.byteLength(JSON.stringify(formatted.messages)) + Buffer.byteLength(JSON.stringify(formatted.response_format));
      request.messages[1].content = 'a'.repeat(65536 - overhead);
      assert.throws(() => boundedPlusTransport(url, wire(), legacy), /材料超过/);
      const {upperMicros} = boundedPlusTransport(url, wire(), current);
      assert.ok(upperMicros <= current.plusBilling.maxCostMicros);
      if (model === 'qwen4-max') assert.equal(upperMicros, path === 'png' ? 1198080 : 1182720);
      request.messages[1].content += 'a'.repeat(65537);
      assert.throws(() => boundedPlusTransport(url, wire(), current), /材料超过/);
    }
  }
});

test('v4 releases the Gemini 1K reservation after the reported USD 0.047226 receipt', async () => {
  const model = 'google:gemini-nano-banana@3', imageModel = 'runware:' + model;
  const selection = {tier:'pro', mainModel:'zenmux:openai/gpt-6-luna', imageModel, imageSize:'1K', aspectRatio:'auto'};
  const body = budgetBody(v4, selection);
  const db = memoryDb(), budget = createPlusBudget(db), task = {jobId:'test-job', body:{...body, userId:'test-owner'}};
  const taskUUID = '00000000-0000-4000-8000-000000000001';
  const init = {method:'POST', body:JSON.stringify([{taskType:'imageInference', model, taskUUID, positivePrompt:'one diagram',
    resolution:'1K', numberResults:1, includeCost:true}])};
  await budget.prepare(task);
  await budget.claim(task, 'render', OVERSEAS_IMAGE_ENDPOINT, init);
  const held = await db.collection('paperbanana_plus_calls').findOne({_id:'render'});
  assert.equal(held.upperMicros, 840000);
  const receipt = parseRunwareImageReceipt(model, {taskUUID, cost:'0.047226',
    usage:{promptTokensDetails:{textTokens:1669}, completionTokensDetails:{reasoningTokens:1483, imageTokens:1120}}});
  await budget.record(task, 'render', receipt);
  const summary = await budget.summary(task.jobId, task.body.userId);
  assert.equal(summary.complete, true);
  const metered = meterPlusUsage({calls:summary.calls.map(plusProviderUsage), tariff:v4.tariff,
    creditCostMicros:v4.creditCostMicros, maxCredits:body.plusBilling.maxCostMicros / v4.creditCostMicros});
  assert.equal(metered.modelCostMicros, 330582);
  assert.equal(metered.actualCredits, 34);
  assert.ok(metered.modelCostMicros > imageCost(v3, PLUS_MODEL_POOL.image[imageModel], '1K'));
  assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros, 330582);
});

test('v4 size bounds are ordered and cover the reviewed reference and token allowances', () => {
  assert.equal(v4.checkedAt, '2026-12-11');
  for (const [key, model] of Object.entries(OVERSEAS_IMAGE_MODELS)) {
    let previous = 0;
    for (const size of model.generateSizes) {
      const bound = imageCost(v4, PLUS_MODEL_POOL.image[key], size);
      const floor = imageCost(v3, PLUS_MODEL_POOL.image[key], size);
      assert.ok(bound >= previous, key + ' ' + size);
      const fx = v4.tariff.usdExchangeRates.runware.microsPerUsd;
      if (model.modelId.startsWith('google:')) {
        const floorUsd = { '1K':0.0336, '2K':0.0504, '4K':model.modelId.endsWith('@3') ? 0.1134 : 0.0756 }[size];
        const perRef = model.modelId.endsWith('@3') ? 0.00168 : 0.00028;
        assert.ok(bound >= fx * (floorUsd + 4 * perRef + 8192 * (1.5 + 7.5) / 1e6), key);
      } else if (model.modelId.startsWith('openai:')) {
        assert.ok(bound >= floor * 2.5 && bound >= floor + fx * (4096 * 5 + 4 * 2048 * 8) / 1e6, key);
      } else {
        assert.ok(bound >= Math.ceil(floor * 1.5), key);
      }
      previous = bound;
    }
  }
});

// Two four-image observations, one 64 KiB text review, and 16 KiB for each other call.
// PNG has eight text calls. SVG reserves two more for code generation and revision.
function reviewedTextWorkload(pricing, text, path, mode) {
  const rates = pricing.tariff.rates[text.key], limits = pricing.transportLimits;
  const preset = PLUS_PRESETS[mode];
  const thinking = path === 'png' ? preset.pngThinkingBudget : Math.max(...Object.values(preset.svgThinkingBudgets));
  const outputTokens = text.provider === 'zenmux' ? 8192 : limits.maxOutputTokens + (text.thinkingControl === 'budget' ? thinking : 0);
  function bound(bytes, refs) {
    const inputTokens = bytes + 2 * 1024 + refs * limits.maxImageInputTokens;
    return Math.ceil(inputTokens * rates.input_non_cached.priceMicros / rates.input_non_cached.perUnits
      + outputTokens * rates.output_total.priceMicros / rates.output_total.perUnits);
  }
  return bound(65536, 0) + 2 * bound(16384, limits.maxImages) + (path === 'png' ? 5 : 7) * bound(16384, 0);
}

for (const [pricing, routeCount] of [[v4,224], [v5,224], [v6,224], [globalV7,272], [cnV7,8], [cnV8,20]]) {
  test(pricing.version + ' covers ' + routeCount + ' routes at their entry tier with 12.5% overseas headroom', () => {
    const routes = new Set();
    for (const text of pricedTextModels(pricing)) {
      for (const image of [null, ...pricedImageModels(pricing)]) {
        const path = image ? 'png' : 'svg';
        const tier = SUBSCRIPTION_PLANS[image?.minTier]?.credits > SUBSCRIPTION_PLANS[text.minTier].credits ? image.minTier : text.minTier;
        for (const mode of modes) {
          for (const kind of kinds) {
            for (const imageSize of image?.[kind + 'Sizes'] ?? ['2K']) {
              const input = {tier, path, mode, kind, mainModel:text.key, imageModel:image?.key, imageSize};
              const {credits, mainModel, imageModel} = plusPreparedQuote(input, pricing);
              routes.add(imageModel ? mainModel + '|' + imageModel : mainModel);
              assert.ok(credits <= SUBSCRIPTION_PLANS[tier].credits * 0.8, JSON.stringify(input));
              if (tier === 'plus') continue;
              const workload = reviewedTextWorkload(pricing, text, path, mode)
                + imageCost(pricing, image, imageSize) * (kind === 'generate' ? 2 : 1);
              assert.ok(credits * pricing.creditCostMicros >= workload * 1.125, JSON.stringify(input));
            }
          }
        }
      }
    }
    assert.equal(routes.size, routeCount);
    if (pricing === cnV7 || pricing === cnV8) return;
    for (const imageSize of ['1K','2K','4K']) {
      const input = {tier:'pro', mainModel:'zenmux:openai/gpt-6-luna', imageModel:'runware:google:gemini-nano-banana@3', imageSize};
      const one = plusPreparedQuote(input, pricing);
      assert.ok(one.credits >= 350 && one.credits <= 550);
      assert.equal(plusPreparedQuote({...input, candidates:2, reviews:3}, pricing).credits, 6 * one.credits);
    }
  });
}

test('December 31 snapshots share all domestic rates, route caps and unchanged overseas rates', () => {
  assert.deepEqual(cnV8.enabledModels, DOMESTIC_PLUS_MODEL_KEYS);
  assert.deepEqual(globalV7.enabledModels, [...DOMESTIC_PLUS_MODEL_KEYS, ...activeTextKeys, ...Object.keys(OVERSEAS_IMAGE_MODELS)]);
  assert.deepEqual([pricedTextModels(globalV7).length, pricedImageModels(globalV7).length], [17,15]);
  assert.equal(cnV8.tariff.version, 'domestic-20261231-v8');
  assert.equal(globalV7.tariff.version, 'overseas-channels-20261231-v7');
  assert.deepEqual(globalV7.tariff.usdExchangeRates, v6.tariff.usdExchangeRates);
  for (const key of [...activeTextKeys, ...Object.keys(OVERSEAS_IMAGE_MODELS)]) {
    assert.deepEqual(globalV7.tariff.rates[key], v6.tariff.rates[key]);
  }
  for (const [route,caps] of Object.entries(cnV8.modelTaskCaps)) assert.deepEqual(globalV7.modelTaskCaps[route], caps);
  for (const pricing of [cnV8, globalV7]) {
    assert.deepEqual(validatePlusPricing(pricing), pricing);
    assert.equal(pricing.checkedAt, '2026-12-31');
    assert.equal(pricing.creditCostMicros, 10000);
    assert.deepEqual(pricing.transportLimits, v6.transportLimits);
    assert.deepEqual(pricing.taskCaps, v6.taskCaps);
    assert.deepEqual(new Set(Object.keys(pricing.tariff.rates)), new Set(pricing.enabledModels));
    assert.equal(pricing.enabledModels.includes('bailian:qwen-image-3.0-pro'), false);
    for (const key of DOMESTIC_PLUS_MODEL_KEYS) {
      assert.deepEqual(pricing.tariff.rates[key], cnV8.tariff.rates[key]);
      assert.equal((PLUS_MODEL_POOL.text[key] ?? PLUS_MODEL_POOL.image[key]).minTier, 'plus');
    }
    const rates = pricing.tariff.rates;
    assert.equal(rates['ark:doubao-seedream-5-5-261028'].seedream_output_uhd.priceMicros, 520000);
    for (const key of ['bailian:deepseek-v4.1-flash','ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215']) {
      assert.deepEqual(['input_non_cached','input_cached','output_total'].map(u=>rates[key][u].priceMicros),
        key.includes('doubao') ? [3000000,150000,15000000] : [2000000,40000,8000000]);
      for (const rate of Object.values(rates[key])) assert.equal(rate.perUnits, 1000000);
    }
    const qima = rates['bailian:qwen-image-3.5'];
    assert.deepEqual(['qima_input_1k','qima_input_2k','qima_output_1k','qima_output_2k'].map(u=>qima[u].priceMicros),
      [50000,50000,80000,160000]);
  }
});

test('CN v7 and v8 both boot, publish and quote their own image key, rejecting cross-edition tariffs', async () => {
  const env = {SITE_EDITION:'cn', PLUS_ENABLED:'true', PLUS_NEW_TASKS_ENABLED:'true', PLUS_EXECUTION_MODE:'managed',
    PLUS_MODEL_EXECUTION_ENABLED:'true', PLUS_BAILIAN_API_KEY:'fixture', PLUS_ARK_API_KEY:'fixture'};
  assert.equal(loadPlusConfig(env).pricing.version, cnV8.version);
  for (const pricing of [cnV7,cnV8]) {
    const config = loadPlusConfig({...env, PLUS_PRICING_FILE:pricingFile(pricing.version)});
    const membership = {planId:'plus', status:'active', available:2000, cycleId:'test', expiresAt:200000};
    const service = createPlusService({config, secret:'fixture', now:()=>1000, payment:{access:async()=>({})},
      store:{summary:async()=>membership,reconcile:async()=>membership}});
    const {pricingVersion,modelPool} = service.catalog();
    assert.equal(pricingVersion,pricing.version);
    assert.deepEqual([...Object.keys(modelPool.text),...Object.keys(modelPool.image)],pricing.enabledModels);
    const workspace = {taskId:'task',runId:'run',request:{action:'createJob',outputFormat:'png',requirements:'fixture'}};
    const old='bailian:qwen-image-3.0-pro', current='bailian:qwen-image-3.5';
    const imageModel=pricing===cnV7?old:current;
    const quote=await service.quote('owner',{workspace,imageModel});
    assert.equal(quote.pricingVersion,pricing.version);
    assert.equal(quote.spec.imageModel,imageModel);
    await assert.rejects(service.quote('owner',{workspace,imageModel:pricing===cnV7?current:old}),/PLUS_MODEL_NOT_AVAILABLE/);
    assert.throws(()=>createPlusService({config:{siteEdition:'global',pricing}}),/PLUS_PRICING_EDITION_MISMATCH/);
    assert.throws(()=>loadPlusConfig({...env,SITE_EDITION:'global',PLUS_PRICING_FILE:pricingFile(pricing.version)}),/PLUS_PRICING_EDITION_MISMATCH/);
  }
  for (const pricing of [v3,v4,v5,v6,globalV7]) {
    assert.throws(()=>createPlusService({config:{siteEdition:'cn',pricing}}),/PLUS_PRICING_EDITION_MISMATCH/);
    assert.throws(()=>loadPlusConfig({...env,PLUS_PRICING_FILE:pricingFile(pricing.version)}),/PLUS_PRICING_EDITION_MISMATCH/);
  }
});

test('catalog and default quotes agree for every supported tariff, tier and mode', () => {
  for (const pricing of [v3, v4, v5, v6, globalV7, cnV7, cnV8]) {
    const domestic = pricing === cnV7 || pricing === cnV8;
    const current = pricing === globalV7 || pricing === cnV8;
    const config = loadPlusConfig({
      SITE_EDITION: domestic ? 'cn' : 'global', PLUS_PRICING_FILE: pricingFile(pricing.version),
      PLUS_ENABLED:'true', PLUS_EXECUTION_MODE:'managed', PLUS_NEW_TASKS_ENABLED:'true', PLUS_MODEL_EXECUTION_ENABLED:'true',
      PLUS_BAILIAN_API_KEY:'fixture', PLUS_ARK_API_KEY:'fixture', PLUS_ZENMUX_API_KEY:'fixture', PLUS_RUNWARE_API_KEY:'fixture',
    });
    const catalog = createPlusService({config}).catalog();
    assert.equal(catalog.pricingVersion, pricing.version);
    assert.equal(catalog.imageModel, current ? 'qwen-image-3.5' : 'doubao-seedream-5-5-261028');
    assert.deepEqual(Object.keys(catalog.plans), domestic ? ['free','plus','pro','max'] : ['free','plus','pro','max','ultra']);
    for (const tier of catalog.tierOrder.slice(1)) for (const mode of modes) {
      const preset = catalog.presets[tier][mode];
      assert.deepEqual(preset, catalog.plans[tier].presets[mode]);
      const expected = domestic || tier === 'plus'
        ? (current ? 'bailian:' : 'ark:') + catalog.imageModel
        : 'runware:openai:gpt-image@2.6-' + (mode === 'fast' || (tier === 'pro' && mode === 'balanced') ? 'flare' : 'sunburst');
      assert.equal(preset.imageProvider ? preset.imageProvider + ':' + preset.imageModel : preset.imageModel, expected);
      assert.equal(catalog.modelPool.image[expected].available, true);
      const quote = plusPreparedQuote({tier, mode}, config.pricing);
      assert.equal(quote.imageModel, expected);
      const caps = pricing.modelTaskCaps?.[quote.mainModel + '|' + expected] ?? pricing.taskCaps.png;
      assert.equal(quote.credits, caps[mode].generate);
    }
    for (const imageModel of ['ark:doubao-seedream-5-5-261028', 'bailian:wan2.7-image-pro']) {
      assert.equal(catalog.modelPool.image[imageModel].available, true);
      assert.equal(plusPreparedQuote({imageModel}, pricing).imageModel, imageModel);
    }
    if (!current) assert.throws(() => plusPreparedQuote({imageModel:'bailian:qwen-image-3.5'}, pricing), /NOT_AVAILABLE/);
  }
});
