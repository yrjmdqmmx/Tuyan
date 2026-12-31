import { appPath } from '../appPaths.js';
import { ui } from '../lib/siteText.js';
import { useEffect, useState } from 'react';
import { createPlusClient } from '../plus/plusClient.js';
import AccessibleDialog from '../components/AccessibleDialog.jsx';
import AuthPanel from '../components/LazyAuthPanel.jsx';
import TaskWorkspace from './TaskWorkspace.jsx';
import { newWorkspace } from './workspaceState.js';

const noop = () => {};

export default function WorkspaceLogin({ pending, message, onRecheck, signingOut, client, watcha, wechat, github, google, apiBase, onAuthenticated }) {
  // A fresh presentation only: never mount the account's stores or execution hooks.
  const [background] = useState(() => newWorkspace('login-background'));
  const [publicPlans,setPublicPlans]=useState(false);
  useEffect(()=>{
    if (pending) return;
    let live=true;
    createPlusClient(apiBase,'')('/catalog').then(catalog=>{
      if (live) setPublicPlans(catalog.enabled===true && catalog.capabilities?.canView===true);
    }).catch(()=>{if(live)setPublicPlans(false);});
    return ()=>{live=false;};
  },[apiBase,pending]);
  return <div className="tw-login-required">
    <div className="tw-login-background" inert aria-hidden="true">
      <TaskWorkspace state={background} dispatch={noop} onSubmit={noop} onFiles={noop} presentationOnly />
    </div>
    <AccessibleDialog open onClose={noop} label={ui("登录图研")} backdropClassName="tw-auth-backdrop tw-required-login-backdrop" className="tw-auth-dialog tw-required-login-dialog">
      {message && <div className="tw-auth-message tw-auth-message-inline" role="alert"><span>{message}</span>{!signingOut && <button type="button" disabled={pending} onClick={onRecheck}>{pending ? ui('正在检查…') : ui('重新检查')}</button>}</div>}
      {pending ? <p className="tw-login-pending" role="status">{ui('正在确认登录状态…')}</p> : <AuthPanel apiBase={apiBase} client={client} watcha={watcha} wechat={wechat} github={github} google={google} onAuthenticated={onAuthenticated} />}
      {!pending && <nav className="tw-proof"><a href={appPath('/leaderboard/')}>{ui('查看模型排行榜')}</a>
        {publicPlans && <a href={appPath('/?view=plus')}>{ui('查看定价与套餐')}</a>}</nav>}
    </AccessibleDialog>
  </div>;
}
