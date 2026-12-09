import type {PlusUsageUnit,UsdUsageCall} from './plus-metering.mjs';
export function plusImagePixels(size:unknown):number|null;
export function seedreamOutputUnit(pixels:number):'seedream_output_std'|'seedream_output_hd'|'seedream_output_uhd';
export function plusProviderUsage(row:unknown):
  | (UsdUsageCall & {workflowStepId:string})
  | {state:'unknown';modelId?:unknown}
  | {state:'confirmed';evidence:'provider_usage';receiptId:string;workflowStepId:string;modelKey:string;modelId:string;items:Array<{unit:PlusUsageUnit;quantity:number}>};
export const plusBailianUsage:typeof plusProviderUsage;
