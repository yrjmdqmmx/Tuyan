import { usePopupOAuth } from './usePopupOAuth.js';

export const useGoogle = (apiBase, userId, enabled, onAuthenticated) => usePopupOAuth('google', apiBase, userId, enabled, onAuthenticated);
