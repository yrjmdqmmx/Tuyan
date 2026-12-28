import { createContext, useContext, useMemo } from 'react';
import { normalizeSubscriptionTier, resolveEntitlements } from '@paperbanana/api/entitlements';

const defaults = { tier:'free', entitlements:resolveEntitlements('free'), onUpgrade:()=>{} };
const EntitlementContext = createContext(defaults);

export function EntitlementProvider({ tier:input, onUpgrade=defaults.onUpgrade, children }) {
  const tier = normalizeSubscriptionTier(input);
  const value = useMemo(() => ({ tier, entitlements:resolveEntitlements(tier), onUpgrade }), [tier,onUpgrade]);
  return <EntitlementContext.Provider value={value}>{children}</EntitlementContext.Provider>;
}

export function useEntitlements(tier, onUpgrade) {
  const context = useContext(EntitlementContext);
  if (tier === undefined && !onUpgrade) return context;
  const entitlements = resolveEntitlements(tier ?? context.tier);
  return { tier:entitlements.tier, entitlements, onUpgrade:onUpgrade ?? context.onUpgrade };
}

export const planName = tier => ({plus:'Plus',pro:'Pro',max:'Max'})[tier];
export function TierBadge({ tier, style }) {
  return tier ? <small className="tw-tier-badge" style={{display:'inline-block', flexShrink:0, padding:'2px 5px',
    borderRadius:8, fontSize:10, fontWeight:600, lineHeight:1.2, letterSpacing:0, textTransform:'none',
    backgroundColor:'#e5eee8', color:'#285342', ...style}}>{planName(tier)}</small> : null;
}

export function quotaUpgrade(entitlements, quota, count) {
  if (count < entitlements[quota]) return null;
  return ['plus','pro','max'].find(tier => count < resolveEntitlements(tier)[quota]) || null;
}
