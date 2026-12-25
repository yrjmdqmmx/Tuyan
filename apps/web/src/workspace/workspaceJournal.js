import { ui } from '../lib/siteText.js';
import { legacyPaletteForProfile, withTaskJournal } from '../../../../packages/api/src/workspace-sync.mjs';
import { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
import { journalFigureContent } from '../lib/journalFigureContent.js';
import { importWithRetry } from '../lib/chunkRecovery.js';

export const taskProject = (state, task) => state.projects?.find(p => p.id === task.projectId);
const journalFields = ['journalId','stage','purpose','version','widthMm','rasterKind','contentType','contentSource','figureTypeId'];
const matches = (a, b) => a === b || Boolean(a && b && journalFields.every(k => a[k] === b[k]));

function projectSelection(project) {
  const selection = project?.journalSelection;
  return selection && project.widthMm ? { ...selection, widthMm: project.widthMm } : selection;
}

// A top-level null is a deliberate opt-out. Only older snapshots need the
// active mode/path bridge. Never consult an executed input for task defaults.
export function savedJournal(task) {
  if (task.journalSelection !== undefined) return task.journalSelection;
  const branch = task.branches?.[task.path];
  const draft = branch?.refinements?.[branch.versionId];
  return draft?.settings[draft.mode]?.journalSelection !== undefined
    ? draft.settings[draft.mode].journalSelection : withTaskJournal(task).journalSelection;
}

export function taskJournal(state, task) {
  const own = savedJournal(task), parent = projectSelection(taskProject(state, task));
  const value = own === undefined ? parent : own;
  return { value: value ?? null, inherited: !!parent && matches(parent, value) && !task.customJournal };
}

const drafts = task => Object.values(task.branches).flatMap(b => [b.draft, ...Object.values(b.refinements)]);
// Write through to legacy draft mirrors for older clients. No run.input is a
// mirror. It describes exactly the settings used to produce that version.
export function setTaskJournal(task, selection, { inherited = false, draft = undefined, sourceId = undefined } = {}) {
  task.journalSelection = structuredClone(selection ?? null);
  if (inherited) delete task.customJournal;
  else task.customJournal = true;
  for (const d of drafts(task)) {
    for (const settings of Object.values(d.settings)) {
      settings.journalSelection = structuredClone(task.journalSelection);
      if (settings.figureStyle?.widthMm && selection) settings.figureStyle.widthMm = selection.widthMm;
      if (d === draft && sourceId && selection) {
        settings.sourceDeclaration = { id: sourceId, contentType: selection.contentType };
      }
    }
  }
}

function inheritedStyle(project) {
  const profile = project?.visualProfile;
  return {
    palette: legacyPaletteForProfile(profile) || normalizePublicationPaletteId(project?.paletteId),
    widthMm: project?.widthMm ?? profile?.widthMm,
    stylePreset: profile?.stylePreset, minFontPt: profile?.minFontPt, minStrokePt: profile?.minStrokePt,
  };
}

export function seedFromProject(task, project, previous, sync = false) {
  if (task.customVisualProfile) return;
  const own = savedJournal(task);
  const follows = previous && !task.customJournal && matches(own, projectSelection(previous));
  const selection = projectSelection(project);
  if (own === undefined || follows) {
    if (selection) setTaskJournal(task, selection, { inherited: true });
    else if (follows) {
      delete task.journalSelection;
      for (const d of drafts(task)) for (const st of Object.values(d.settings)) delete st.journalSelection;
    }
  }
  const next = inheritedStyle(project), prior = inheritedStyle(previous);
  if (task.journalSelection?.widthMm && (next.widthMm || sync)) next.widthMm = task.journalSelection.widthMm;
  for (const d of drafts(task)) {
    for (const st of Object.values(d.settings)) {
      const style = { ...st.figureStyle };
      for (const key of Object.keys(next)) {
        if (style[key] !== undefined && style[key] !== prior[key] && !sync) continue;
        if (next[key] === undefined) delete style[key];
        else style[key] = next[key];
      }
      if (Object.keys(style).length) st.figureStyle = style;
      else delete st.figureStyle;
    }
    if (sync) d.revision++;
  }
}

export function journalContext(state, task, draft, target) {
  const settings = draft.settings[draft.mode];
  const { value, inherited } = taskJournal(state, task);
  const sourceId = target?.id || draft.attachments.find(a => a.purpose === 'source')?.id;
  const input = target && task.runs.find(r => r.id === target.runId)?.input;
  const recorded = input?.settings[input.mode]?.journalSelection?.contentType;
  const declared = settings.sourceDeclaration;
  // A new upload needs its own declaration. A chart type or project default
  // cannot establish the nature of research evidence.
  const contentType = declared?.id === sourceId && sourceId ? declared.contentType : recorded;
  const refineContext = sourceId ? { hasSource: true, sourceId, contentType, jobId: target?.runId } : undefined;
  const figureTypeId = settings.figureTypeId;
  let selection = value;
  if (value && refineContext && contentType) {
    const { contentSource, figureTypeId: oldType, ...manual } = value;
    selection = { ...manual, contentType };
  } else if (value?.contentSource === 'figure-type' && !refineContext && figureTypeId && !['primary','illustration'].includes(value.contentType)) {
    const type = journalFigureContent(figureTypeId);
    if (type) selection = { ...value, figureTypeId, contentType: type };
  }
  return { selection, inherited, refineContext, figureTypeId, path: task.path };
}

export function sourceIssue({ selection, refineContext }) {
  if (refineContext?.contentType === 'primary') return ui('生成式精修不能处理原始科研图像，请保留原始证据。');
  if (selection && refineContext && !refineContext.contentType) return ui('请在期刊中确认这张原图的性质。');
  return '';
}

// This is the same admission function as Core. No catalogue is loaded for a
// generic task. A failed chunk load never silently bypasses a journal gate.
export async function journalIssue(context) {
  const issue = sourceIssue(context);
  if (issue || !context.selection) return issue;
  try {
    const { admitJournal } = await importWithRetry(() => import('@paperbanana/api/journal-rules'));
    const { selection, path, refineContext, figureTypeId } = context;
    admitJournal(selection, path, 'model-v1', refineContext ? undefined : figureTypeId,
      refineContext && path === 'png' ? 'generative-refine' : 'generate');
    return '';
  } catch (error) {
    return error.name === 'JournalRuleError' ? error.message : ui('期刊规则载入失败，请重试。');
  }
}
