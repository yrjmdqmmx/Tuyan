import {OVERSEAS_TEXT_MODELS, OVERSEAS_IMAGE_MODELS, OVERSEAS_TIER_PLANS} from './overseas-channels.mjs';

export const SUBSCRIPTION_TIER_ORDER = Object.freeze(['free', 'plus', 'pro', 'max', 'ultra']);
export const PLUS_PRODUCT = Object.freeze({
  id: 'tuyan-plus', name: 'Plus', priceFen: 3900, currency: 'CNY', credits: 2000,
  creditCostMicros: 10000, period: 'calendar_month', rollover: false, autoRenew: false,
});
export const PLUS_PRESET_VERSION = 'tuyan-sub-20261210-v3';
export const PLUS_CONTRACT_VERSION = 3;
export const PLUS_VECTOR_STRATEGY_VERSION = 1;
export const PLUS_VECTOR_ENGINES = Object.freeze(['auto','plot','elk','smiles','llm-svg','graphviz']);
export const PLUS_DEFAULT_IMAGE_PROVIDER = 'bailian';
export const PLUS_IMAGE_MODEL = 'qwen-image-3.5';
const seedream = 'doubao-seedream-5-5-261028';
const sizes = Object.freeze(['1K', '2K']);
function textModel(provider, modelId, label, {
  protocol = provider === 'bailian' ? 'bailian-openai-chat' : 'openai-chat-completions',
  thinkingControl = 'budget', jsonSchema = true,
} = {}) {
  return {provider, modelId, label, protocol, thinkingControl, jsonSchema};
}
// Ark uses Chat Completions on the wire, but Core binds thinking snapshots
// to the provider-specific protocol in its model registry.
export const plusThinkingProtocol = model => model.provider === 'ark' && model.protocol === 'openai-chat-completions'
  ? 'ark-openai-chat' : model.protocol;
function imageModel(provider, modelId, label, billingKind, {generateSizes=sizes, editSizes=sizes, retired=false}={}) {
  return {provider, modelId, label, billingKind, generateSizes, editSizes, ...(retired && {retired}),
    protocol:provider==='ark'?'ark-images':'bailian-multimodal-generation'};
}
function pool(entries) {
  return Object.freeze(Object.fromEntries(entries.map(entry => {
    const key = entry.provider + ':' + entry.modelId;
    return [key, Object.freeze({...entry, key, minTier:'plus'})];
  })));
}
const domestic = {
  text: pool([
    textModel('bailian','qwen4-max','Qwen4 Max'),
    textModel('bailian','qwen3.8-flash','Qwen3.8 Flash'),
    textModel('bailian','deepseek-v4.1-flash','DeepSeek V4.1 Flash',{thinkingControl:'none'}),
    textModel('ark','kimi-k3-2-flash-261221','Kimi K3.2 Flash',{thinkingControl:'none',jsonSchema:false}),
    textModel('ark','doubao-seed-2-2-turbo-261215','Doubao Seed 2.2 Turbo',{thinkingControl:'none',jsonSchema:false}),
  ]),
  image: pool([
    imageModel('ark',seedream,'Seedream 5.5','ark_seedream_55'),
    imageModel(PLUS_DEFAULT_IMAGE_PROVIDER,PLUS_IMAGE_MODEL,'Qwen Image 3.5','bailian_qima'),
    imageModel('bailian','qwen-image-3.0-pro','Qwen Image 3.0 Pro','bailian_qima',{retired:true}),
    imageModel('bailian','wan2.7-image-pro','Wan 2.7 Image Pro','bailian_charged_images',{generateSizes:Object.freeze([...sizes,'4K'])}),
  ]),
};
export const DOMESTIC_PLUS_MODEL_KEYS = Object.freeze([...Object.values(domestic.text), ...Object.values(domestic.image)]
  .filter(model => !model.retired).map(model => model.key));
export const LEGACY_CN_V7_MODEL_KEYS = Object.freeze([
  'bailian:qwen4-max', 'bailian:qwen3.8-flash', 'ark:doubao-seedream-5-5-261028',
  'bailian:qwen-image-3.0-pro', 'bailian:wan2.7-image-pro',
]);
function managedPool(domesticModels, overseasModels) {
  return Object.freeze({...domesticModels, ...Object.fromEntries(Object.entries(overseasModels).map(([key, model]) =>
    [key, Object.freeze({...model, billingKind:'usd_receipt'})]))});
}
export const PLUS_MODEL_POOL = Object.freeze({
  text: managedPool(domestic.text, OVERSEAS_TEXT_MODELS),
  image: managedPool(domestic.image, OVERSEAS_IMAGE_MODELS),
});
// Preserve both model identities on a signed quote and on replay. The model
// may be selected only with its own reviewed tariff, never by rewriting a key.
const previousAstra = 'zenmux:openai/gpt-6.2-astra';
const currentAstra = OVERSEAS_TEXT_MODELS[previousAstra].replacedBy;
const preV6 = new Set(['plus-20261211-v3', 'plus-20261211-v4', 'plus-20261214-v5']);
const v6 = 'plus-20261225-v6';
const previousFlagships = new Map(Object.values(OVERSEAS_TEXT_MODELS)
  .filter(model => model.retired && model.key !== previousAstra)
  .map(model => [model.replacedBy, model.key]));
export function matchesPlusModelPricing(key, version) {
  if (isCnPricingVersion(version)) return domesticKeysForPricing(version).includes(key);
  const entry = PLUS_MODEL_POOL.text[key] ?? PLUS_MODEL_POOL.image[key];
  if (!entry || entry.key !== key) return false;
  if (version === 'plus-20261231-v7') return !entry.retired;
  if (entry.minTier === 'plus' && (preV6.has(version) || version === v6)) return LEGACY_CN_V7_MODEL_KEYS.includes(key);
  if (key === previousAstra) return version === 'plus-20261211-v3' || version === 'plus-20261211-v4';
  if (key === currentAstra) return version === 'plus-20261214-v5' || version === v6;
  if (previousFlagships.has(key)) return version === v6;
  if (OVERSEAS_TEXT_MODELS[key]?.retired) return preV6.has(version);
  return true;
}
function resolveModel(entries, ref) {
  if (typeof ref === 'string') {
    if (Object.hasOwn(entries,ref)) return entries[ref];
    const matches = Object.values(entries).filter(entry => entry.modelId === ref);
    if (matches.length === 1) return matches[0];
  }
  throw Object.assign(Error('PLUS_UNSUPPORTED_MODEL'), {code:'PLUS_UNSUPPORTED_MODEL', status:400});
}
export const resolvePlusTextModel = ref => resolveModel(PLUS_MODEL_POOL.text,ref);
export const resolvePlusImageModel = ref => resolveModel(PLUS_MODEL_POOL.image,ref);
const svgStages = (material,plan,code,observation,review) => Object.freeze({material,plan,code,observation,review});
function preset(label, mainModel, pngThinkingBudget, svgThinkingBudgets) {
  return Object.freeze({label, mainProvider:'bailian', mainModel, imageProvider:PLUS_DEFAULT_IMAGE_PROVIDER,
    imageModel:PLUS_IMAGE_MODEL, pngThinkingBudget, svgThinkingBudgets});
}
export const PLUS_PRESETS = Object.freeze({
  fast: preset('快速','qwen3.8-flash',1024,svgStages(512,1024,1024,512,512)),
  balanced: preset('均衡','qwen4-max',1024,svgStages(1024,2048,4096,512,1024)),
  extreme: preset('极致','qwen4-max',4096,svgStages(1024,4096,8192,1024,2048)),
});
export const SUBSCRIPTION_PLANS = Object.freeze({
  free: Object.freeze({...PLUS_PRODUCT, id:'tuyan-free', tier:'free', name:'Free', status:'active', sellable:false, priceFen:0, credits:0, period:null, maxConcurrent:0, managedExecution:false}),
  plus: Object.freeze({...PLUS_PRODUCT, tier:'plus', status:'active', sellable:true, maxConcurrent:1, managedExecution:true, presets:PLUS_PRESETS}),
  ...Object.fromEntries(Object.entries(OVERSEAS_TIER_PLANS).map(([tier, plan]) =>
    [tier, Object.freeze({...plan, status:'active', managedExecution:true})])),
});
// Historical tariffs and paid cycles retain their original terms. An Ultra
// cycle can still use domestic presets, but cannot be purchased again.
export const CN_PRICING_VERSION = 'plus-cn-20261231-v8';
export const CN_PRICING_VERSIONS = Object.freeze(['plus-cn-20261225-v7', CN_PRICING_VERSION]);
export const isCnPricingVersion = version => CN_PRICING_VERSIONS.includes(version);
export const domesticKeysForPricing = version => version === 'plus-cn-20261225-v7' ? LEGACY_CN_V7_MODEL_KEYS : DOMESTIC_PLUS_MODEL_KEYS;
export const CN_TIER_ORDER = Object.freeze(['free','plus','pro','max']);
function domesticPlan(tier, priceFen, credits, maxConcurrent) {
  return Object.freeze({...SUBSCRIPTION_PLANS[tier], priceFen, credits, maxConcurrent,
    period:'30_days', periodDays:30, autoRenew:false, rollover:false, presets:PLUS_PRESETS});
}
export const CN_PLANS = Object.freeze({
  free: SUBSCRIPTION_PLANS.free,
  plus: domesticPlan('plus', 2900, 2000, 1),
  pro: domesticPlan('pro', 7900, 6000, 2),
  max: domesticPlan('max', 19900, 16000, 4),
});
// Only omitted choices follow the loaded tariff. Never translate an explicit model
// key on a signed quote, a stored operation or an idempotent retry.
const seedreamPresets = Object.freeze(Object.fromEntries(Object.entries(PLUS_PRESETS).map(([mode, preset]) =>
  [mode, Object.freeze({...preset, imageProvider:'ark', imageModel:seedream})])));
const domesticReplay = Object.freeze({...CN_PLANS,
  ultra:Object.freeze({...SUBSCRIPTION_PLANS.ultra, sellable:false, presets:seedreamPresets})});
function withSeedream(plans) {
  return Object.freeze(Object.fromEntries(Object.entries(plans).map(([tier, plan]) =>
    [tier, plan.presets === PLUS_PRESETS ? Object.freeze({...plan, presets:seedreamPresets}) : plan])));
}
const domesticV7 = withSeedream(domesticReplay);
const globalV6 = withSeedream(SUBSCRIPTION_PLANS);
const previousPlans = Object.freeze(Object.fromEntries(Object.entries(globalV6).map(([tier, plan]) => {
  if (!Object.hasOwn(OVERSEAS_TIER_PLANS, tier)) return [tier, plan];
  const presets = Object.fromEntries(Object.entries(plan.presets).map(([mode, preset]) => [
    mode, Object.freeze({...preset, mainModel:previousFlagships.get(preset.mainModel) ?? preset.mainModel}),
  ]));
  return [tier, Object.freeze({...plan, presets:Object.freeze(presets)})];
})));
export function plusPlansForPricing(version) {
  if (version === 'plus-cn-20261225-v7') return domesticV7;
  if (version === CN_PRICING_VERSION) return domesticReplay;
  if (version === v6) return globalV6;
  return preV6.has(version) ? previousPlans : SUBSCRIPTION_PLANS;
}
export function plusOptimizeSpec(input = {}, pricingVersion) {
  const {tier = 'plus', mode = 'fast'} = input;
  if (typeof tier !== 'string' || !Object.hasOwn(SUBSCRIPTION_PLANS, tier) || !SUBSCRIPTION_PLANS[tier].managedExecution)
    throw Object.assign(Error('PLUS_INVALID_TIER'), {code:'PLUS_INVALID_TIER', status:400});
  if (typeof mode !== 'string' || !Object.hasOwn(PLUS_PRESETS, mode))
    throw Object.assign(Error('PLUS_OPTIMIZE_INVALID_INPUT'), {code:'PLUS_OPTIMIZE_INVALID_INPUT', status:400});
  const {mainModel = plusPlansForPricing(pricingVersion)[tier].presets[mode].mainModel} = input;
  const text = resolvePlusTextModel(mainModel);
  if (SUBSCRIPTION_TIER_ORDER.indexOf(text.minTier) > SUBSCRIPTION_TIER_ORDER.indexOf(tier))
    throw Object.assign(Error('PLUS_UNSUPPORTED_MODEL'), {code:'PLUS_UNSUPPORTED_MODEL', status:400});
  return {kind:'optimize', tier, mode, mainModel:text.key};
}
export function plusTaskSpec(input={}, pricingVersion) {
  const {tier='plus',path='png',mode='fast',kind='generate',candidates=1,reviews=1,imageSize='2K',aspectRatio='landscape'}=input;
  if(!['png','svg'].includes(path)||typeof mode!=='string'||!Object.hasOwn(PLUS_PRESETS,mode)||!['generate','edit'].includes(kind))throw Error('PLUS_INVALID_TASK');
  if(!Number.isSafeInteger(candidates)||candidates<1||candidates>6||!Number.isSafeInteger(reviews)||reviews<1||reviews>5)throw Error('PLUS_INVALID_COUNTS');
  if(kind==='edit'&&candidates!==1)throw Error('PLUS_EDIT_SINGLE_CANDIDATE');
  if(typeof aspectRatio!=='string'||aspectRatio.length>32||path==='svg'&&!['1K','2K','4K'].includes(imageSize))throw Error('PLUS_INVALID_DIMENSIONS');
  if(typeof tier!=='string'||!Object.hasOwn(SUBSCRIPTION_PLANS,tier)||!SUBSCRIPTION_PLANS[tier].managedExecution)throw Error('PLUS_INVALID_TIER');
  const preset=plusPlansForPricing(pricingVersion)[tier].presets[mode];
  const {mainModel=preset.mainModel,imageModel=preset.imageModel}=input;
  const text=resolvePlusTextModel(mainModel), image=resolvePlusImageModel(imageModel);
  if([text,image].some(model=>SUBSCRIPTION_TIER_ORDER.indexOf(model.minTier)>SUBSCRIPTION_TIER_ORDER.indexOf(tier))) {
    throw Object.assign(Error('PLUS_UNSUPPORTED_MODEL'), {code:'PLUS_UNSUPPORTED_MODEL', status:400});
  }
  const spec={tier,path,mode,kind,candidates,reviews,imageSize,aspectRatio,mainModel:text.key};
  const strategy=input.plusVectorStrategyVersion;
  const smart=input.workspace?.request?.generationPath==='smart-v2';
  if(strategy!==undefined||smart){
    if(path!=='svg'||kind!=='generate'||strategy!==undefined&&strategy!==PLUS_VECTOR_STRATEGY_VERSION||
      input.workspace&&!smart)throw Object.assign(Error('PLUS_INVALID_VECTOR_STRATEGY'),{code:'PLUS_INVALID_VECTOR_STRATEGY',status:400});
    // Only a tier preset or its explicitly supported Astra option can be
    // bound by the Gateway. The workspace itself never supplies a route.
    const allowed = isCnPricingVersion(pricingVersion) ? [resolvePlusTextModel(preset.mainModel).key] : [
      resolvePlusTextModel(SUBSCRIPTION_PLANS[tier].presets[mode].mainModel).key,
      resolvePlusTextModel(previousPlans[tier].presets[mode].mainModel).key, currentAstra, previousAstra];
    if(!allowed.includes(text.key) || input.imageModel!==undefined)
      throw Object.assign(Error('PLUS_INVALID_VECTOR_STRATEGY'),{code:'PLUS_INVALID_VECTOR_STRATEGY',status:400});
    return {...spec,plusVectorStrategyVersion:PLUS_VECTOR_STRATEGY_VERSION};
  }
  if(path==='svg')return spec;
  if(kind==='edit'&&image.generateOnly||!(kind==='edit'?image.editSizes:image.generateSizes).includes(imageSize))throw Error('PLUS_UNSUPPORTED_MODEL_DIMENSIONS');
  return {...spec,imageModel:image.key};
}
// Fixture-only values exercise reservation/settlement. Never publish these as
// actual charges, infer provider cost, or enable paid dispatch from this table.
export function plusSimulationQuote(input, pricingVersion) {
  const spec=plusTaskSpec(input, pricingVersion), base={png:{fast:80,balanced:150,extreme:210},svg:{fast:60,balanced:120,extreme:180}};
  return {...spec,credits:base[spec.path][spec.mode]*spec.candidates*spec.reviews,pricingVersion:'simulation-only-v1',simulation:true};
}
