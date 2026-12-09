export const SUBSCRIPTION_TIER_ORDER = Object.freeze(['free', 'plus', 'pro', 'max', 'ultra']);
export const PLUS_PRODUCT = Object.freeze({
  id: 'tuyan-plus', name: 'Plus', priceFen: 3900, currency: 'CNY', credits: 2000,
  creditCostMicros: 10000, period: 'calendar_month', rollover: false, autoRenew: false,
});
function subscriptionPlan(tier, name, fields) {
  return Object.freeze({...PLUS_PRODUCT, id: 'tuyan-' + tier, tier, name, status: 'planned',
    sellable: false, priceFen: null, credits: null, maxConcurrent: null, managedExecution: false, ...fields});
}
export const SUBSCRIPTION_PLANS = Object.freeze({
  free: subscriptionPlan('free', 'Free', {status:'active', priceFen:0, credits:0, period:null, maxConcurrent:0}),
  plus: subscriptionPlan('plus', 'Plus', {...PLUS_PRODUCT, status:'active', sellable:true, maxConcurrent:1, managedExecution:true}),
  pro: subscriptionPlan('pro', 'Pro'), max: subscriptionPlan('max', 'Max'), ultra: subscriptionPlan('ultra', 'Ultra'),
});
export const PLUS_PRESET_VERSION = 'tuyan-plus-20261209-v2';
export const PLUS_CONTRACT_VERSION = 2;
export const PLUS_DEFAULT_IMAGE_PROVIDER = 'ark';
export const PLUS_IMAGE_MODEL = 'doubao-seedream-5-5-261028';
const sizes = Object.freeze(['1K', '2K']);
function textModel(provider, modelId, label) {
  return {provider, modelId, label, protocol:provider+'-openai-chat', thinkingControl:provider==='ark'?'effort':'budget'};
}
function imageModel(provider, modelId, label, billingKind, generateSizes=sizes) {
  return {provider, modelId, label, billingKind, generateSizes, editSizes:sizes,
    protocol:provider==='ark'?'ark-images':'bailian-multimodal-generation'};
}
function pool(entries) {
  return Object.freeze(Object.fromEntries(entries.map(entry => {
    const key = entry.provider + ':' + entry.modelId;
    return [key, Object.freeze({...entry, key, minTier:'plus'})];
  })));
}
export const PLUS_MODEL_POOL = Object.freeze({
  text: pool([
    textModel('bailian','qwen4-max','Qwen4 Max'),
    textModel('bailian','qwen3.8-flash','Qwen3.8 Flash'),
    textModel('ark','doubao-seed-2-1-pro-260915','Doubao Seed 2.1 Pro'),
    textModel('ark','doubao-seed-2-1-lite-260915','Doubao Seed 2.1 Lite'),
  ]),
  image: pool([
    imageModel('ark',PLUS_IMAGE_MODEL,'Seedream 5.5','ark_seedream_55'),
    imageModel('bailian','qwen-image-3.0-pro','Qwen Image 3.0 Pro','bailian_qima'),
    imageModel('bailian','wan2.7-image-pro','Wan 2.7 Image Pro','bailian_charged_images',Object.freeze([...sizes,'4K'])),
  ]),
});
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
function preset(label, mainModel, pngThinkingBudget, svgThinkingBudgets, arkEffort, arkMaxOutputTokens) {
  return Object.freeze({label, mainProvider:'bailian', mainModel, imageProvider:PLUS_DEFAULT_IMAGE_PROVIDER,
    imageModel:PLUS_IMAGE_MODEL, pngThinkingBudget, svgThinkingBudgets, arkEffort, arkMaxOutputTokens});
}
export const PLUS_PRESETS = Object.freeze({
  fast: preset('快速','qwen3.8-flash',1024,svgStages(512,1024,1024,512,512),'low',8192),
  balanced: preset('均衡','qwen4-max',1024,svgStages(1024,2048,4096,512,1024),'medium',12288),
  extreme: preset('极致','qwen4-max',4096,svgStages(1024,4096,8192,1024,2048),'high',16384),
});
export function plusTaskSpec(input={}) {
  const {path='png',mode='fast',kind='generate',candidates=1,reviews=1,imageSize='2K',aspectRatio='landscape'}=input;
  if(!['png','svg'].includes(path)||typeof mode!=='string'||!Object.hasOwn(PLUS_PRESETS,mode)||!['generate','edit'].includes(kind))throw Error('PLUS_INVALID_TASK');
  if(!Number.isSafeInteger(candidates)||candidates<1||candidates>6||!Number.isSafeInteger(reviews)||reviews<1||reviews>5)throw Error('PLUS_INVALID_COUNTS');
  if(kind==='edit'&&candidates!==1)throw Error('PLUS_EDIT_SINGLE_CANDIDATE');
  if(typeof aspectRatio!=='string'||aspectRatio.length>32||path==='svg'&&!['1K','2K','4K'].includes(imageSize))throw Error('PLUS_INVALID_DIMENSIONS');
  const preset=PLUS_PRESETS[mode];
  const {mainModel=preset.mainProvider+':'+preset.mainModel,imageModel=preset.imageProvider+':'+preset.imageModel}=input;
  const spec={path,mode,kind,candidates,reviews,imageSize,aspectRatio,mainModel:resolvePlusTextModel(mainModel).key};
  if(path==='svg') {
    if(input.imageModel!==undefined) resolvePlusImageModel(input.imageModel);
    return spec;
  }
  const image=resolvePlusImageModel(imageModel);
  if(!(kind==='edit'?image.editSizes:image.generateSizes).includes(imageSize))throw Error('PLUS_UNSUPPORTED_MODEL_DIMENSIONS');
  return {...spec,imageModel:image.key};
}
// Fixture-only values exercise reservation/settlement. Never publish these as
// actual charges, infer provider cost, or enable paid dispatch from this table.
export function plusSimulationQuote(input) {
  const spec=plusTaskSpec(input), base={png:{fast:80,balanced:150,extreme:210},svg:{fast:60,balanced:120,extreme:180}};
  return {...spec,credits:base[spec.path][spec.mode]*spec.candidates*spec.reviews,pricingVersion:'simulation-only-v1',simulation:true};
}
