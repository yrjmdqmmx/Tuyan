import { ui } from '../lib/siteText.js';
import { Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, CircleCheck, Folder, LockKeyhole } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { MenuPopover, useMenuTrigger } from './TaskActionMenu.jsx';
import { ProjectMenuItems, projectLockLabel } from './TaskProjectFolders.jsx';
import './taskHeaderMeta.css';

const PaperProjectDialog = lazyWithRetry(() => import('./PaperProjectDialog.jsx'));

/**
 * Beside the task title: the paper project the task is filed in, changed in
 * one step from a menu (or a new project created around it), and a reversible
 * 已搞定 toggle. Loaded after the shell, so it stays off the first-screen path.
 */
export default function TaskHeaderMeta({ styleLock, locked=true, canFinish = true, onComposePanels, taskId, projectId = null, done = false, projects = [], dispatch }) {
  const menu = useMenuTrigger(), [creating, setCreating] = useState(false);
  const project = projectId ? projects.find(p => p.id === projectId) : null, task = { id: taskId, projectId };
  return <div className="tw-task-meta">
    <button type="button" className="tw-task-project" data-assigned={project ? 'true' : undefined} aria-label={project ? `${ui('论文项目：')}${project.title}` : ui('归类项目')} title={project?.visualProfile ? [styleLock,projectLockLabel(project.visualProfile)].filter(Boolean).join(' · ') : project?.title} {...menu.props}>
      {locked && project?.visualProfile ? <LockKeyhole size={14} aria-hidden="true"/> : <Folder size={14} aria-hidden="true" />}<span>{project ? project.title : ui('归类项目')}</span><ChevronDown size={13} aria-hidden="true" />
    </button>
    {menu.open && <MenuPopover id={menu.id} label={ui("论文项目")} triggerRef={menu.trigger} firstIndex={menu.firstIndex.current} align="start" onClose={menu.close}>
      {onComposePanels && <button type="button" role="menuitem" tabIndex={-1} onClick={() => menu.act(() => onComposePanels(projectId))}>{ui('多图拼版')}</button>}
      <ProjectMenuItems picker task={task} projects={projects} dispatch={dispatch} act={menu.act} onNewProject={() => setCreating(true)} />
    </MenuPopover>}
    {canFinish && <button type="button" className="tw-task-done" aria-label={ui("已搞定")} aria-pressed={done} onClick={() => dispatch({ type: 'TOGGLE_DONE', taskId })}>
      <CircleCheck size={15} aria-hidden="true" /><span>{ui('已搞定')}</span>
    </button>}
    {creating && createPortal(<Suspense fallback={null}><PaperProjectDialog assignTaskId={taskId} dispatch={dispatch} onClose={() => setCreating(false)} /></Suspense>, document.body)}
  </div>;
}
