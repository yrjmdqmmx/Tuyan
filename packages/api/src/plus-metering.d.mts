export type PlusUsageUnit='input_non_cached'|'input_cached'|'output_total'|'charged_images'
  |'qima_input_1k'|'qima_input_2k'|'qima_output_1k'|'qima_output_2k'
  |'seedream_input_image'|'seedream_output_std'|'seedream_output_hd'|'seedream_output_uhd';
export type PlusMeteredCall={state:'unknown'} | {
  state:'confirmed';evidence:'provider_usage'|'provider_bill';receiptId:string;modelId:string;modelKey?:string;
  items:ReadonlyArray<{unit:PlusUsageUnit;quantity:number}>;
};
export type PlusTariff={version:string;validated:boolean;rates:Record<string,Partial<Record<PlusUsageUnit,{
  priceMicros:number;perUnits:number;source:string;checkedAt:string;
}>>>};
export function meterPlusUsage(input:{calls:readonly PlusMeteredCall[];tariff:PlusTariff;creditCostMicros:number;maxCredits:number}):{
  billing:'unknown'|'over_reservation_review'|'confirmed_usage';actualCredits:number|null;modelCostMicros?:number;tariffVersion?:string;receiptCount?:number;
};
export function plusRefundFen(unusedCredits:number,totalCredits?:number,paidFen?:number):number;
