import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import ControlField from './ControlField.jsx';
import GithubIdentityPanel from './GithubIdentityPanel.jsx';
import GoogleIdentityPanel from './GoogleIdentityPanel.jsx';
import WechatIdentityPanel from './WechatIdentityPanel.jsx';
import PhoneCodeForm from './PhoneCodeForm.jsx';
import { usePhoneAuth } from '../hooks/usePhoneAuth.js';
import { accountPageUrl } from '../lib/runtimePolicy.js';
import { useAppLocale } from './BenchmarkLocale.jsx'
import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, MailCheck } from 'lucide-react';
import { authClient, LOCAL_CONSUMPTION_TEST } from '../config';
import { formatErrorMessage } from '../utils';
import { useEmailVerificationStatus } from '../hooks/useEmailVerificationStatus';
import WatchaIdentityPanel from './WatchaIdentityPanel';
import './phone-auth.css';

const VERIFIED_URL = accountPageUrl('email-verified.html');
const RESET_URL = accountPageUrl('reset-password.html');

export default function AuthPanel({ onAuthenticated, onCancel, client = authClient, watcha, apiBase, phoneController, wechat, github, google }) {
  const { t } = useAppLocale()
  if (globalSite) { watcha = undefined; wechat = undefined; }
  else { google = undefined; watcha = undefined; }
  const defaultPhone = usePhoneAuth(apiBase, undefined, !globalSite && !phoneController);
  const phone = phoneController || defaultPhone;
  const phoneAvailable = !globalSite && phone.status.available;
  const [method,setMethod] = useState('phone');
  const [existingAccount, setExistingAccount] = useState(false);
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [verificationToken, setVerificationToken] = useState('');
  const verificationStatus = useEmailVerificationStatus(mode === 'pending-verification' ? verificationToken : '');
  const isSignUp = mode === 'sign-up';

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function submitAuth(event) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      if (mode === 'forgot') {
        const { error: authError } = await client.requestPasswordReset({ email, redirectTo: RESET_URL });
        if (authError && authError.status === 429) setCooldown(retryAfter(authError));
        if (authError) throw authError;
        setMode('recovery-sent');
        return;
      }
      const action = isSignUp
        ? client.signUp.email({
            email,
            password,
            name: name.trim() || email.split('@')[0] || ui('图研用户'),
            callbackURL: VERIFIED_URL,
          })
        : client.signIn.email({ email, password });
      const { data, error: authError } = await action;
      if (authError) {
        if (authError.code === 'EMAIL_NOT_VERIFIED') {
          setPassword('');
          setVerificationToken('');
          setMode('pending-verification');
          return;
        }
        throw authError;
      }
      if (isSignUp) {
        setPassword('');
        setVerificationToken(data?.verificationStatusToken || '');
        setMode('pending-verification');
      }
      else {
        setPassword('');
        await onAuthenticated();
      }
    } catch (err) {
      setError(err || ui('操作失败，请稍后重试'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function resendVerification() {
    if (cooldown > 0 || !email) return;
    setError('');
    setIsSubmitting(true);
    try {
      const { error: authError } = await client.sendVerificationEmail({ email, callbackURL: VERIFIED_URL });
      if (authError) throw authError;
      setCooldown(60);
    } catch (err) {
      if (err?.status === 429) setCooldown(retryAfter(err));
      setError(err || ui('发送失败，请稍后重试'));
    } finally {
      setIsSubmitting(false);
    }
  }

  if (google?.status?.pending?.newAccount) return <section className="auth-panel google-registration"><header className="auth-panel-heading"><h2>{ui('Google 授权完成')}</h2></header><p>{ui('此 Google 账号尚未关联图研账号。已有任务？请登录原账号后绑定。')}</p><button type="button" className="primary-button" disabled={google.busy} onClick={()=>google.complete(true)}>{ui('创建新账号')}</button><button type="button" className="text-button" disabled={google.busy} onClick={()=>google.cancel()}>{ui('使用原账号登录')}</button>{google.error?<p role="alert" className="error-line">{google.error}</p>:null}</section>;
  if (github?.status?.pending?.newAccount) return <section className="auth-panel github-registration"><header className="auth-panel-heading"><h2>{ui('GitHub 授权完成')}</h2></header><p>{ui('此 GitHub 尚未关联图研账号。已有任务？请登录原账号后绑定。')}</p><button type="button" className="primary-button" disabled={github.busy} onClick={()=>github.complete(true)}>{ui('创建新账号')}</button><button type="button" className="text-button" disabled={github.busy} onClick={()=>github.cancel()}>{ui('使用原账号登录')}</button>{github.error?<p role="alert" className="error-line">{github.error}</p>:null}</section>;

  if (wechat?.status?.pending?.newAccount) return <section className="auth-panel wechat-registration"><header className="auth-panel-heading"><h2>{ui('微信授权完成')}</h2></header><p>{ui('此微信尚未关联图研账号。已有任务？请先登录原账号，再到账户设置绑定微信。')}</p><button type="button" className="primary-button" disabled={wechat.busy} onClick={()=>wechat.complete(true)}>{ui('创建新账号')}</button><button type="button" className="text-button" disabled={wechat.busy} onClick={()=>wechat.cancel()}>{ui('使用原账号登录')}</button>{wechat.error?<p role="alert" className="error-line">{wechat.error}</p>:null}</section>;

  if (mode === 'pending-verification' || mode === 'recovery-sent') {
    const verification = mode === 'pending-verification';
    const verified = verification && verificationStatus === 'verified';
    return (
      <section className="auth-panel" aria-live="polite">
        <div className="section-head"><MailCheck size={22} /><div><h2>{t(verified ? '邮箱验证成功' : verification ? '等待验证' : '检查你的邮箱')}</h2><p>{t(verified ? '邮箱已验证，无需重发邮件。请使用刚才注册的邮箱和密码登录。' : verification ? '注册或验证请求已受理；如需验证，请查收 1 小时内有效的邮件。已有账号请直接登录或找回密码，此提示不代表创建了新账号。' : '如该邮箱存在，我们已发送 1 小时内有效的重置链接。')}</p></div></div>
        {verification && !verified ? <p role="status">{t(verificationStatus === 'unavailable' ? '暂时无法检查验证状态。如果已打开邮件链接，可直接登录，无需等待重发。' : verificationStatus === 'expired' ? '自动检查已结束。如果已完成验证，请直接登录；仍需验证时再重发邮件。' : verificationToken ? '完成邮箱验证后，此页面会自动更新。已经验证也可直接登录。' : '已打开验证链接？请直接登录；只有登录时仍提示未验证，才需要重发。')}</p> : null}
        {verification && !verified ? <button className="secondary-button" type="button" disabled={isSubmitting || cooldown > 0} onClick={resendVerification}>{isSubmitting ? <Loader2 className="spin" size={18} /> : <MailCheck size={18} />}{cooldown > 0 ? (globalSite ? `Resend in ${cooldown}s` : `${cooldown} 秒后可重发`) : t('重发验证邮件')}</button> : null}
        {error && !verified ? <div className="error-line"><AlertTriangle size={16} /> {formatErrorMessage(error)}</div> : null}
        <button className={verified ? 'primary-button' : 'text-button'} type="button" onClick={() => { setMode('sign-in'); setVerificationToken(''); setError(''); }}>{t(verified ? '立即登录' : verification ? '已完成验证？直接登录' : '返回登录')}</button>
      </section>
    );
  }

  const forgot = mode === 'forgot';
  const pendingWatcha = Boolean(watcha?.status?.pending && !existingAccount);
  const showPhone = method === 'phone' && phoneAvailable && !pendingWatcha && !existingAccount && !forgot && !isSignUp;
  return (
    <section className="auth-panel">
      <header className="auth-panel-heading"><h2>{t(forgot ? '忘记密码' : isSignUp ? '注册账号' : '登录账号')}</h2>{forgot || LOCAL_CONSUMPTION_TEST ? <p>{t(forgot ? '输入邮箱后，我们会发送密码重置链接。' : '使用现有图研账号登录；注册、邮箱验证和找回密码由正式账号服务处理。')}</p> : null}</header>
      {phoneAvailable && !pendingWatcha && !existingAccount && !forgot && !isSignUp ? <div className="phone-auth-methods" role="group" aria-label={ui("登录方式")}><button type="button" aria-pressed={showPhone} onClick={()=>setMethod("phone")}>{ui('手机验证码')}</button><button type="button" aria-pressed={!showPhone} onClick={()=>setMethod("other")}>{ui('邮箱密码')}</button></div> : null}
      {phoneAvailable && !pendingWatcha && !existingAccount ? <div hidden={!showPhone}><PhoneCodeForm controller={phone} onVerified={onAuthenticated}/></div> : null}
      {!showPhone ? <>
      {pendingWatcha ? <WatchaIdentityPanel controller={watcha} onSignIn={() => { setExistingAccount(true); setMode('sign-in'); setError(''); }} /> : null}
      {existingAccount && watcha?.status?.pending ? <p role="status">{t("请登录已有图研账号，然后在账户页确认绑定观猹。")}</p> : null}
      {!pendingWatcha || forgot || isSignUp ? <>
      <form className="auth-form" onSubmit={submitAuth}>
        {isSignUp ? <ControlField className="field" label={<span>{t("昵称")}</span>}><input className="auth-name-input" value={name} onChange={(event) => setName(event.target.value)} placeholder={t("可选")} autoComplete="name" maxLength={24} /></ControlField> : null}
        <ControlField className="field" label={<span>{t("邮箱")}</span>}><input type="email" value={email} onChange={(event) => { setMethod('other'); setEmail(event.target.value); }} placeholder="you@example.com" autoComplete="email" required /></ControlField>
        {!forgot ? <ControlField className="field" label={<span>{t("密码")}</span>}><input type="password" value={password} onChange={(event) => { setMethod('other'); setPassword(event.target.value); }} minLength={8} maxLength={128} autoComplete={isSignUp ? 'new-password' : 'current-password'} required /></ControlField> : null}
        <button className="primary-button" type="submit" disabled={isSubmitting || !email || (!forgot && (password.length < 8 || password.length > 128))}>{isSubmitting ? <Loader2 className="spin" size={18} /> : null}{t(forgot ? '发送重置链接' : isSignUp ? '注册并验证邮箱' : '登录')}</button>
        {error ? <div className="error-line"><AlertTriangle size={16} /> {formatErrorMessage(error)}</div> : null}
      </form>
      <div className="auth-form-links">
      {!isSignUp && !forgot ? <button className="text-button" type="button" onClick={() => { setMode('forgot'); setError(''); }}>{t("忘记密码")}</button> : null}
      <button className="text-button" type="button" onClick={() => { setMode(isSignUp || forgot ? 'sign-in' : 'sign-up'); setError(''); }}>{t(isSignUp || forgot ? '返回登录' : '没有账号，去注册')}</button>
      </div>
      </> : null}
      {existingAccount && watcha?.status?.pending ? <button className="text-button" type="button" onClick={() => { setExistingAccount(false); setMode('sign-in'); }}>{t("返回观猹注册")}</button> : null}
      </> : null}
      {!pendingWatcha && !existingAccount && !forgot && !isSignUp ? <div className="auth-social-methods" role="group" aria-label={t('第三方登录')}>
        {!globalSite && <WatchaIdentityPanel controller={watcha} compact />}
        <GithubIdentityPanel controller={github}/>
        <GoogleIdentityPanel controller={google}/>
        {!globalSite && <WechatIdentityPanel controller={wechat}/>}
      </div> : null}
      {onCancel ? <button className="text-button muted" type="button" onClick={onCancel}>{t("暂不登录")}</button> : null}
      <nav className="auth-policy-links" aria-label={t('隐私与条款')}>
        <a href="/privacy-policy.html" target="_blank" rel="noopener noreferrer">{t('隐私政策')}</a>
        <a href="/terms-of-service.html" target="_blank" rel="noopener noreferrer">{t('服务条款')}</a>
      </nav>
    </section>
  );
}

function retryAfter(error) {
  return Math.max(1, Number(error?.headers?.get?.('x-retry-after') || error?.retryAfter || 60));
}
