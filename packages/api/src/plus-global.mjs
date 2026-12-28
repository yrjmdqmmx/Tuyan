// Public Global offers only. Keep legacy tariffs and domestic order snapshots separate.
import { ENTITLEMENT_TIER_ORDER } from './entitlements.mjs';

function offer(tier, priceUsd, credits, maxConcurrent) {
  const paid = tier !== 'free';
  return Object.freeze({
    id: 'tuyan-' + tier, tier, name: tier[0].toUpperCase() + tier.slice(1),
    currency: 'USD', priceUsd, credits, maxConcurrent, autoRenew: paid, rollover: false,
    period: paid ? 'calendar_month' : null, sellable: paid, managedExecution: paid, status: 'active',
  });
}

export const GLOBAL_PLANS = Object.freeze({
  free: offer('free', 0, 0, 0),
  plus: offer('plus', 12, 2000, 1),
  pro: offer('pro', 29, 5500, 2),
  max: offer('max', 69, 14000, 3),
  ultra: offer('ultra', 149, 32000, 5),
});
export const GLOBAL_PAID_TIERS = Object.freeze(ENTITLEMENT_TIER_ORDER.filter(tier => GLOBAL_PLANS[tier].sellable));

// Shared allowlist for provider-issued links. Reject credentials and lookalike domains.
export function creemRedirect(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  return url.protocol === 'https:' && !url.username && !url.password &&
    /^(?:[a-z0-9-]+\.)*creem\.io$/.test(url.hostname) ? url.href : null;
}
