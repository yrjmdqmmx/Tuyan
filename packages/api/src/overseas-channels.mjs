export const OVERSEAS_TEXT_ENDPOINT = 'https://zenmux.ai/api/v1/chat/completions';
export const OVERSEAS_IMAGE_ENDPOINT = 'https://api.runware.ai/v1';

function catalog(provider, protocol, entries) {
  return Object.freeze(Object.fromEntries(entries.map(({modelId, ...fields}) => {
    const key = provider + ':' + modelId;
    return [key, Object.freeze({key, provider, protocol, modelId, minTier:'pro', hiddenFromPublicByok:true, ...fields})];
  })));
}

const thinkingFloor = {defaultReasoningAware:true, minMaxTokens:2048};
// Claude 5.6 always reasons. Reserve the full optimize/patch allowance even for short prompts.
// The normal generation path still requests 8192 tokens. Leave adaptive effort at its default.
const adaptiveFloor = {...thinkingFloor, minMaxTokens:4096};
export const OVERSEAS_TEXT_MODELS = catalog('zenmux', 'zenmux-openai-chat', [
  {modelId:'anthropic/claude-opus-5.6', label:'Claude Opus 5.6', ...adaptiveFloor},
  {modelId:'anthropic/claude-sonnet-5.6', label:'Claude Sonnet 5.6', ...adaptiveFloor},
  {modelId:'anthropic/claude-opus-5.5', label:'Claude Opus 5.5', retired:true, replacedBy:'zenmux:anthropic/claude-opus-5.6'},
  {modelId:'anthropic/claude-sonnet-5.5', label:'Claude Sonnet 5.5', retired:true, replacedBy:'zenmux:anthropic/claude-sonnet-5.6'},
  {modelId:'anthropic/claude-haiku-5.5', label:'Claude Haiku 5.5'},
  {modelId:'anthropic/claude-fable-5.2', label:'Claude Fable 5.2', minTier:'max'},
  {modelId:'openai/gpt-6.2-sol', label:'GPT-6.2 Sol'},
  {modelId:'openai/gpt-6.3-astra', label:'GPT-6.3 Astra', minTier:'max'},
  // Keep the original identity for v3/v4 pricing, in-flight tasks and receipt reconciliation.
  {modelId:'openai/gpt-6.2-astra', label:'GPT-6.2 Astra', minTier:'max', retired:true, replacedBy:'zenmux:openai/gpt-6.3-astra'},
  {modelId:'openai/gpt-6.1-terra', label:'GPT-6.1 Terra'},
  {modelId:'openai/gpt-6-luna', label:'GPT-6 Luna'},
  {modelId:'google/gemini-4-carbon', label:'Gemini 4 Carbon', ...thinkingFloor},
  {modelId:'google/gemini-4-neon', label:'Gemini 4 Neon', ...thinkingFloor},
  {modelId:'google/gemini-helium', label:'Gemini Helium', ...thinkingFloor},
  {modelId:'google/gemini-4-hydrogen', label:'Gemini 4 Hydrogen', ...thinkingFloor, retired:true, replacedBy:'zenmux:google/gemini-helium'},
  {modelId:'x-ai/grok-4.7', label:'Grok 4.7'},
].map(entry => ({vision:true, reasoning:true, ...entry})));

const small = Object.freeze(['1K','2K']);
const only2k = Object.freeze(['2K']);
const high = Object.freeze(['2K','4K']);
const all = Object.freeze([...small,'4K']);
const resolution = {sizeMode:'resolution', generateSizes:all, editSizes:all, supportsUsage:true, maxReferenceImages:14};
const openaiDimensions = {sizeMode:'dimensions', generateSizes:small, editSizes:small, supportsUsage:true, supportsMask:true, maxReferenceImages:16};
const generateOnly = {sizeMode:'dimensions', generateSizes:only2k, editSizes:Object.freeze([]), generateOnly:true, supportsUsage:false, maxReferenceImages:0};
export const OVERSEAS_IMAGE_MODELS = catalog('runware', 'runware-image-inference', [
  {modelId:'openai:gpt-image@2.6-flare', label:'GPT Image 2.6 Flare', ...openaiDimensions, supportsSvg:true},
  {modelId:'openai:gpt-image@2.6-sunburst', label:'GPT Image 2.6 Sunburst', ...openaiDimensions, supportsSvg:true},
  {modelId:'openai:gpt-image@2.5-flare', label:'GPT Image 2.5 Flare', ...openaiDimensions},
  {modelId:'openai:gpt-image@2.5-sunburst', label:'GPT Image 2.5 Sunburst', ...openaiDimensions},
  {modelId:'google:gemini-nano-banana@3', label:'Gemini Nano Banana 3', ...resolution, supportsMask:true, supportsSvg:true},
  {modelId:'google:nano-banana@2.1', label:'Nano Banana 2.1', ...resolution, supportsMask:false},
  {modelId:'klingai:kling-image@4.0', label:'Kling Image 4.0', sizeMode:'resolution', generateSizes:high, editSizes:high, supportsUsage:false, supportsMask:false, maxReferenceImages:10},
  {modelId:'bfl:flux@3.1-image', label:'FLUX 3.1 Image', sizeMode:'resolution', generateSizes:all, editSizes:all, supportsUsage:false, supportsMask:true, maxReferenceImages:10, maxMaskReferenceImages:9},
  {modelId:'xai:grok-imagine@image-2.0', label:'Grok Imagine Image 2.0', sizeMode:'dimensions', generateSizes:small, editSizes:small, supportsUsage:false, supportsMask:false, maxReferenceImages:5},
  {modelId:'recraft:v4.1-pro@0', label:'Recraft V4.1 Pro', ...generateOnly},
  {modelId:'recraft:v4-pro@vector', label:'Recraft V4 Pro Vector', ...generateOnly, outputFormat:'SVG'},
  {modelId:'ideogram:4.6@0', label:'Ideogram 4.6', sizeMode:'dimensions', generateSizes:all, editSizes:small, supportsUsage:false, maxReferenceImages:4},
]);

export const OVERSEAS_DEFAULT_IMAGE_MODEL = 'runware:openai:gpt-image@2.6-flare';
export const OVERSEAS_EXTREME_IMAGE_MODEL = 'runware:openai:gpt-image@2.6-sunburst';

const preset = (mainModel, imageModel) => Object.freeze({mainModel, imageModel});
const maxPresets = Object.freeze({
  fast: preset('zenmux:anthropic/claude-sonnet-5.6', OVERSEAS_DEFAULT_IMAGE_MODEL),
  balanced: preset('zenmux:anthropic/claude-opus-5.6', OVERSEAS_EXTREME_IMAGE_MODEL),
  extreme: preset('zenmux:anthropic/claude-fable-5.2', OVERSEAS_EXTREME_IMAGE_MODEL),
});
export const OVERSEAS_TIER_PRESETS = Object.freeze({
  pro: Object.freeze({
    fast: preset('zenmux:google/gemini-helium', OVERSEAS_DEFAULT_IMAGE_MODEL),
    balanced: preset('zenmux:anthropic/claude-sonnet-5.6', OVERSEAS_DEFAULT_IMAGE_MODEL),
    extreme: preset('zenmux:anthropic/claude-opus-5.6', OVERSEAS_EXTREME_IMAGE_MODEL),
  }),
  max: maxPresets,
  ultra: maxPresets,
});
function tierPlan(tier, name, priceFen, credits, maxConcurrent) {
  return Object.freeze({
    id: 'tuyan-' + tier, tier, name, priceFen, currency: 'CNY', credits, creditCostMicros: 10000,
    maxConcurrent, period: 'calendar_month', rollover: false, autoRenew: false, sellable: true,
    presets: OVERSEAS_TIER_PRESETS[tier],
  });
}
export const OVERSEAS_TIER_PLANS = Object.freeze({
  pro: tierPlan('pro', 'Pro', 9900, 5000, 2),
  max: tierPlan('max', 'Max', 24900, 13000, 3),
  ultra: tierPlan('ultra', 'Ultra', 59900, 32000, 5),
});

function resolveModel(entries, provider, ref) {
  if (typeof ref === 'string') {
    const key = ref.startsWith(provider + ':') ? ref : provider + ':' + ref;
    if (Object.hasOwn(entries, key)) return entries[key];
  }
  throw Object.assign(new Error('OVERSEAS_UNSUPPORTED_MODEL'), {code:'OVERSEAS_UNSUPPORTED_MODEL', requestState:'not_sent', localInputFailure:true});
}
export const resolveOverseasTextModel = ref => resolveModel(OVERSEAS_TEXT_MODELS, 'zenmux', ref);
export const resolveOverseasImageModel = ref => resolveModel(OVERSEAS_IMAGE_MODELS, 'runware', ref);

const aliases = new Map([['square','1:1'], ['landscape','16:9'], ['portrait','9:16']]);
// Exact verified Runware schema.json oneOf preset tables.
const recraft2K = new Map([
  ['1:1',[2048,2048]], ['16:9',[2688,1536]], ['9:16',[1536,2688]],
  ['4:3',[2432,1792]], ['3:4',[1792,2432]], ['3:2',[2560,1664]], ['2:3',[1664,2560]],
]);
const nanoBanana3 = {
  '1K': new Map([['1:1',[1024,1024]], ['16:9',[1344,756]], ['9:16',[756,1344]], ['4:3',[1152,864]], ['3:4',[864,1152]], ['3:2',[1248,832]], ['2:3',[832,1248]]]),
  '2K': new Map([['1:1',[2048,2048]], ['16:9',[2720,1530]], ['9:16',[1530,2720]], ['4:3',[2336,1752]], ['3:4',[1752,2336]], ['3:2',[2496,1664]], ['2:3',[1664,2496]]]),
  '4K': new Map([['1:1',[4096,4096]], ['16:9',[5440,3060]], ['9:16',[3060,5440]], ['4:3',[4672,3504]], ['3:4',[3504,4672]], ['3:2',[4992,3328]], ['2:3',[3328,4992]]]),
};
const nanoBanana21 = {
  '1K': new Map([['1:1',[1024,1024]], ['16:9',[1376,768]], ['9:16',[768,1376]], ['4:3',[1200,896]], ['3:4',[896,1200]], ['3:2',[1264,848]], ['2:3',[848,1264]]]),
  '2K': new Map([['1:1',[2048,2048]], ['16:9',[2752,1536]], ['9:16',[1536,2752]], ['4:3',[2400,1792]], ['3:4',[1792,2400]], ['3:2',[2528,1696]], ['2:3',[1696,2528]]]),
  '4K': new Map([['1:1',[4096,4096]], ['16:9',[5504,3072]], ['9:16',[3072,5504]], ['4:3',[4800,3584]], ['3:4',[3584,4800]], ['3:2',[5056,3392]], ['2:3',[3392,5056]]]),
};
const klingImage4 = {
  '2K': new Map([['1:1',[2048,2048]], ['16:9',[2720,1536]], ['9:16',[1536,2720]], ['4:3',[2336,1760]], ['3:4',[1760,2336]], ['3:2',[2496,1664]], ['2:3',[1664,2496]]]),
  '4K': new Map([['1:1',[4096,4096]], ['16:9',[5440,3072]], ['9:16',[3072,5440]], ['4:3',[4672,3520]], ['3:4',[3520,4672]], ['3:2',[4992,3328]], ['2:3',[3328,4992]]]),
};
const grokImagine2 = {
  '1K': new Map([['1:1',[1024,1024]], ['16:9',[1280,720]], ['9:16',[720,1280]], ['4:3',[1152,864]], ['3:4',[864,1152]], ['3:2',[1248,832]], ['2:3',[832,1248]]]),
  '2K': new Map([['1:1',[2048,2048]], ['16:9',[2816,1584]], ['9:16',[1584,2816]], ['4:3',[2368,1776]], ['3:4',[1776,2368]], ['3:2',[2496,1664]], ['2:3',[1664,2496]]]),
};
export function runwareDimensionsFor(model, aspectRatio, imageSize) {
  const entry = resolveOverseasImageModel(typeof model === 'string' ? model : model?.key);
  const ratio = aliases.get(aspectRatio) ?? aspectRatio;
  if (!recraft2K.has(ratio) || !entry.generateSizes.includes(imageSize)) {
    throw Object.assign(new Error('OVERSEAS_UNSUPPORTED_DIMENSIONS'), {requestState:'not_sent', localInputFailure:true});
  }
  if (entry.modelId.startsWith('recraft:')) {
    const [width,height] = recraft2K.get(ratio);
    return {width, height};
  }
  if (entry.modelId === 'google:gemini-nano-banana@3') {
    const [width,height] = nanoBanana3[imageSize].get(ratio);
    return {width, height};
  }
  if (entry.modelId === 'google:nano-banana@2.1') {
    const [width,height] = nanoBanana21[imageSize].get(ratio);
    return {width, height};
  }
  if (entry.modelId === 'klingai:kling-image@4.0') {
    const [width,height] = klingImage4[imageSize].get(ratio);
    return {width, height};
  }
  if (entry.modelId === 'xai:grok-imagine@image-2.0') {
    const [width,height] = grokImagine2[imageSize].get(ratio);
    return {width, height};
  }
  const edge = {'1K':1024, '2K':2048, '4K':4096}[imageSize];
  const [w,h] = ratio.split(':').map(Number);
  // GPT-Image requires a minimum canvas area, including on wide 1K canvases.
  const scale = Math.max(edge / Math.max(w,h), entry.modelId.startsWith('openai:') ? Math.sqrt(655360 / (w*h)) : 0);
  return {width:Math.ceil(w*scale/32)*32, height:Math.ceil(h*scale/32)*32};
}

// Parse exponent notation too: JSON numbers below 1e-6 stringify that way.
// Reject fractional nano-USD and unsafe integers instead of rounding an invoice.
export function parseUsdCost(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value);
  if (text.length > 128) return null;
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? '';
  const digits = (match[1] + fraction).replace(/^0+/, '');
  if (!digits) return {costUsd:'0', costNanoUsd:0, costMicroUsdCeil:0};
  const significant = digits.replace(/0+$/, '');
  const shift = Number(match[3] ?? 0) - fraction.length + 9 + digits.length - significant.length;
  if (shift < 0 || significant.length + shift > 16) return null;
  const nano = BigInt(significant) * 10n ** BigInt(shift);
  if (nano > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const decimal = nano.toString().padStart(10, '0');
  const fractionalDigits = decimal.slice(-9).replace(/0+$/, '');
  return {costUsd:decimal.slice(0,-9) + (fractionalDigits ? '.' + fractionalDigits : ''), costNanoUsd:Number(nano), costMicroUsdCeil:Number((nano + 999n) / 1000n)};
}

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const id = value => typeof value === 'string' && value.trim() ? value : null;

export function parseZenMuxChatReceipt(modelId, responseData) {
  const u = responseData?.usage;
  const prompt = u?.prompt_tokens_details;
  const completion = u?.completion_tokens_details;
  const requestId = id(responseData?.id);
  const cost = parseUsdCost(u?.cost);
  const reportedCost = cost && u.cost_details && typeof u.cost_details === 'object' && !Array.isArray(u.cost_details)
    ? {...cost, details:u.cost_details} : cost;
  return {
    state:requestId && reportedCost ? 'confirmed' : 'unknown', provider:'zenmux', modelId, requestId,
    usage:{promptTokens:count(u?.prompt_tokens), completionTokens:count(u?.completion_tokens), totalTokens:count(u?.total_tokens),
      cachedTokens:count(prompt?.cached_tokens), reasoningTokens:count(completion?.reasoning_tokens),
      cacheWrite5mTokens:count(prompt?.ephemeral_5m_input_tokens), cacheWrite1hTokens:count(prompt?.ephemeral_1h_input_tokens)},
    reportedCost,
  };
}

export function parseRunwareImageReceipt(modelId, row) {
  const u = row?.usage;
  const requestId = id(row?.taskUUID);
  const reportedCost = parseUsdCost(row?.cost);
  return {
    state:requestId && reportedCost ? 'confirmed' : 'unknown', provider:'runware', modelId, requestId,
    imageUUID:id(row?.imageUUID), imageURL:id(row?.imageURL), seed:count(row?.seed),
    usage:u && typeof u === 'object' && !Array.isArray(u) ? {
      promptTokens:count(u.promptTokens), completionTokens:count(u.completionTokens), totalTokens:count(u.totalTokens),
      textInputTokens:count(u.promptTokensDetails?.textTokens), imageInputTokens:count(u.promptTokensDetails?.imageTokens),
      imageOutputTokens:count(u.completionTokensDetails?.imageTokens), reasoningTokens:count(u.completionTokensDetails?.reasoningTokens),
    } : null,
    reportedCost,
  };
}
