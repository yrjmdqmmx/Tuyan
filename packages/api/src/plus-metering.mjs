// Integer metering contract for a future server-side Core adapter. It contains
// NO production prices. A tariff must be reviewed independently of model IDs.
// 1 CNY = 1,000,000 micro-CNY. Reasoning tokens are part of output_total when
// reported that way by the provider, never an extra line added on top.
const units=new Set(['input_non_cached','input_cached','output_total','charged_images','runware_image_1k','runware_image_2k','runware_image_4k','qima_input_1k','qima_input_2k','qima_output_1k','qima_output_2k','seedream_input_image','seedream_output_std','seedream_output_hd','seedream_output_uhd']);
const validInt=n=>Number.isSafeInteger(n)&&n>=0;
const gcd=(a,b)=>b?gcd(b,a%b):a;
export function reviewedUsdRate(rate){
  if(!validInt(rate?.microsPerUsd)||!rate.microsPerUsd||typeof rate.source!=='string'||!/^https:\/\//.test(rate.source)||
      !/^\d{4}-\d{2}-\d{2}$/.test(rate.checkedAt))return false;
  try{return Boolean(new URL(rate.source).hostname)&&new Date(rate.checkedAt).toISOString().slice(0,10)===rate.checkedAt}catch{return false}
}
export function runwareBoundUnit(rates, size){
  const unit='runware_image_'+size.toLowerCase();
  return Object.hasOwn(rates??{},unit)?unit:'charged_images';
}
export function meterPlusUsage({calls,tariff,creditCostMicros,maxCredits}){
  if(!tariff?.version||tariff.validated!==true||!validInt(creditCostMicros)||creditCostMicros<1||!validInt(maxCredits)||!Array.isArray(calls))throw Error('PLUS_TARIFF_NOT_VALIDATED');
  if(calls.some(c=>c.state!=='confirmed'))return {billing:'unknown',actualCredits:null};
  let numerator=0n,denominator=1n;const receipts=new Set();
  for(const call of calls){
    if(typeof call.receiptId!=='string'||!call.receiptId||receipts.has(call.receiptId)||!['provider_usage','provider_bill'].includes(call.evidence))throw Error('PLUS_INVALID_USAGE_EVIDENCE');
    receipts.add(call.receiptId);
    if(call.billingKind==='usd_receipt'){
      const provider=call.provider, fx=tariff.usdExchangeRates?.[provider];
      if(!['zenmux','runware'].includes(provider)||call.modelKey!==provider+':'+call.modelId||
          !call.receiptId.startsWith(provider+':')||!validInt(call.costNanoUsd)||!reviewedUsdRate(fx))return {billing:'unknown',actualCredits:null};
      const micros=(BigInt(call.costNanoUsd)*BigInt(fx.microsPerUsd)+999999999n)/1000000000n;
      numerator+=micros*denominator;
      if(numerator>BigInt(Number.MAX_SAFE_INTEGER)*denominator)return {billing:'unknown',actualCredits:null};
      continue;
    }
    if(!Array.isArray(call.items)||!call.items.length)throw Error('PLUS_INVALID_USAGE_EVIDENCE');
    const rates=tariff.rates?.[call.modelKey] ?? tariff.rates?.[call.modelId];
    const seen=new Set();
    for(const item of call.items){
      if(!units.has(item.unit)||seen.has(item.unit)||!validInt(item.quantity))throw Error('PLUS_INVALID_USAGE_UNITS');
      seen.add(item.unit);
      const rate=rates?.[item.unit];
      if(!rate||!validInt(rate.priceMicros)||!validInt(rate.perUnits)||!rate.perUnits||!rate.source||!rate.checkedAt)throw Error('PLUS_MISSING_VERIFIED_RATE');
      const n=BigInt(item.quantity)*BigInt(rate.priceMicros),d=BigInt(rate.perUnits);
      numerator=numerator*d+n*denominator;denominator*=d;
      const common=gcd(numerator,denominator);numerator/=common;denominator/=common;
    }
  }
  const microCost=(numerator+denominator-1n)/denominator;
  const divisor=denominator*BigInt(creditCostMicros),credits=(numerator+divisor-1n)/divisor;
  if(microCost>BigInt(Number.MAX_SAFE_INTEGER)&&calls.some(c=>c.billingKind==='usd_receipt'))return {billing:'unknown',actualCredits:null};
  if(microCost>BigInt(Number.MAX_SAFE_INTEGER)||credits>BigInt(maxCredits))return {billing:'over_reservation_review',actualCredits:null};
  return {billing:'confirmed_usage',actualCredits:Number(credits),modelCostMicros:Number(microCost),tariffVersion:tariff.version,receiptCount:receipts.size};
}
export function plusRefundFen(unusedCredits,totalCredits=2000,paidFen=3900){
  if(!validInt(unusedCredits)||!validInt(totalCredits)||totalCredits<1||unusedCredits>totalCredits||!validInt(paidFen))throw Error('PLUS_INVALID_REFUND_BASIS');
  return Number((BigInt(paidFen)*BigInt(unusedCredits)*2n+BigInt(totalCredits))/(2n*BigInt(totalCredits)));
}
