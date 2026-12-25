import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import GithubIdentityPanel from '../components/GithubIdentityPanel.jsx';
import GoogleIdentityPanel from '../components/GoogleIdentityPanel.jsx';
import WechatIdentityPanel from '../components/WechatIdentityPanel.jsx';
import PhoneBindingPanel from '../components/PhoneBindingPanel.jsx';
import { visibleAccountEmail } from '../hooks/usePhoneAuth.js';
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, HardDrive, LogOut, ShieldCheck, Sparkles, Trash2, UserRound } from 'lucide-react';
import { PLUS_PRODUCT } from '../../../../packages/api/src/plus.mjs';
import { defaultAvatarUrl, AUTH_BASE_DEFAULT } from '../config.js';
import TokenDancePanel from '../components/TokenDancePanel.jsx';
import WatchaIdentityPanel from '../components/WatchaIdentityPanel.jsx';
import '../components/watcha.css';
import '../components/tokendance.css';
import AccountProfileEditor from './AccountProfileEditor.jsx';
import WorkspaceStoragePage from './WorkspaceStoragePage.jsx';
import { ACCOUNT_SETTINGS_SECTIONS } from './accountSettingsSections.js';
import './account-settings.css';
import DrawingActivity from './DrawingActivity.jsx';
import './account-profile.css';

const SECTION_ICONS = { profile: UserRound, account: ShieldCheck, storage: HardDrive };

export default function WorkspaceAccountPage({ plusAccess = false, plusSummary = null, preview = false, account, sync, state, models, onExport, onOpenTask, onOpenPlus, mobile = false, section, onSectionChange, apiBase = AUTH_BASE_DEFAULT }) {
  const [localSection,setLocalSection]=useState(null);
  const selectedSection = section === undefined ? localSection : section;
  const page = selectedSection || 'profile';
  const overview = mobile && !selectedSection;
  const selectSection = onSectionChange || setLocalSection;
  const userId = account.user?.id;
  // Login methods and the Watcha panel below need the providers' status.
  useEffect(() => { account.requestIdentityStatus?.(); }, [account.requestIdentityStatus]);
  const request = useCallback(async(path,body,signal)=>{
    const response=await fetch(`${apiBase}/api/account/profile${path}`,{method:body===undefined?'GET':'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||result.error)throw Error(typeof result.error==='string'?result.error:ui('个人资料服务暂时不可用'));
    return result;
  },[apiBase,userId]);
  const versions = state.tasks.flatMap(t => Object.values(t.branches).flatMap(b => b.groups.flatMap(g => g.candidates.flatMap(c => c.versions))));
  async function saveName(name) {
      const response = await fetch(`${apiBase}/api/auth/update-user`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Workspace-Account': account.user.id }, body: JSON.stringify({ name }), signal: AbortSignal.timeout(20000) });
      const result = await response.json(); if (!response.ok || result.error) throw Error(result.message || result.error?.message || ui('保存失败'));
  }
  return <div className="tw-account-page tw-settings-layout">
    {overview && <div className="tw-settings-overview-identity"><img src={account.user?.image || defaultAvatarUrl} alt={ui("当前头像")}/><h2>{account.user?.name?.trim() || (account.user ? ui('图研用户') : ui('未登录'))}</h2><p>{visibleAccountEmail(account.user?.email) || ui('登录后管理个人资料和已保存图片')}</p></div>}
    <nav className="tw-settings-nav" aria-label={ui("设置分类")} hidden={mobile && !overview}>{ACCOUNT_SETTINGS_SECTIONS.map(({id,label,description})=>{
      const Icon = SECTION_ICONS[id];
      return <button type="button" key={id} data-settings-section={id} aria-label={label} aria-current={!mobile && page===id?'page':undefined} onClick={()=>selectSection(id)}><Icon className="tw-settings-entry-icon" size={22} aria-hidden="true"/><span className="tw-settings-entry-copy"><span>{label}</span><small>{description}</small></span><ChevronRight className="tw-settings-entry-chevron" size={19} aria-hidden="true"/></button>;
    })}</nav>
    <div className="tw-settings-content" hidden={overview}>
      <div hidden={page!=='profile' && page!=='account'}>
        {page==='account' && account.user && <><h2 className="tw-settings-title">{ui('账户')}</h2><div className="tw-account-top-actions" aria-label={ui("账号操作")}><button type="button" onClick={account.onSignOut} disabled={account.accountPending}><LogOut size={18} aria-hidden="true"/>{ui('退出登录')}</button><button type="button" className="tw-account-delete-entry" onClick={account.onAccountSettings} disabled={account.accountPending}><Trash2 size={18} aria-hidden="true"/>{ui('永久删除账号')}</button></div></>}
        {account.user?<>{page==='profile'&&<h2 className="tw-settings-title">{ui('个人资料')}</h2>}<AccountProfileEditor key={userId} view={page==='account'?'account':'profile'} account={account} request={request} saveNickname={saveName}/></>:<section className="tw-account-identity"><img src={defaultAvatarUrl} alt={ui("图研默认头像")}/><div><h2>{ui('未登录')}</h2><p>{ui('登录后查看个人资料和使用情况')}</p><button className="tw-primary" onClick={account.onSignIn}>{ui('登录图研')}</button></div></section>}
      </div>
      <section hidden={page!=='profile'} aria-label={ui("使用情况")}>{account.user&&<><h3 className="tw-usage-title">{ui('使用情况')}</h3><DrawingActivity key={`activity:${userId}`} userId={userId} request={request}/></>}</section>
      <div hidden={page!=='account'}>
    {plusAccess && !preview && account.user && onOpenPlus && <PlusEntry summary={plusSummary} onOpen={onOpenPlus}/>}
    {account.user && <section className="tw-management-section tw-login-methods" aria-labelledby="tw-login-methods-title"><h3 id="tw-login-methods-title">{ui('登录方式')}</h3>
      <GithubIdentityPanel controller={account.github} loggedIn/>
      <GoogleIdentityPanel controller={account.google} loggedIn/>
      {!globalSite && <WechatIdentityPanel controller={account.wechat} loggedIn/>}
      {!globalSite && <PhoneBindingPanel key={userId} apiBase={apiBase} userId={userId}/>}
    </section>}
    {!globalSite && account.watcha && <section className="tw-management-section"><h3>{ui('观猹账号')}</h3><WatchaIdentityPanel controller={account.watcha} user={account.user} onSignIn={account.onSignIn}/></section>}
    {!globalSite && <section className="tw-management-section"><h3>{ui('TokenDance 模型授权')}</h3><TokenDancePanel controller={models.tokenDance}/></section>}
    <section className="tw-management-section"><h3>{ui('隐私')}</h3><div className="tw-action-row tw-account-links"><a href="/privacy-policy.html" target="_blank" rel="noreferrer">{ui('隐私政策')}</a><a href="/terms-of-service.html" target="_blank" rel="noreferrer">{ui('服务条款')}</a></div></section>
      </div>
      <div hidden={page!=='storage'}><WorkspaceStoragePage key={userId||'guest'} userId={userId} apiBase={apiBase} active={page==='storage'} onOpenTask={onOpenTask}/>
    <section className="tw-management-section tw-sync-section"><h3>{ui('任务同步与本机备份')}</h3><p role="status">{sync.error || sync.saveStatus}</p><dl className="tw-account-facts"><div><dt>{ui('当前工作区')}</dt><dd>{state.tasks.length} {ui('个任务 ·')} {versions.filter(v => v.format === 'png').length} {ui('个 PNG 版本 ·')} {versions.filter(v => v.format === 'svg').length} {ui('个 SVG 版本')}</dd></div><div><dt>{ui('同步内容')}</dt><dd>{ui('任务需求、分支、普通／专业设置、模型引用、执行快照和已保存结果')}</dd></div><div><dt>{ui('原材料')}</dt><dd>{ui('仅保存在当前浏览器。其他设备可查看任务和结果，需要原件执行时再提示补传。')}</dd></div><div><dt>{ui('当前服务')}</dt><dd>{preview ? ui('正式图研账号认证；任务与模型库保存在本机服务。') : ui('任务、设置、模型库和已保存版本随当前图研账号同步。')}</dd></div></dl><div className="tw-action-row">{account.user && <button onClick={sync.retry}>{ui('重新同步')}</button>}{sync.canImport && <button onClick={sync.importGuest}>{ui('将此浏览器草稿加入当前账号')}</button>}<button onClick={onExport}>{ui('导出本机备份')}</button></div></section>
      </div>
    </div>
  </div>;
}

// Admin-only entry: the subscription itself lives on its own page, so the
// account page neither loads the Plus panel nor calls the Plus API. An active
// cycle names its tier and shows the live balance; otherwise the entry tier's price.
function PlusEntry({ summary, onOpen }) {
  const active = summary?.active && summary.total > 0, credits = value => value.toLocaleString('en-US');
  return <section className="tw-management-section tw-plus-entry" aria-labelledby="tw-plus-entry-title">
    <span className="tw-plus-entry-icon" aria-hidden="true"><Sparkles size={20}/></span>
    <div className="tw-plus-entry-copy">
      <div className="tw-plus-entry-title"><h3 id="tw-plus-entry-title">{active ? `${summary.planName} ${ui('套餐')}` : ui('订阅套餐')}</h3></div>
      <p>{active ? `${ui('可用')} ${credits(summary.available)} / ${credits(summary.total)} ${ui('积分')}${summary.held > 0 ? ` ${ui('· 预留')} ${credits(summary.held)}` : ''}` : globalSite ? 'Global subscriptions coming soon' : `¥${PLUS_PRODUCT.priceFen / 100} ${ui('/ 月 ·')} ${PLUS_PRODUCT.credits} ${ui('积分')}`}</p>
    </div>
    <button type="button" className="tw-secondary tw-plus-entry-action" onClick={onOpen}>{ui('管理套餐与积分')}<ChevronRight size={16} aria-hidden="true"/></button>
  </section>;
}
