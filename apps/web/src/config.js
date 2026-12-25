import { globalSite } from './lib/siteEdition.js';
import { createAuthClient } from 'better-auth/react';
import { appPath } from './appPaths';
import { publicLeaderboardEnabled } from './publicLeaderboard.js';

/** @type {Partial<ImportMetaEnv>} */
const META_ENV = import.meta.env || {};

// Retina WebP copies (scripts/optimize-brand-images.mjs); the PNG sources stay in public/brand.
export const logoUrl = appPath('/brand/tuyan-logo-192.webp');
export const defaultAvatarUrl = appPath('/brand/tuyan-avatar-round-v1-208.webp');
export const API_BASE_DEFAULT = META_ENV.VITE_API_BASE || '';
export const CUSTOM_API_BASE_ENABLED = META_ENV.DEV && META_ENV.VITE_ALLOW_CUSTOM_API_BASE === 'true';
export const BACKEND_MODE = 'gateway';
export const CLIENT_VERSION = META_ENV.VITE_CLIENT_VERSION || 'web-0.1.0';
export const AUTH_REQUIRED = META_ENV.VITE_AUTH_REQUIRED === 'true';
export const AUTH_BASE_DEFAULT = META_ENV.VITE_AUTH_BASE || (BACKEND_MODE === 'gateway' ? API_BASE_DEFAULT : '');
export const AUTH_ENABLED = globalSite || AUTH_REQUIRED || META_ENV.VITE_AUTH_ENABLED === 'true' || Boolean(META_ENV.VITE_AUTH_BASE);
export const AUTH_UI_ENABLED = META_ENV.VITE_AUTH_UI !== 'false';
export const PUBLIC_LEADERBOARD_ENABLED = publicLeaderboardEnabled(META_ENV);
export const LOCAL_CONSUMPTION_TEST = Boolean(META_ENV.DEV && META_ENV.VITE_LOCAL_CONSUMPTION_TEST === 'true');

export const authClient = createAuthClient({
  ...(AUTH_BASE_DEFAULT ? { baseURL: AUTH_BASE_DEFAULT } : {}),
  fetchOptions: {
    credentials: 'include',
  },
});
