import { ui } from '../lib/siteText.js';
// UI state only. The execution adapter must enforce admission and idempotency on
// the server; this reducer cannot be used as an account-wide concurrency lock.
export const PATHS = { png: ui('图像创作'), svg: ui('矢量绘图') };
export const uid = () => globalThis.crypto.randomUUID();
const copy = value => structuredClone(value);
export { newDraft, newTask, newWorkspace } from '../../../../packages/api/src/workspace-defaults.mjs';
import { newDraft, newTask } from '../../../../packages/api/src/workspace-defaults.mjs';
import { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
import { journalContext, savedJournal, seedFromProject, setTaskJournal, sourceIssue, taskJournal, taskProject } from './workspaceJournal.js';
const draftFields = ['text', 'caption', 'avoid', 'attachments', 'mode', 'settings'];
const draftContent = d => JSON.stringify(draftFields.map(field => d[field]));
const draftHasContent = d => draftContent({ ...d, mode: 'simple' }) !== draftContent(newDraft());
export const hasRequirements = d => !!(d.text || d.caption || d.avoid || d.attachments.length);
// Admission, not an attempted submission, makes a task permanent. Keep legacy
// history/results and manually saved SVGs visible without migrating their data.
export const isFormalTask = t => t.runs.some(r => r.accepted || r.execution?.jobId || r.history)
  || Object.values(t.branches).some(b => b.groups.some(g => g.candidates.some(c => c.versions.length)));
// A task placed in a paper project is kept, even before it has a draft.
export const taskHasContent = t => !!t.journalSelection || !!t.projectId || isFormalTask(t) || !t.automaticTitle || t.runs.length > 0 || Object.values(t.branches).some(b => draftHasContent(b.draft) || Object.values(b.refinements).some(draftHasContent));
export const taskUpdatedAt = t => Math.max(t.updatedAt || 0, ...t.runs.map(r => r.createdAt || 0));
export const savedTaskDrafts = tasks => tasks.filter(t => !t.deleted && !t.archived && !isFormalTask(t) && taskHasContent(t))
  .sort((a, b) => taskUpdatedAt(b) - taskUpdatedAt(a));
export const currentTask = s => s.tasks.find(t => t.id === s.selectedTaskId);
export const currentBranch = s => currentTask(s).branches[currentTask(s).path];
// The visible version is the next operation's source. Existing per-version
// drafts remain intact when switching candidates or reopening older tasks.
export const draftOf = b => b.versionId ? b.refinements[b.versionId] || b.refinements[b.targetId] || b.draft : b.draft;
// The settings dialog receives a view of project metadata. Avoid duplicating
// up to 24 bindings into every draft, path, mode and refinement in sync v1.
export function currentDraft(s) {
  const task = currentTask(s), draft = draftOf(currentBranch(s));
  const visualProfile = taskProject(s, task)?.visualProfile;
  if (!visualProfile || task.path !== 'svg') return draft;
  const mode = draft.mode;
  const settings = { ...draft.settings[mode], visualProfile, customVisualProfile: !!task.customVisualProfile };
  return { ...draft, settings: { ...draft.settings, [mode]: settings } };
}
export const activeRun = s => currentTask(s).runs.find(r => r.id === currentTask(s).activeRunId) || null;
// Paper projects (workspace-sync `projects`). figureOrder lists exactly the
// live (not deleted) member tasks; members missing from it follow in task order.
export function projectFigures(s, p) {
  const order = p.figureOrder || [], at = id => order.indexOf(id) + 1 || 1e9;
  return s.tasks.filter(t => !t.deleted && t.projectId === p.id).sort((a, b) => at(a.id) - at(b.id));
}
/** Drops dangling `projectId`s and rebuilds every figureOrder in place. */
export function normalizeProjects(s) {
  const ids = new Set((s.projects || []).map(p => p.id));
  for (const t of s.tasks) if (!ids.has(t.projectId)) delete t.projectId;
  for (const p of s.projects || []) p.figureOrder = projectFigures(s, p).map(t => t.id);
  if (!ids.size) delete s.projects;
  return s;
}
// Figure tools prefer the frozen run, including an explicit opt-out. For a
// blank canvas or a legacy run, fall back to the current task and its project.
export function figureDefaults(s, task, settings) {
  const project = taskProject(s, task), style = settings?.figureStyle || {};
  const visualProfile = settings?.projectVisualProfile || (!task.customVisualProfile && project?.visualProfile) || null;
  const projectFontFamily = settings?.projectVisualProfile ? settings.projectFontFamily || visualProfile.fontFamily || null
    : (!task.customVisualProfile && project?.fontFamily) || visualProfile?.fontFamily || null;
  const journalSelection = settings?.journalSelection !== undefined ? settings.journalSelection : taskJournal(s, task).value;
  return {
    journalSelection,
    // Preserve the original enumerable fields for consumers of legacy defaults.
    ...((visualProfile || projectFontFamily || task.customVisualProfile) && { visualProfile, projectFontFamily }),
    widthMm: journalSelection?.widthMm ?? style.widthMm ?? visualProfile?.widthMm ?? (task.customVisualProfile ? undefined : project?.widthMm),
    paletteId: normalizePublicationPaletteId(style.palette) || normalizePublicationPaletteId(task.customVisualProfile ? undefined : project?.paletteId),
  };
}
export function currentJournal(s) {
  return journalContext(s, currentTask(s), currentDraft(s), refinementTarget(s));
}
const PROJECT_FIELDS = ['title', 'kind', 'journalSelection', 'paletteId', 'fontFamily', 'widthMm', 'visualProfile'];
const PROJECT_ACTIONS = new Set(['DELETE', 'RESTORE_TASK', 'CREATE_PROJECT', 'UPDATE_PROJECT', 'SYNC_PROJECT_STYLE', 'DELETE_PROJECT', 'ASSIGN_TASK_PROJECT', 'REORDER_PROJECT_FIGURES']);
const generationLabel = number => [ui('第'),number,ui('次生成')].map(s=>String(s).trim()).filter(Boolean).join(' ');
export function groupLabel(task, group) {
  const first=group.candidates[0]?.versions[0];
  if(first?.derivedFromVersionId||['生态画布','论文拼版','表格绘图','信息图'].includes(first?.origin))return first.origin+' · '+group.number;
  const initialRun = task.runs.find(run => run.id === group.runId);
  return initialRun?.kind === 'edit' && !initialRun.parentId ? ui('手工绘图') : generationLabel(group.number);
}
export function locateVersion(task, id) {
  if (!id) return null;
  for (const [path, branch] of Object.entries(task.branches)) for (const group of branch.groups) for (const candidate of group.candidates) {
    const version = candidate.versions.find(v => v.id === id);
    if (version) return { ...version, path, groupId: group.id, groupNumber: group.number, groupLabel: groupLabel(task, group), candidateId: candidate.id, candidateLabel: candidate.label };
  }
  return null;
}
export const selectedVersion = s => locateVersion(currentTask(s), currentBranch(s).versionId);
export const refinementTarget = selectedVersion;
// A run freezes the decision for that figure type or original. Restoring its
// requirements must neither treat a derived journal as an input edit nor
// revert a newer task selection. All other draft fields still guard conflicts.
function restorableInput(run, draft) {
  const settings = {};
  for (const [mode, frozen] of Object.entries(run.input.settings)) {
    const editable = draft.settings[mode]?.journalSelection;
    settings[mode] = { ...frozen, journalSelection: editable };
    delete settings[mode].projectVisualProfile;
    delete settings[mode].projectFontFamily;
    if (editable === undefined) delete settings[mode].journalSelection;
  }
  return { ...run.input, settings };
}
export function canRestoreRun(task, run) {
  if (!run) return false;
  const branch = task.branches[run.path];
  const draft = run.parentId ? branch.refinements[run.parentId] : draftOf(branch);
  if (!draft) return false;
  const input = restorableInput(run, draft);
  const cleared = { ...input, text: '', ...(!run.parentId && { caption: '', avoid: '', attachments: [] }) };
  return draftContent(draft) === draftContent(input) || draftContent(draft) === draftContent(cleared);
}
export function versionLabel(v, full = false) {
  return v ? `${full ? `${v.format.toUpperCase()} · ${v.groupLabel || generationLabel(v.groupNumber)} · ` : ''}${ui('候选')} ${v.candidateLabel} · v${v.number}` : '';
}
export function taskMatches(t, query) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const text = [t.title, ...t.runs.map(r => r.input.text), ...Object.values(t.branches).flatMap(b => [b.draft.text, ...Object.values(b.refinements).map(d => d.text)])].join('\n').toLocaleLowerCase();
  return terms.every(term => text.includes(term));
}
// Shared by the live composer and the frozen request. Reducer admission
// stays independent of the user's model library (history and local previews).
export function submissionReadiness(input, path, pngEdit, library) {
  const settings = input.settings[input.mode];
  if (!input.text.trim() || input.text.length > 12000 || input.caption.length > 1000 || input.avoid.length > 1000)
    return {issue:ui('要求须为 1～12000 字符，图注及排除要求各不超过 1000 字符。')};
  if (!pngEdit && !settings.figureTypeId) return {action:'figure', label:ui('选择图型')};
  if (!settings.plusMode) {
    for (const role of path === 'png' ? ['main','image'] : ['main']) {
      const ref = settings.models?.[role];
      if (!ref?.libraryModelId || (library && !library.models.some(m => m.id === ref.libraryModelId && m.connectionId === ref.connectionId && m.modelId === ref.modelId)))
        return {action:role, label:role === 'main' ? ui('选择主模型') : ui('选择绘图模型')};
    }
  }
  return {};
}

export function submitIssue(s) {
  const t = currentTask(s), b = currentBranch(s), d = currentDraft(s);
  if(t.deleted)return ui('任务已删除，可恢复后继续编辑');
  if (t.activeRunId) return ui('任务正在进行');
  if (b.versionId && !refinementTarget(s)) return ui('修改目标已不可用，请重新选择版本');
  if (refinementTarget(s)?.loadError) return refinementTarget(s).loadError;
  const journalProblem = sourceIssue(currentJournal(s));
  if (journalProblem) return journalProblem;
  if (!d.text.trim()) return b.versionId ? ui('请填写修改要求') : ui('请描述绘图目标');
  if (d.attachments.some(a => a.status !== 'local')) return ui('请先完成原件的浏览器保存');
  if (d.attachments.some(a => !a.purpose)) return ui('请确认每份附件的用途');
  if (d.attachments.filter(a=>a.purpose==='source').length>1 || b.versionId && d.attachments.some(a=>a.purpose==='source')) return ui('请明确选择一个修改对象');
  return '';
}
function bindComposer(branch, versionId, previous = draftOf(branch)) {
  if (versionId && !branch.refinements[versionId]) {
    const next = copy(previous);
    // Masks are tied to the exact source image. Keep the old draft's mask but
    // never carry its geometry onto a different version.
    for (const settings of Object.values(next.settings)) {
      if (settings.refineMask?.sourceId !== versionId) delete settings.refineMask;
    }
    branch.refinements[versionId] = next;
  }
  branch.targetId = versionId || null;
  if (versionId) branch.lastTargetId = versionId;
}
function view(task, branch, versionId, explicit = true) {
  const v = locateVersion(task, versionId);
  if (!v) return;
  bindComposer(branch, v.id);
  branch.groupId = v.groupId; branch.candidateId = v.candidateId; branch.versionId = v.id;
  const c = branch.groups.find(g => g.id === v.groupId)?.candidates.find(c => c.id === v.candidateId);
  if (c) c.viewedVersionId = v.id;
  if (explicit) branch.navRevision++;
  if (branch.unreadVersionId === v.id) branch.unreadVersionId = null;
}
// Each action is addressed to a task; late responses never use whichever task
// happens to be selected now. Snapshots have no credential or routing-key field.
export function workspaceReducer(state, action) {
  if (action.type === 'SELECT_TASK') {
    if (!state.tasks.some(t => t.id === action.id)) return state;
    const next = copy(state), task = next.tasks.find(t => t.id === action.id), branch = task.branches[task.path];
    next.selectedTaskId = task.id;
    const latestEdit=branch.groups.find(g=>g.id===branch.groupId)?.candidates.find(c=>c.id===branch.candidateId)?.versions.at(-1);
    if(state.selectedTaskId!==action.id && latestEdit?.origin==='手工编辑')view(task,branch,latestEdit.id,false);
    if (!branch.versionId) {
      const group = branch.groups.find(g => g.id === branch.groupId) || branch.groups.at(-1);
      const version = group?.candidates[0]?.versions[0];
      if (version) view(task, branch, version.id, false);
    }
    bindComposer(branch, branch.versionId);
    return next;
  }
  const s = copy(state);
  if (action.type === 'APPLY_TEMPLATE') {
    const task=newTask(action.id || uid(),currentTask(s)?.path || 'png');
    task.title=action.template.title;task.automaticTitle=false;
    const draft=task.branches[task.path].draft;
    for (const settings of Object.values(draft.settings)) settings.figureTypeId=action.template.figureTypeId || 'method_framework';
    Object.assign(draft,{text:action.template.methodContent,caption:action.template.caption,avoid:action.template.negativePrompt,revision:1});
    task.updatedAt=action.at || Date.now();
    s.tasks.unshift(task);s.selectedTaskId=task.id;return s;
  }
  if (action.type === 'CREATE_TASK') {
    const project = action.projectId && s.projects?.find(p => p.id === action.projectId);
    if (action.projectId && !project) return state;
    // Ungrouped: reuse an unfinished saved draft. In a project: reuse a still-blank, unfinished figure only.
    const drafts = project ? s.tasks.filter(t => !t.deleted && !t.archived && !t.done && t.projectId === project.id && !isFormalTask(t) && t.automaticTitle && !t.runs.length && !Object.values(t.branches).some(b => hasRequirements(b.draft)))
      : savedTaskDrafts(s.tasks).filter(t => !t.projectId && !t.done);
    const draft = !action.fresh && (drafts.find(t => t.id === s.selectedTaskId) || drafts[0]);
    if (draft) { s.selectedTaskId = draft.id; return s; }
    let task = s.tasks.find(t => !t.deleted && !t.archived && !t.done && !taskHasContent(t));
    if (task) task.path = currentTask(s)?.path || task.path;
    else { task = newTask(action.id || uid(), currentTask(s)?.path || 'png'); s.tasks.unshift(task); }
    if (project) { task.projectId = project.id; seedFromProject(task, project); normalizeProjects(s); }
    s.selectedTaskId = task.id; return s;
  }
  if(action.type==='SAVE_SVG'&&action.newTaskTitle){
    if(!action.taskId||action.parentId||action.derivedFromVersionId||s.tasks.some(t=>t.id===action.taskId))return state;
    const task=newTask(action.taskId,'svg');
    task.title=action.newTaskTitle.slice(0,120);task.automaticTitle=false;
    if(action.projectId){
      const project=s.projects?.find(p=>p.id===action.projectId);
      if(!project)return state;
      task.projectId=project.id;seedFromProject(task,project);
      project.updatedAt=action.at||Date.now();
    }
    s.tasks.unshift(task);
    if(action.projectId)normalizeProjects(s);
    if(action.select!==false)s.selectedTaskId=task.id;
  }
  const t = s.tasks.find(t => t.id === (action.taskId || s.selectedTaskId));
  if (!t) return state;
  // Capture a legacy active mode before navigation can change its priority.
  if (t.journalSelection === undefined) {
    const saved = savedJournal(t);
    if (saved !== undefined) t.journalSelection = copy(saved);
  }
  let b = t.branches[action.path || t.path];
  bindComposer(b, b.versionId);
  const d = Object.hasOwn(action, 'draftTargetId') ? (action.draftTargetId ? b.refinements[action.draftTargetId] : b.draft) : draftOf(b);
  const at = action.at || Date.now();
  switch (action.type) {
    case 'CREATE_PROJECT': case 'UPDATE_PROJECT': case 'SYNC_PROJECT_STYLE': {
      let p = s.projects?.find(p => p.id === action.id);
      if (action.type === 'CREATE_PROJECT') { if (p || (s.projects ||= []).length >= 100) return state; p = { id: action.id || uid(), createdAt: at }; s.projects.push(p); }
      else if (!p) return state;
      const previous = action.previous || { ...p };
      for (const k of PROJECT_FIELDS) if (Object.hasOwn(action.patch || {}, k)) { const v = k === 'paletteId' ? normalizePublicationPaletteId(action.patch[k]) : action.patch[k]; if (v == null || v === '') delete p[k]; else p[k] = copy(v); }
      p.title = p.title?.trim().slice(0, 120);
      if (!p.title) return state;
      if (action.type === 'SYNC_PROJECT_STYLE') {
        for (const task of projectFigures(s, p)) {
          if (task.customVisualProfile) continue;
          seedFromProject(task, p, previous, true);
          task.updatedAt = at;
        }
      }
      p.updatedAt = at; break;
    }
    // Member tasks stay in the workspace, ungrouped.
    case 'DELETE_PROJECT': if (!s.projects?.some(p => p.id === action.id)) return state; s.projects = s.projects.filter(p => p.id !== action.id); break;
    case 'ASSIGN_TASK_PROJECT': {
      const p = action.projectId && s.projects?.find(p => p.id === action.projectId);
      if (action.projectId && !p || (t.projectId || null) === (action.projectId || null)) return state;
      if (p) {
        seedFromProject(t, p, taskProject(s, t));
        t.projectId = p.id; p.updatedAt = at;
      } else delete t.projectId;
      break;
    }
    // `order`, or move `taskId` by `offset` past archived (hidden) figures.
    case 'REORDER_PROJECT_FIGURES': {
      const p = s.projects?.find(p => p.id === action.id);
      if (!p) return state;
      const order = action.order ? [...action.order] : projectFigures(s, p).map(t => t.id);
      if (action.taskId) {
        const i = order.indexOf(action.taskId), hidden = id => s.tasks.find(t => t.id === id)?.archived;
        let j = i + action.offset; while (order[j] && hidden(order[j])) j += action.offset;
        if (i < 0 || !order[j]) return state;
        order.splice(i, 1); order.splice(j, 0, action.taskId);
      }
      p.figureOrder = order; p.updatedAt = at; break;
    }
    case 'DELETE': if(t.activeRunId)return state;t.deleted=true;break;
    case 'RESTORE_TASK': delete t.deleted;break;
    case 'KEEP_CONFLICT': delete t.syncConflict;break;
    case 'RENAME':
      if(action.baseTitle!==undefined&&t.title!==action.baseTitle&&t.title!==action.title.trim()){s.tasks.push({...copy(t),id:uid(),title:action.title.trim().slice(0,105)+' · 冲突副本',automaticTitle:false,deleted:false,activeRunId:null,syncConflict:{taskId:t.id,fields:['title']}});return s;}
      t.title = action.title.trim().slice(0, 120) || '新任务'; t.automaticTitle = false; break;
    case 'PIN': t.pinned = !t.pinned; break;
    // Completion is reversible and keeps the task in its project and history;
    // an unfinished task omits the field, like tasks saved before it existed.
    case 'TOGGLE_DONE': case 'DONE': {
      const done = action.type === 'DONE' ? !!action.done : !t.done;
      if (done === !!t.done) return state;
      if (done) t.done = true; else delete t.done;
      t.updatedAt = at; break;
    }
    case 'ARCHIVE': t.archived = !t.archived; break;
    case 'SET_PATH':
      if (!PATHS[action.path] || action.path === t.path) return state;
      t.branches[t.path].navRevision++;
      t.path = action.path; b.navRevision++;
      if(!b.versionId) {
        const group=b.groups.find(g=>g.id===b.groupId&&g.candidates.some(c=>c.versions.length)) || b.groups.findLast(g=>g.candidates.some(c=>c.versions.length));
        const candidate=group?.candidates.find(c=>c.versions.length);
        if(candidate)view(t,b,candidate.viewedVersionId || candidate.versions.at(-1).id,false);
      }
      break;
    case 'SET_JOURNAL': {
      if (!d) return state;
      const sourceId = b.versionId || d.attachments.find(a => a.purpose === 'source')?.id;
      if (action.sourceId !== undefined && action.sourceId !== sourceId) return state;
      setTaskJournal(t, action.selection, { draft: d, sourceId });
      d.revision++;
      break;
    }
    case 'EDIT_DRAFT': {
      if (!d) return state;
      // A mode switch selects an existing settings panel; it does not edit either configuration.
      const changed = draftFields.filter(field => field in action.patch && JSON.stringify(d[field]) !== JSON.stringify(action.patch[field]));
      if (!changed.length) return state;
      const previous = d.settings[action.patch.mode || d.mode]?.journalSelection;
      for (const field of changed) d[field] = copy(action.patch[field]);
      if (changed.includes('settings')) {
        const active = d.settings[d.mode];
        if (active?.visualProfile) {
          const restore = t.customVisualProfile && !active.customVisualProfile;
          if (active.customVisualProfile) t.customVisualProfile = true;
          else delete t.customVisualProfile;
          delete active.visualProfile;
          delete active.customVisualProfile;
          const project = taskProject(s, t);
          if (restore && project) seedFromProject(t, project, project, true);
        }
        const selected = d.settings[d.mode]?.journalSelection;
        if (selected !== undefined && JSON.stringify(selected) !== JSON.stringify(previous)) {
          setTaskJournal(t, selected, { draft: d, sourceId: b.versionId || d.attachments.find(a => a.purpose === 'source')?.id });
        }
      }
      if (changed.every(field => field === 'mode')) return s;
      d.revision++;
      if (t.automaticTitle && !isFormalTask(t)) t.title = d.text.trim().split('\n')[0].slice(0, 32) || '新任务';
      break;
    }
    case 'ADD_ATTACHMENTS':
      if (!d) return state;
      d.attachments.push(...copy(action.attachments)); d.revision++; break;
    case 'VIEW': view(t, b, action.versionId); break;
    case 'VIEW_GROUP': {
      const group = b.groups.find(g => g.id === action.id);
      if (!group) return state;
      b.groupId = group.id; b.navRevision++;
      const c = group.candidates.find(c => c.versions.length);
      b.candidateId = c?.id || null; b.versionId = null;
      if (c) view(t, b, c.viewedVersionId || c.versions.at(-1).id, false);
      break;
    }
    // Legacy callers still select a source; there is no separate edit mode.
    case 'REFINE': {
      const v = locateVersion(t, action.versionId);
      if (!v) return state;
      t.path = v.path; b = t.branches[v.path]; view(t, b, v.id); break;
    }
    case 'EXIT_REFINE': break;
    case 'INTERACT': b.navRevision++; break;
    case 'BEGIN': {
      if (submitIssue({ ...s, selectedTaskId: t.id }) || t.runs.some(r => r.id === action.runId)) return state;
      const target = locateVersion(t, b.targetId);
      const groupId = target?.groupId || `group-${action.runId}`;
      const run = { id: action.runId, path: t.path, kind: target ? 'refine' : 'generate', status: 'submitting', accepted: false,
        groupId, candidateId: target?.candidateId || null, parentId: target?.id || null,
        ...(action.execution ? {execution: {...copy(action.execution), taskId:t.id}} : {}),
        input: copy(d), draftRevision: d.revision, navRevision: b.navRevision, stage: ui('正在确认提交'), createdAt: action.at || Date.now() };
      const { selection } = journalContext(s, t, d, target);
      // Missing is reserved for legacy inputs. A new generic figure remains
      // generic when a journal is first selected later in this task.
      run.input.settings[d.mode].journalSelection = copy(selection ?? null);
      const project = taskProject(s, t);
      if (project?.visualProfile && !t.customVisualProfile) {
        run.input.settings[d.mode].projectVisualProfile = copy(project.visualProfile);
        if (project.fontFamily) run.input.settings[d.mode].projectFontFamily = project.fontFamily;
      }
      t.runs.push(run); t.activeRunId = run.id; break;
    }
    case 'EXECUTION': {
      const r=t.runs.find(r=>r.id===action.runId);if(!r || ['succeeded','failed'].includes(r.status))return state;
      if(t.activeRunId!==r.id){if(!action.execution?.jobId)return state;t.activeRunId=r.id;}
      if(action.vectorSettings && !r.accepted && !r.execution?.jobId && r.execution?.billing==='plus' && r.path==='svg'){
        Object.assign(r.input.settings[r.input.mode],copy(action.vectorSettings));
        return s;
      }
      if((!action.stage||action.stage===r.stage)&&(!action.execution||Object.entries(action.execution).every(([k,v])=>r.execution?.[k]===v)))return state;
      if(action.execution)r.execution={...r.execution,...action.execution};
      if(action.stage)r.stage=action.stage;break;
    }
    case 'FOLLOW_SVG_SAVE': {
      const branch=t.branches.svg;
      // Remember the latest edit even after leaving this task/path. Never move
      // another task or an explicitly selected historical version.
      if((branch.versionId||null)!==(action.parentId||null))return state;
      view(t,branch,action.versionId,false);break;
    }
    case 'SAVE_SVG': {
      const parent=locateVersion(t,action.parentId), rb=t.branches.svg;
      const derived=action.derivedFromVersionId,source=derived&&locateVersion(t,derived);
      if(t.deleted||t.activeRunId||locateVersion(t,action.versionId)||t.runs.some(r=>r.id===action.runId)||(action.parentId&&parent?.format!=='svg'))return state;
      if(derived&&(parent||!source))return state;
      const mapped=action.origin==='表格绘图';
      const origin=action.origin||(derived?'位图拆层':action.newTaskTitle?'生态画布':'手工编辑');
      // Blank canvases create an ordinary manual group; existing results always append a child.
      if(!parent && !derived && !mapped && rb.groups.some(g=>g.candidates.length))return state;
      const original=(parent||source) && t.runs.find(r=>r.id===(parent||source).runId);
      const groupId=parent?.groupId || `group-${action.runId}`, candidateId=parent?.candidateId || `candidate-${action.runId}`;
      // The originating result determines the data guard and journal defaults,
      // never a different SVG candidate's in-progress composer.
      const input=copy(mapped?draftOf(t.branches[t.path]):original?.input || rb.draft);
      if(action.figureSettings)Object.assign(input.settings[input.mode],action.figureSettings);
      const run={id:action.runId,kind:'edit',path:'svg',status:'succeeded',accepted:true,groupId,candidateId,parentId:parent?.id || null,input:{...input,settings:copy(input.settings),text:action.description||'SVG '+origin,attachments:[]},draftRevision:input.revision,navRevision:rb.navRevision,stage:origin+ui('已保存为新版本'),createdAt:at};
      if (!parent) {
        // A new group freezes the task journal, including an explicit generic choice.
        const selection = taskJournal(s, t).value;
        run.input.settings[input.mode].journalSelection = copy(selection ?? null);
      }
      if(!parent)rb.groups.push({id:groupId,number:rb.groups.length+1,runId:run.id,expected:1,candidates:[{id:candidateId,label:'A',versions:[],viewedVersionId:null}]});
      const c=rb.groups.find(g=>g.id===groupId).candidates.find(c=>c.id===candidateId);
      t.runs.push(run);c.versions.push({...action.metadata,id:action.versionId,format:'svg',url:action.url,number:c.versions.length+1,parentId:parent?.id || null,runId:run.id,origin,...(derived&&{derivedFromVersionId:derived}),review:action.review||'修改后未复审',createdAt:at});
      if(derived||mapped||action.figureSettings){
        const draft=newDraft();
        draft.mode=input.mode;
        draft.settings=copy(input.settings);
        for(const settings of Object.values(draft.settings)){
          delete settings.refineMask;
          delete settings.projectVisualProfile;
          delete settings.projectFontFamily;
          // Draft mirrors follow the task journal, never a run's frozen copy.
          if(t.journalSelection!==undefined)settings.journalSelection=copy(t.journalSelection);else delete settings.journalSelection;
        }
        rb.refinements[action.versionId]=draft;
      }
      // The editor waits for durable local storage before selecting the child.
      if(action.select!==false){t.path='svg';view(t,rb,action.versionId);}break;
    }
    case 'WITHDRAW_QUOTE': {
      const run = t.runs.find(r => r.id === action.runId);
      if (!run || t.activeRunId !== run.id || run.accepted || run.execution?.jobId || run.execution?.billing !== 'plus') return state;
      // Before ACCEPT the editor still owns its input, including newer edits.
      t.runs = t.runs.filter(r => r !== run);
      t.activeRunId = null;
      break;
    }
    case 'ACCEPT': {
      const r = t.runs.find(r => r.id === action.runId);
      if (!r || r.accepted || t.activeRunId !== r.id) return state;
      r.accepted = true; r.status = 'running'; r.stage = r.kind === 'refine' ? `${ui('正在修改')}${versionLabel(locateVersion(t, r.parentId))}` : ui('正在生成候选'); b = t.branches[r.path];
      if (r.kind === 'generate') b.groups.push({ id: r.groupId, number: b.groups.length + 1, runId: r.id, expected: r.input.attachments.some(a=>a.purpose==='source') ? 1 : r.input.settings[r.input.mode].candidates, candidates: [] });
      const submitted = r.parentId ? b.refinements[r.parentId] : b.draft;
      if (submitted?.revision === r.draftRevision) {
        if (r.parentId) b.refinements[r.parentId] = { ...copy(submitted), text: '', revision: submitted.revision + 1 };
        else b.draft = { ...copy(submitted), text: '', caption: '', avoid: '', attachments: [], revision: submitted.revision + 1 };
        // Keep the selected source visible while the next version is running.
      }
      if (!b.groupId) b.groupId = r.groupId;
      break;
    }
    case 'PROMOTE': {
      const run=t.runs.find(r=>r.id===action.runId);
      if(!run||t.activeRunId!==run.id)return state;
      for(const group of t.branches[run.path].groups)for(const candidate of group.candidates){
        const v=candidate.versions.find(item=>item.id===action.versionId&&item.runId===action.runId);
        if(!v?.provisional)continue;
        delete v.provisional;
        Object.assign(v,action.metadata,{review:action.review});
        return s;
      }
      return state;
    }
    case 'VECTOR_METADATA': {
      if(t.activeRunId!==action.runId)return state;
      for(const group of t.branches.svg.groups)for(const c of group.candidates){
        const version=c.versions.find(v=>v.id===action.versionId&&v.runId===action.runId);
        if(!version)continue;
        if(action.metadata.review)version.review=action.metadata.review;
        for(const field of ['vectorEngineUsed','vectorInputSyntax','sourceCode','layoutEvidence']){
          if(!version[field]&&action.metadata[field])version[field]=copy(action.metadata[field]);
        }
        return s;
      }
      return state;
    }
    case 'RESULT': {
      const r = t.runs.find(r => r.id === action.runId);
      if (!r?.accepted || t.activeRunId !== r.id || (!action.version?.url && !(action.version?.resultId && action.version?.loadError)) || !['png', 'svg'].includes(action.version.format)) return state;
      if (locateVersion(t, action.version.id)) return state;
      b = t.branches[r.path];
      const group = b.groups.find(g => g.id === r.groupId);
      if (!group) return state;
      const id = r.candidateId || action.candidateId;
      if (!id) return state;
      let c = group.candidates.find(c => c.id === id);
      if (!c) { c = { id, label: action.label || String.fromCharCode(65 + group.candidates.length), versions: [], viewedVersionId: null }; group.candidates.push(c); }
      const draft = c.versions.find(item => item.runId === r.id && item.provisional);
      const v = { ...copy(action.version), number: c.versions.length + 1, parentId: draft?.id || r.parentId, runId: r.id, origin: r.kind === 'refine' || r.input.attachments.some(a=>a.purpose==='source') ? ui('AI 修改') : ui('生成'), review: action.version.review || ui('未复审'), createdAt: action.at || Date.now() };
      c.versions.push(v);
      if (!c.viewedVersionId) c.viewedVersionId = v.id;
      const canFollow = b.navRevision === r.navRevision && (b.versionId || null) === r.parentId;
      if (canFollow && (!b.versionId || r.kind === 'refine')) view(t, b, v.id, false);
      else b.unreadVersionId = v.id;
      r.stage = r.kind === 'refine' ? ui('修改结果已返回') : `${group.candidates.length} ${ui('个候选已返回')}`;
      break;
    }
    case 'FINISH': {
      const r = t.runs.find(r => r.id === action.runId);
      if (!r || ['succeeded','failed'].includes(r.status)) return state;
      if(t.activeRunId!==r.id){if(!action.error)return state;r.status='failed';r.error=action.error;r.stage=action.error;break;}
      r.status = action.error ? 'failed' : 'succeeded'; r.error = action.error || ''; r.stage = action.error || '本次执行完成'; t.activeRunId = null;
      if (action.error && r.accepted) {
        const rb = t.branches[r.path], draft = r.parentId ? rb.refinements[r.parentId] : rb.draft;
        if (draft && !draft.text && draft.revision === r.draftRevision + 1) Object.assign(draft, copy(restorableInput(r, draft)), { revision: draft.revision + 1 });
      }
      break;
    }
    case 'RESTORE_RUN': {
      const r = t.runs.find(r => r.id === action.runId);
      if (!r) return state;
      const rb = t.branches[r.path];
      bindComposer(rb,rb.versionId);
      const dest = r.parentId ? rb.refinements[r.parentId] : draftOf(rb);
      if (!canRestoreRun(t, r)) return state;
      Object.assign(dest, copy(restorableInput(r, dest)), { revision: dest.revision + 1 });
      t.path = r.path; rb.navRevision++;
      if (r.parentId) view(t, rb, r.parentId);
      break;
    }
    default: return state;
  }
  if(['SET_JOURNAL','EDIT_DRAFT','ADD_ATTACHMENTS','BEGIN','SAVE_SVG','RESULT','FINISH','RESTORE_RUN','RENAME'].includes(action.type))t.updatedAt=at;
  if (PROJECT_ACTIONS.has(action.type)) normalizeProjects(s);
  return s;
}
