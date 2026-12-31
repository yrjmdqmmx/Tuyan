export function assertAdminPilotConfig({enabled, adminOnly, newPurchasesEnabled, adminPilotPlan}) {
  if (!['plus', 'pro', 'max', 'ultra'].includes(adminPilotPlan)) throw Error('PLUS_INVALID_ADMIN_PILOT_PLAN');
  if (enabled !== true || adminOnly !== true) throw Error('PLUS_ADMIN_PILOT_REQUIRES_ADMIN_ONLY');
  if (newPurchasesEnabled !== false) throw Error('PLUS_ADMIN_PILOT_FORBIDS_PURCHASES');
}

// Keep CN staff execution out of the customer ledger, including after
// public checkout opens. Reuse its existing monthly grant and operation keys.
export function cnAdminExecutionConfig(config) {
  const plus = config.plus;
  if (config.siteEdition !== 'cn' || plus?.siteEdition !== 'cn' || !plus.enabled ||
      plus.creem || plus.adminPilotPlan || !plus.enabledProviders?.length) return;
  return {...plus, adminOnly:true, adminPilotPlan:'ultra', newPurchasesEnabled:false,
    paymentConfigured:false, direct:{}, enabledProviders:[], plusBetaUserIds:new Set()};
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
        startsAt: Math.floor(Date.UTC(year, month, 1) / 1000),
        expiresAt: Math.floor(Date.UTC(year, month + 1, 1) / 1000),
      };
    },
  };
}
