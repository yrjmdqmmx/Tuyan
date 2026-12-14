export const PATCH_INPUT_FIELDS: readonly string[]
export const PATCH_PRICING_VERSION: string
export function patchOutput(value: unknown): null | {
  svg:string; mode:'operations'|'replacements'; patchedIds:string[]; appliedOps?:number; summary:string; warnings?:string[]
}
export function plusPatchRequest(value: unknown): {
  svg: string; targetIds: string[]; instruction: string; previewPngBase64?: string
  neighborSummaries?: Array<{id:string; bbox:{x:number;y:number;width:number;height:number}; tag?:string; text?:string}>
}
