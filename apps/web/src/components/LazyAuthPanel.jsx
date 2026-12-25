import { ui } from '../lib/siteText.js';
import { Suspense } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// The phone, email and OAuth login panel loads only when a login is shown, so
// signed-in first screens and public pages never bundle it statically.
export const loadAuthPanel = () => import('./AuthPanel.jsx');
const AuthPanel = lazyWithRetry(loadAuthPanel);

export function AuthPanelLoading() {
  return <div className="app-auth-loading" role="status" aria-live="polite"><span className="app-route-spinner" aria-hidden="true" /><span>{ui('正在载入登录方式…')}</span></div>;
}

export default function LazyAuthPanel(props) {
  return <Suspense fallback={<AuthPanelLoading />}><AuthPanel {...props} /></Suspense>;
}
