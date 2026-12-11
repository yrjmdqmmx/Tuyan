import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {DOMESTIC_PLUS_MODEL_KEYS, PLUS_MODEL_POOL, PLUS_PRESETS, PLUS_PRODUCT, SUBSCRIPTION_PLANS} from '../../../packages/api/src/plus.mjs';
import {OVERSEAS_TEXT_MODELS, OVERSEAS_IMAGE_MODELS} from '../../../packages/api/src/overseas-channels.mjs';
import {plusPreparedQuote, validatePlusPricing} from '../src/plus-pricing.js';

const pricing = JSON.parse(readFileSync(new URL('../billing/plus-20261211-v3.json', import.meta.url)));
const domestic = new Set(DOMESTIC_PLUS_MODEL_KEYS);
const modes = Object.keys(PLUS_PRESETS);
const kinds = ['generate', 'edit'];

test('v3 pricing loads all 29 models and covers each generated image size at its own rate', () => {
  assert.deepEqual(validatePlusPricing(pricing), pricing);
  assert.equal(pricing.version, 'plus-20261211-v3');
  assert.equal(pricing.validated, true);
  assert.equal(pricing.tariff.version, 'tariff-20261211-v3');
  assert.equal(pricing.creditCostMicros, 10000);
  assert.equal(pricing.creditCostMicros, PLUS_PRODUCT.creditCostMicros);
  assert.equal(pricing.enabledModels.length, 29);
  assert.deepEqual(pricing.enabledModels, [...domestic, ...Object.keys(OVERSEAS_TEXT_MODELS), ...Object.keys(OVERSEAS_IMAGE_MODELS)]);
  assert.deepEqual(new Set(Object.keys(pricing.tariff.rates)), new Set(pricing.enabledModels));
  for (const rates of Object.values(pricing.tariff.rates)) {
    for (const rate of Object.values(rates)) assert.equal(rate.checkedAt, '2026-12-11');
  }
  for (const {key, generateSizes} of Object.values(OVERSEAS_IMAGE_MODELS)) {
    assert.deepEqual(Object.keys(pricing.tariff.rates[key]), generateSizes.map(size => 'runware_image_' + size.toLowerCase()));
  }
});

test('single-candidate tier presets quote on both paths and domestic routes retain the base caps', () => {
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

// Mirror Core's request envelope: up to two messages, input bytes plus image tokens.
// A managed ZenMux request sets max_tokens=8192. Bailian also meters the thinking budget.
function textCost(model, mode) {
  const limits = pricing.transportLimits;
  const input = limits.maxInputBytes + 2 * 1024 + limits.maxImages * limits.maxImageInputTokens;
  const output = model.provider === 'zenmux' ? 8192 : limits.maxOutputTokens + PLUS_PRESETS[mode].pngThinkingBudget;
  const rates = pricing.tariff.rates[model.key];
  return Math.ceil(input * rates.input_non_cached.priceMicros / rates.input_non_cached.perUnits
    + output * rates.output_total.priceMicros / rates.output_total.perUnits);
}

function imageCost(model, size) {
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

test('every selectable route fits its entry tier and covers the calibrated pilot workload', () => {
  for (const text of Object.values(PLUS_MODEL_POOL.text)) {
    for (const image of [null, ...Object.values(PLUS_MODEL_POOL.image)]) {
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
            const imageMicros = imageCost(image, size) * (kind === 'generate' ? 2 : 1);
            assert.ok(credits * pricing.creditCostMicros >= (textMicros + imageMicros) * 1.125, route);
          }
        }
      }
    }
  }
  const custom = {tier:'max', mainModel:'zenmux:openai/gpt-6.2-astra', imageModel:'runware:ideogram:4.6@0', imageSize:'4K'};
  const one = plusPreparedQuote(custom, pricing);
  assert.equal(one.credits, pricing.modelTaskCaps[custom.mainModel + '|' + custom.imageModel].fast.generate);
  assert.equal(plusPreparedQuote({...custom, candidates:2, reviews:3}, pricing).credits, 6 * one.credits);
});
