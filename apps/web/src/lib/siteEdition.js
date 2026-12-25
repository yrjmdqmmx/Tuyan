import { CN_ORIGIN, GLOBAL_ORIGIN, isGlobalOrigin } from '../../../../packages/api/src/site.mjs';

export const globalBuild = import.meta.env?.VITE_SITE_EDITION === 'global';
export function resolveSiteEdition(origin = globalThis.location?.origin, global = globalBuild) {
  return global || isGlobalOrigin(origin) ? 'global' : 'cn';
}
export const siteEdition = resolveSiteEdition();
export const globalSite = siteEdition === 'global';
export const publicSiteOrigin = globalSite ? GLOBAL_ORIGIN : CN_ORIGIN;
export const supportEmail = import.meta.env?.VITE_SUPPORT_EMAIL?.trim() || 'dingyi@tuyansci.cn';
export const legalLinks = [
  ['/about.html', 'About'],
  ['/terms-of-service.html', 'Terms of Service'],
  ['/privacy-policy.html', 'Privacy Policy'],
  ['/billing-refund-policy.html', 'Billing & Refund Policy'],
];
export const globalLinks = [['/pricing.html', 'Pricing'], ...legalLinks];

// Launch tickets may only be sent back to the API or the current edition's
// trusted origins. Domestic deployments retain the legacy gateway origins.
export function isAuthLaunchOrigin(origin, apiOrigin) {
  if (globalSite) return isGlobalOrigin(origin) || (origin === apiOrigin && origin === globalThis.location?.origin);
  return [apiOrigin, CN_ORIGIN, 'https://openacad.xyz', 'https://api.paperbanana.asia'].includes(origin);
}
