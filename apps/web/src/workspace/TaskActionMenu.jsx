import { ui } from '../lib/siteText.js';
import { Suspense, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trash2, MoreHorizontal, Pencil, Pin, CircleCheck } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Project items load with the folders chunk the first time a menu opens.
const ProjectMenuItems = lazyWithRetry(() => import('./TaskProjectFolders.jsx').then(m => ({ default: m.ProjectMenuItems })));
const ITEMS = '[role="menuitem"]:not(:disabled)';

/**
 * Popover menu anchored to `triggerRef`, aligned to its right (`end`) or left
 * (`start`) edge. Arrow keys, Home and End move between items; Escape and Tab
 * close it. `onClose(true)` asks the caller to return focus to the trigger.
 */
export function MenuPopover({ id, label, triggerRef, firstIndex = 0, align = 'end', onClose, children }) {
  const panel = useRef(null), closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const box = panel.current;
    box.showPopover?.();
    function position() {
      const anchor = triggerRef.current.getBoundingClientRect(), left = align === 'start' ? anchor.left : anchor.right - box.offsetWidth;
      box.style.left = `${Math.max(8, Math.min(left, window.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${Math.max(8, Math.min(anchor.bottom + 5, window.innerHeight - box.offsetHeight - 8))}px`;
    }
    position();
    [...box.querySelectorAll(ITEMS)].at(firstIndex)?.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    return () => { window.removeEventListener('resize', position); if (box.hidePopover && box.matches(':popover-open')) box.hidePopover(); };
  }, []);
  useEffect(() => {
    const outside = event => { if (!panel.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) closeRef.current(false); };
    const scroll = event => { if (!panel.current?.contains(event.target)) closeRef.current(true); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('scroll', scroll, true);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); document.removeEventListener('scroll', scroll, true); };
  }, []);
  function keyboard(event) {
    const items = [...panel.current.querySelectorAll(ITEMS)], index = items.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); closeRef.current(true);
    } else if (event.key === 'Tab') {
      // Continue normal tab order from the trigger, including a surrounding mobile dialog.
      closeRef.current(true);
    }
  }
  return createPortal(<div className="tw-task-menu-popover" id={id} ref={panel} role="menu" aria-label={label}
    popover={typeof window.HTMLElement.prototype.showPopover === 'function' ? 'manual' : undefined} onKeyDown={keyboard}>{children}</div>,
  triggerRef.current?.closest('[role="dialog"]') || document.body);
}

/** Opens a menu on click, or on ArrowDown / ArrowUp focusing the first / last item. */
export function useMenuTrigger() {
  const [open, setOpen] = useState(false), trigger = useRef(null), id = useId(), firstIndex = useRef(0);
  function close(restore = false) { setOpen(false); if (restore) trigger.current?.focus({ preventScroll: true }); }
  const props = { ref: trigger, 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined,
    onKeyDown: event => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); firstIndex.current = event.key === 'ArrowUp' ? -1 : 0; setOpen(true); } },
    onClick: () => { firstIndex.current = 0; setOpen(value => !value); } };
  return { open, close, trigger, id, firstIndex, props, act: action => { close(true); action(); } };
}

// `projects` returns the current paper projects. A row in a project folder
// carries `projectId`, its 1-based `figure` number and whether it is `last`.
export default function TaskActionMenu({ task, onRename, dispatch, onDelete, onNewProject, projects = () => [] }) {
  const menu = useMenuTrigger(), { act } = menu;
  const list = menu.open ? projects() : [];
  return <>
    <button className="tw-task-menu-trigger" type="button" aria-label={`${task.title} ${ui('的操作')}`} {...menu.props}><MoreHorizontal size={16} aria-hidden="true" /></button>
    {menu.open && <MenuPopover id={menu.id} label={`${task.title} ${ui('的操作')}`} triggerRef={menu.trigger} firstIndex={menu.firstIndex.current} onClose={menu.close}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => act(() => onRename(task))}><Pencil size={15} aria-hidden="true"/>{ui('重命名')}</button>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => act(() => dispatch({ type: 'PIN', taskId: task.id }))}><Pin size={15} aria-hidden="true"/>{task.pinned ? ui('取消置顶') : ui('置顶')}</button>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => act(() => dispatch({ type: 'TOGGLE_DONE', taskId: task.id }))}><CircleCheck size={15} aria-hidden="true"/>{task.done ? ui('取消已搞定') : ui('标记已搞定')}</button>
      {(list.length > 0 || onNewProject) && <Suspense fallback={null}><ProjectMenuItems task={task} projects={list} dispatch={dispatch} act={act} onNewProject={onNewProject} /></Suspense>}
      <button type="button" role="menuitem" tabIndex={-1} disabled={!!task.activeRunId || !onDelete} onClick={() => act(() => onDelete(task, menu.trigger.current))}><Trash2 size={15} aria-hidden="true"/>{ui('删除')}</button>
    </MenuPopover>}
  </>;
}
