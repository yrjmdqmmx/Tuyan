import { ui } from '../lib/siteText.js';
import { useEffect, useMemo, useRef } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { projectFigures } from './workspaceState.js';
import { serverVersionReference, versionReference } from './workspaceFigureTools.js';
import { requestFigure, svgIdentity } from './figureP2Request.js';

const MultiPanelComposerDialog = lazyWithRetry(() => import('../components/MultiPanelComposerDialog.jsx'));

// A conflict copy can have the same version id as the original task. The
// display key is local only. Never use a thumbnail as a render source.
export function panelChoices(state, project, userId = undefined) {
  const members = project ? projectFigures(state, project) : [];
  const others = state.tasks.filter(t => !t.deleted && (!project || t.projectId !== project.id));
  const entries = new Map();
  for (const task of [...members, ...others]) {
    const projectTitle = state.projects?.find(p => p.id === task.projectId)?.title || ui('未归类');
    const prefix = project && task.projectId !== project.id ? ui('其他任务 · ') : '';
    const runs = new Map(task.runs.map(run => [run.id, run]));
    for (const branch of Object.values(task.branches)) {
      for (const group of [...branch.groups].reverse()) for (const candidate of group.candidates) {
        for (const version of [...candidate.versions].reverse()) {
          const run = runs.get(version.runId);
          if (!['svg', 'png'].includes(version.format)) continue;
          const local = !version.loadError && (version.url || version.assetRef);
          if (!local && !serverVersionReference(version, run, userId)) continue;
          const id = task.id + ':' + version.id;
          const title = prefix + task.title + ' · ' + group.number + candidate.label + ' · v' + version.number;
          entries.set(id, { id, title, projectTitle, taskTitle:task.title, taskId:task.id,
            badge:group.number + candidate.label + ' · v' + version.number, versionId: version.id, format: version.format,
            thumbUrl: version.thumbUrl || version.url, widthPx: version.widthPx, heightPx: version.heightPx, version, run });
        }
      }
    }
  }
  return entries;
}

export async function compositionPayload({ panels, replacement, ...options }, choices, { base, userId }) {
  const resolve = async panel => {
    const item = choices.get(panel.id);
    if (!item) throw Error(ui('图件版本已不可用，请重新选择。'));
    return versionReference(item.version, { run: item.run, base, userId });
  };
  if (replacement) {
    // Do not read or re-upload a discarded inline original. The gateway
    // limits the entire JSON request, even when it only renders final panels.
    if (!Number.isSafeInteger(options.replaceIndex) || !panels[options.replaceIndex]) throw Error(ui('请选择要替换的面板。'));
    const previous = choices.get(panels[options.replaceIndex].id);
    if (!previous || !serverVersionReference(previous.version, previous.run, userId)) {
      const { replaceIndex, ...layout } = options;
      return { ...layout, panels: await Promise.all(panels.map((panel, i) => resolve(i === replaceIndex ? replacement : panel))) };
    }
  }
  return { ...options, panels: await Promise.all(panels.map(resolve)),
    ...(replacement && { replacement: await resolve(replacement) }) };
}

export default function WorkspacePanelComposer({ initialId, state, projectId, base, userId, saveSvg, onClose }) {
  const project = state.projects?.find(item => item.id === projectId);
  const choices = useMemo(() => panelChoices(state, project, userId), [state, project, userId]);
  const items = useMemo(() => [...choices.values()], [choices]);
  const request = useRef(null), pending = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  async function compose(draft) {
    if (projectId && !project) throw Error(ui('论文项目已变更，请重新打开拼版。'));
    request.current?.abort();
    const { signal } = request.current = new AbortController();
    const payload = await compositionPayload(draft, choices, { base, userId });
    const result = await requestFigure('composeFigurePanels', base, payload, { signal, accountId: userId });
    if (!result.svg) throw Error(ui('拼版未返回 SVG。'));
    return result;
  }
  async function save(result) {
    if (pending.current?.result !== result) {
      const { widthMm, layout, panels } = result.composition || {};
      const notes = [...new Set([...(result.warnings || []), ...(result.degradations || [])])];
      pending.current = { result, identity: {
        ...svgIdentity(), taskId: crypto.randomUUID(), projectId, origin: '论文拼版',
        newTaskTitle: project ? ui('论文拼版 · ') + project.title : ui('论文拼版'),
        metadata: { vectorEngineUsed: 'composition' },
        ...(widthMm && { figureSettings: { figureStyle: { widthMm, palette: project?.paletteId } } }),
        description: [[ui('论文拼版'), layout, widthMm && widthMm + ' mm'].filter(Boolean).join(' · '),
          ...(panels || []).filter(p => p.effectiveDpi != null).map(p => p.label + ' · ' + p.effectiveDpi + ' DPI'),
          ...notes].join('\n').slice(0, 4000),
      } };
    }
    await saveSvg(result.svg, pending.current.identity);
    onClose();
  }
  return <MultiPanelComposerDialog initialId={initialId} project={project} items={items} onCompose={compose} onSaveToWorkspace={save} onClose={onClose} />;
}
