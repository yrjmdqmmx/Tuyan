// SYNTHETIC TEST DATA. Not official prices, measured token bounds, or a launch tariff.
import {TAXONOMY_VERSION} from '../packages/figure-taxonomy/src/catalog.js';
import {DOMESTIC_PLUS_MODEL_KEYS,PLUS_MODEL_POOL} from '../packages/api/src/plus.mjs';
const rate=(priceMicros,perUnits=1)=>({priceMicros,perUnits,source:'https://example.invalid/synthetic-test-only',checkedAt:'2026-10-31'});
export const fixturePlusPricing={version:'TEST-ONLY-DO-NOT-LAUNCH',creditCostMicros:1000,tariff:{version:'TEST-ONLY',validated:true,rates:Object.fromEntries([
 ...['qwen3.8-flash','qwen4-max'].map(id=>[id,{input_non_cached:rate(1),input_cached:rate(1,10),output_total:rate(2)}]),
 ...['bailian:deepseek-v4.1-flash','ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215'].map(key=>[key,{input_non_cached:rate(1),input_cached:rate(1,10),output_total:rate(2)}]),
 ['ark:doubao-seedream-5-5-261028',{seedream_input_image:rate(10000),seedream_output_std:rate(50000),seedream_output_hd:rate(100000),seedream_output_uhd:rate(150000)}],
 ['bailian:wan2.7-image-pro',{charged_images:rate(100000)}],
 ...['qwen-image-3.0-pro','qwen-image-3.5'].map(id=>[id,{qima_input_1k:rate(10000),qima_input_2k:rate(20000),qima_output_1k:rate(50000),qima_output_2k:rate(100000)}])
])},transportLimits:{validated:true,maxInputBytes:8192,maxImages:4,maxImageInputTokens:2048,maxOutputTokens:16384},taskCaps:Object.fromEntries(['png','svg'].map(path=>[path,Object.fromEntries(['fast','balanced','extreme'].map(mode=>[mode,{generate:400,edit:400}]))]))};
export const fixturePlusWorkspace=(path='svg',kind='generate')=>({taskId:'fixture-task',runId:'fixture-run',request:{action:path==='png'&&kind==='edit'?'refineImage':'createJob',outputFormat:path,requirements:'Synthetic three-step diagram',editInstruction:'Move the first box',caption:'',negativePrompt:'',figureTypeId:'method_framework',figureSpecVersion:TAXONOMY_VERSION,...(kind==='edit'?{materialFiles:[{id:'fixture-owned-source'}]}:{})}});

export function fixtureOverseasPricing() {
  const pricing=structuredClone(fixturePlusPricing);
  pricing.enabledModels=[...DOMESTIC_PLUS_MODEL_KEYS];
  pricing.tariff.usdExchangeRates=Object.fromEntries(['zenmux','runware'].map(provider=>[provider,{
    microsPerUsd:7000000,source:'https://example.invalid/test-fx',checkedAt:'2026-12-10'}]));
  for(const model of [...Object.values(PLUS_MODEL_POOL.text),...Object.values(PLUS_MODEL_POOL.image)]){
    if(model.billingKind!=='usd_receipt')continue;
    pricing.enabledModels.push(model.key);
    pricing.tariff.rates[model.key]=model.provider==='zenmux'?{input_non_cached:rate(1),output_total:rate(2)}
      :Object.fromEntries(model.generateSizes.map(size=>['runware_image_'+size.toLowerCase(),rate(100000)]));
  }
  return pricing;
}
