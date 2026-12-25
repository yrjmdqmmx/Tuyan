import { ui } from '../lib/siteText.js';
import { useEffect, useRef, useState } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { browserFile } from '../lib/browserMaterials.js';
import { parseMaterial } from '../lib/materials.js';
import MenuSelect from '../components/MenuSelect.jsx';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import { ORIGINAL_SCOPE } from './workspaceSync.js';
import { currentBranch, currentDraft, currentTask, figureDefaults } from './workspaceState.js';
import { requestFigure, svgIdentity } from './figureP2Request.js';
import { PUBLICATION_PALETTES } from './publicationPalettes.js';
import { parseFigureOutput } from '../lib/svgDocument.js';

const loadMapper = () => import('../components/TabularColumnMapper.jsx');
const TabularColumnMapper = lazyWithRetry(loadMapper);
const charts = { bar: ui('柱状图'), line: ui('折线图'), scatter: ui('散点图'), boxplot: ui('箱线图'), violin: ui('小提琴图'), heatmap: ui('热图') };

export async function mappedPayload(material, mapping, sheet) {
  const materialFileId = material.materialFileId || (material.status === 'uploaded' && material.id);
  if (materialFileId) return { materialFileId, ...(sheet && { sheet }), mapping };
  const { parseTabularData } = await loadMapper();
  return { table: parseTabularData(material.table ?? material, material.format, sheet), mapping };
}

function plotSettings(draft, mapping) {
  const { figureTypeId, palette, widthMm } = mapping;
  return { vectorEngine: 'plot', figureTypeId, figureStyle: { ...draft.settings[draft.mode].figureStyle, palette, widthMm } };
}
function plotIntent(file, sheet, mapping) {
  const { figureTypeId, xColumn, yColumn, groupColumn, errorBars, palette, widthMm } = mapping;
  return [file.filename, sheet && ui('工作表 ') + sheet, charts[figureTypeId], ui('横轴 ') + xColumn, ui('纵轴 ') + yColumn,
    groupColumn && ui('分组 ') + groupColumn, errorBars && errorBars !== 'none' && ui('误差棒 ') + errorBars.toUpperCase(),
    (PUBLICATION_PALETTES.find(([id]) => id === palette)?.[1] || palette) + ui(' 色板'), widthMm + ' mm'].filter(Boolean).join(' · ');
}
export function mappedDraft(draft, file, sheet, mapping) {
  const text = [draft.text, plotIntent(file, sheet, mapping)].filter(Boolean).join('\n');
  if (text.length > 100000) throw Error(ui('绘图要求已满，请精简原文后再添加列映射。'));
  return { text, settings: { ...draft.settings, [draft.mode]: { ...draft.settings[draft.mode], ...plotSettings(draft, mapping) } } };
}

function plotEvidence(result, intent) {
  const { inputRows, usedRows, droppedRows, codeHash, svgHash, pngHash } = result.summary || {};
  const counts = Number.isInteger(usedRows) ? ui('使用 ') + usedRows + ' / ' + inputRows + ui(' 行，排除 ') + droppedRows + ui(' 行') : '';
  const review = [ui('表格绘图'), counts, ...(result.warnings || [])].filter(Boolean).join(' · ').slice(0, 1000);
  const hashes = [codeHash && 'Python SHA-256 ' + codeHash, svgHash && 'SVG SHA-256 ' + svgHash, pngHash && 'PNG SHA-256 ' + pngHash];
  return { review, description: [intent, review, ...hashes].filter(Boolean).join('\n') };
}

async function readTable(file) {
  if (file.text || file.table) return file;
  const original = await browserFile(ORIGINAL_SCOPE, file);
  const material = await parseMaterial(original, { tableOnly: true });
  return { ...file, text: material.text };
}

function TableForm({ file, state, dispatch, saveSvg, base, userId, onClose, busy, setBusy }) {
  const [data, setData] = useState(null);
  const request = useRef(null), pending = useRef(null);
  const task = currentTask(state), draft = currentDraft(state), versionId = currentBranch(state).versionId;
  const defaults = figureDefaults(state, task, draft.settings[draft.mode]);
  useEffect(() => {
    let active = true;
    readTable(file).then(material => { if (active) setData({ material }); },
      error => { if (active) setData({ error: error.message }); });
    return () => { active = false; request.current?.abort(); };
  }, [file.id, file.sha256]);
  if (!data) return <p role="status">{ui('正在读取表格…')}</p>;
  if (data.error) return <p role="alert">{data.error}</p>;
  async function render(mapping, sheet) {
    if (task.activeRunId) throw Error(ui('任务执行中，请稍后再绘图。'));
    setBusy(true);
    const { signal } = request.current = new AbortController();
    try {
      const key = JSON.stringify([sheet, mapping]);
      if (pending.current?.key !== key) {
        const payload = await mappedPayload(data.material, mapping, sheet);
        const result = await requestFigure('renderMappedPlot', base, payload, { signal, accountId: userId });
        if (result.sourceCode?.language !== 'python' || !result.sourceCode.content) throw Error(ui('未收到可溯源的绘图源码。'));
        parseFigureOutput(result.svg);
        pending.current = { key, svg: result.svg, identity: {
          ...svgIdentity(), taskId: task.id, origin: '表格绘图', derivedFromVersionId: versionId || undefined,
          metadata: { vectorEngineUsed: 'plot', sourceCode: result.sourceCode },
          figureSettings: plotSettings(draft, mapping), ...plotEvidence(result, plotIntent(file, sheet, mapping)),
        } };
      }
      signal.throwIfAborted();
      await saveSvg(pending.current.svg, pending.current.identity);
      onClose();
    } finally { if (!signal.aborted) setBusy(false); }
  }
  function switchToAi(mapping, sheet) {
    dispatch({ type: 'EDIT_DRAFT', taskId: task.id, path: task.path, draftTargetId: versionId,
      patch: mappedDraft(draft, file, sheet, mapping) });
    onClose();
  }
  return <TabularColumnMapper material={data.material} table={data.material.table} busy={busy}
    defaultWidthMm={defaults.widthMm ?? defaults.journalSelection?.widthMm} defaultPalette={defaults.paletteId}
    onRenderDeterministic={render} onSwitchToAi={switchToAi} />;
}

export default function WorkspaceTablePlot({ state, onClose, ...props }) {
  const files = currentDraft(state).attachments.filter(f => /^(csv|tsv|xlsx)$/i.test(f.format));
  const [id, setId] = useState(files[0]?.id), [busy, setBusy] = useState(false);
  const file = files.find(f => f.id === id);
  return <WorkspaceDialog title={ui("表格快速绘图")} wide className="tw-figure-dialog" onClose={onClose}>
    {files.length > 1 ? <MenuSelect aria-label={ui("表格附件")} value={id} disabled={busy} onChange={e => setId(e.target.value)}>
      {files.map(f => <option key={f.id} value={f.id}>{f.filename}</option>)}
    </MenuSelect> : <strong>{file?.filename}</strong>}
    {file ? <TableForm key={file.id + ':' + file.sha256} file={file} state={state} onClose={onClose} busy={busy} setBusy={setBusy} {...props} />
      : <p role="alert">{ui('附件已变化，请重新选择表格。')}</p>}
  </WorkspaceDialog>;
}
