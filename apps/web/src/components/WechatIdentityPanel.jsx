import { Check } from 'lucide-react';
import './wechat.css';
import './social-identity.css';

export default function WechatIdentityPanel({controller,loggedIn=false}) {
  if(!controller?.status.available)return null;
  const {status,busy,error,start}=controller;
  const resumable=status.pending && !status.pending.newAccount && status.pending.intent!=='delete';
  // Account settings share the GitHub / Google row: brand, then one action or the bound state.
  if (loggedIn) return <section className="wechat-identity social-identity-account" aria-label="微信登录">
    <div className="social-identity-brand"><img src="/brand/wechat-mark.svg" width="28" height="28" alt="" aria-hidden="true"/><h3>微信</h3></div>
    <div className="social-identity-actions">
      {resumable ? <>
        <button type="button" className="social-identity-action" disabled={busy} onClick={()=>controller.complete()}>确认绑定微信</button>
        <button type="button" className="social-identity-cancel" disabled={busy} onClick={()=>controller.cancel()}>取消</button>
      </> : status.linked ? <p className="social-identity-linked" role="status"><Check size={16} aria-hidden="true"/>已绑定</p> :
        <button type="button" className="social-identity-action" disabled={busy} aria-busy={busy || undefined} onClick={()=>start('link')}>{busy?'等待微信确认…':'绑定微信'}</button>}
    </div>
    {error?<p className="error-line" role="alert">{error}</p>:null}
  </section>;
  return <section className="wechat-identity" aria-label="微信登录">
    {resumable ? <><button type="button" className="wechat-login-button" disabled={busy} onClick={()=>controller.complete()}>继续微信登录</button><button type="button" disabled={busy} onClick={()=>controller.cancel()}>取消</button></> :
      <button type="button" className="wechat-login-button auth-provider-button" disabled={busy} aria-busy={busy || undefined} onClick={()=>start('login')}><img src="/brand/wechat-mark.svg" alt=""/><span>{busy?'等待微信确认…':'微信扫码登录'}</span></button>}
    {error?<p className="error-line" role="alert">{error}</p>:null}
  </section>;
}
