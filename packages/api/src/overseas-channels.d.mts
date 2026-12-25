export const OVERSEAS_TEXT_ENDPOINT: 'https://zenmux.ai/api/v1/chat/completions';
export const OVERSEAS_IMAGE_ENDPOINT: 'https://api.runware.ai/v1';
type Model = {key:string; label:string; modelId:string; hiddenFromPublicByok:true};
export type OverseasTextModel = Readonly<Model & {
  provider:'zenmux'; protocol:'zenmux-openai-chat'; minTier:'pro'|'max'; vision:true; reasoning:true;
  defaultReasoningAware?:true; minMaxTokens?:2048|4096; readonly retired?: boolean; readonly replacedBy?: string;
}>;
export type OverseasImageModel = Readonly<Model & {provider:'runware'; protocol:'runware-image-inference'; minTier:'pro'; sizeMode:'resolution'|'dimensions'; generateSizes:readonly string[]; editSizes:readonly string[]; maxReferenceImages:number; maxMaskReferenceImages?:number; supportsUsage:boolean; generateOnly?:true; supportsMask?:boolean; supportsSvg?:true; outputFormat?:'SVG'}>;
export const OVERSEAS_TEXT_MODELS: Readonly<Record<string, OverseasTextModel>>;
export const OVERSEAS_IMAGE_MODELS: Readonly<Record<string, OverseasImageModel>>;
export const OVERSEAS_DEFAULT_IMAGE_MODEL: 'runware:openai:gpt-image@2.6-flare';
export const OVERSEAS_EXTREME_IMAGE_MODEL: 'runware:openai:gpt-image@2.6-sunburst';
export type OverseasTierId = 'pro'|'max'|'ultra';
export type OverseasPresetMode = 'fast'|'balanced'|'extreme';
export type OverseasPresetEntry = Readonly<{mainModel:string; imageModel:string}>;
export type OverseasTierPresets = Readonly<Record<OverseasPresetMode, OverseasPresetEntry>>;
export type OverseasTierPlan = Readonly<{
  id:string; tier:OverseasTierId; name:string; priceFen:number; currency:'CNY'; credits:number;
  creditCostMicros:10000; maxConcurrent:number; period:'calendar_month'; rollover:false; autoRenew:false;
  sellable:false; presets:OverseasTierPresets;
}>;
export const OVERSEAS_TIER_PRESETS: Readonly<Record<OverseasTierId, OverseasTierPresets>>;
export const OVERSEAS_TIER_PLANS: Readonly<Record<OverseasTierId, OverseasTierPlan>>;
export function resolveOverseasTextModel(ref:unknown): OverseasTextModel;
export function resolveOverseasImageModel(ref:unknown): OverseasImageModel;
export function runwareDimensionsFor(model:string|OverseasImageModel, aspectRatio:string, imageSize:string): {width:number; height:number};

export type UsdCost = {costUsd:string; costNanoUsd:number; costMicroUsdCeil:number};
export function parseUsdCost(value:unknown): UsdCost|null;
type Receipt = {state:'confirmed'|'unknown'; modelId:string; requestId:string|null};
type Tokens = {promptTokens:number|null; completionTokens:number|null; totalTokens:number|null; reasoningTokens:number|null};
export type ZenMuxReceipt = Receipt & {
  provider:'zenmux';
  usage:Tokens & {cachedTokens:number|null; cacheWrite5mTokens:number|null; cacheWrite1hTokens:number|null};
  reportedCost:(UsdCost & {details?:Record<string,unknown>})|null;
};
export type RunwareReceipt = Receipt & {
  provider:'runware'; imageUUID:string|null; imageURL:string|null; seed:number|null;
  usage:(Tokens & {textInputTokens:number|null; imageInputTokens:number|null; imageOutputTokens:number|null})|null;
  reportedCost:UsdCost|null;
};
export function parseZenMuxChatReceipt(modelId:string, responseData:unknown): ZenMuxReceipt;
export function parseRunwareImageReceipt(modelId:string, row:unknown): RunwareReceipt;
