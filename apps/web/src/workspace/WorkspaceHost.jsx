import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {usePlusManaged} from '../plus/usePlusAvailability.js';
import {prepareWorkspaceInput} from './workspaceSubmission.js';
import useImageAvailability from './useImageAvailability.js';
import useWorkspaceAssetUrls from './useWorkspaceAssetUrls.js';
import { inlineWorkspaceAssets } from './workspaceAssets.js';
import {loadWorkspaceExecution,preloadWorkspaceExecutionWhenIdle} from './workspaceExecutionLoader.js';
import {journalFigureContent} from '../lib/journalFigureContent.js';
import useWorkspaceExecution from './useWorkspaceExecution.js';
import {API_BASE_DEFAULT} from '../config.js';
import TaskWorkspace from './TaskWorkspace.jsx';
import { workspaceReducer, currentTask, currentBranch, currentDraft, refinementTarget, activeRun, submitIssue, figureDefaults, currentJournal } from './workspaceState.js';
import useWorkspaceSync from './useWorkspaceSync.js';
import { ORIGINAL_SCOPE } from './workspaceSync.js';
import { restoreWorkspaceOriginal } from './workspaceMaterials.js';
import { saveBrowserMaterial, browserFile } from '../lib/browserMaterials.js';
import { checkOriginalMaterial, isImageMaterial } from '../lib/materials.js';
import WorkspaceStatus, { WorkspaceStatusNotice, workspaceStatusIssues } from './WorkspaceStatus.jsx';
import useWorkspaceModels from './useWorkspaceModels.js';
import {workspaceVersionDataUrl} from './workspaceResultAsset.js';
import WorkspacePages, {useWorkspaceAdmin} from './WorkspacePages.jsx';
import { importWithRetry, lazyWithRetry } from '../lib/chunkRecovery.js';
import { RouteLoading } from '../components/ErrorBoundary.jsx';
import WorkspaceOptimize from './WorkspaceOptimize.jsx';
import { plusSummaryOf } from './plusSummary.js';
import './workspaceStatus.css';

// Signed-in workspace: task sync, model library and execution. Loaded only
// after an account (or a non-public route) needs it; public pages never do.
const WorkspacePanelComposer = lazyWithRetry(() => import('./WorkspacePanelComposer.jsx'));
const WorkspaceTablePlot = lazyWithRetry(() => import('./WorkspaceTablePlot.jsx'));
const WorkspaceSvgEditor = lazyWithRetry(() => import('./WorkspaceSvgEditor.jsx'));
const WorkspaceFigureTool = lazyWithRetry(() => import('./WorkspaceFigureTool.jsx'));
const WorkspaceAccountPage = lazyWithRetry(() => import('./WorkspaceAccountPage.jsx'));
const WorkspaceDrawingSettings = lazyWithRetry(() => import('./WorkspaceDrawingSettings.jsx'));
// Admin-only managed tasks: the confirmation (and the subscription catalog
// helpers behind it) loads when a managed task first asks for it.
const PlusTaskConfirm = lazyWithRetry(() => import('../plus/PlusTaskConfirm.jsx'));
const WorkspaceModelManager = lazyWithRetry(() => import('./WorkspaceModelPanels.jsx').then(module => ({ default: module.WorkspaceModelManager })));
const WorkspaceModelConfig = lazyWithRetry(() => import('./WorkspaceModelPanels.jsx').then(module => ({ default: module.WorkspaceModelConfig })));
// Recovery (with its QR code payment flow) renders only for a stalled run.
const TokenDanceRecovery = lazyWithRetry(() => import('../components/TokenDancePanel.jsx').then(module => ({ default: module.TokenDanceRecovery })));
// Each slot suspends in place, so the sidebar and composer stay visible.
const slot = node => <Suspense fallback={<RouteLoading />}>{node}</Suspense>;

// Typing-frequency edits write local storage after a short pause; pagehide,
// visibility changes, submit and exit flush them immediately.
const DEFERRED_PERSIST = new Set(['EDIT_DRAFT', 'INTERACT']);
function protectsData(input){
  const settings=input?.settings[input.mode];
  return (settings?.journalSelection?.contentType||journalFigureContent(settings?.figureTypeId))!=='schematic';
}
export default function WorkspaceHost({ account, beforeExit, preview, navigation }) {
  const sync = useWorkspaceSync(account.user?.id);
  const models = useWorkspaceModels(account.user?.id);
  const { state, setState } = sync;
  const stateRef = useRef(state); stateRef.current = state;
  const svgFlush=useRef(null);
  const registerSvgFlush=useCallback(flush=>{svgFlush.current=flush;},[]);
  const [busy, setBusy] = useState(false), [uploadError, setUploadError] = useState(''), [stepping, setStepping] = useState(false);
  const [missingOriginal,setMissingOriginal]=useState(null);
  const [figureTool,setFigureTool]=useState(null);
  const [statusOpen,setStatusOpen]=useState(false);
  const alive = useRef(true), lock = useRef(false), timers = useRef(new Set());
  const dispatch = useCallback(action => setState(s => {const next=workspaceReducer(s, action);stateRef.current=next;return next;}, {deferPersist: DEFERRED_PERSIST.has(action.type)}), [setState]);
  // Admin status comes from execution health, so the Plus hook follows execution; a ref bridges the cycle back.
  const plusMembership=useRef(null),plusRefresh=useRef(null);
  const execution=useWorkspaceExecution({stateRef,dispatch,sync,models,userId:account.user?.id,onPlusMembership:(owner,membership)=>plusMembership.current?.(owner,membership),onPlusRefresh:()=>plusRefresh.current?.()});
  const displayState=useWorkspaceAssetUrls(useImageAvailability(state,execution.health?.imageLibraryEnabled?account.user?.id:null,API_BASE_DEFAULT));
  const isAdmin=useWorkspaceAdmin(account.user?.id,execution.health);
  const plus=usePlusManaged(account.user?.id,Boolean(account.user?.id && !preview),API_BASE_DEFAULT),plusEnabled=plus.enabled;
  plusMembership.current=plus.setMembership;
  plusRefresh.current=plus.refreshMembership;
  const plusPlanName=plus.catalog?.plans?.[plus.membership?.planId]?.name||'Plus';
  // Gate every Plus entry on the capability for the current account.
  const plusAccess=Boolean(plus.catalog?.capabilities?.canManage&&!preview&&account.user);
  const plusSummary=useMemo(()=>plusAccess?plusSummaryOf(plus.catalog,plus.membership):null,[plusAccess,plus.catalog,plus.membership]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; for (const timer of timers.current) clearTimeout(timer); }; }, []);
  useEffect(() => preloadWorkspaceExecutionWhenIdle(), []);
  useEffect(() => { beforeExit.current = async () => { if(lock.current || execution.busy)throw Error(ui('正在保存原件，请稍后退出。'));await svgFlush.current?.();await sync.flush(); }; return () => { beforeExit.current = null; }; }, [beforeExit, sync.flush, execution.busy]);
  useEffect(()=>{setMissingOriginal(null);setUploadError('');},[state?.selectedTaskId,state && currentTask(state)?.path,state && currentBranch(state)?.versionId]);
  async function submit() {
    if (submitIssue(stateRef.current) || lock.current) return;
    const taskId=currentTask(stateRef.current).id,path=currentTask(stateRef.current).path;
    lock.current=true;setBusy(true);setUploadError('');
    try {
      await prepareWorkspaceInput({getState:()=>stateRef.current,flushSvg:svgFlush.current,isCurrent:()=>alive.current,readFile:async material=>{
        try{await browserFile(ORIGINAL_SCOPE,material);}
        catch(error){if(alive.current&&currentTask(stateRef.current).id===taskId&&currentTask(stateRef.current).path===path)setMissingOriginal(material);throw error;}
      }});
      await execution.submit();
    } catch(error){if(alive.current)setUploadError(error.message);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }

  async function files(selected) {
    if (!selected.length || lock.current) return;
    const t = currentTask(stateRef.current), branch = currentBranch(stateRef.current), d = currentDraft(stateRef.current);
    const address = { taskId: t.id, path: t.path, draftTargetId: branch.versionId };
    lock.current = true; setBusy(true); setUploadError('');
    try {
      selected.forEach(checkOriginalMaterial);
      if (d.attachments.length + selected.length > 10 || [...d.attachments, ...selected].reduce((n, f) => n + f.size, 0) > 100_000_000) throw Error(ui('每次最多 10 份文件，合计不超过 100 MB。'));
      // Save and attach individually; a later failure does not orphan earlier successes.
      for (const file of selected) {
        const descriptor = await saveBrowserMaterial(ORIGINAL_SCOPE, file);
        if (!alive.current) return;
        dispatch({ type: 'ADD_ATTACHMENTS', ...address, attachments: [{ ...descriptor, purpose: isImageMaterial(file) ? '' : 'research' }] });
      }
    } catch (e) { if (alive.current) setUploadError(e.message); } finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function restoreOriginal(file) {
    if(!file||!missingOriginal||lock.current)return;
    lock.current=true;setBusy(true);
    try {await restoreWorkspaceOriginal(missingOriginal,file);if(alive.current){setMissingOriginal(null);setUploadError(ui('原件已补传到当前浏览器，可再次提交。'));}}
    catch(error){if(alive.current)setUploadError(error.message);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function examples(shape = 'landscape') {
    if (!import.meta.env.DEV || !preview || stepping) return;
    const exampleId = shape === 'portrait' ? 'example-task-portrait' : 'example-task';
    if (stateRef.current.tasks.some(t => t.id === exampleId)) { dispatch({ type: 'SELECT_TASK', id: exampleId }); setUploadError(''); return; }
    setStepping(true); setUploadError('');
    try {
      const { exampleWorkspace } = await importWithRetry(() => import('./previewFixtures.js'));
      const example = await exampleWorkspace(shape);
      if (alive.current) setState(s => ({ ...s, selectedTaskId: example.selectedTaskId, tasks: [...example.tasks, ...s.tasks.filter(t => t.id !== example.selectedTaskId)] }));
    } catch (e) { setUploadError(e.message); } finally { if (alive.current) setStepping(false); }
  }
  async function downloadVersion(v) {
    try {
      const audit = !globalSite && v.format!=='svg' ? await import('../components/DownloadConfirmation.jsx') : null;
      if (audit && !await audit.confirmDownload()) return;
      const url = audit ? await audit.versionDownload(v,currentTask(state),API_BASE_DEFAULT,account.user?.id)
        : await workspaceVersionDataUrl(v,API_BASE_DEFAULT,account.user?.id);
      const a=document.createElement('a');a.href=url;a.download=`Tuyan-${v.candidateLabel}-v${v.number}.${v.format}`;a.click();setUploadError(''); }
    catch(error){setUploadError(error.message);}
  }
  async function exportDraft() {
    // Stored result references are inlined so the backup stays self-contained.
    const snapshot = await inlineWorkspaceAssets(stateRef.current);
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'tuyan-workspace-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!state) return <RouteLoading variant="workspace" label={sync.error || ui('正在恢复本机草稿…')} />;
  const saveSvg=async(svg,identity)=>{
    const {saveWorkspaceSvg}=await importWithRetry(()=>import('./saveWorkspaceSvg.js'));
    await saveWorkspaceSvg({alive,stateRef,dispatch,sync},svg,identity);
  };
  const d = currentDraft(state), path = currentTask(state).path, run = activeRun(state);
  async function openFigureTool(table,projectId) {
    // Finalize any pending text/autosave before choosing a source version.
    try { await svgFlush.current?.(); }
    catch (e) { if (alive.current) setUploadError(e.message); return; }
    const current=stateRef.current;
    if (!alive.current || current.selectedTaskId!==state.selectedTaskId || currentTask(current).path!==path) return;
    setFigureTool(table ? {table,taskId:current.selectedTaskId,path,versionId:currentBranch(current).versionId} : {projectId});
  }
  const openPanels=projectId=>openFigureTool(false,projectId);
  const openTable=()=>openFigureTool(true);
  const toolProps={state:displayState,base:API_BASE_DEFAULT,userId:account.user?.id,onClose:()=>setFigureTool(null),saveSvg};
  const statusIssues = workspaceStatusIssues(sync, !execution.health ? execution.error : '');
  return <div className="tw-preview-root">
    {execution.plusConfirmation&&<Suspense fallback={null}><PlusTaskConfirm value={execution.plusConfirmation} onConfirm={()=>execution.answerPlus(true)} onCancel={()=>execution.answerPlus(false)}/></Suspense>}
    <WorkspaceStatusNotice issues={statusIssues} onOpen={() => setStatusOpen(true)} />
    {figureTool && (figureTool.table
      ? figureTool.taskId===state.selectedTaskId && figureTool.path===path && figureTool.versionId===currentBranch(state).versionId && slot(<WorkspaceTablePlot {...toolProps} dispatch={dispatch}/>)
      : slot(<WorkspacePanelComposer {...toolProps} projectId={figureTool.projectId}/>))}
    <TaskWorkspace onSaveSvg={async (svg,identity)=>{
      await svgFlush.current?.();
      await saveSvg(svg,identity);
    }} onComposePanels={openPanels} onMapTable={openTable} plusEnabled={plusEnabled} plusPlanName={plusPlanName} plusSummary={plusSummary} plusAccess={plusAccess} navigation={navigation} onDeleteTask={async taskId=>{if(lock.current)throw Error(ui('正在保存，请稍后删除。'));lock.current=true;setBusy(true);try{await sync.deleteTask(taskId);}finally{lock.current=false;if(alive.current)setBusy(false);}}} executionProgress={execution.progressByRunId[currentTask(state).activeRunId]} renderRecovery={(job,run,taskId)=>globalSite ? null : slot(<TokenDanceRecovery job={job} controller={{...models.tokenDance,request:async()=>{if(lock.current)throw Error(ui('正在保存材料，请稍后继续。'));lock.current=true;setBusy(true);try{const task=stateRef.current.tasks.find(t=>t.id===taskId);const {resumeWorkspaceRun}=await loadWorkspaceExecution();return await resumeWorkspaceRun({base:API_BASE_DEFAULT,userId:account.user.id,task,run,models,simulation:execution.health?.simulation===true,onAdopted:execution=>dispatch({type:'EXECUTION',taskId,runId:run.id,execution}),isCurrent:()=>alive.current,onMissingOriginal:ref=>{if(alive.current&&currentTask(stateRef.current).id===taskId)setMissingOriginal(ref);}});}finally{lock.current=false;if(alive.current)setBusy(false);}}}} onOpenAccount={account.onAccountSettings} onResumed={execution.refresh}/>)} isAdmin={isAdmin} onDownload={downloadVersion} onCloseUnaccepted={execution.closeUnaccepted} {...account} state={displayState} dispatch={dispatch} onSubmit={submit} onFiles={files} busy={busy || execution.busy} uploadError={uploadError || (statusIssues.includes(execution.error) ? '' : execution.error)} missingOriginal={missingOriginal} onRestoreOriginal={restoreOriginal}
      headerTools={<WorkspaceStatus preview={preview} sync={sync} execution={execution} signedIn={!!account.user} run={run} stepping={stepping} onExamples={examples} onExport={exportDraft} issues={statusIssues} open={statusOpen} onOpen={() => setStatusOpen(true)} onClose={() => setStatusOpen(false)} />}
      renderSvgEditor={(version,{onOpenModels}={})=>{const task=currentTask(state),input=task.runs.find(r=>r.id===version?.runId)?.input;return slot(<WorkspaceSvgEditor key={`${account.user?.id}:${task.id}`} onComposePanels={()=>openPanels(task.projectId)} figureTools={{models,settings:d.settings[d.mode],sourceSettings:input?.settings[input.mode],plusEnabled,plusSimulation:plus.catalog?.executionMode==='simulation',plusSummary,onPlusMembership:plus.setMembership,onPlusRefresh:plus.refreshMembership,base:API_BASE_DEFAULT,userId:account.user?.id,onOpenModels,defaults:figureDefaults(state,task,input?.settings[input.mode]||{figureStyle:d.settings[d.mode].figureStyle})}} version={version} versionIds={task.branches.svg.groups.flatMap(g=>g.candidates.filter(c=>!version||c.id===version.candidateId).flatMap(c=>c.versions.map(v=>v.id)))} registerFlush={registerSvgFlush} syncStatus={sync.status} syncError={sync.error} onRetrySync={sync.retry} taskId={task.id} userId={account.user?.id} base={API_BASE_DEFAULT} ratio={d.settings[d.mode].ratio} readOnly={!!task.activeRunId} dataProtected={!!version&&(version.vectorEngineUsed==='plot'||protectsData(input))} onInteract={()=>dispatch({type:'INTERACT',taskId:task.id,path:'svg'})} onSave={(svg,identity)=>saveSvg(svg,{...identity,taskId:task.id})}/>);}}
      renderFigureTool={(kind,version,run,onClose,{onOpenModels,...options}={})=><Suspense fallback={null}><WorkspaceFigureTool {...options} key={version.id} taskId={currentTask(state).id} dataProtected={protectsData(run?.input)} onSave={(svg,identity)=>saveSvg(svg,{...identity,taskId:currentTask(state).id,derivedFromVersionId:version.id})} kind={kind} version={version} run={run} models={models} settings={d.settings[d.mode]} defaults={figureDefaults(state,currentTask(state),run?.input.settings[run.input.mode]||d.settings[d.mode])} base={API_BASE_DEFAULT} userId={account.user?.id} onOpenModels={onOpenModels} onClose={onClose}/></Suspense>}
      renderModels={({ management, onManage, initialView, headerTarget }) => slot(management ? <WorkspaceModelManager headerTarget={headerTarget} initialView={initialView} models={models} health={execution.health} onSignIn={account.onSignIn} onUseApi={({role,reference,thinking})=>{const draft=currentDraft(stateRef.current), settings=draft.settings.advanced;dispatch({type:"EDIT_DRAFT",patch:{mode:"advanced",settings:{...draft.settings,advanced:{...settings,models:{...settings.models,[role]:reference},...(thinking?{thinking:{...settings.thinking,[role]:{libraryModelId:reference.libraryModelId,options:thinking.options}}}:{})}}}});}}/> : <WorkspaceModelConfig models={models} draft={d} path={path} editing={!!currentBranch(state).versionId || d.attachments.some(a=>a.purpose==='source')} onManage={onManage} onChange={next => dispatch({ type: 'EDIT_DRAFT', patch: { settings: { ...d.settings, [d.mode]: next } } })}/>)}
      renderOptimize={children=><WorkspaceOptimize stateRef={stateRef} models={models} userId={account.user?.id} health={execution.health} sync={sync} dispatch={dispatch} plusEnabled={plusEnabled} plusSimulation={plus.catalog?.executionMode==='simulation'} onPlusMembership={plus.setMembership} onPlusRefresh={plus.refreshMembership}>{children}</WorkspaceOptimize>}
      renderAccount={(navigation={}) => slot(<WorkspaceAccountPage plusAccess={plusAccess} plusSummary={plusSummary} {...navigation} preview={preview} account={account} sync={sync} state={state} models={models} onExport={exportDraft}/>)}
      renderSettings={({focusSection} = {}) => slot(<WorkspaceDrawingSettings journal={currentJournal(state)} onJournalChange={selection=>dispatch({type:'SET_JOURNAL',taskId:currentTask(state).id,path,selection,sourceId:currentJournal(state).refineContext?.sourceId})} plus={plusEnabled?plus:null} focusSection={focusSection} target={refinementTarget(state)} userId={account.user?.id} base={API_BASE_DEFAULT} draft={d} path={path} editing={!!currentBranch(state).versionId || d.attachments.some(a=>a.purpose==='source')} models={models} onChange={next => dispatch({ type: 'EDIT_DRAFT', patch: { settings: { ...d.settings, [d.mode]: next } } })}/>)}
      renderPage={(page,onClose,onNavigate,options) => <WorkspacePages {...options} onSaveSvg={saveSvg} key={options.pageId} page={page} onClose={onClose} onNavigate={onNavigate} account={account} models={models} health={execution.health} isAdmin={isAdmin} plusAccess={plusAccess} onPlusMembership={membership => plus.setMembership(account.user?.id, membership)}/>}
    />

  </div>;
}
