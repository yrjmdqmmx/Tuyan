import { usePopupOAuth } from './usePopupOAuth.js';

export const useGithub = (apiBase, userId, enabled, onAuthenticated) => usePopupOAuth('github', apiBase, userId, enabled, onAuthenticated);
