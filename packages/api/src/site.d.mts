export const CN_ORIGIN: 'https://tuyansci.cn';
export const GLOBAL_ORIGIN: 'https://tuyanlab.com';
export function isGlobalOrigin(origin?: string): boolean;
export function siteConfig(env: Record<string, string | undefined>): {
  siteEdition: 'cn' | 'global';
  publicSiteOrigin: string;
};
