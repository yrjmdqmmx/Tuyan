import {
  activeSubscriptionTier, normalizeSubscriptionTier, resolveEntitlements, tierMeets,
} from '../../../packages/api/src/entitlements.mjs';

// Local ledgers only. Neither a wallet provision/balance call nor an admin role grants BYOK access.
export function createEntitlementResolver({ plusStore, creemCredits, now = Date.now }) {
  return async function resolveTier(userId) {
    if (!userId) return 'free';
    const user = String(userId);
    const cycle = await plusStore?.summary?.(user);
    const time = now();
    const local = activeSubscriptionTier(cycle, time);
    const global = normalizeSubscriptionTier(await creemCredits?.localTier?.(user, time));
    return tierMeets(global, local) ? global : local;
  };
}

export async function resolveActiveTier(auth, userId) {
  if (!userId) return 'free';
  const tier = auth.resolveUserTier
    ? await auth.resolveUserTier(String(userId))
    : await createEntitlementResolver(auth)(userId);
  return normalizeSubscriptionTier(tier);
}

export function tierFields(tier) {
  const entitlements = resolveEntitlements(tier);
  return { tier: entitlements.tier, entitlements };
}

export function sendEntitlementError(res, error, code = error.code) {
  const { businessCode, feature, currentTier, requiredTier, requestState } = error;
  return res.status(403).json({ code, businessCode, error: error.message, feature, currentTier, requiredTier, requestState });
}
