import { Suspense, useEffect, useRef, useState } from 'react';
import { ImagePlus, Layers, LoaderCircle, Spline, Type } from 'lucide-react';
import { decomposeImageLayersRequest } from '@paperbanana/api/figure-layering';
import MenuSelect from './MenuSelect.jsx';
import ControlField from './ControlField.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { RouteLoading } from './ErrorBoundary.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { workspaceVersionBlob } from '../workspace/workspaceResultAsset.js';
import FigureConflictAlert from './FigureConflictAlert.jsx';
import { FAL_GUIDANCE, falAccess, falCredentialMissing, figureConflictMessage, figureMainAccess, layeredCanvas, rasterCanvas, rasterLayerPng, replaceRasterLayer, versionReference } from '../workspace/workspaceFigureTools.js';
import './figureDialogs.css';

const WorkspaceSvgEditor = lazyWithRetry(() => import('../workspace/WorkspaceSvgEditor.jsx'));
export const LAYERING_MODES = Object.freeze([
  { id: 'canvas', label: '直接进画布', note: '作为背景图层打开，叠加标注', icon: ImagePlus },
  { id: 'text-extract', label: '抽离可编辑文字', note: '识别文字为文本层，底图自动修补', icon: Type },
  { id: 'diagram-vectorize', label: '流程图转矢量', note: '重建节点、连线与标签', icon: Spline },
  { id: 'ai-rgba-layers', label: 'AI 透明分层', note: '拆成多个透明位图层', icon: Layers },
]);
const COSTS = { 'text-extract': '将调用「模型配置」中的主模型（需识图），按你的供应商计费。', 'diagram-vectorize': '将调用「模型配置」中的主模型（需识图），按你的供应商计费。', 'ai-rgba-layers': '将使用你的 fal 密钥调用分层模型，按 fal 计费。' };

/**
 * PNG layering (Phase 2 decomposeImageLayers). `version` opens a result in a
 * new canvas; `svg` + `layerId` splits one bitmap layer inside an open canvas
 * and hands the merged canvas back through `onApply`.
 */
export default function ImageLayeringDialog({ version, run, svg, layerId, models, settings, base, userId, onApply, onOpenModels, onClose, request = decomposeImageLayersRequest, rasterOptions }) {
  const inCanvas = !!layerId;
  const modes = LAYERING_MODES.filter(mode => !inCanvas || mode.id !== 'canvas');
  const [mode, setMode] = useState(modes[0].id), [layers, setLayers] = useState('4');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [conflict, setConflict] = useState(''), [falMissing, setFalMissing] = useState(false), [canvas, setCanvas] = useState(null);
  const controller = useRef(null), edited = useRef(false), baseline = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  const context = { models, settings, base, userId };
  async function start() {
    if (busy) return;
    setError(''); setConflict(''); setFalMissing(false);
    const abort = controller.current = new AbortController();
    setBusy(true);
    try {
      if (mode === 'canvas') { const blob = await workspaceVersionBlob(version, base, userId); if (!abort.signal.aborted) setCanvas({ svg: await rasterCanvas(blob, '原图', rasterOptions), notes: [], title: '原图画布' }); return; }
      const rgba = mode === 'ai-rgba-layers', access = rgba ? falAccess(context) : figureMainAccess(context);
      if (!access) { setFalMissing(true); return; }
      const source = inCanvas ? { pngBase64: await rasterLayerPng(svg, layerId) } : await versionReference(version, { run, base, userId });
      if (source.svg !== undefined) throw Error('拆层只适用于 PNG 结果。');
      const response = await request(base, { ...source, ...access, mode, ...(rgba ? { num_layers: Number(layers) } : {}) }, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      const notes = [...(response.degradations || []), ...(response.warnings || [])];
      if (inCanvas) { onApply(await replaceRasterLayer(svg, layerId, response.layeredDocument, rasterOptions), notes); onClose(); return; }
      setCanvas({ svg: await layeredCanvas(response.layeredDocument, rasterOptions), notes, title: LAYERING_MODES.find(item => item.id === mode).label });
    } catch (e) {
      if (abort.signal.aborted) return;
      if (falCredentialMissing(e)) setFalMissing(true);
      // Library or route changed: report it and wait for the user to resubmit.
      else if (e.status === 409) setConflict(figureConflictMessage(e));
      else setError(e.status === 401 || e.status === 403 ? '请先登录后再使用图层工具。' : e.status === 429 ? '拆层服务繁忙，请稍后再试。' : e.message || '拆层失败，原图保持不变。');
    } finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  }
  if (canvas) {
    const close = () => { if (!edited.current || window.confirm('关闭后画布修改不会保留，确定关闭？可先导出当前稿。')) onClose(); };
    const draft = next => { baseline.current ??= next; if (next !== baseline.current) edited.current = true; };
    return <WorkspaceDialog fullscreen title="图层画布" className="tw-layer-canvas-dialog" onClose={close}>
      {canvas.notes.length > 0 && <ul className="tw-figure-notes" aria-label="拆层说明">{canvas.notes.map(note => <li key={note}>{note}</li>)}</ul>}
      <Suspense fallback={<RouteLoading label="正在打开画布…" />}><WorkspaceSvgEditor standalone initialSvg={canvas.svg} title={canvas.title} dataProtected={false} onDraftChange={draft} figureTools={{ models, settings, base, userId, onOpenModels }} /></Suspense>
    </WorkspaceDialog>;
  }
  const selected = LAYERING_MODES.find(item => item.id === mode);
  return <WorkspaceDialog title={inCanvas ? '拆分位图层' : '图层编辑'} className="tw-figure-dialog" onClose={() => { controller.current?.abort(); onClose(); }}>
    <div className="tw-layer-modes" role="group" aria-label="图层处理方式">
      {modes.map(({ id, label, note, icon: Icon }) => <button type="button" key={id} aria-pressed={mode === id} disabled={busy} onClick={() => { setMode(id); setError(''); setConflict(''); setFalMissing(false); }}><Icon size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{note}</small></span></button>)}
    </div>
    {mode === 'ai-rgba-layers' && <div className="tw-figure-options"><ControlField className="tw-setting-row" label={<>图层数</>}><MenuSelect value={layers} disabled={busy} onChange={e => setLayers(e.target.value)}>{[2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={String(n)}>{n}</option>)}</MenuSelect></ControlField></div>}
    {COSTS[mode] && <p className="tw-figure-cost">{COSTS[mode]}</p>}
    {falMissing && <div className="tw-figure-error" role="alert"><p>{FAL_GUIDANCE}</p>{onOpenModels && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>前往模型配置</button>}</div>}
    {conflict && <FigureConflictAlert message={conflict} models={models} onOpenModels={onOpenModels} onClose={onClose} />}
    {error && <div className="tw-figure-error" role="alert"><p>{error}</p>{onOpenModels && /模型配置|主模型|连接/.test(error) && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>前往模型配置</button>}</div>}
    {busy && <p className="tw-muted" role="status">{mode === 'canvas' ? '正在打开画布…' : '正在拆层，通常需要数十秒…'}</p>}
    <div className="tw-figure-actions">
      <button type="button" className="tw-figure-primary" disabled={busy} onClick={start}>{busy ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <selected.icon size={16} aria-hidden="true" />}{mode === 'canvas' ? '打开画布' : inCanvas ? '拆分并替换图层' : '开始拆层'}</button>
    </div>
  </WorkspaceDialog>;
}
