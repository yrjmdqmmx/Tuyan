import { EntitlementProvider, TierBadge, useEntitlements } from '../plus/EntitlementContext.jsx';
import { isPublicationPaletteUnlocked } from '@paperbanana/api/entitlements';
import { ui } from '../lib/siteText.js';
import { createPortal } from 'react-dom';
import { ResultTools } from './ResultTools.jsx';
import {Suspense,useContext,useEffect,useRef,useState} from 'react';
import {ArrowLeft,Captions,Check,ClipboardCheck,Download,FileOutput,LoaderCircle,LockKeyhole} from 'lucide-react';
import {useSvgTransaction} from '../lib/svgTransaction.js';
import SvgEditorCanvas from '../components/SvgEditorCanvas.jsx';
import InfoTip from '../components/InfoTip.jsx';
import {parseSvg,svgHistory,historyChange,historyStep,MAX_SVG_BYTES,SVG_SIZE_NOTICE,editorLimitNotice} from '../lib/svgDocument.js';
import {readSvgDraft,listSvgDrafts,svgDraftKey,downloadSvg} from '../lib/svgDrafts.js';
import {workspaceVersionDataUrl,localAssetRef} from './workspaceResultAsset.js';
import {readWorkspaceAsset} from './workspaceAssets.js';
import {svgIdentity} from './figureP2Request.js';
import {SvgTaskAutosave} from './svgTaskAutosave.js';
import {svgToLayeredDocument,layeredDocumentToSvg} from '../lib/layeredDocument.js';
import {validWidth} from '../lib/publicationWidths.js';
import {lazyWithRetry} from '../lib/chunkRecovery.js';
import '../components/svgWorkspace.css';
import './workspaceSvg.css';

function blankSvg(ratio){
  const match=/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(ratio||'');
  const aspect=match && Number(match[1])>0 && Number(match[2])>0 ? Number(match[1])/Number(match[2]) : 4/3;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 ${Math.round(1200/aspect)}"></svg>`;
}
const canResume=(draft,id,versionIds)=>draft?.autoSave && (draft.resumeVersionId===id || (!versionIds.includes(draft.resumeVersionId)&&draft.baseVersionId===id));
async function recoveryDraft({key,base,userId,taskId,versionIds,history}) {
  const direct=await readSvgDraft(key),id=JSON.parse(key)[3];
  if(canResume(direct,id,versionIds))return direct;
  let fallback=direct;
  const rows=await listSvgDrafts(base,userId,{taskId});
  for(const row of rows) {
    if(JSON.parse(row.key)[2]!==taskId || (!versionIds.includes(row.candidateId)&&row.candidateId!=='blank'))continue;
    const draft=await readSvgDraft(row.key);
    if(canResume(draft,id,versionIds))return draft;
    fallback ||= draft;
  }
  if(!fallback&&history?.jobId&&Number.isInteger(history.index)) {
    // Legacy editor keys used the confirmed server job and candidate index.
    // Offer that exact backup inside its original task; leave its bytes intact.
    const legacy=await readSvgDraft(svgDraftKey(base,userId,history.jobId,history.index));
    if(legacy)fallback={...legacy,legacyJobBackup:true};
  }
  return fallback;
}
/** Phase 3B / 4 hand-off: the canvas as a layered document; renders only when its callback is provided. */
function LayeredAction({svg,action,icon:Icon,label,onError,formats}){
  const [busy,setBusy]=useState(false);
  if(!action)return null;
  async function run(){setBusy(true);try{await action(await svgToLayeredDocument(svg),svg);}catch(e){onError(e.message);}finally{setBusy(false);}}
  return <button type="button" disabled={!svg||busy} aria-label={label} title={label} onClick={run}>{busy?<LoaderCircle size={15} className="tw-spin"/>:<Icon size={15}/>}<span>{label}{formats}</span></button>;
}
function FigureActions({svg,slots,onError,inline=false}){
  return <>
    <LayeredAction svg={svg} action={slots.onPreflight} icon={ClipboardCheck} label={ui("投稿预检")} onError={onError}/>
    {!inline && <LayeredAction svg={svg} action={slots.onExportPublication} icon={FileOutput} label={ui("出版级导出")} onError={onError}/>}
    <button type="button" aria-label={ui("图注与核对")} title={ui("图注与核对")} disabled={!svg} aria-haspopup="dialog" onClick={()=>slots.onCaption(svg)}><Captions size={15}/><span>{ui('图注与核对')} {!slots.captionAllowed && <TierBadge tier="pro"/>}</span></button>
  </>;
}
const CaptionConsistencyDialog=lazyWithRetry(()=>import('../components/CaptionConsistencyDialog.jsx'));
const PublicationExportDialog=lazyWithRetry(()=>import('../components/PublicationExportDialog.jsx'));
const FigurePreflightDialog=lazyWithRetry(()=>import('../components/FigurePreflightDialog.jsx'));
const ImageLayeringDialog=lazyWithRetry(()=>import('../components/ImageLayeringDialog.jsx'));
const SvgAiPatchDialog=lazyWithRetry(()=>import('../components/SvgAiPatchDialog.jsx'));
/**
 * Default figure-tool slots from `figureTools` ({models, settings, base, userId,
 * onOpenModels, defaults}). Explicit slot props win. Results go through the
 * editor's own `apply`, so they join undo history and autosave; a result
 * computed for an older canvas is dropped instead of overwriting newer edits.
 * A preflight fix is applied only from its confirmation, as one undo step.
 */
function useFigureTools(figureTools,{transaction,readOnly,dataProtected,geometryAllowed,overrides,captionContext}){
  const {tier,entitlements,onUpgrade}=useEntitlements();
  const patchRetry=useRef(null);
  const [dialog,setDialog]=useState(null),[notice,setNotice]=useState('');
  const [palette,setPalette]=useState(null),[vision,setVision]=useState(null);
  const {revision}=transaction;
  // A check or export is scoped to the exact working copy it was opened for.
  const stale = dialog && ['preflight','export'].includes(dialog.kind) && dialog.svg !== revision.svg;
  useEffect(() => { if (stale) setDialog(null); }, [stale]);
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),8000);return()=>clearTimeout(timer);},[notice]);
  const tools=figureTools||{},ai=!!tools.models&&!readOnly,close=()=>setDialog(null);
  // After a preflight fix the dialog has no token; it may write only while the
  // canvas still holds the fixed copy it is re-checking.
  const scope={base:dialog?.base||(dialog?.svg===revision.svg?revision:{svg:dialog?.svg}),ids:dialog?.ids||[]};
  const commit=(next,message)=>{const svg=transaction.commit(next,{...scope,external:true,geometry:dialog.kind==='layer'});setNotice(message);return svg;};
  const slots={
    captionAllowed:entitlements.bilingualCaptionCheck,
    onCaption:svg=>entitlements.bilingualCaptionCheck ? setDialog({kind:'caption',svg,captionContext}) : onUpgrade('pro','bilingual_caption_check'),
    onExportPublication:overrides.onExportPublication||(figureTools?(layeredDocument,svg)=>setDialog({kind:'export',layeredDocument,svg}):undefined),
    onPreflight:overrides.onPreflight||(figureTools?(layeredDocument,svg)=>{setNotice('');setDialog({kind:'preflight',layeredDocument,svg,base:revision});}:undefined),
    onAiPatchSelection:overrides.onAiPatchSelection||((ai||tools.plusEnabled&&!readOnly)?(ids,canvas)=>{setNotice('');setDialog({kind:'patch',ids,canvas,svg:revision.svg,base:revision});}:undefined),
    onDecomposeRasterLayer:overrides.onDecomposeRasterLayer||(ai?layerId=>{setNotice('');setDialog({kind:'layer',layerId,ids:[layerId],svg:revision.svg,base:revision});}:undefined),
  };
  const context={onBeforeRequest:()=>transaction.check({...scope,geometry:dialog.kind==='layer'}),models:tools.models,settings:tools.settings,base:tools.base,userId:tools.userId,onOpenModels:tools.onOpenModels,onClose:close};
  // Canvas widths set in mm override the run's layout default for the current
  // working copy only. A viewBox in pixels is not a physical measurement.
  const doc = dialog?.layeredDocument;
  const defaults = doc?.unit === 'mm' && validWidth(doc.width) ? { ...tools.defaults, widthMm: doc.width } : tools.defaults;
  const node=<>
    {notice&&<p className="tw-editor-notice" role="status">{notice}</p>}
    {dialog&&!stale&&<Suspense fallback={null}>
      {dialog.kind==='caption'&&entitlements.bilingualCaptionCheck&&<CaptionConsistencyDialog {...dialog.captionContext} svg={dialog.svg} journalId={defaults?.journalSelection?.journalId}
        widthMm={defaults?.widthMm} onClose={close}/>}
      {dialog.kind==='export'&&<PublicationExportDialog target={{layeredDocument:dialog.layeredDocument,svg:dialog.svg}} subject={ui("当前画布")} base={tools.base} userId={tools.userId} defaults={defaults}
        initialFormat={dialog.preset?.format} initialWidthMm={dialog.preset?.widthMm} initialDpi={dialog.preset?.dpi}
        journalSelection={dialog.preset?.journalSelection} preserveNativePixels={dialog.preset?.preserveNativePixels} checkMode={dialog.preset?.checkMode} onClose={close}
        onBack={dialog.preset ? patch=>setDialog({...dialog,kind:'preflight',preset:{...dialog.preset,...patch}}) : undefined}/>}
      {dialog.kind==='preflight'&&<FigurePreflightDialog target={{layeredDocument:dialog.layeredDocument}} subject={ui("当前画布")} defaults={defaults} base={tools.base} userId={tools.userId} onClose={close}
        preset={dialog.preset} onVision={mode=>setVision({mode})} onPalette={readOnly?undefined:id=>isPublicationPaletteUnlocked(tier,id)?setPalette({id}):onUpgrade('plus','publication_palette')}
        onApply={readOnly?undefined:doc=>{
          // The re-check continues on the fixed copy, bound to the canvas it produced.
          const svg=commit(parseSvg(layeredDocumentToSvg(doc)).svg,ui('已应用投稿预检修复，可撤销'));
          setDialog({...dialog,svg,layeredDocument:doc,base:undefined});
        }}
        onExport={(format,widthMm,scope)=>setDialog({...dialog,kind:'export',preset:{...scope,format,widthMm}})}/>}
      {dialog.kind==='patch'&&<SvgAiPatchDialog {...context} svg={dialog.svg} targetIds={dialog.ids}
        revision={revision} baseRevision={dialog.base} canvas={dialog.canvas} readOnly={readOnly} defaultPalette={tools.defaults?.paletteId}
        dataProtected={dataProtected} geometryAllowed={geometryAllowed} confirmGeometryOnApply
        retryRef={patchRetry} plusEnabled={tools.plusEnabled} plusSummary={tools.plusSummary} plusSimulation={tools.plusSimulation}
        onPlusMembership={tools.onPlusMembership} onPlusRefresh={tools.onPlusRefresh} onApply={(next,summary)=>commit(next,summary)}/>}
      {dialog.kind==='layer'&&<ImageLayeringDialog {...context} svg={dialog.svg} layerId={dialog.layerId} onApply={(next,notes)=>commit(next,[ui('已拆分为可编辑图层，可撤销'),...notes].join('；'))}/>}
    </Suspense>}
  </>;
  return {slots,node,palette,vision};
}
function initialHistory(svg){try{return {history:svgHistory(parseSvg(svg).svg),error:''};}catch(e){return {history:svgHistory(''),error:e.message};}}
/** In-memory editor for an SVG that does not belong to a task (e.g. a Semiotic chart). */
function StandaloneSvgEditor({initialSvg,title=ui('矢量画布'),onClose,closeLabel=ui('返回结果'),onDraftChange,onSave,saveLabel,dataProtected=true,readOnly:locked=false,onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer,figureTools}){
  const [start]=useState(()=>initialHistory(initialSvg));
  const [saving,setSaving]=useState(false),[saved,setSaved]=useState('');
  const pending=useRef(null),busy=useRef(false),readOnly=locked||saving;
  async function save(){
    const svg=history.present;
    if(!onSave||!svg||readOnly||busy.current||svg===saved)return;
    busy.current=true;setSaving(true);setError('');
    if(pending.current?.svg!==svg)pending.current={svg,identity:{versionId:crypto.randomUUID(),runId:crypto.randomUUID()}};
    try{await onSave(svg,pending.current.identity);setSaved(svg);}
    catch(e){setError(e.message||ui('保存失败，请重试或导出当前稿。'));}
    finally{busy.current=false;setSaving(false);}
  }
  const [history,setHistory]=useState(start.history),[error,setError]=useState(start.error),[geometry,setGeometry]=useState(false);
  const draft=useRef(onDraftChange);draft.current=onDraftChange;
  useEffect(()=>{if(history.present)draft.current?.(history.present);},[history.present]);
  const change=(svg,allowed,edit)=>{setError('');setHistory(h=>svg===h.present?h:historyChange(h,svg,edit));};
  const step=direction=>!readOnly&&setHistory(h=>historyStep(h,direction));
  const transaction=useSvgTransaction({svg:history.present,readOnly,dataProtected,geometryAllowed:geometry,onAllowGeometry:setGeometry,onChange:change});
  const tools=useFigureTools(figureTools,{transaction,readOnly,dataProtected,geometryAllowed:geometry,overrides:{onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer}});
  return <section className="tw-svg-editor tw-inline-svg-editor svg-workspace svg-standalone-editor" aria-label={title}>
    <div className="tw-editor-actions">
      {onClose&&<button type="button" disabled={saving} onClick={onClose}><ArrowLeft size={15}/>{closeLabel}</button>}
      <div className="tw-editor-caption"><strong>{title}</strong></div>
      {onSave&&<button type="button" className="tw-figure-primary" onClick={save} disabled={!history.present||readOnly||history.present===saved}>
        {saving?<LoaderCircle className="tw-spin" size={15}/>:<Check size={15}/>}{saving?ui('正在保存…'):history.present&&history.present===saved?ui('已保存到工作区'):saveLabel||ui('保存为工作区新任务')}
      </button>}
      <FigureActions svg={history.present} slots={tools.slots} onError={setError}/>
      <button type="button" disabled={!history.present} onClick={()=>downloadSvg(history.present,'Tuyan-edited.svg')}><Download size={15}/>{ui('导出当前稿')}</button>
    </div>
    {error&&<p role="alert" className="tw-editor-error">{error}</p>}
    {tools.node}
    {history.present&&<SvgEditorCanvas clipboardScope={figureTools?.userId} transaction={transaction} inspectorLayout="side" svg={history.present} readOnly={readOnly} onChange={change} onError={setError} onUndo={()=>step('undo')} onRedo={()=>step('redo')} canUndo={!!history.past.length} canRedo={!!history.future.length} dataProtected={dataProtected} geometryAllowed={geometry} onAllowGeometry={setGeometry} onAiPatchSelection={tools.slots.onAiPatchSelection} onDecomposeRasterLayer={tools.slots.onDecomposeRasterLayer} defaultPaletteId={figureTools?.defaults?.paletteId} defaultWidthMm={figureTools?.defaults?.widthMm||figureTools?.settings?.figureStyle?.widthMm} journalSelection={figureTools?.defaults?.journalSelection} preferredWidth={figureTools?.defaults?.widthMm} requestedPalette={tools.palette} requestedVision={tools.vision}/>}
  </section>;
}
export default function WorkspaceSvgEditor(props){
  const {tier,entitlements,onUpgrade}=useEntitlements(props.tier,props.onUpgrade);
  const compose = props.onComposePanels && !entitlements.panelComposer ? ()=>onUpgrade('plus','panel_composer') : props.onComposePanels;
  return <EntitlementProvider tier={tier} onUpgrade={onUpgrade}>
    {props.standalone?<StandaloneSvgEditor {...props}/>:<TaskSvgEditor {...props} onComposePanels={compose}/>}
  </EntitlementProvider>;
}
function TaskSvgEditor({entityBindings,onComposePanels,version,versionIds=[],taskId,userId,base,dataProtected=true,ratio,readOnly=false,onSave,onInteract,syncStatus='local',syncError='',onRetrySync,registerFlush,onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer,figureTools}){
  const bar = useContext(ResultTools);
  const [history,setHistory]=useState(svgHistory('')),[error,setError]=useState('');
  const [geometry,setGeometry]=useState(false),[retry,setRetry]=useState(0),[,refresh]=useState(0);
  const [recoverable,setRecoverable]=useState(null),[exportLarge,setExportLarge]=useState(false);
  const key=svgDraftKey(base,userId,taskId,version?.id || 'blank');
  const generatedSave=useRef(null);
  async function saveCompilation(result){
    const editor=session.current;
    if(!editor||readOnly||!version||!['dot','elk-json','smiles'].includes(result.sourceCode?.language)
      ||result.sourceCode.language!==version.sourceCode?.language||version.vectorInputSyntax==='mermaid')throw Error(ui('此版本不可重编译。'));
    // Flush any manual modifications before opening a new, independent candidate.
    if(pendingText.current?.()===false)throw Error(ui('请先确认画布文字。'));
    await editor.flush();
    if(editor.error||editor.dirty||editor!==session.current||source.current.readOnly||!live.current)
      throw Error(editor.error||ui('画布已变更，请先保存当前版本。'));
    if(generatedSave.current?.result!==result)generatedSave.current={result,identity:{
      ...svgIdentity(),derivedFromVersionId:editor.parentId,origin:'源码重编译',metadata:result,
      description:[ui('生成源码重编译'),...(result.warnings||[])].join('\n').slice(0,4000),
    }};
    await onSave(result.svg,generatedSave.current.identity);
  }
  const session=useRef(null),live=useRef(true),current=useRef(''),pendingText=useRef(null);
  const source=useRef();source.current={version,versionIds,ratio,onSave,readOnly};
  useEffect(()=>{
    live.current=true;
    const flush=async(commitTyping=true)=>{
      const s=session.current;if(!s)return;
      const applied=!commitTyping||pendingText.current?.()!==false;
      do{await s.flush();if(s.error)throw Error(s.error);}while(s.dirty&&!s.paused);
      if(!applied)throw Error(ui('文字尚未应用，请确认编辑后再切换。'));
    };
    const backgroundFlush=event=>{void flush(event?.type==='pagehide').catch(()=>{});};
    const hidden=()=>{if(document.visibilityState==='hidden')backgroundFlush();};
    window.addEventListener('beforeunload',backgroundFlush);window.addEventListener('pagehide',backgroundFlush);window.addEventListener('online',backgroundFlush);document.addEventListener('visibilitychange',hidden);
    registerFlush?.(flush);
    if (bar?.flushEditor) bar.flushEditor.current = flush;
    return()=>{if(bar?.flushEditor)bar.flushEditor.current=null;live.current=false;session.current?.close();registerFlush?.(null);window.removeEventListener('beforeunload',backgroundFlush);window.removeEventListener('pagehide',backgroundFlush);window.removeEventListener('online',backgroundFlush);document.removeEventListener('visibilitychange',hidden);};
  },[registerFlush,bar?.flushEditor]);
  useEffect(()=>{
    if(session.current?.followVersionId===version?.id && version){session.current.followVersionId=null;return;}
    session.current?.close();session.current=null;current.current='';setHistory(svgHistory(''));setRecoverable(null);setError('');setExportLarge(false);
    let cancelled=false;const controller=new AbortController();
    (async()=>{try{
      const {version,versionIds,ratio,onSave}=source.current;let svg=blankSvg(ratio);
      if(version&&localAssetRef(version)){
        const blob=await readWorkspaceAsset(localAssetRef(version));
        if(blob.size>MAX_SVG_BYTES)throw Error(SVG_SIZE_NOTICE);
        svg=await blob.text();
      }else if(version){
        const url=version.history?.source==='production'?await workspaceVersionDataUrl(version,base,userId):version.url;
        const res=await fetch(url,{signal:controller.signal,credentials:url.startsWith(base)?'include':'omit'});
        if(!res.ok)throw Error(ui('SVG 版本读取失败'));
        if(Number(res.headers.get('content-length'))>MAX_SVG_BYTES)throw Error(SVG_SIZE_NOTICE);
        svg=await res.text();
      }
      const parsed=parseSvg(svg);let saved,savedSvg='';
      try{saved=await recoveryDraft({key,base,userId,taskId,versionIds:[...versionIds,version?.id||'blank'],history:version?.history});savedSvg=saved?.svg?parseSvg(saved.svg).svg:'';}
      catch(e){if(!cancelled)setError(ui('本机编辑备份读取失败，已保留原图：')+e.message);}
      if(cancelled)return;
      const id=version?.id||'blank';
      const resume=canResume(saved,id,versionIds);
      const restore=savedSvg&&(!version||resume);
      const s=new SvgTaskAutosave({key:saved?.legacyJobBackup?key:saved?.key||key,taskId,versionId:version?.id,svg:parsed.svg,saved:saved?.legacyJobBackup?null:saved,onSave,onChange:()=>{if(live.current&&session.current===s)refresh(n=>n+1);}});
      session.current=s;s.hasUnrestoredBackup=!!saved&&!saved.legacyJobBackup&&!restore;s.geometry=!!saved?.geometryAcknowledged;s.paused=source.current.readOnly;
      current.current=restore?savedSvg:parsed.svg;setHistory(svgHistory(current.current));
      setRecoverable(!restore&&savedSvg&&savedSvg!==parsed.svg?{...saved,svg:savedSvg}:null);
      setGeometry(!!restore&&!!saved?.geometryAcknowledged);
      if(restore)s.change(savedSvg);
    }catch(e){if(!cancelled)setError(e.message);}})();
    return()=>{cancelled=true;controller.abort();};
  },[key,base,userId,retry]);
  useEffect(()=>{session.current?.pause(readOnly);},[readOnly]);
  function change(svg,allowed=geometry,edit){
    const s=session.current;if(!s||readOnly||svg===current.current)return;
    if(s.hasUnrestoredBackup)s.preserveBackup();
    onInteract?.();setError('');setRecoverable(null);current.current=svg;setHistory(h=>historyChange(h,svg,edit));s.geometry=allowed;s.change(svg);
  }
  function restoreDraft(){
    if(!recoverable||readOnly||!session.current)return;
    onInteract?.();current.current=recoverable.svg;setHistory(svgHistory(recoverable.svg));setGeometry(!!recoverable.geometryAcknowledged);
    session.current.hasUnrestoredBackup=false;session.current.geometry=!!recoverable.geometryAcknowledged;session.current.change(recoverable.svg);setRecoverable(null);
  }
  const transaction=useSvgTransaction({svg:history.present,version:key,readOnly,dataProtected,geometryAllowed:geometry,onAllowGeometry:setGeometry,onChange:change});
  const tools=useFigureTools(figureTools,{transaction,readOnly,dataProtected,geometryAllowed:geometry,captionContext:{...version?.captionContext,...bar?.captionSession},overrides:{onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer}});
  function step(direction){if(readOnly)return;const next=historyStep(history,direction);if(next.present===history.present)return;onInteract?.();current.current=next.present;setHistory(next);session.current?.change(next.present);}
  const s=session.current,saving=!!s?.inFlight,dirty=!!s?.dirty,saveError=s?.error;
  const localDraft=dirty&&!saving&&s.draftSaved;
  const status=saveError?ui('自动保存未完成，请保留页面并重试'):localDraft?ui('恢复草稿已存本机'):saving||dirty?ui('正在自动保存…'):!version&&!s?.parentId?ui('修改后自动保存'):userId?(syncStatus==='synced'?ui('已自动保存并同步账号'):syncStatus==='error'?ui('已保存在本机，账号同步未完成'):ui('已自动保存到本机，等待账号同步')):ui('已自动保存到本机');
  const editorLimit=editorLimitNotice(error);
  if(version && editorLimit && !history.present) return <section className="tw-svg-editor tw-inline-svg-editor svg-workspace" aria-label={ui("出版用 SVG")}>
    {bar ? bar.exportsSlot && createPortal(<button type="button" onClick={()=>setExportLarge(true)}><FileOutput size={15}/>{ui('出版级导出')}</button>,bar.exportsSlot) :
      <div className="tw-editor-actions"><strong>{ui('出版用 SVG')}</strong><button type="button" onClick={()=>setExportLarge(true)}><FileOutput size={15}/>{ui('出版级导出')}</button></div>}
    <p role="status" className="tw-editor-notice">{editorLimit}{ui('，可直接下载原图或进行出版级导出。')}</p>
    {version.url&&<img src={version.url} alt={ui("出版用 SVG 预览")} className="tw-publication-preview"/>}
    {exportLarge&&<Suspense fallback={null}><PublicationExportDialog target={{version,publicationOnly:true}} subject={ui("出版用 SVG")} base={base} userId={userId} defaults={figureTools?.defaults} initialWidthMm={figureTools?.defaults?.widthMm} onClose={()=>setExportLarge(false)}/></Suspense>}
  </section>;
  const controls = <>
      <div className="tw-editor-caption"><strong>{version?ui('画布编辑'):ui('空白画布')}</strong>{readOnly&&<span title={ui('执行期间暂不可编辑')}><LockKeyhole size={14} aria-label={ui('执行期间暂不可编辑')}/><span>{ui('执行期间暂不可编辑')}</span></span>}</div>
      <InfoTip label={ui("画布编辑说明")}>{ui('双击文字可修改内容。双击路径或按 Enter 编辑节点，Esc 退出。修改即时保存本机恢复草稿。首次修改后自动存版，之后停顿 15 秒、连续编辑满 1 分钟或切换任务时存版。')}</InfoTip>
      {history.present&&<span className="tw-svg-save-status" title={status} aria-label={status} role="status">{saving||(dirty&&!localDraft&&!saveError)?<LoaderCircle size={14} className="tw-spin"/>:<Check size={14}/>}<span>{status}</span></span>}
      {localDraft&&<button type="button" disabled={readOnly} onClick={()=>void s.flush()}>{ui('保存版本')}</button>}
      <FigureActions inline={!!bar} svg={history.present} slots={tools.slots} onError={setError}/>
  </>;
  const exportDraft = <button type="button" disabled={!history.present} onClick={()=>downloadSvg(history.present,'Tuyan-edited.svg')}><Download size={15}/>{ui('导出当前稿')}</button>;
  return <section className="tw-svg-editor tw-inline-svg-editor svg-workspace" aria-label={version?`${ui('就地编辑 SVG · 候选')} ${version.candidateLabel} · v${version.number}`:ui('SVG 空白画布')}>
    {bar ? <>
      {bar.actions && createPortal(controls,bar.actions)}
      {bar.exportsSlot && createPortal(<>
        <strong>{dirty || !version ? ui('本机未保存稿') : ui('当前画布')} · SVG</strong>
        {exportDraft}
        <LayeredAction svg={history.present} formats=" (PDF/TIFF/PPTX)…" action={tools.slots.onExportPublication} icon={FileOutput} label={ui("出版级导出")} onError={setError}/>
      </>,bar.exportsSlot)}
    </> : <div className="tw-editor-actions">{controls}{exportDraft}</div>}
    {tools.node}
    {recoverable&&<div className="tw-svg-draft-notice" role="status">{ui('此任务有旧版编辑备份，原图保持不变。')}<button type="button" disabled={readOnly||saving} onClick={restoreDraft}>{ui('恢复编辑内容')}</button></div>}
    {(error||saveError)&&<p role="alert" className="tw-editor-error">{saveError||error}{!history.present?<button type="button" onClick={()=>setRetry(n=>n+1)}>{ui('重试载入')}</button>:saveError&&<button type="button" disabled={readOnly||saving} onClick={()=>void s.flush()}>{ui('重试自动保存')}</button>}</p>}
    {syncStatus==='error'&&history.present&&<p className="tw-editor-error" role="alert">{syncError||ui('账号同步未完成，本机修改仍保留。')}{onRetrySync&&<button type="button" onClick={onRetrySync}>{ui('重试同步')}</button>}</p>}
    {history.present?<SvgEditorCanvas entityBindings={entityBindings} onComposePanels={onComposePanels} generatedSource={{version,base,userId,settings:figureTools?.sourceSettings||figureTools?.settings,onSaveVersion:saveCompilation}} pendingText={pendingText} clipboardScope={userId} transaction={transaction} inspectorLayout="side" svg={history.present} readOnly={readOnly} onChange={change} onError={setError} onUndo={()=>step('undo')} onRedo={()=>step('redo')} canUndo={!!history.past.length} canRedo={!!history.future.length} dataProtected={dataProtected} geometryAllowed={geometry} onAllowGeometry={setGeometry} onAiPatchSelection={tools.slots.onAiPatchSelection} onDecomposeRasterLayer={tools.slots.onDecomposeRasterLayer} defaultPaletteId={figureTools?.defaults?.paletteId} defaultWidthMm={figureTools?.defaults?.widthMm||figureTools?.settings?.figureStyle?.widthMm} journalSelection={figureTools?.defaults?.journalSelection} preferredWidth={figureTools?.defaults?.widthMm} requestedPalette={tools.palette} requestedVision={tools.vision}/>:!error&&<div className="tw-editor-loading" role="status"><LoaderCircle className="tw-spin" size={22}/>{ui('正在打开画布…')}</div>}
  </section>;
}
