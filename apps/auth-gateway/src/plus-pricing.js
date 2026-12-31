import {plusWorkspaceRequest} from '../../../packages/api/src/plus-request.mjs';
import {isPatchPricingVersion} from '../../../packages/api/src/plus-patch.mjs';
import {meterPlusUsage,reviewedUsdRate,runwareBoundUnit} from '../../../packages/api/src/plus-metering.mjs';
import {plusPlansForPricing,matchesPlusModelPricing, isCnPricingVersion, domesticKeysForPricing, PLUS_MODEL_POOL, PLUS_PRESETS, plusOptimizeSpec, plusTaskSpec} from '../../../packages/api/src/plus.mjs';

const models = {...PLUS_MODEL_POOL.text, ...PLUS_MODEL_POOL.image};
const units = {
  text: ['input_non_cached', 'input_cached', 'output_total'],
  bailian_qima: ['qima_input_1k', 'qima_input_2k', 'qima_output_1k', 'qima_output_2k'],
  bailian_charged_images: ['charged_images'],
  ark_seedream_55: ['seedream_input_image', 'seedream_output_std', 'seedream_output_hd', 'seedream_output_uhd'],
};
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const invalid = () => { throw Error('PLUS_PRICING_NOT_VALIDATED'); };

export function enabledPlusModels(pricing) {
  return pricing.enabledModels === undefined ? domesticKeysForPricing(pricing.version) : pricing.enabledModels;
}

// A pricing document can contain historical rates. Only the selected route
// must match the loaded version when publishing availability or reserving.
export function isPlusModelEnabled(pricing, key) {
  return matchesPlusModelPricing(key, pricing.version) && enabledPlusModels(pricing).includes(key);
}

export function assertPlusPricingEdition(pricing, siteEdition) {
  if (!pricing || !siteEdition) return;
  const domestic = siteEdition === 'cn';
  const keys = domesticKeysForPricing(pricing.version);
  // During a rolling deployment only a complete, edition-matched snapshot may serve new work.
  if (domestic !== isCnPricingVersion(pricing.version) ||
      (!domestic && pricing.version?.startsWith('plus-cn-')) ||
      (domestic && (enabledPlusModels(pricing).length !== keys.length ||
        !keys.every(key => isPlusModelEnabled(pricing, key))))) {
    throw Error('PLUS_PRICING_EDITION_MISMATCH');
  }
}

function validateModelRates(entry, tariff) {
  const overseas = entry.billingKind === 'usd_receipt';
  const rates = tariff.rates?.[entry.key] ?? (!overseas && tariff.rates?.[entry.modelId]);
  if (overseas && !reviewedUsdRate(tariff.usdExchangeRates?.[entry.provider])) invalid();
  const kind = entry.billingKind || 'text';
  const required = !overseas ? units[kind] : entry.provider === 'zenmux' ? (rates?.input_cached !== undefined ? units.text : ['input_non_cached','output_total'])
    : entry.generateSizes.map(size => runwareBoundUnit(rates, size));
  for (const unit of required) {
    const rate = rates?.[unit];
    if (!rate || !Number.isSafeInteger(rate.priceMicros) || rate.priceMicros < (overseas ? 1 : 0) ||
        !positiveInteger(rate.perUnits) || !/^https:\/\//.test(rate.source || '') ||
        !/^\d{4}-\d{2}-\d{2}$/.test(rate.checkedAt || '')) invalid();
  }
  function checkOrder(lower, higher) {
    if (BigInt(lower.priceMicros) * BigInt(higher.perUnits) >
        BigInt(higher.priceMicros) * BigInt(lower.perUnits)) invalid();
  }
  if (required.includes('input_cached')) checkOrder(rates.input_cached, rates.input_non_cached);
  if (kind === 'bailian_qima') {
    checkOrder(rates.qima_input_1k, rates.qima_input_2k);
    checkOrder(rates.qima_output_1k, rates.qima_output_2k);
  }
  if (kind === 'ark_seedream_55') {
    checkOrder(rates.seedream_output_std, rates.seedream_output_hd);
    checkOrder(rates.seedream_output_hd, rates.seedream_output_uhd);
  }
}

function validateCaps(caps, creditCostMicros) {
  for (const mode of Object.keys(PLUS_PRESETS)) {
    for (const kind of ['generate', 'edit']) {
      const cap = caps?.[mode]?.[kind];
      // The largest supported quote covers six candidates and five reviews.
      if (!positiveInteger(cap) || BigInt(cap) * 30n * BigInt(creditCostMicros) > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
    }
  }
}

export function validatePlusPricing(value) {
  const reviewedVersion = version => typeof version === 'string' && version.trim() && version !== 'UNVALIDATED';
  if (!reviewedVersion(value?.version) || value.validated === false || value.tariff?.validated !== true ||
      !reviewedVersion(value.tariff.version) || !positiveInteger(value.creditCostMicros) ||
      value.transportLimits?.validated !== true) invalid();
  for (const field of ['maxInputBytes', 'maxImages', 'maxImageInputTokens', 'maxOutputTokens']) {
    if (!positiveInteger(value.transportLimits[field])) invalid();
  }
  if (value.transportLimits.maxOutputTokens <= 8192) invalid();

  const enabled = enabledPlusModels(value);
  if (!Array.isArray(enabled) || new Set(enabled).size !== enabled.length) invalid();
  for (const preset of Object.values(plusPlansForPricing(value.version).plus.presets)) {
    if (!enabled.includes(preset.mainProvider + ':' + preset.mainModel) ||
        !enabled.includes(preset.imageProvider + ':' + preset.imageModel)) invalid();
  }
  for (const key of enabled) {
    if (typeof key !== 'string' || !Object.hasOwn(models, key)) invalid();
    validateModelRates(models[key], value.tariff);
  }

  for (const path of ['png', 'svg']) validateCaps(value.taskCaps?.[path], value.creditCostMicros);
  // Exact overrides use textKey for SVG and textKey|imageKey for PNG.
  if (value.modelTaskCaps !== undefined) {
    if (!value.modelTaskCaps || typeof value.modelTaskCaps !== 'object' || Array.isArray(value.modelTaskCaps)) invalid();
    for (const [route, caps] of Object.entries(value.modelTaskCaps)) {
      const keys = route.split('|');
      if (keys.length > 2 || !Object.hasOwn(PLUS_MODEL_POOL.text, keys[0]) ||
          (keys.length === 2 && !Object.hasOwn(PLUS_MODEL_POOL.image, keys[1])) ||
          !keys.every(key => enabled.includes(key))) invalid();
      validateCaps(caps, value.creditCostMicros);
    }
  }
  return structuredClone(value);
}

export function plusPreparedQuote(input, pricing) {
  const spec = plusTaskSpec(input, pricing?.version);
  // Validate the managed route before selecting the existing SVG tariff.
  // Vector compilers are local and do not introduce a chargeable model role.
  if(spec.plusVectorStrategyVersion && !plusWorkspaceRequest(input.workspace,spec,pricing?.version))
    throw Object.assign(Error('PLUS_WORKSPACE_REQUIRED'),{code:'PLUS_WORKSPACE_REQUIRED',status:400});
  validatePlusPricing(pricing);
  const selected = spec.imageModel ? [spec.mainModel, spec.imageModel] : [spec.mainModel];
  if (!selected.every(key => isPlusModelEnabled(pricing, key))) {
    throw Object.assign(Error('PLUS_MODEL_NOT_AVAILABLE'), {code: 'PLUS_MODEL_NOT_AVAILABLE', status: 409});
  }
  const caps = pricing.modelTaskCaps?.[selected.join('|')] ?? pricing.taskCaps[spec.path];
  const credits = caps[spec.mode][spec.kind] * spec.candidates * spec.reviews;
  return {...spec, credits, pricingVersion: pricing.version, simulation: false};
}

export function plusOptimizeQuote(input, request, pricing) {
  const spec = plusOptimizeSpec(input, pricing?.version);
  validatePlusPricing(pricing);
  if (!isPlusModelEnabled(pricing, spec.mainModel))
    throw Object.assign(Error('PLUS_MODEL_NOT_AVAILABLE'), {code:'PLUS_MODEL_NOT_AVAILABLE', status:409});
  const text = PLUS_MODEL_POOL.text[spec.mainModel];
  const transport = pricing.transportLimits;
  const patch = input.kind === 'patch';
  if (patch && !isPatchPricingVersion(pricing.version)) invalid();
  const hasMaterials = !patch && request.materialFiles.length > 0;
  // Core embeds the inputs as JSON in a chat message, then JSON-encodes the wire body.
  const textInput = patch ? {...request,previewPngBase64:undefined} : request.inputs;
  const inputPayloadBytes = Buffer.byteLength(JSON.stringify(JSON.stringify(textInput)));
  const images = patch ? Number(Boolean(request.previewPngBase64)) : hasMaterials ? transport.maxImages : 0;
  if (images > transport.maxImages) invalid();
  const limits = {...transport,
    maxImages:images,
    maxInputBytes:hasMaterials ? transport.maxInputBytes : Math.min(transport.maxInputBytes, Math.max(32768, inputPayloadBytes + 16384)),
    maxOutputTokens:Math.max(text.minMaxTokens ?? 1, Math.min(4096, transport.maxOutputTokens)),
  };
  const thinking = text.thinkingControl === 'budget' ? Math.min(1024, PLUS_PRESETS[spec.mode].pngThinkingBudget) : 0;
  const items = [
    {unit:'input_non_cached', quantity:limits.maxInputBytes + 2 * 1024 + limits.maxImages * limits.maxImageInputTokens},
    {unit:'output_total', quantity:limits.maxOutputTokens + thinking},
  ];
  const upper = meterPlusUsage({calls:[{state:'confirmed', evidence:'provider_usage', receiptId:'upper-bound-only', modelKey:text.key, modelId:text.modelId, items}],
    tariff:pricing.tariff, creditCostMicros:pricing.creditCostMicros, maxCredits:Number.MAX_SAFE_INTEGER});
  if (upper.billing !== 'confirmed_usage') invalid();
  const credits = Math.max(1, upper.actualCredits);
  if (credits > plusPlansForPricing(pricing.version)[spec.tier].credits) throw Object.assign(Error('PLUS_INSUFFICIENT_CREDITS'), {code:'PLUS_INSUFFICIENT_CREDITS', status:409});
  const maxCostMicros = credits * pricing.creditCostMicros;
  if (!Number.isSafeInteger(maxCostMicros) || maxCostMicros < upper.modelCostMicros) invalid();
  return {credits, limits, maxCostMicros};
}
