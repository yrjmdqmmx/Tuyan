import { TierBadge, quotaUpgrade, useEntitlements } from '../plus/EntitlementContext.jsx';
import { ui } from '../lib/siteText.js';
import { useMemo, useRef, useState } from 'react';
import { LockKeyhole, ArrowDown, ArrowUp, Check, ChevronRight, Folder, FolderInput, FolderMinus, FolderPlus, Pencil, Plus, PanelsTopLeft } from 'lucide-react';
import InfoTip from '../components/InfoTip.jsx';
import '../components/projectVisualProfile.css';
import { semanticPalette } from '@paperbanana/api/semantic-palettes';
import { projectFigures } from './workspaceState.js';
import { TaskRows, rowOf, sameRows } from './TaskSidebar.jsx';

export function projectLockLabel(profile) {
  const palette = semanticPalette(profile.palettes.categorical);
  return `${ui('项目配色 ·')} ${palette.labelZh} · ${profile.entityBindings?.length || 0} ${ui('个绑定对象')}`;
}

export function ProjectLockBadge({ profile }) {
  const color = semanticPalette(profile.palettes.categorical).colors[0];
  const label = projectLockLabel(profile);
  const Icon = () => <span aria-hidden="true" style={{position:'relative',display:'flex'}}>
    <LockKeyhole size={15}/><i style={{position:'absolute',right:-3,bottom:-1,border:'1px solid white',borderRadius:'50%',width:8,height:8,background:color}}/>
  </span>;
  return <InfoTip className="pv-lock" label={label} icon={Icon}>{label}</InfoTip>;
}

/**
 * Paper project folders in the task sidebar (loaded once a project exists).
 * Figures are numbered in the project's figure order; archived figures are
 * hidden here as in the other task lists. Finished figures keep their number.
 */
export default function TaskProjectFolders({ tier, onUpgrade, projects, tasks, selectedId, actions, onCreate, onEdit, onCompose }) {
  const access = useEntitlements(tier,onUpgrade);
  const canCompose = access.entitlements.panelComposer;
  const [collapsed, setCollapsed] = useState(() => new Set());
  const previous = useRef(new Map());
  const folders = useMemo(() => {
    const next = new Map();
    const list = [...projects].sort((a, b) => b.createdAt - a.createdAt).map(project => {
      const fresh = projectFigures({ tasks }, project).filter(t => !t.archived)
        .map((t, i, all) => ({ ...rowOf(t), projectId: project.id, figure: i + 1, last: i === all.length - 1 }));
      // Typing in a draft rarely changes these rows; keep their identity for the memoized list.
      const old = previous.current.get(project.id), rows = old && sameRows(old, fresh) ? old : fresh;
      next.set(project.id, rows);
      return { project, rows };
    });
    previous.current = next;
    return list;
  }, [projects, tasks]);
  function toggle(id) { setCollapsed(old => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; }); }
  return folders.map(({ project, rows }) => {
    const open = !collapsed.has(project.id);
    return <div className="tw-project" key={project.id} data-project-id={project.id}>
      <div className="tw-project-head">
        <button type="button" className="tw-project-toggle" aria-expanded={open} aria-label={`${project.title}，${rows.length} ${ui('个图件')}`} onClick={() => toggle(project.id)} title={project.title}>
          <ChevronRight size={14} className="tw-project-chevron" aria-hidden="true" /><Folder size={15} aria-hidden="true" />
          <span className="tw-task-title">{project.title}</span><small aria-hidden="true">{rows.length}</small>
        </button>
        {project.visualProfile && <ProjectLockBadge profile={project.visualProfile}/>}
        <button type="button" className="tw-icon" aria-label={`${ui('编辑项目')} ${project.title}`} onClick={() => onEdit(project)}><Pencil size={14} aria-hidden="true" /></button>
      </div>
      {open && <div className="tw-project-figures" role="group" aria-label={project.title}>
        <TaskRows rows={rows} selectedId={selectedId} actions={actions} />
        {onCompose && <button type="button" className="tw-project-new" onClick={() => canCompose ? onCompose(project.id) : access.onUpgrade('plus','panel_composer')}><PanelsTopLeft size={14} aria-hidden="true" />{ui('多图拼版')}{!canCompose && <TierBadge tier="plus"/>}</button>}
        <button type="button" className="tw-project-new" aria-label={`${ui('在')} ${project.title} ${ui('中新建图件')}`} onClick={() => onCreate(project.id)}><Plus size={14} aria-hidden="true" />{ui('新建图件')}</button>
      </div>}
    </div>;
  });
}

/**
 * Paper project items; `act` closes the menu, then runs the action. The task
 * menu reorders and moves a figure; the header `picker` lists every project
 * with the current one checked. `onNewProject` creates one and files the task.
 */
export function ProjectMenuItems({ tier, onUpgrade, task, projects, dispatch, act, onNewProject, picker = false }) {
  const access = useEntitlements(tier,onUpgrade);
  const required = quotaUpgrade(access.entitlements,'maxProjects',projects.length);
  const assign = projectId => act(() => dispatch({ type: 'ASSIGN_TASK_PROJECT', taskId: task.id, projectId }));
  const move = offset => act(() => dispatch({ type: 'REORDER_PROJECT_FIGURES', id: task.projectId, taskId: task.id, offset }));
  const targets = picker ? projects : projects.filter(p => p.id !== task.projectId);
  const remove = task.projectId && <button type="button" role="menuitem" tabIndex={-1} onClick={() => assign(null)}><FolderMinus size={15} aria-hidden="true" />{ui('移出项目')}</button>;
  return <>
    {!picker && task.projectId && <>
      <button type="button" role="menuitem" tabIndex={-1} disabled={task.figure === 1} onClick={() => move(-1)}><ArrowUp size={15} aria-hidden="true" />{ui('图件上移')}</button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={task.last} onClick={() => move(1)}><ArrowDown size={15} aria-hidden="true" />{ui('图件下移')}</button>
      {remove}
    </>}
    {targets.length > 0 && <div role="group" aria-label={picker ? ui('论文项目') : ui('移入论文项目')} className="tw-task-menu-group">{targets.map(p => {
      const current = p.id === task.projectId, Icon = current ? Check : picker ? Folder : FolderInput;
      return <button type="button" role="menuitem" tabIndex={-1} key={p.id} aria-current={current || undefined} onClick={() => current ? act(() => {}) : assign(p.id)}><Icon size={15} aria-hidden="true" /><span>{picker ? p.title : `${ui('移入')} ${p.title}`}</span></button>;
    })}</div>}
    {picker && remove}
    {onNewProject && <button type="button" role="menuitem" tabIndex={-1} disabled={!required && projects.length>=access.entitlements.maxProjects} onClick={() => act(() => required ? access.onUpgrade(required,'project_quota') : onNewProject(task))}><FolderPlus size={15} aria-hidden="true" />{projects.length && !picker ? ui('新建并移入…') : ui('新建论文项目…')}<TierBadge tier={required}/></button>}
  </>;
}
