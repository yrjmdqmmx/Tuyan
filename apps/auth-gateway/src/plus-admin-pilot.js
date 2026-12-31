import { GLOBAL_PLANS } from '../../../packages/api/src/plus-global.mjs';

export function assertAdminPilotConfig({enabled, adminOnly, newPurchasesEnabled, adminPilotPlan}) {
  if (!['plus', 'pro', 'max', 'ultra'].includes(adminPilotPlan)) throw Error('PLUS_INVALID_ADMIN_PILOT_PLAN');
  if (enabled !== true || adminOnly !== true) throw Error('PLUS_ADMIN_PILOT_REQUIRES_ADMIN_ONLY');
  if (newPurchasesEnabled !== false) throw Error('PLUS_ADMIN_PILOT_FORBIDS_PURCHASES');
}

// Derive the staff ledger from the site's validated model and moderation config.
// Explicit pilot deployments retain their own plan and payment rules.
export function adminExecutionConfig(config) {
  const plus = config.plus;
  if (!plus?.enabled || plus.siteEdition !== config.siteEdition || plus.adminPilotPlan) return;
  const domestic = config.siteEdition === 'cn' && !plus.creem && plus.enabledProviders?.length;
  const global = config.siteEdition === 'global' && Boolean(plus.creem);
  if (!domestic && !global) return;
  return {...plus, adminOnly:true, adminPilotPlan:'ultra', newPurchasesEnabled:false,
    paymentConfigured:false, creem:undefined, direct:{}, enabledProviders:[], plusBetaUserIds:new Set(),
    ...(global && {isolatedAdminExecution:true, backgroundReconciliationEnabled:true})};
}

export function plusStoreNamespace(config) {
  if(config.creem&&!config.adminPilotPlan)return 'creem:'+config.environment+':v1';
  if(config.enabledProviders?.length)return 'direct:'+config.environment+':v1';
  return config.adminPilotPlan
    ? `admin-pilot:${config.environment}:${config.adminPilotPlan}`
    : `${config.environment}:${config.applicationId}:${config.entitlementId}`;
}

export function createAdminPilotPayment({config, now = () => Date.now()}) {
  return {
    async access() {
      assertAdminPilotConfig(config);
      const date = new Date(now());
      const year = date.getUTCFullYear(), month = date.getUTCMonth();
      return {
        access: 'granted',
        planId: config.adminPilotPlan,
        ...(config.isolatedAdminExecution && {
          grantedCredits: GLOBAL_PLANS.ultra.credits, maxConcurrent: GLOBAL_PLANS.ultra.maxConcurrent,
        }),
        startsAt: Math.floor(Date.UTC(year, month, 1) / 1000),
        expiresAt: Math.floor(Date.UTC(year, month + 1, 1) / 1000),
      };
    },
  };
}
