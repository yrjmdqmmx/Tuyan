// Deployment inputs only. Never derive account or payment destinations from Host.
export const CN_ORIGIN = 'https://tuyansci.cn';
export const GLOBAL_ORIGIN = 'https://tuyanlab.com';
export const isGlobalOrigin = origin => origin === GLOBAL_ORIGIN || origin === 'https://www.tuyanlab.com';

export function siteConfig(env) {
  const siteEdition = env.SITE_EDITION?.trim() || 'cn';
  if (!['cn', 'global'].includes(siteEdition)) throw Error('SITE_EDITION must be cn or global');
  const value = env.PUBLIC_SITE_ORIGIN?.trim() || (siteEdition === 'global' ? GLOBAL_ORIGIN : CN_ORIGIN);
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw Error('PUBLIC_SITE_ORIGIN must be an HTTPS origin');
  }
  return { siteEdition, publicSiteOrigin: url.origin };
}
