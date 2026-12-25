export function plusWorkspaceRequest(value:unknown,specInput:unknown,pricingVersion?:string):{taskId:string;runId:string;request:Record<string,unknown>}|null;
export function plusModelRequest(workspace:unknown,specInput:unknown,authority:{apiKeys?:Partial<Record<"bailian"|"ark"|"zenmux"|"runware",string>>;apiKey?:string;operationKey:string;budget:Record<string,unknown>}):Record<string,unknown>;
export const optimizeInputLimits:Readonly<Record<'methodContent'|'caption'|'negativePrompt'|'editInstruction', number>>;
export function plusOptimizeRequest(value:unknown):{target:keyof typeof optimizeInputLimits;inputs:{methodContent:string;caption:string;negativePrompt:string;editInstruction?:string};materialFiles:{id:string}[]};
