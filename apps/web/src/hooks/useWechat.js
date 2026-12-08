import { usePopupOAuth } from './usePopupOAuth.js';

export const useWechat = (apiBase, userId, enabled, onAuthenticated) => usePopupOAuth('wechat', apiBase, userId, enabled, onAuthenticated);
