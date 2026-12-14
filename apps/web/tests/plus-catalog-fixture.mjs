import {PLUS_MODEL_POOL,SUBSCRIPTION_PLANS,SUBSCRIPTION_TIER_ORDER} from '../../../packages/api/src/plus.mjs';

// Mirrors the gateway's `GET /api/plus/catalog` (plus-service catalog()) after
// JSON transport: plans, tierOrder, presets per paid tier and a model pool with
// enabled / available flags. `available(entry)` decides per model; like
// catalogModelPool(), a retired model is listed only while it stays available
// (a pricing file that still enables it, e.g. the v4 rollout bridge).
export function plusCatalogFixture({available=entry=>entry.retired!==true,...extra}={}){
  const modelPool=Object.fromEntries(Object.entries(PLUS_MODEL_POOL).map(([role,entries])=>[role,Object.fromEntries(Object.entries(entries).flatMap(([key,entry])=>{
    const isAvailable=Boolean(available(entry));
    if(entry.retired===true&&!isAvailable)return [];
    return [[key,{...(role==='image'?{generateOnly:false,supportsMask:false}:{}),...entry,enabled:true,available:isAvailable}]];
  }))]));
  const presets=Object.fromEntries(SUBSCRIPTION_TIER_ORDER.filter(tier=>SUBSCRIPTION_PLANS[tier].managedExecution).map(tier=>[tier,SUBSCRIPTION_PLANS[tier].presets]));
  return JSON.parse(JSON.stringify({plans:SUBSCRIPTION_PLANS,tierOrder:SUBSCRIPTION_TIER_ORDER,modelPool,presets,enabled:true,environment:'sandbox',executionMode:'disabled',paymentConfigured:true,newPurchasesEnabled:true,newTasksEnabled:true,...extra}));
}
export const domesticOnly=entry=>entry.provider==='bailian'||entry.provider==='ark';
