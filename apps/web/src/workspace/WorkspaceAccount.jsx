import { sessionExpired } from '../lib/sessionExpired.js';
import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import { useGoogle } from '../hooks/useGoogle.js';
import { useGithub } from '../hooks/useGithub.js';
import { useWechat } from '../hooks/useWechat.js';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { AUTH_BASE_DEFAULT, AUTH_ENABLED, AUTH_REQUIRED, LOCAL_CONSUMPTION_TEST, authClient } from '../config.js';
import { useAuthSession } from '../hooks/useAuthSession.js';
import { useWatcha } from '../hooks/useWatcha.js';
import AuthPanel, { loadAuthPanel } from '../components/LazyAuthPanel.jsx';
import AccessibleDialog from '../components/AccessibleDialog.jsx';
import { X } from 'lucide-react';
import WorkspaceLogin from './WorkspaceLogin.jsx';
import { RouteLoading } from '../components/ErrorBoundary.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Account settings (identity bindings, deletion) open on demand only.
const AccountSettingsDialog = lazyWithRetry(() => import('../components/AccountSettingsDialog.jsx'));

// UI adapter only: the host uses the existing Better Auth client and account components.
// Session data never enters task drafts, snapshots, exports or browser task storage.
export default function WorkspaceAccount({ children, beforeSignOut, loginRequested = false, client = authClient, enabled = AUTH_ENABLED, apiBase = AUTH_BASE_DEFAULT, productionPreview = LOCAL_CONSUMPTION_TEST, requireLogin = AUTH_REQUIRED }) {
  const auth = useAuthSession({ client, enabled });
  const [panel, setPanel] = useState(null), [signingOut, setSigningOut] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (loginRequested) setPanel('login'); }, [loginRequested]);
  const action = useRef(0), logoutLock = useRef(false), afterLogin = useRef(null);
  const user = auth.session?.user || null;
  const expiredOwner = useRef(null);
  useEffect(() => {
    function expire(event) {
      if (!user?.id || event.detail !== user.id || expiredOwner.current) return;
      expiredOwner.current = user.id;
      // Blur flushes the addressed text buffer. Host teardown drains local
      // writes under the old ID. Only a verified session can remount its key.
      document.activeElement?.blur?.();
      auth.clear();
      login();
    }
    window.addEventListener(sessionExpired, expire);
    return () => window.removeEventListener(sessionExpired, expire);
  }, [user?.id,auth.clear]);
  useEffect(() => {
    if (!user || !expiredOwner.current) return;
    if (user.id !== expiredOwner.current) setError(ui('已切换账号，原草稿保留在原账号。'));
    expiredOwner.current = null;
    setPanel(null);
  }, [user]);
  const authenticated = useCallback(async () => {
    const operation = ++action.current;
    const session = await auth.refresh();
    if (operation !== action.current) return;
    if (!session?.user) throw new Error(ui('登录状态尚未确认，请重试。当前任务内容已保留。'));
    setError('');
    setPanel(afterLogin.current === 'settings' ? 'settings' : null);
    afterLogin.current = null;
  }, [auth.refresh]);
  // Identity providers read their status only where it is shown: the login
  // dialog or page, account settings, or a page that asks for it. Once read
  // for an identity the controllers stay live (a popup in flight keeps its
  // listeners); a different identity starts idle again.
  const forcedLogin = requireLogin && !user;
  const identityKey = user?.id || '';
  const [identityDemand, setIdentityDemand] = useState(/** @type {string | null} */ (null));
  const identityShown = (forcedLogin && !auth.isPending) || panel === 'login' || panel === 'settings';
  const identityActive = identityShown || identityDemand === identityKey;
  useEffect(() => { if (identityShown) setIdentityDemand(identityKey); }, [identityShown, identityKey]);
  const requestIdentityStatus = useCallback(() => setIdentityDemand(identityKey), [identityKey]);
  const wechat = useWechat(apiBase, user?.id, !globalSite && enabled && !productionPreview && identityActive, authenticated);
  const github = useGithub(apiBase, user?.id, enabled && !productionPreview && identityActive, authenticated);
  const google = useGoogle(apiBase, user?.id, globalSite && enabled && !productionPreview && identityActive, authenticated);
  const watcha = useWatcha(apiBase, user?.id, false, authenticated);
  function login(destination = null) { loadAuthPanel().catch(() => {}); setError(''); afterLogin.current = destination; setPanel('login'); }
  const closeSettings = useCallback(() => setPanel(null), []);
  async function signOut() {
    if (logoutLock.current) return;
    logoutLock.current = true; const operation = ++action.current;
    setSigningOut(true); setError('');
    try {
      await beforeSignOut?.();
      const result = await client.signOut();
      if (operation !== action.current) return;
      if (result?.error) {
        if (result.error.code === 'REMOTE_SIGNOUT_UNCERTAIN') {
          auth.clear(); setPanel(null);
          setError(ui('本地已退出，服务器退出状态暂时无法确认。'));
          return;
        }
        throw result.error;
      }
      auth.clear(); setPanel(null); afterLogin.current = null;
    } catch {
      if (operation === action.current) setError(ui('退出登录失败，当前账号状态已保留，请重试。'));
    } finally { logoutLock.current = false; setSigningOut(false); }
  }
  const authStatus = Number(auth.error?.status || auth.error?.statusCode);
  const message = error || (auth.error ? authStatus >= 500 || auth.error.code === 'PRODUCTION_AUTH_UNAVAILABLE'
    ? ui('账号服务暂时不可用，尚未确认登录状态。任务与草稿已保留，请稍后重新检查。')
    : authStatus === 429 ? ui('账号检查过于频繁，请稍后重试。任务与草稿已保留。')
      : ui('暂时无法检查登录状态，任务与草稿已保留。请确认连接后重试。') : '');
  // A confirmed anonymous visitor is likely to sign in: warm the login chunk when idle.
  const anonymous = enabled && !auth.isPending && !user;
  useEffect(() => {
    if (!anonymous) return undefined;
    const idle = globalThis.requestIdleCallback || (callback => setTimeout(callback, 1200));
    const cancel = globalThis.cancelIdleCallback || clearTimeout;
    const handle = idle(() => { loadAuthPanel().catch(() => {}); });
    return () => cancel(handle);
  }, [anonymous]);
  async function recheck() { setError(''); await auth.refresh(); }
  return <>
    {forcedLogin ? <WorkspaceLogin apiBase={apiBase} pending={auth.isPending} message={message} onRecheck={recheck} signingOut={signingOut} client={client} watcha={watcha} wechat={wechat} github={github} google={google} onAuthenticated={authenticated} /> : children({ user, watcha, wechat, github, google, onSignIn: () => login(), onSignOut: signOut, onAccountSettings: () => user ? setPanel('settings') : login('settings'), refreshAccount: auth.refresh, requestIdentityStatus, beforeEmailChange: beforeSignOut,
      onEmailChanged: async () => { action.current++; auth.clear(); afterLogin.current=null; setError(ui('登录邮箱已更换，请使用新邮箱重新登录。')); setPanel('login'); },
      accountPending: auth.isPending || signingOut })}
    {message && !forcedLogin && <div className="tw-auth-message" role="alert"><span>{message}</span>{!signingOut && <button type="button" disabled={auth.isPending} onClick={recheck}>{auth.isPending ? ui('正在检查…') : ui('重新检查')}</button>}</div>}
    {panel === 'login' && !user && !requireLogin && <AccessibleDialog open onClose={() => setPanel(null)} labelledBy="tw-login-title" backdropClassName="tw-auth-backdrop" className="tw-auth-dialog">
      <h2 className="tw-sr" id="tw-login-title">{ui('登录图研')}</h2>
      <button type="button" className="tw-auth-close" aria-label={ui("关闭登录")} onClick={() => setPanel(null)}><X size={20} /></button>
      {enabled ? <AuthPanel apiBase={apiBase} client={client} watcha={watcha} wechat={wechat} github={github} google={google} onAuthenticated={authenticated} onCancel={() => setPanel(null)} /> : <section className="auth-panel"><h2>{ui('账号服务尚未连接')}</h2><p>{ui('请使用已配置现有图研账号服务的本地入口。当前任务仍保留在浏览器。')}</p></section>}
    </AccessibleDialog>}
    {panel === 'settings' && user && <div className="tw-account-settings-host"><Suspense fallback={<RouteLoading />}><AccountSettingsDialog userId={user.id} apiBase={apiBase} email={user.email || ''} watcha={watcha} wechat={wechat} github={github} google={google} productionPreview={productionPreview} onClose={closeSettings} onDeleted={() => { action.current++; auth.clear(); setPanel(null); }} /></Suspense></div>}
  </>;
}
