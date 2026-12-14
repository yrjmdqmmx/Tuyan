import {Suspense,useEffect,useRef,useState} from 'react';
import {ArrowLeft,Check,ClipboardCheck,Download,FileOutput,LoaderCircle} from 'lucide-react';
import SvgEditorCanvas from '../components/SvgEditorCanvas.jsx';
import {parseSvg,svgHistory,historyChange,historyStep,MAX_SVG_BYTES} from '../lib/svgDocument.js';
import {readSvgDraft,listSvgDrafts,svgDraftKey,downloadSvg} from '../lib/svgDrafts.js';
import {workspaceVersionDataUrl,localAssetRef} from './workspaceResultAsset.js';
import {readWorkspaceAsset} from './workspaceAssets.js';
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
function LayeredAction({svg,action,icon:Icon,label,onError}){
  const [busy,setBusy]=useState(false);
  if(!action)return null;
  async function run(){setBusy(true);try{await action(await svgToLayeredDocument(svg),svg);}catch(e){onError(e.message);}finally{setBusy(false);}}
  return <button type="button" disabled={!svg||busy} onClick={run}>{busy?<LoaderCircle size={15} className="tw-spin"/>:<Icon size={15}/>}{label}</button>;
}
function FigureActions({svg,slots,onError}){
  return <><LayeredAction svg={svg} action={slots.onPreflight} icon={ClipboardCheck} label="投稿预检" onError={onError}/><LayeredAction svg={svg} action={slots.onExportPublication} icon={FileOutput} label="出版级导出" onError={onError}/></>;
}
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
function useFigureTools(figureTools,{present,readOnly,apply,overrides}){
  const [dialog,setDialog]=useState(null),[notice,setNotice]=useState('');
  const [palette,setPalette]=useState(null),[vision,setVision]=useState(null);
  const presentRef=useRef(present);presentRef.current=present;
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),8000);return()=>clearTimeout(timer);},[notice]);
  const tools=figureTools||{},ai=!!tools.models&&!readOnly,close=()=>setDialog(null);
  const commit=(from,next,message)=>{if(presentRef.current!==from)throw Error('画布已变化，本次结果未应用。');apply(next);setNotice(message);};
  const slots={
    onExportPublication:overrides.onExportPublication||(figureTools?layeredDocument=>setDialog({kind:'export',layeredDocument}):undefined),
    onPreflight:overrides.onPreflight||(figureTools?(layeredDocument,svg)=>{setNotice('');setDialog({kind:'preflight',layeredDocument,svg});}:undefined),
    onAiPatchSelection:overrides.onAiPatchSelection||(ai?ids=>{setNotice('');setDialog({kind:'patch',ids,svg:presentRef.current});}:undefined),
    onDecomposeRasterLayer:overrides.onDecomposeRasterLayer||(ai?layerId=>{setNotice('');setDialog({kind:'layer',layerId,svg:presentRef.current});}:undefined),
  };
  const context={models:tools.models,settings:tools.settings,base:tools.base,userId:tools.userId,onOpenModels:tools.onOpenModels,onClose:close};
  // Canvas widths set in mm override the run's layout default for the current
  // working copy only. A viewBox in pixels is not a physical measurement.
  const doc = dialog?.layeredDocument;
  const defaults = doc?.unit === 'mm' && validWidth(doc.width) ? { ...tools.defaults, widthMm: doc.width } : tools.defaults;
  const node=<>
    {notice&&<p className="tw-editor-notice" role="status">{notice}</p>}
    {dialog&&<Suspense fallback={null}>
      {dialog.kind==='export'&&<PublicationExportDialog target={{layeredDocument:dialog.layeredDocument}} subject="当前画布" base={tools.base} userId={tools.userId} defaults={defaults}
        initialFormat={dialog.preset?.format} initialWidthMm={dialog.preset?.widthMm} initialDpi={dialog.preset?.dpi}
        journalSelection={dialog.preset?.journalSelection} preserveNativePixels={dialog.preset?.preserveNativePixels} checkMode={dialog.preset?.checkMode} onClose={close}
        onBack={dialog.preset ? patch=>setDialog({...dialog,kind:'preflight',preset:{...dialog.preset,...patch}}) : undefined}/>}
      {dialog.kind==='preflight'&&<FigurePreflightDialog target={{layeredDocument:dialog.layeredDocument}} subject="当前画布" defaults={defaults} base={tools.base} userId={tools.userId} onClose={close}
        preset={dialog.preset} onVision={mode=>setVision({mode})} onPalette={readOnly?undefined:id=>setPalette({id})}
        onApply={readOnly?undefined:doc=>{
          const svg=parseSvg(layeredDocumentToSvg(doc)).svg;
          commit(dialog.svg,svg,'已应用投稿预检修复，可撤销');
          setDialog({...dialog,svg,layeredDocument:doc});
        }}
        onExport={(format,widthMm,scope)=>setDialog({...dialog,kind:'export',preset:{...scope,format,widthMm}})}/>}
      {dialog.kind==='patch'&&<SvgAiPatchDialog {...context} svg={dialog.svg} targetIds={dialog.ids} onApply={(next,summary)=>commit(dialog.svg,next,summary)}/>}
      {dialog.kind==='layer'&&<ImageLayeringDialog {...context} svg={dialog.svg} layerId={dialog.layerId} onApply={(next,notes)=>commit(dialog.svg,next,['已拆分为可编辑图层，可撤销',...notes].join('；'))}/>}
    </Suspense>}
  </>;
  return {slots,node,palette,vision};
}
function initialHistory(svg){try{return {history:svgHistory(parseSvg(svg).svg),error:''};}catch(e){return {history:svgHistory(''),error:e.message};}}
/** In-memory editor for an SVG that does not belong to a task (e.g. a Semiotic chart). */
function StandaloneSvgEditor({initialSvg,title='矢量画布',onClose,closeLabel='返回结果',onDraftChange,dataProtected=true,onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer,figureTools}){
  const [start]=useState(()=>initialHistory(initialSvg));
  const [history,setHistory]=useState(start.history),[error,setError]=useState(start.error),[geometry,setGeometry]=useState(false);
  const draft=useRef(onDraftChange);draft.current=onDraftChange;
  useEffect(()=>{if(history.present)draft.current?.(history.present);},[history.present]);
  const change=svg=>{setError('');setHistory(h=>svg===h.present?h:historyChange(h,svg));};
  const step=direction=>setHistory(h=>historyStep(h,direction));
  const tools=useFigureTools(figureTools,{present:history.present,apply:change,overrides:{onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer}});
  return <section className="tw-svg-editor tw-inline-svg-editor svg-workspace svg-standalone-editor" aria-label={title}>
    <div className="tw-editor-actions">
      {onClose&&<button type="button" onClick={onClose}><ArrowLeft size={15}/>{closeLabel}</button>}
      <div className="tw-editor-caption"><strong>{title}</strong></div>
      <FigureActions svg={history.present} slots={tools.slots} onError={setError}/>
      <button type="button" disabled={!history.present} onClick={()=>downloadSvg(history.present,'Tuyan-edited.svg')}><Download size={15}/>导出当前稿</button>
    </div>
    {error&&<p role="alert" className="tw-editor-error">{error}</p>}
    {tools.node}
    {history.present&&<SvgEditorCanvas inspectorLayout="side" svg={history.present} onChange={change} onError={setError} onUndo={()=>step('undo')} onRedo={()=>step('redo')} canUndo={!!history.past.length} canRedo={!!history.future.length} dataProtected={dataProtected} geometryAllowed={geometry} onAllowGeometry={setGeometry} onAiPatchSelection={tools.slots.onAiPatchSelection} onDecomposeRasterLayer={tools.slots.onDecomposeRasterLayer} defaultPaletteId={figureTools?.defaults?.paletteId} journalSelection={figureTools?.defaults?.journalSelection} preferredWidth={figureTools?.defaults?.widthMm} requestedPalette={tools.palette} requestedVision={tools.vision}/>}
  </section>;
}
export default function WorkspaceSvgEditor(props){return props.standalone?<StandaloneSvgEditor {...props}/>:<TaskSvgEditor {...props}/>;}
function TaskSvgEditor({version,versionIds=[],taskId,userId,base,dataProtected=true,ratio,readOnly=false,onSave,onInteract,syncStatus='local',syncError='',onRetrySync,registerFlush,onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer,figureTools}){
  const [history,setHistory]=useState(svgHistory('')),[error,setError]=useState('');
  const [geometry,setGeometry]=useState(false),[retry,setRetry]=useState(0),[,refresh]=useState(0);
  const [recoverable,setRecoverable]=useState(null);
  const key=svgDraftKey(base,userId,taskId,version?.id || 'blank');
  const session=useRef(null),live=useRef(true),current=useRef('');
  const source=useRef();source.current={version,versionIds,ratio,onSave,readOnly};
  useEffect(()=>{
    live.current=true;
    const flush=async()=>{const s=session.current;if(!s)return;do{await s.flush();if(s.error)throw Error(s.error);}while(s.dirty&&!s.paused);};
    const backgroundFlush=()=>{void flush().catch(()=>{});};
    const hidden=()=>{if(document.visibilityState==='hidden')backgroundFlush();};
    window.addEventListener('pagehide',backgroundFlush);window.addEventListener('online',backgroundFlush);document.addEventListener('visibilitychange',hidden);
    registerFlush?.(flush);
    return()=>{live.current=false;session.current?.close();registerFlush?.(null);window.removeEventListener('pagehide',backgroundFlush);window.removeEventListener('online',backgroundFlush);document.removeEventListener('visibilitychange',hidden);};
  },[registerFlush]);
  useEffect(()=>{
    if(session.current?.followVersionId===version?.id && version){session.current.followVersionId=null;return;}
    session.current?.close();session.current=null;current.current='';setHistory(svgHistory(''));setRecoverable(null);setError('');
    let cancelled=false;const controller=new AbortController();
    (async()=>{try{
      const {version,versionIds,ratio,onSave}=source.current;let svg=blankSvg(ratio);
      if(version&&localAssetRef(version)){
        const blob=await readWorkspaceAsset(localAssetRef(version));
        if(blob.size>MAX_SVG_BYTES)throw Error('SVG 超过现有编辑器的 2 MB 上限，原版本仍可下载');
        svg=await blob.text();
      }else if(version){
        const url=version.history?.source==='production'?await workspaceVersionDataUrl(version,base,userId):version.url;
        const res=await fetch(url,{signal:controller.signal,credentials:url.startsWith(base)?'include':'omit'});
        if(!res.ok)throw Error('SVG 版本读取失败');
        if(Number(res.headers.get('content-length'))>MAX_SVG_BYTES)throw Error('SVG 超过现有编辑器的 2 MB 上限，原版本仍可下载');
        svg=await res.text();
      }
      const parsed=parseSvg(svg);let saved,savedSvg='';
      try{saved=await recoveryDraft({key,base,userId,taskId,versionIds:[...versionIds,version?.id||'blank'],history:version?.history});savedSvg=saved?.svg?parseSvg(saved.svg).svg:'';}
      catch(e){if(!cancelled)setError('本机编辑备份读取失败，已保留原图：'+e.message);}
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
  function change(svg){
    const s=session.current;if(!s||readOnly||svg===current.current)return;
    if(s.hasUnrestoredBackup)s.preserveBackup();
    onInteract?.();setError('');setRecoverable(null);current.current=svg;setHistory(h=>historyChange(h,svg));s.geometry=geometry;s.change(svg);
  }
  function restoreDraft(){
    if(!recoverable||readOnly||!session.current)return;
    onInteract?.();current.current=recoverable.svg;setHistory(svgHistory(recoverable.svg));setGeometry(!!recoverable.geometryAcknowledged);
    session.current.hasUnrestoredBackup=false;session.current.geometry=!!recoverable.geometryAcknowledged;session.current.change(recoverable.svg);setRecoverable(null);
  }
  const tools=useFigureTools(figureTools,{present:history.present,readOnly,apply:change,overrides:{onAiPatchSelection,onExportPublication,onPreflight,onDecomposeRasterLayer}});
  function step(direction){if(readOnly)return;const next=historyStep(history,direction);if(next.present===history.present)return;onInteract?.();current.current=next.present;setHistory(next);session.current?.change(next.present);}
  const s=session.current,saving=!!s?.inFlight,dirty=!!s?.dirty,saveError=s?.error;
  const status=saveError?'自动保存未完成，请保留页面并重试':saving||dirty?'正在自动保存…':!version&&!s?.parentId?'修改后自动保存':userId?(syncStatus==='synced'?'已自动保存并同步账号':syncStatus==='error'?'已保存在本机，账号同步未完成':'已自动保存到本机，等待账号同步'):'已自动保存到本机';
  return <section className="tw-svg-editor tw-inline-svg-editor svg-workspace" aria-label={version?`就地编辑 SVG · 候选 ${version.candidateLabel} · v${version.number}`:'SVG 空白画布'}>
    <div className="tw-editor-actions">
      <div className="tw-editor-caption"><strong>{version?'画布编辑':'空白画布'}</strong><span>{readOnly?'执行期间暂不可编辑':'点击对象编辑 · 双击文字修改'}</span></div>
      {history.present&&<span className="tw-svg-save-status" role="status">{saving||(dirty&&!saveError)?<LoaderCircle size={14} className="tw-spin"/>:<Check size={14}/>}<span>{status}</span></span>}
      <FigureActions svg={history.present} slots={tools.slots} onError={setError}/>
      <button type="button" disabled={!history.present} onClick={()=>downloadSvg(history.present,'Tuyan-edited.svg')}><Download size={15}/>导出当前稿</button>
    </div>
    {tools.node}
    {recoverable&&<div className="tw-svg-draft-notice" role="status">此任务有旧版编辑备份，原图保持不变。<button type="button" disabled={readOnly||saving} onClick={restoreDraft}>恢复编辑内容</button></div>}
    {(error||saveError)&&<p role="alert" className="tw-editor-error">{saveError||error}{!history.present?<button type="button" onClick={()=>setRetry(n=>n+1)}>重试载入</button>:saveError&&<button type="button" disabled={readOnly||saving} onClick={()=>void s.flush()}>重试自动保存</button>}</p>}
    {syncStatus==='error'&&history.present&&<p className="tw-editor-error" role="alert">{syncError||'账号同步未完成，本机修改仍保留。'}{onRetrySync&&<button type="button" onClick={onRetrySync}>重试同步</button>}</p>}
    {history.present?<SvgEditorCanvas inspectorLayout="side" svg={history.present} readOnly={readOnly} onChange={change} onError={setError} onUndo={()=>step('undo')} onRedo={()=>step('redo')} canUndo={!!history.past.length} canRedo={!!history.future.length} dataProtected={dataProtected} geometryAllowed={geometry} onAllowGeometry={setGeometry} onAiPatchSelection={tools.slots.onAiPatchSelection} onDecomposeRasterLayer={tools.slots.onDecomposeRasterLayer} defaultPaletteId={figureTools?.defaults?.paletteId} journalSelection={figureTools?.defaults?.journalSelection} preferredWidth={figureTools?.defaults?.widthMm} requestedPalette={tools.palette} requestedVision={tools.vision}/>:!error&&<div className="tw-editor-loading" role="status"><LoaderCircle className="tw-spin" size={22}/>正在打开画布…</div>}
    <p className="tw-muted">修改会自动保存到当前任务，下次打开任务即可继续编辑。原图和历史版本保留。</p>
  </section>;
}
