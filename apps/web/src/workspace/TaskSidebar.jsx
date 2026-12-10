import TaskActionMenu from './TaskActionMenu.jsx';
import { Suspense, memo, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PanelLeftClose, Plus, Search, Boxes, ChartNoAxesColumn, BookOpen, ChevronDown, LoaderCircle, SquarePen } from 'lucide-react';
import { lazyWithRetry as lazy } from '../lib/chunkRecovery.js';
import { logoUrl } from '../config.js';
import { isFormalTask, savedTaskDrafts, taskUpdatedAt } from './workspaceState.js';
import ResourceLinks from './ResourceLinks.jsx';
import SidebarAccount from './SidebarAccount.jsx';
import SidebarTooltip, { searchShortcut } from './SidebarTooltip.jsx';
import TashanLogo from './TashanLogo.jsx';

// Paper projects: folders render once a project exists; the editor opens on demand.
const TaskProjectFolders = lazy(() => import('./TaskProjectFolders.jsx'));
const PaperProjectDialog = lazy(() => import('./PaperProjectDialog.jsx'));

// Row data that the list actually renders. Typing in a draft changes the task
// tree but rarely these fields, so the list keeps its previous identity.
export const rowOf = t => ({ id: t.id, title: t.title, pinned: !!t.pinned, activeRunId: t.activeRunId || null, running: t.runs.some(r => r.id === t.activeRunId), failed: !t.runs.some(r => r.id === t.activeRunId) && t.runs.at(-1)?.status === 'failed' });
export const sameRows = (a, b) => a.length === b.length && a.every((row, i) => Object.keys(row).every(key => row[key] === b[i][key]));
export function useTaskRows(tasks) {
  const previous = useRef({ pinned: [], recent: [], drafts: [] });
  return useMemo(() => {
    // Project figures are listed only inside their project folder.
    const visible = tasks.filter(t => !t.deleted && !t.archived && !t.projectId && isFormalTask(t)).sort((a,b)=>taskUpdatedAt(b)-taskUpdatedAt(a)).map(rowOf);
    const fresh = { pinned: visible.filter(t => t.pinned), recent: visible.filter(t => !t.pinned), drafts: savedTaskDrafts(tasks).filter(t => !t.projectId).map(rowOf) };
    const next = Object.fromEntries(Object.entries(fresh).map(([key, rows]) => [key, sameRows(rows, previous.current[key]) ? previous.current[key] : rows]));
    previous.current = next;
    return next;
  }, [tasks]);
}
export const TaskRows = memo(function TaskRows({ rows, selectedId, actions }) {
  return rows.map(t => <div data-task-id={t.id} className={`tw-task-row ${selectedId === t.id ? 'is-selected' : ''}`} key={t.id}>
    <button type="button" className="tw-task-select" onClick={() => actions.select(t.id)} aria-current={selectedId === t.id ? 'page' : undefined} title={t.title}>
      {t.figure && <span className="tw-fig-badge">Fig. {t.figure}</span>}<span className="tw-task-title">{t.title}</span>{t.running ? <LoaderCircle size={14} className="tw-spin" aria-label="执行中" /> : t.failed ? <span className="tw-error-dot" aria-label="执行失败">!</span> : null}
    </button>
    <TaskActionMenu task={t} onRename={actions.rename} dispatch={actions.dispatch} onDelete={actions.canDelete ? actions.remove : undefined} projects={actions.projects} />
  </div>);
});

export default function TaskSidebar({ state, dispatch, onClose, onSearch, onNavigate, onRename, onDelete, onSignIn, onSignOut, onAccountSettings, onAdmin, onPlus, accountPending = false, user, mobile = false, page = 'workspace' }) {
  const [resources, setResources] = useState(false), [projectEditor, setProjectEditor] = useState(null);
  const { pinned, recent, drafts } = useTaskRows(state.tasks);
  function select(id) { dispatch({ type: 'SELECT_TASK', id }); onNavigate('workspace'); if (mobile) onClose(); }
  function create(projectId) { dispatch({ type: 'CREATE_TASK', ...(typeof projectId === 'string' && { projectId }) }); onNavigate('workspace'); if (mobile) onClose(); }
  // Stable callbacks let the memoized rows skip renders; they always call the
  // latest handlers. Menus receive the full task so actions see current data.
  const latest = useRef(); latest.current = { select, onRename, onDelete, dispatch, tasks: state.tasks, projects: state.projects || [] };
  const canDelete = !!onDelete;
  const actions = useMemo(() => ({
    canDelete,
    dispatch: action => latest.current.dispatch(action),
    select: id => latest.current.select(id),
    rename: row => latest.current.onRename(latest.current.tasks.find(t => t.id === row.id) || row),
    remove: (row, trigger) => latest.current.onDelete?.(latest.current.tasks.find(t => t.id === row.id) || row, trigger),
    projects: () => latest.current.projects,
  }), [canDelete]);
  const selectedId = page === 'workspace' ? state.selectedTaskId : null;
  const rows = list => <TaskRows rows={list} selectedId={selectedId} actions={actions} />;
  return <aside className="tw-sidebar" aria-label="任务侧边栏">
    <div className="tw-brand">
      <img src={logoUrl} alt="图研" /><span>图研 <small>Tuyan</small></span>
      <SidebarTooltip label="搜索" shortcut={searchShortcut()} side="bottom"><button type="button" className="tw-icon" onClick={onSearch} aria-label="搜索" data-workspace-search><Search size={20} aria-hidden="true" /></button></SidebarTooltip>
      {!mobile && <SidebarTooltip label="收起侧边栏" side="bottom"><button type="button" className="tw-icon" onClick={onClose} aria-label="收起侧边栏" data-sidebar-toggle="collapse"><PanelLeftClose size={20} aria-hidden="true" /></button></SidebarTooltip>}
    </div>
    <div className="tw-sidebar-content">
      <nav className="tw-navigation" aria-label="常用功能">
        {!mobile && <button type="button" onClick={create}><Plus size={20} />新建任务</button>}
        <button type="button" aria-current={page === 'models' ? 'page' : undefined} onClick={() => { onNavigate('models'); if (mobile) onClose(); }}><Boxes size={19} />模型管理</button>
        <button type="button" aria-current={page === 'leaderboard' ? 'page' : undefined} onClick={() => onNavigate('leaderboard')}><ChartNoAxesColumn size={19} />排行榜</button>
        <button type="button" aria-current={page === 'ecosystem' ? 'page' : undefined} onClick={() => { onNavigate('ecosystem'); if (mobile) onClose(); }}><TashanLogo size={19} />他山科研生态</button>
      </nav>
      <div className="tw-resources"><button type="button" onClick={() => setResources(!resources)} aria-expanded={resources}><BookOpen size={19} aria-hidden="true" /><span>资源与帮助</span><ChevronDown size={15} className="tw-resources-chevron" aria-hidden="true" /></button>
        {resources && <ResourceLinks onNavigate={onNavigate} page={page} />}
      </div>
      <nav className="tw-tasks" aria-label="创作任务">
        <section className="tw-projects"><div className="tw-section-head"><h2>论文项目</h2><button type="button" className="tw-icon" aria-label="新建论文项目" onClick={() => setProjectEditor({})}><Plus size={15} aria-hidden="true" /></button></div>
          {!!state.projects?.length && <Suspense fallback={null}><TaskProjectFolders projects={state.projects} tasks={state.tasks} selectedId={selectedId} actions={actions} onCreate={create} onEdit={project => setProjectEditor({ project })} /></Suspense>}
        </section>
        {pinned.length > 0 && <section><h2>置顶</h2>{rows(pinned)}</section>}
        <section><h2>最近任务</h2>{rows(recent)}{!pinned.length && !recent.length && !state.projects?.length && <p className="tw-tasks-empty">还没有任务</p>}</section>
      </nav>
      {drafts.length > 0 && <nav className="tw-tasks tw-drafts" aria-label="草稿">
        <section><h2>草稿</h2>{rows(drafts)}</section>
      </nav>}
    </div>
    <div className={mobile ? "tw-mobile-nav-footer" : "tw-sidebar-account-slot"}>
      {mobile && <button type="button" className="tw-mobile-create" onClick={create}><SquarePen size={22} />新建任务</button>}
      <SidebarAccount mobile={mobile} user={user} onSignIn={onSignIn} onSignOut={onSignOut} onAccountSettings={onAccountSettings} onAdmin={onAdmin} onPlus={onPlus} accountPending={accountPending} />
    </div>
    {projectEditor && createPortal(<Suspense fallback={null}><PaperProjectDialog project={projectEditor.project} tasks={state.tasks} dispatch={dispatch} onClose={() => setProjectEditor(null)} /></Suspense>, document.body)}
  </aside>;
}
