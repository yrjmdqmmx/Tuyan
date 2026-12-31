import { ui } from '../lib/siteText.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import ErrorBoundary from '../components/ErrorBoundary.jsx';
import { lazyWithRetry as lazy } from '../lib/chunkRecovery.js';
import { adminStatusRequest, submitFeedbackRequest } from '../../../../packages/api/src/jobs.js';
import { API_BASE_DEFAULT, AUTH_BASE_DEFAULT, CLIENT_VERSION, LOCAL_CONSUMPTION_TEST } from '../config.js';
import { taskRecords } from './workspaceNavigationIndex.js';
import { workspacePageId } from './workspacePageIds.js';
import { WORKSPACE_PAGE_LOADERS as load } from './workspacePageLoaders.js';
// Heavy pages and occasional modal dialogs load on first visit; the task shell stays light.
const AgentConnectionDialog = lazy(() => import('../components/AgentConnectionDialog.jsx'));
const ContactDialog = lazy(() => import('../components/ContactDialog.jsx'));
const FeedbackDialog = lazy(() => import('../components/FeedbackDialog.jsx'));
const WorkspaceLeaderboard = lazy(load.leaderboard);
const GuidePanel = lazy(load.guide);
const ResearchEcosystem = lazy(load.ecosystem);
const PlanPreview = lazy(() => import('../plus/PlanPreview.jsx'));
const PlusPage = lazy(load.plus);
const AdminWorkspace = lazy(() => import('../components/admin/AdminWorkspace.jsx'));
const TokenDancePricing = lazy(() => import('../components/admin/TokenDancePricing.jsx'));
const Changelog = lazy(() => load.changelog().then(module=>({default:module.ChangelogPage})));
// The Web client always talks to the gateway, and admin status needs no
// capability from health, so it is read alongside health instead of after it.
const GATEWAY = Object.freeze({ runtime: 'gateway', backendMode: 'gateway' });
export function useWorkspaceAdmin(userId, health) {
  const [identity, setIdentity] = useState('');
  const [failure, setFailure] = useState(null), [attempt, setAttempt] = useState(0);
  const healthRef = useRef(health); healthRef.current = health;
  useEffect(() => {
    let live=true; setIdentity(''); setFailure(null);
    if(userId) adminStatusRequest(API_BASE_DEFAULT, GATEWAY).then(value=>{if(live)setIdentity(value.isAdmin?userId:'');}).catch(()=>{if(live)setFailure({userId,health:healthRef.current});});
    return ()=>{live=false;};
  },[userId,attempt]);
  // A read that failed is repeated once, when health is next confirmed.
  useEffect(() => { if(health && failure && failure.userId===userId && failure.health!==health) setAttempt(value=>value+1); },[health,failure,userId]);
  return !!userId && identity===userId;
}
// A failing page or stale page chunk stays inside the page area; the task
// sidebar and composer remain usable. `page` accepts a stable ID or a legacy name.
export default function WorkspacePages({page, pageId, ...props}) {
  const id = workspacePageId(pageId) || workspacePageId(page);
  return <ErrorBoundary className="is-inline" resetKey={id} onReset={props.onClose}><WorkspacePageContent {...props} page={id}/></ErrorBoundary>;
}
function WorkspacePageContent({page,availability,initialTool,onSaveSvg,navigation,tasks=[],onSelectTask,onClose,onNavigate,account,models,health,isAdmin,plusAccess=false,onPlusMembership}) {
  const [feedback,setFeedback]=useState({busy:false,error:'',success:false});
  async function submit(payload){setFeedback({busy:true,error:'',success:false});try{await submitFeedbackRequest(API_BASE_DEFAULT,health,{...payload,platform:'web',clientVersion:CLIENT_VERSION});setFeedback({busy:false,error:'',success:true});return true;}catch(error){setFeedback({busy:false,error:error.message,success:false});return false;}}
  const dialogs={agents:AgentConnectionDialog,contact:ContactDialog};
  const Dialog=dialogs[page];
  if(Dialog)return <Suspense fallback={null}><Dialog open onClose={onClose}/></Suspense>;
  if(page==='feedback')return <Suspense fallback={null}><FeedbackDialog open isSubmitting={feedback.busy} error={feedback.error} success={feedback.success} onSubmit={submit} onClose={onClose}/></Suspense>;
  if(page==='not-found')return <section><h2>{ui('页面未找到')}</h2><p>{ui('这个地址不存在，或页面已经移动。')}</p><button type="button" onClick={onClose}>{ui('返回任务')}</button></section>;
  if(page==='records'){const entries=taskRecords(tasks);return <section aria-label={ui("任务记录")}><div className="tw-search-results">{entries.map(entry=><button type="button" key={entry.id} onClick={()=>onSelectTask(entry.id)}><strong>{entry.name}</strong><span>{entry.description}</span></button>)}</div>{!entries.length&&<p role="status">{ui('还没有任务记录。')}</p>}</section>;}
  if(page==='leaderboard')return <Suspense fallback={<p role="status">{ui('正在加载排行榜…')}</p>}><WorkspaceLeaderboard navigation={navigation} account={account} isAdmin={isAdmin} onReturn={onClose} onAdmin={()=>onNavigate('prompt-review')}/></Suspense>;
  if(page==='ecosystem')return <Suspense fallback={<p role="status">{ui('正在加载科研工具…')}</p>}><ResearchEcosystem onSaveSvg={onSaveSvg} account={account} initialTool={initialTool}/></Suspense>;
  if(page==='guide')return <Suspense fallback={<p role="status">{ui('正在加载使用教程…')}</p>}><GuidePanel workspace onStart={onClose} onContact={()=>onNavigate('contact')} registryVersion={models.registry?.registryVersion} providerLabels={Object.keys(models.registry?.providers||{})}/></Suspense>;
  if(page==='changelog')return <Suspense fallback={<p>{ui('正在加载更新日志…')}</p>}><Changelog embedded/></Suspense>;
  if(page==='plus' && !account?.user && account?.onSignIn)
    return <Suspense fallback={<p role="status">{ui('正在加载订阅套餐…')}</p>}><PlanPreview onSignIn={account.onSignIn}/></Suspense>;
  if(page==='plus' && ['unknown','loading'].includes(availability?.status))return <p role="status">{ui('正在加载订阅套餐…')}</p>;
  if(page==='plus' && availability?.status==='error')return <p role="alert">{ui('无法读取托管模型')} <button onClick={availability.retry}>{ui('重试')}</button></p>;
  if(page==='plus')return plusAccess && account?.user ? <Suspense fallback={<p role="status">{ui('正在加载订阅套餐…')}</p>}><PlusPage onSelectTask={onSelectTask} userId={account.user.id} apiBase={AUTH_BASE_DEFAULT} onOpenModels={()=>onNavigate('models')} onMembershipChange={onPlusMembership}/></Suspense> : <section className="tw-page-unavailable" aria-labelledby="tw-page-unavailable-title"><h2 id="tw-page-unavailable-title">{ui('页面暂不可用')}</h2><p>{ui('当前账号无法访问此页面。')}</p><button type="button" className="tw-secondary" onClick={onClose}>{ui('返回任务')}</button></section>;
  if(page==='admin'||page==='prompt-review')return isAdmin && account.user ? <Suspense fallback={<p role="status">{ui('正在加载站长后台…')}</p>}><div className="tw-admin-page">{LOCAL_CONSUMPTION_TEST&&<p className="tw-page-notice">{ui('本地预览读取正式后台数据；运营写入请在正式站点处理。')}</p>}<AdminWorkspace embedded onNavigate={navigation?.navigateHref} locationKey={navigation?.route.href} defaultSection={page==='prompt-review'?'community':'overview'} apiBase={API_BASE_DEFAULT} health={health}/><details className="tw-admin-pricing"><summary>{ui('TokenDance 产品方分润价目')}</summary><TokenDancePricing apiBase={API_BASE_DEFAULT}/></details></div></Suspense> : <p role="status">{ui('需要站长账号。后台接口会独立校验权限。')}</p>;
  return null;
}
