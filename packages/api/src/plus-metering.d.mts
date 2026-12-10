export type PlusUsageUnit='input_non_cached'|'input_cached'|'output_total'|'charged_images'
  |'runware_image_1k'|'runware_image_2k'|'runware_image_4k'
  |'qima_input_1k'|'qima_input_2k'|'qima_output_1k'|'qima_output_2k'
  |'seedream_input_image'|'seedream_output_std'|'seedream_output_hd'|'seedream_output_uhd';
export type UsdUsageCall={state:'confirmed';evidence:'provider_usage'|'provider_bill';receiptId:string;modelId:string;modelKey:string;provider:'zenmux'|'runware';billingKind:'usd_receipt';costNanoUsd:number};
export type PlusMeteredCall=UsdUsageCall | {state:'unknown'} | {
  state:'confirmed';evidence:'provider_usage'|'provider_bill';receiptId:string;modelId:string;modelKey?:string;
  items:ReadonlyArray<{unit:PlusUsageUnit;quantity:number}>;
};
export type PlusTariff={version:string;validated:boolean;usdExchangeRates?:Partial<Record<'zenmux'|'runware',{microsPerUsd:number;source:string;checkedAt:string}>>;rates:Record<string,Partial<Record<PlusUsageUnit,{
  priceMicros:number;perUnits:number;source:string;checkedAt:string;
}>>>};
export function meterPlusUsage(input:{calls:readonly PlusMeteredCall[];tariff:PlusTariff;creditCostMicros:number;maxCredits:number}):{
  billing:'unknown'|'over_reservation_review'|'confirmed_usage';actualCredits:number|null;modelCostMicros?:number;tariffVersion?:string;receiptCount?:number;
};
export function plusRefundFen(unusedCredits:number,totalCredits?:number,paidFen?:number):number;

export function reviewedUsdRate(rate:unknown):boolean;
export function runwareBoundUnit(rates:unknown,size:string):PlusUsageUnit;
