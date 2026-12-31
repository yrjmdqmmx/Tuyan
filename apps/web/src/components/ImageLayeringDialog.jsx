import { sci, reportText } from '../i18n/scientificTools.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ImagePlus, Layers, LoaderCircle, Spline, Type } from 'lucide-react';
import { decomposeImageLayersRequest } from '@paperbanana/api/figure-layering';
import MenuSelect from './MenuSelect.jsx';
import ControlField from './ControlField.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { RouteLoading } from './ErrorBoundary.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { canvasBackup, latestCanvasDraft } from '../lib/standaloneSvgDraft.js';
import { parseSvg } from '../lib/svgDocument.js';
import { workspaceVersionBlob } from '../workspace/workspaceResultAsset.js';
import FigureConflictAlert from './FigureConflictAlert.jsx';
import { FAL_GUIDANCE, falAccess, falCredentialMissing, figureConflictMessage, figureMainAccess, layeredCanvas, rasterCanvas, rasterLayerPng, replaceRasterLayer, versionReference } from '../workspace/workspaceFigureTools.js';
import './figureDialogs.css';

const WorkspaceSvgEditor = lazyWithRetry(() => import('../workspace/WorkspaceSvgEditor.jsx'));
export const LAYERING_MODES = Object.freeze([
  { id: 'canvas', label: sci("直接进画布"), note: sci("作为背景图层打开，叠加标注"), icon: ImagePlus },
  { id: 'text-extract', label: sci("抽离可编辑文字"), note: sci("识别文字为文本层，底图自动修补"), icon: Type },
  { id: 'diagram-vectorize', label: sci("流程图转矢量"), note: sci("重建节点、连线与标签"), icon: Spline },
  { id: 'ai-rgba-layers', label: sci("AI 透明分层"), note: sci("拆成多个透明位图层"), icon: Layers },
]);
const COSTS = { 'text-extract': sci("将调用「模型配置」中的主模型（需识图），按你的供应商计费。"), 'diagram-vectorize': sci("将调用「模型配置」中的主模型（需识图），按你的供应商计费。"), 'ai-rgba-layers': sci("将使用你的 fal 密钥调用分层模型，按 fal 计费。") };

/**
 * PNG layering (Phase 2 decomposeImageLayers). `version` opens a result in a
 * new canvas; `svg` + `layerId` splits one bitmap layer inside an open canvas
 * and hands the merged canvas back through `onApply`.
 */
export default function ImageLayeringDialog({ version, run, taskId, onSave, dataProtected=false, svg, layerId, models, settings, base, userId, onApply, onBeforeRequest, onOpenModels, onClose, request = decomposeImageLayersRequest, rasterOptions }) {
  const inCanvas = !!layerId;
  const modes = LAYERING_MODES.filter(mode => !inCanvas || mode.id !== 'canvas');
  const [mode, setMode] = useState(modes[0].id), [layers, setLayers] = useState('4');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [conflict, setConflict] = useState(''), [falMissing, setFalMissing] = useState(false), [canvas, setCanvas] = useState(null);
  const controller=useRef(null),edited=useRef(false),baseline=useRef(null),backup=useRef(null),saving=useRef(false);
  const [recovery,setRecovery]=useState(null),[warning,setWarning]=useState('');
  const scope={base,userId,taskId:taskId||version?.id,candidateId:'layering:'+version?.id};
  useEffect(()=>{
    if(inCanvas||!version?.id)return;
    let active=true;
    latestCanvasDraft(scope).then(draft=>{if(active&&!edited.current&&draft)setRecovery(draft);}).catch(()=>{});
    return ()=>{active=false;};
  },[base,userId,taskId,version?.id,inCanvas]);
  useEffect(()=>{
    const warn=e=>{if(edited.current){e.preventDefault();e.returnValue='';}};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[]);
  async function openResult({svg,layeredDocument,notes=[],title,origin},previous){
    edited.current=true;
    const file=backup.current=canvasBackup(scope,setWarning,previous);
    const meta={notes,title,origin};
    if(!svg){
      const raw={...meta,layeredDocument};
      if(!previous)file.write(raw);
      setRecovery(previous||raw);
      svg=await layeredCanvas(layeredDocument,rasterOptions);
    }
    const normalized=parseSvg(svg).svg;
    if(!previous?.svg)file.write({...meta,svg:normalized});
    setCanvas({...meta,svg:normalized});
  }
  async function applySplit({layeredDocument,notes},signal){
    const next=await replaceRasterLayer(svg,layerId,layeredDocument,rasterOptions);
    // A response can arrive after a navigation, a lock or a read-only change.
    // Re-use the paid result on an explicit retry, never submit it twice.
    if(signal.aborted)return;
    onApply(next,notes);
    edited.current=false;
    onClose();
  }
  async function restore(){
    if(busy)return;
    const abort=controller.current=new AbortController();
    setBusy(true);setError('');
    try{
      if(inCanvas){onBeforeRequest?.();await applySplit(recovery,abort.signal);}
      else await openResult(recovery,recovery.key?recovery:null);
    }
    catch(e){if(!abort.signal.aborted)setError(e.message);}
    finally{if(controller.current===abort){controller.current=null;setBusy(false);}}
  }
  useEffect(() => () => controller.current?.abort(), []);
  const context = { models, settings, base, userId };
  async function start() {
    if (busy) return;
    setError(''); setConflict(''); setFalMissing(false);
    const abort = controller.current = new AbortController();
    setBusy(true);
    try {
      if (mode === 'canvas') { const blob = await workspaceVersionBlob(version, base, userId); if (!abort.signal.aborted) setCanvas({ svg: await rasterCanvas(blob, sci("原图"), rasterOptions), notes: [], title: sci("原图画布") }); return; }
      const rgba = mode === 'ai-rgba-layers', access = rgba ? falAccess(context) : figureMainAccess(context);
      if (!access) { setFalMissing(true); return; }
      const source = inCanvas ? { pngBase64: await rasterLayerPng(svg, layerId) } : await versionReference(version, { run, base, userId });
      if (source.svg !== undefined) throw Error(sci("拆层只适用于 PNG 结果。"));
      if (abort.signal.aborted) return;
      onBeforeRequest?.();
      const response = await request(base, { ...source, ...access, mode, ...(rgba ? { num_layers: Number(layers) } : {}) }, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      const notes = [...(response.degradations || []), ...(response.warnings || [])];
      if(inCanvas){
        const raw={layeredDocument:response.layeredDocument,notes};
        edited.current=true;setRecovery(raw);
        await applySplit(raw,abort.signal);
        return;
      }
      await openResult({layeredDocument:response.layeredDocument,notes,title:LAYERING_MODES.find(item=>item.id===mode).label,origin:sci("位图拆层")});
    } catch (e) {
      if (abort.signal.aborted) return;
      if (falCredentialMissing(e)) setFalMissing(true);
      // Library or route changed: report it and wait for the user to resubmit.
      else if (e.status === 409) setConflict(figureConflictMessage(e));
      else setError(e.status === 401 || e.status === 403 ? sci("请先登录后再使用图层工具。") : e.status === 429 ? sci("拆层服务繁忙，请稍后再试。") : e.message || sci("拆层失败，原图保持不变。"));
    } finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  }
  function close(){
    if(saving.current)return;
    if(edited.current&&!window.confirm(sci("当前画布尚未保存到任务。关闭可能丢失拆层结果或修改，重新拆层可能再次计费。确定关闭？")))return;
    controller.current?.abort();onClose();
  }
  if (canvas) {
    const origin=canvas.origin||sci("位图画布");
    const draft=svg=>{
      baseline.current??=svg;
      if(svg===baseline.current&&!edited.current)return;
      edited.current=true;
      backup.current??=canvasBackup(scope,setWarning);
      backup.current.write({svg,title:canvas.title,notes:canvas.notes,origin});
    };
    const save=async(svg,identity)=>{
      saving.current=true;
      try{
        await onSave(svg,{...identity,parentId:null,derivedFromVersionId:version.id,origin});
        await backup.current?.retire(svg);
        edited.current=false;onClose();
      }finally{saving.current=false;}
    };
    return <WorkspaceDialog fullscreen title={sci("图层画布")} className="tw-layer-canvas-dialog" onClose={close}>
      {warning&&<p role="alert" className="tw-figure-error">{reportText(warning,'Check the selection and canvas before continuing.')}</p>}
      {canvas.notes.length > 0 && <ul className="tw-figure-notes" aria-label={sci("拆层说明")}>{canvas.notes.map(note => <li key={note}>{reportText(note)}</li>)}</ul>}
      <Suspense fallback={<RouteLoading label={sci("正在打开画布…")} />}><WorkspaceSvgEditor standalone initialSvg={canvas.svg} title={canvas.title} dataProtected={dataProtected} onDraftChange={draft} onSave={onSave?save:undefined} saveLabel={sci("保存为当前任务的矢量版本")} figureTools={{ models, settings, base, userId, onOpenModels }} /></Suspense>
    </WorkspaceDialog>;
  }
  const selected = LAYERING_MODES.find(item => item.id === mode);
  const retrySplit=inCanvas&&!!recovery;
  return <WorkspaceDialog title={inCanvas ? sci("拆分位图层") : sci("图层编辑")} className="tw-figure-dialog" onClose={close}>
    {recovery&&<div className="tw-figure-actions">
      <button type="button" disabled={busy} onClick={restore}>{retrySplit?sci("应用已有拆层结果"):sci("恢复本机图层草稿")}</button>
      {recovery.layeredDocument&&<button type="button" onClick={()=>{
        const url=URL.createObjectURL(new Blob([JSON.stringify(recovery.layeredDocument)],{type:'application/json'}));
        const link=document.createElement('a');link.href=url;link.download='Tuyan-layers.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }}>{sci("下载原始拆层结果")}</button>}
    </div>}
    {warning&&<p role="alert" className="tw-figure-error">{reportText(warning,'Check the selection and canvas before continuing.')}</p>}
    {!retrySplit&&<><div className="tw-layer-modes" role="group" aria-label={sci("图层处理方式")}>
      {modes.map(({ id, label, note, icon: Icon }) => <button type="button" key={id} aria-pressed={mode === id} disabled={busy} onClick={() => { setMode(id); setError(''); setConflict(''); setFalMissing(false); }}><Icon size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{note}</small></span></button>)}
    </div>
    {mode === 'ai-rgba-layers' && <div className="tw-figure-options"><ControlField className="tw-setting-row" label={<>{sci("图层数")}</>}><MenuSelect value={layers} disabled={busy} onChange={e => setLayers(e.target.value)}>{[2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={String(n)}>{n}</option>)}</MenuSelect></ControlField></div>}
    {COSTS[mode] && <p className="tw-figure-cost">{COSTS[mode]}</p>}</>}
    {falMissing && <div className="tw-figure-error" role="alert"><p>{sci(FAL_GUIDANCE)}</p>{onOpenModels && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>{sci("前往模型配置")}</button>}</div>}
    {conflict && <FigureConflictAlert message={conflict} models={models} onOpenModels={onOpenModels} onClose={onClose} />}
    {error && <div className="tw-figure-error" role="alert"><p>{reportText(error,'Could not complete this action. Check your settings and try again.')}</p>{onOpenModels && /模型配置|主模型|连接/.test(error) && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>{sci("前往模型配置")}</button>}</div>}
    {busy && <p className="tw-muted" role="status">{mode === 'canvas' ? sci("正在打开画布…") : sci("正在拆层，通常需要数十秒…")}</p>}
    {!retrySplit&&<div className="tw-figure-actions">
      <button type="button" className="tw-figure-primary" disabled={busy} onClick={start}>{busy ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <selected.icon size={16} aria-hidden="true" />}{mode === 'canvas' ? sci("打开画布") : inCanvas ? sci("拆分并替换图层") : sci("开始拆层")}</button>
    </div>}
  </WorkspaceDialog>;
}
