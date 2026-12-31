import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import TaskActionMenu from './TaskActionMenu.jsx';
import { Suspense, memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PanelLeftClose, Plus, Images, Search, Boxes, ChartNoAxesColumn, BookOpen, Check, ChevronDown, LoaderCircle, SquarePen } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { logoUrl } from '../config.js';
import { isFormalTask, savedTaskDrafts, taskUpdatedAt } from './workspaceState.js';
import ResourceLinks from './ResourceLinks.jsx';
import SidebarAccount from './SidebarAccount.jsx';
import SidebarTooltip, { searchShortcut } from './SidebarTooltip.jsx';
import TashanLogo from './TashanLogo.jsx';

// Paper projects: folders render once a project exists; the editor opens on demand.
const TaskProjectFolders = lazyWithRetry(() => import('./TaskProjectFolders.jsx'));
const PaperProjectDialog = lazyWithRetry(() => import('./PaperProjectDialog.jsx'));

// Row data that the list actually renders. Typing in a draft changes the task
// tree but rarely these fields, so the list keeps its previous identity.
export function rowOf(t) {
  const active = t.runs.find(run => run.id === t.activeRunId);
  return {
    id: t.id, title: t.title, pinned: !!t.pinned, done: !!t.done, projectId: t.projectId || null,
    activeRunId: t.activeRunId || null, pending: !!active?.execution && !active.execution.jobId,
    running: !!active, failed: !active && t.runs.at(-1)?.status === 'failed',
  };
}
export const sameRows = (a, b) => a.length === b.length && a.every((row, i) => Object.keys(row).every(key => row[key] === b[i][key]));
export function useTaskRows(tasks) {
  const previous = useRef({ pinned: [], recent: [], done: [], drafts: [] });
  return useMemo(() => {
    // Project figures are listed only inside their project folder; finished
    // ungrouped tasks and drafts move to the collapsed 已搞定 list.
    const visible = tasks.filter(t => !t.deleted && !t.archived && !t.projectId && isFormalTask(t)).sort((a,b)=>taskUpdatedAt(b)-taskUpdatedAt(a)).map(rowOf);
    const drafts = savedTaskDrafts(tasks).filter(t => !t.projectId).map(rowOf), active = visible.filter(t => !t.done);
    const fresh = { pinned: active.filter(t => t.pinned), recent: active.filter(t => !t.pinned), done: [...visible, ...drafts].filter(t => t.done), drafts: drafts.filter(t => !t.done) };
    const next = Object.fromEntries(Object.entries(fresh).map(([key, rows]) => [key, sameRows(rows, previous.current[key]) ? previous.current[key] : rows]));
    previous.current = next;
    return next;
  }, [tasks]);
}
function TaskTitle({ title }) {
  const chars = Array.from(title);
  return chars.length <= 12 ? <span className="tw-task-title">{title}</span> :
    <span className="tw-task-title tw-split-title" aria-label={title}><span>{chars.slice(0, -5).join('')}</span><span>{chars.slice(-5).join('')}</span></span>;
}
export const TaskRows = memo(function TaskRows({ rows, selectedId, actions }) {
  return rows.map(t => <div data-task-id={t.id} className={`tw-task-row ${selectedId === t.id ? 'is-selected' : ''}`} key={t.id}>
    <button type="button" className="tw-task-select" onClick={() => actions.select(t.id)} aria-current={selectedId === t.id ? 'page' : undefined} title={t.title}>
      {t.figure && <span className="tw-fig-badge">Fig. {t.figure}</span>}<TaskTitle title={t.title}/>{actions.pendingQuotes?.[t.id] ? <span className="tw-run-tag">{globalSite?'Confirm quote':ui('待确认')}</span> : t.pending ? <span className="tw-run-tag">{ui('待核对')}</span> : t.running ? <LoaderCircle size={14} className="tw-spin" aria-label={ui("执行中")} /> : t.failed ? <span className="tw-run-tag failed" aria-label={ui("执行失败")}>{ui('失败')}</span> : t.done && t.figure ? <span className="tw-done-mark" role="img" aria-label={ui("已搞定")}><Check size={12} strokeWidth={2.6} aria-hidden="true" /></span> : null}
    </button>
    <TaskActionMenu task={t} onRename={actions.rename} dispatch={actions.dispatch} onDelete={actions.canDelete ? actions.remove : undefined} projects={actions.projects} onNewProject={actions.newProject} />
  </div>);
});

export default function TaskSidebar({ pendingQuotes, onPlans, projectFull, onGallery, onComposePanels, state, dispatch, onClose, onSearch, onNavigate, onRename, onDelete, onSignIn, onSignOut, onAccountSettings, onAdmin, onPlus, plusSummary = null, accountPending = false, user, mobile = false, page = 'workspace' }) {
  const [resources, setResources] = useState(false), [projectEditor, setProjectEditor] = useState(null), [doneOpen, setDoneOpen] = useState(false);
  useEffect(()=>{setProjectEditor(null);},[page]);
  const { pinned, recent, done, drafts } = useTaskRows(state.tasks);
  function select(id) { dispatch({ type: 'SELECT_TASK', id }); onNavigate('workspace'); if (mobile) onClose(); }
  function create(projectId) { if (dispatch({ type: 'CREATE_TASK', fresh:typeof projectId !== 'string', ...(typeof projectId === 'string' && { projectId }) }) === false) return; onNavigate('workspace'); if (mobile) onClose(); }
  // Stable callbacks let the memoized rows skip renders; they always call the
  // latest handlers. Menus receive the full task so actions see current data.
  const latest = useRef(); latest.current = { select, onRename, onDelete, dispatch, tasks: state.tasks, projects: state.projects || [] };
  const canDelete = !!onDelete;
  const actions = useMemo(() => ({
    pendingQuotes, canDelete,
    dispatch: action => latest.current.dispatch(action),
    select: id => latest.current.select(id),
    rename: row => latest.current.onRename(latest.current.tasks.find(t => t.id === row.id) || row),
    remove: (row, trigger) => latest.current.onDelete?.(latest.current.tasks.find(t => t.id === row.id) || row, trigger),
    projects: () => latest.current.projects,
    // Creates a project and files this task in it.
    newProject: row => setProjectEditor({ assignTaskId: row.id }),
  }), [canDelete,pendingQuotes]);
  const selectedId = page === 'workspace' ? state.selectedTaskId : null;
  const rows = list => <TaskRows rows={list} selectedId={selectedId} actions={actions} />;
  return <aside className="tw-sidebar" aria-label={ui("任务侧边栏")}>
    <div className="tw-brand">
      {globalSite ? <><img src={logoUrl} alt="" /><span>Tuyan</span></> : <><img src={logoUrl} alt="图研" /><span>图研 <small>Tuyan</small></span></>}
      <SidebarTooltip label={ui("搜索")} shortcut={searchShortcut()} side="bottom"><button type="button" className="tw-icon" onClick={onSearch} aria-label={ui("搜索")} data-workspace-search><Search size={20} aria-hidden="true" /></button></SidebarTooltip>
      {!mobile && <SidebarTooltip label={ui("收起侧边栏")} side="bottom"><button type="button" className="tw-icon" onClick={onClose} aria-label={ui("收起侧边栏")} data-sidebar-toggle="collapse"><PanelLeftClose size={20} aria-hidden="true" /></button></SidebarTooltip>}
    </div>
    <div className="tw-sidebar-content">
      <nav className="tw-navigation" aria-label={ui("常用功能")}>
        {!mobile && <button type="button" onClick={create}><Plus size={20} />{ui('新建任务')}</button>}
        <button type="button" aria-haspopup="dialog" onClick={onGallery}><Images size={19} aria-hidden="true"/>{ui('参考图库')}</button>
        <button type="button" aria-current={page === 'models' ? 'page' : undefined} onClick={() => { onNavigate('models'); if (mobile) onClose(); }}><Boxes size={19} />{ui('模型管理')}</button>
        <button type="button" aria-current={page === 'leaderboard' ? 'page' : undefined} onClick={() => onNavigate('leaderboard')}><ChartNoAxesColumn size={19} />{ui('排行榜')}</button>
        <button type="button" aria-current={page === 'ecosystem' ? 'page' : undefined} onClick={() => { onNavigate('ecosystem'); if (mobile) onClose(); }}><TashanLogo size={19} />{ui('他山科研生态')}</button>
      </nav>
      <div className="tw-resources"><button type="button" onClick={() => setResources(!resources)} aria-expanded={resources}><BookOpen size={19} aria-hidden="true" /><span>{ui('资源与帮助')}</span><ChevronDown size={15} className="tw-resources-chevron" aria-hidden="true" /></button>
        {resources && <ResourceLinks onNavigate={onNavigate} page={page} />}
      </div>
      <nav className="tw-tasks" aria-label={ui("创作任务")}>
        <section className="tw-projects"><div className="tw-section-head"><h2>{ui('论文项目')}</h2><button type="button" className="tw-icon" aria-label={ui("新建论文项目")} onClick={() => !projectFull?.() && setProjectEditor({})}><Plus size={15} aria-hidden="true" /></button></div>
          {!!state.projects?.length && <Suspense fallback={null}><TaskProjectFolders onCompose={onComposePanels && (id=>{onNavigate('workspace');onComposePanels(id);})} projects={state.projects} tasks={state.tasks} selectedId={selectedId} actions={actions} onCreate={create} onEdit={project => setProjectEditor({ project })} /></Suspense>}
        </section>
        {pinned.length > 0 && <section><h2>{ui('置顶')}</h2>{rows(pinned)}</section>}
        {(!drafts.length || recent.length>0) && <section><h2>{ui('最近任务')}</h2>{rows(recent)}{!pinned.length && !recent.length && !done.length && !state.projects?.length && <p className="tw-tasks-empty">{ui('还没有任务')}</p>}</section>}
        {done.length > 0 && <section className="tw-done-section"><h2><button type="button" className="tw-done-toggle" aria-label={`${ui('已搞定，')}${done.length} ${ui('个任务')}`} aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}><span>{ui('已搞定')}</span><small>{done.length}</small><ChevronDown size={14} aria-hidden="true" /></button></h2>{doneOpen && rows(done)}</section>}
      </nav>
      {drafts.length > 0 && <nav className="tw-tasks tw-drafts" aria-label={ui("草稿")}>
        <section><h2>{ui('继续草稿')}</h2>{rows(drafts)}</section>
      </nav>}
    </div>
    <div className={mobile ? "tw-mobile-nav-footer" : "tw-sidebar-account-slot"}>
      {mobile && <button type="button" className="tw-mobile-create" onClick={create}><SquarePen size={22} />{ui('新建任务')}</button>}
      {onPlans && <button type="button" className="tw-plans-entry" onClick={onPlans} aria-current={page==='plus'?'page':undefined}>
        <span>{globalSite?'Plans & credits':ui('订阅套餐')}</span><small>{plusSummary?.active ? plusSummary.planName+' · '+plusSummary.available.toLocaleString('en-US')+' '+ui('积分') : ui('升级套餐')}</small>
      </button>}
      <SidebarAccount mobile={mobile} user={user} onSignIn={onSignIn} onSignOut={onSignOut} onAccountSettings={onAccountSettings} onAdmin={onAdmin} onPlus={onPlus} plusSummary={plusSummary} accountPending={accountPending} />
    </div>
    {projectEditor && createPortal(<Suspense fallback={null}><PaperProjectDialog project={projectEditor.project} assignTaskId={projectEditor.assignTaskId} tasks={state.tasks} dispatch={dispatch} onClose={() => setProjectEditor(null)} /></Suspense>, document.body)}
  </aside>;
}
