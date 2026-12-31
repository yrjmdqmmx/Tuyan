export const PATCH_INPUT_FIELDS: readonly string[]
export const PATCH_PRICING_VERSION: 'plus-20261231-v7'
export const PATCH_PRICING_VERSIONS: readonly ['plus-20261211-v4', 'plus-20261214-v5', 'plus-20261225-v6', 'plus-cn-20261225-v7', 'plus-cn-20261231-v8', typeof PATCH_PRICING_VERSION]
export function isPatchPricingVersion(version: unknown): version is typeof PATCH_PRICING_VERSIONS[number]
export function patchOutput(value: unknown): null | {
  svg:string; mode:'operations'|'replacements'; patchedIds:string[]; appliedOps?:number; summary:string; warnings?:string[]
}
export function plusPatchRequest(value: unknown): {
  svg: string; targetIds: string[]; instruction: string; previewPngBase64?: string
  neighborSummaries?: Array<{id:string; bbox:{x:number;y:number;width:number;height:number}; tag?:string; text?:string}>
}
