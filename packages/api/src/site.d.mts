export function cnByokRoutesAllowed(body: Record<string, unknown>): boolean;
export const CN_BYOK_PROVIDERS: readonly string[];
export const CN_MINIMAX_API_BASE: 'https://api.minimaxi.com/v1';
export const CN_ORIGIN: 'https://tuyansci.cn';
export const GLOBAL_ORIGIN: 'https://tuyanlab.com';
export function isGlobalOrigin(origin?: string): boolean;
export function siteConfig(env: Record<string, string | undefined>): {
  siteEdition: 'cn' | 'global';
  publicSiteOrigin: string;
};
