import { HostedTrial, matchesIntent, workspaceIntent } from './workspaceIntent.js';
import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import { hasAdminTier } from '../plus/plusGate.js';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { activeSubscriptionTier, ENTITLEMENT_CONTRACT_VERSION, isJournalUnlocked, normalizeSubscriptionTier, resolveEntitlements } from '@paperbanana/api/entitlements';
import { EntitlementProvider, planName, quotaUpgrade } from '../plus/EntitlementContext.jsx';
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
import { setTaskJournal } from './workspaceJournal.js';
import useWorkspaceSync from './useWorkspaceSync.js';
import { ORIGINAL_SCOPE } from './workspaceSync.js';
import { restoreWorkspaceOriginal } from './workspaceMaterials.js';
import { saveBrowserMaterial, browserFile } from '../lib/browserMaterials.js';
import { checkOriginalMaterial, isImageMaterial } from '../lib/materials.js';
import WorkspaceStatus, { WorkspaceStatusNotice, workspaceStatusIssues } from './WorkspaceStatus.jsx';
import {checkSession} from '../lib/sessionExpired.js';
import {rememberSimpleModels, simpleModelDefaults, withSimpleModels} from './simpleRouting.js';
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
// Managed tasks: the confirmation (and the subscription catalog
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
// Never expose the previous account's server tier during an account switch.
export function useWorkspaceTier(userId, membership, revision = 0) {
  const [server,setServer] = useState(null);
  const [,tick] = useState(0);
  useEffect(() => {
    setServer(null);
    if (!userId) return;
    const controller = new AbortController();
    fetch(API_BASE_DEFAULT + '/api/entitlements', {
      headers:{'X-Workspace-Account':userId}, credentials:'include', cache:'no-store', signal:controller.signal,
    }).then(response => {
      if (!controller.signal.aborted) checkSession(response.status,userId);
      return response.ok ? response.json() : null;
    }).then(data => {
      if (!controller.signal.aborted && data?.code === 0 && data.contractVersion === ENTITLEMENT_CONTRACT_VERSION)
        setServer({userId,tier:normalizeSubscriptionTier(data.tier)});
    }).catch(() => {});
    return () => controller.abort();
  },[userId,revision]);
  useEffect(() => {
    if (!userId || membership?.status !== 'active' || !membership.expiresAt) return;
    let timer;
    function schedule() {
      const remaining = membership.expiresAt * 1000 - Date.now();
      if (remaining > 0) timer = setTimeout(schedule, Math.min(remaining, 2147483647));
      else tick(n => n + 1);
    }
    schedule();
    return () => clearTimeout(timer);
  }, [userId,membership?.status,membership?.expiresAt]);
  if (!userId) return 'free';
  return membership ? activeSubscriptionTier(membership) : server?.userId === userId ? server.tier : 'free';
}

// A grandfathered project may still carry a journal that a new figure cannot adopt.
// Only undo a newly inherited rule. Existing tasks keep their own saved selections.
export function reduceWorkspaceWithTier(state, action, tier) {
  const next = workspaceReducer(state,action);
  if (next === state || !action.projectId || !['CREATE_TASK','SAVE_SVG','ASSIGN_TASK_PROJECT'].includes(action.type)) return next;
  const id = action.taskId || next.selectedTaskId;
  const task = next.tasks.find(row => row.id===id);
  if (!task || isJournalUnlocked(tier,task.journalSelection?.journalId)) return next;
  const prior = state.tasks.find(row => row.id===id);
  if (task.journalSelection.journalId !== prior?.journalSelection?.journalId) {
    setTaskJournal(task,prior?.journalSelection ?? null,{inherited:!prior?.customJournal});
  }
  return next;
}

export function taskQuotaReached(state,action,entitlements) {
  const live = state.tasks.filter(task => !task.deleted).length;
  if (live < entitlements.maxSyncedTasks) return false;
  // Reuse the reducer's draft selection rules, including blanks within a project.
  return workspaceReducer(state,action).tasks.filter(task => !task.deleted).length > live;
}

export default function WorkspaceHost({ account, beforeExit, preview, navigation }) {
  const sync = useWorkspaceSync(account.user?.id);
  const models = useWorkspaceModels(account.user?.id);
  const { state, setState } = sync;
  const defaults = useMemo(() => simpleModelDefaults(API_BASE_DEFAULT, models),
    [models.userId, models.ready, models.library, models.registryStatus, models.registry, state?.selectedTaskId, state && currentTask(state)?.path]);
  const stateRef = useRef(state); stateRef.current = withSimpleModels(state,defaults);
  const svgFlush=useRef(null);
  const registerSvgFlush=useCallback(flush=>{svgFlush.current=flush;},[]);
  const [busy, setBusy] = useState(false), [uploadError, setUploadError] = useState(''), [stepping, setStepping] = useState(false);
  const [missingOriginal,setMissingOriginal]=useState(null);
  const [figureTool,setFigureTool]=useState(null);
  const [statusOpen,setStatusOpen]=useState(false);
  const alive = useRef(true), lock = useRef(false), timers = useRef(new Set());
  const owner = !preview && account.user?.id;
  const plus=usePlusManaged(account.user?.id,Boolean(owner),API_BASE_DEFAULT),plusEnabled=plus.enabled;
  const [tierRevision, recheckTier] = useState(0);
  const subscriptionTier=useWorkspaceTier(owner,plus.membership,tierRevision);
  // A pending monthly grant must not mask the server's role entitlement.
  const adminTier=hasAdminTier(plus.catalog,globalSite);
  const tier=adminTier ? 'ultra' : subscriptionTier;
  const dispatch = useCallback(action => setState(s => {
    const next=reduceWorkspaceWithTier(action.type==='BEGIN' ? withSimpleModels(s,defaults) : s,action,tier);
    stateRef.current=withSimpleModels(next,defaults);
    return next;
  }, {deferPersist: DEFERRED_PERSIST.has(action.type)}), [setState,tier,defaults]);
  const entitlements=resolveEntitlements(tier);
  const execution=useWorkspaceExecution({stateRef,dispatch,sync,onSignIn:account.onSignIn,workspaceVisible:!navigation || navigation.route.page==='workspace',models:{...models,entitlements},userId:account.user?.id,onPlusMembership:plus.setMembership,onPlusRefresh:plus.refreshMembership});
  const displayState=useWorkspaceAssetUrls(useImageAvailability(state,execution.health?.imageLibraryEnabled?account.user?.id:null,API_BASE_DEFAULT));
  const isAdmin=useWorkspaceAdmin(account.user?.id,execution.health);
  const plusPlanName=(adminTier || plus.membership?.status==='active') && plus.catalog?.plans?.[adminTier ? tier : plus.membership?.planId]?.name || 'Plus';
  // Gate every Plus entry on the capability for the current account.
  const plusAccess=Boolean(plus.catalog?.capabilities?.canManage&&!preview&&account.user);
  const [notice,setNotice] = useState('');
  const onUpgrade = useCallback(required => {
    if (!account.user) return account.onSignIn?.();
    if (adminTier) return;
    if (plusAccess) return navigation.navigate('plus');
    if (globalSite) return window.location.assign('/pricing.html');
    setNotice(`${ui('此功能需开通')} ${planName(required)}`);
  }, [account.user,account.onSignIn,adminTier,navigation,plusAccess]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(()=>setNotice(''),3500);
    return () => clearTimeout(timer);
  },[notice]);
  function atCapacity(quota,count) {
    if ((!owner && quota==='maxSyncedTasks') || count < entitlements[quota]) return false;
    const required=quotaUpgrade(entitlements,quota,count);
    if (required) onUpgrade(required,quota);
    else setNotice(ui('已达工作区上限，请先删除不需要的项目或任务。'));
    return true;
  }
  function dispatchTask(action) {
    if (action.type==='CREATE_PROJECT' && atCapacity('maxProjects',stateRef.current.projects?.length || 0)) return false;
    if (owner && ['CREATE_TASK','RESTORE_TASK','APPLY_TEMPLATE'].includes(action.type) &&
        taskQuotaReached(stateRef.current,action,entitlements)) {
      atCapacity('maxSyncedTasks',stateRef.current.tasks.filter(t=>!t.deleted).length);
      return false;
    }
    if (action.type==='CREATE_TASK' && models.ready && models.registryStatus==='ready') {
      const selected = currentDraft(stateRef.current).settings.simple.models;
      if (selected && !defaults) rememberSimpleModels(API_BASE_DEFAULT,models.userId,selected);
    }
    dispatch(action);
  }
  const plusSummary=useMemo(()=>{
    if (!plusAccess) return null;
    const member=plus.membership;
    const expired=member?.status==='active' && member.expiresAt != null && member.expiresAt*1000<=Date.now();
    return plusSummaryOf(plus.catalog,expired ? {...member,status:'expired'} : member);
  },[plusAccess,plus.catalog,plus.membership,tier]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; for (const timer of timers.current) clearTimeout(timer); }; }, []);
  useEffect(() => preloadWorkspaceExecutionWhenIdle(), []);
  useEffect(() => { beforeExit.current = async () => { if(lock.current || execution.busy)throw Error(ui('正在保存原件，请稍后退出。'));await svgFlush.current?.();await sync.flush(); }; return () => { beforeExit.current = null; }; }, [beforeExit, sync.flush, execution.busy]);
  useEffect(()=>{setMissingOriginal(null);setUploadError('');},[state?.selectedTaskId,state && currentTask(state)?.path,state && currentBranch(state)?.versionId]);
  async function submit() {
    if (submitIssue(stateRef.current) || lock.current) return;
    if (!account.user && account.onSignIn) {
      void sync.flush().catch(error=>setUploadError(error.message));
      account.onSignIn();
      return;
    }
    const taskId=currentTask(stateRef.current).id,path=currentTask(stateRef.current).path;
    lock.current=true;setBusy(true);setUploadError('');
    try {
      await prepareWorkspaceInput({getState:()=>stateRef.current,flushSvg:svgFlush.current,isCurrent:()=>alive.current,readFile:async material=>{
        try{await browserFile(ORIGINAL_SCOPE,material);}
        catch(error){if(alive.current&&currentTask(stateRef.current).id===taskId&&currentTask(stateRef.current).path===path)setMissingOriginal(material);throw error;}
      }});
      // Release the local file lock after preparation. Quotes and dispatches
      // are independently guarded per task, so other tasks remain editable.
      if (alive.current && stateRef.current.selectedTaskId===taskId && currentTask(stateRef.current).path===path) void execution.submit();
    } catch(error){if(alive.current && stateRef.current.selectedTaskId===taskId)setUploadError(error.message);}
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
  async function downloadVersion(v, watermarkMode) {
    try {
      const audit = !globalSite ? await import('../components/DownloadConfirmation.jsx') : null;
      if (audit && watermarkMode!=='explicit' && !await audit.confirmDownload()) return;
      const url = audit ? await audit.versionDownload(v,currentTask(state),API_BASE_DEFAULT,account.user?.id,watermarkMode)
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
    const tasks = stateRef.current.tasks;
    if (identity.newTaskTitle && !tasks.some(t=>t.id===identity.taskId) &&
        atCapacity('maxSyncedTasks',tasks.filter(t=>!t.deleted).length)) throw Error(ui('云端任务已达上限，当前草稿已保留。'));
    const {saveWorkspaceSvg}=await importWithRetry(()=>import('./saveWorkspaceSvg.js'));
    await saveWorkspaceSvg({alive,stateRef,dispatch,sync},svg,identity);
  };
  const d = currentDraft(stateRef.current), path = currentTask(state).path, run = activeRun(state);
  async function openFigureTool(table,projectId,fromCanvas=false) {
    // Finalize any pending text/autosave before choosing a source version.
    try { await svgFlush.current?.(); }
    catch (e) { if (alive.current) setUploadError(e.message); return; }
    const current=stateRef.current;
    if (!alive.current || current.selectedTaskId!==state.selectedTaskId || currentTask(current).path!==path) return;
    setFigureTool(table ? {table,taskId:current.selectedTaskId,path,versionId:currentBranch(current).versionId} : {
      projectId, initialId:fromCanvas && currentBranch(current).versionId
        ? current.selectedTaskId + ':' + currentBranch(current).versionId : null,
    });
  }
  async function tryHosted(event,model) {
    if (!plusEnabled || !plusSummary?.active || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const href=event.currentTarget.href, origin=window.location.href;
    const kit=await importWithRetry(()=>import('../plus/plusWorkspace.js')).catch(()=>null);
    if (!alive.current || window.location.href!==origin) return;
    const settings=kit?.hostedTrialSettings(model,plus.catalog,plus.membership);
    if (!settings) return navigation.navigateHref(href);
    if (dispatchTask({type:'CREATE_TASK',fresh:true})===false) return;
    dispatch({type:'SET_PATH',path:'png'});
    const draft=currentDraft(stateRef.current);
    dispatch({type:'EDIT_DRAFT',patch:{mode:'simple',settings:{...draft.settings,simple:{...draft.settings.simple,...settings}}}});
    navigation.navigate('workspace');
  }
  const openPanels=(projectId,fromCanvas)=>entitlements.panelComposer ? openFigureTool(false,projectId,fromCanvas) : onUpgrade('plus','panel_composer');
  const openTable=()=>openFigureTool(true);
  const toolProps={state:displayState,base:API_BASE_DEFAULT,userId:account.user?.id,onClose:()=>setFigureTool(null),saveSvg};
  const statusIssues = workspaceStatusIssues(sync, !execution.health ? execution.error : '');
  return <EntitlementProvider tier={tier} onUpgrade={onUpgrade}><div className="tw-preview-root">
    {notice && <div role="status" style={{position:'fixed',left:'50%',bottom:24,transform:'translateX(-50%)',zIndex:'var(--tuyan-z-toast)',pointerEvents:'none',background:'#224937',color:'white',padding:'10px 16px',borderRadius:12}}>{notice}</div>}
    {execution.plusConfirmation&&<Suspense fallback={null}><PlusTaskConfirm value={execution.plusConfirmation} onConfirm={()=>execution.answerPlus(true)} onCancel={()=>execution.answerPlus(false)}/></Suspense>}
    <WorkspaceStatusNotice issues={statusIssues} onOpen={() => setStatusOpen(true)} />
    {figureTool && (figureTool.table || entitlements.panelComposer) && (figureTool.table
      ? figureTool.taskId===state.selectedTaskId && figureTool.path===path && figureTool.versionId===currentBranch(state).versionId && slot(<WorkspaceTablePlot {...toolProps} dispatch={dispatch}/>)
      : slot(<WorkspacePanelComposer {...toolProps} projectId={figureTool.projectId} initialId={figureTool.initialId}/>))}
    <TaskWorkspace library={models.library} availability={plus} pendingQuotes={execution.pendingQuotes}
      recovery={execution.recovery} projectLock={entitlements.projectEntityLock} refreshEntitlements={()=>{ recheckTier(n=>n+1); plus.refreshMembership(); }} onUpgrade={onUpgrade} allowExtreme={entitlements.managedModes.includes('extreme')}
      projectFull={()=>atCapacity('maxProjects',state.projects?.length||0)} onSaveSvg={async (svg,identity)=>{
      await svgFlush.current?.();
      await saveSvg(svg,identity);
    }} onComposePanels={openPanels} onMapTable={openTable} plusEnabled={plusEnabled} plusPlanName={plusPlanName} plusSummary={plusSummary} plusAccess={plusAccess} navigation={navigation} onDeleteTask={async taskId=>{if(lock.current)throw Error(ui('正在保存，请稍后删除。'));lock.current=true;setBusy(true);try{await sync.deleteTask(taskId);}finally{lock.current=false;if(alive.current)setBusy(false);}}} executionProgress={execution.progressByRunId[currentTask(state).activeRunId]} renderRecovery={(job,run,taskId)=>globalSite ? null : slot(<TokenDanceRecovery job={job} controller={{...models.tokenDance,request:async()=>{if(lock.current)throw Error(ui('正在保存材料，请稍后继续。'));lock.current=true;setBusy(true);try{const task=stateRef.current.tasks.find(t=>t.id===taskId);const {resumeWorkspaceRun}=await loadWorkspaceExecution();return await resumeWorkspaceRun({base:API_BASE_DEFAULT,userId:account.user.id,task,run,models,simulation:execution.health?.simulation===true,onAdopted:execution=>dispatch({type:'EXECUTION',taskId,runId:run.id,execution}),isCurrent:()=>alive.current,onMissingOriginal:ref=>{if(alive.current&&currentTask(stateRef.current).id===taskId)setMissingOriginal(ref);}});}finally{lock.current=false;if(alive.current)setBusy(false);}}}} onOpenAccount={account.onAccountSettings} onResumed={execution.refresh}/>)} isAdmin={isAdmin} onDownload={downloadVersion} onCloseUnaccepted={execution.closeUnaccepted} {...account} state={displayState} simpleDefaults={defaults} dispatch={dispatchTask} onSubmit={submit} onFiles={files} busy={busy || execution.busy} uploadError={uploadError || (execution.recovery || statusIssues.includes(execution.error) ? '' : execution.error)} missingOriginal={missingOriginal} onRestoreOriginal={restoreOriginal}
      headerTools={<WorkspaceStatus preview={preview} sync={sync} execution={execution} signedIn={!!account.user} run={run} stepping={stepping} onExamples={examples} onExport={exportDraft} issues={statusIssues} open={statusOpen} onOpen={() => setStatusOpen(true)} onClose={() => setStatusOpen(false)} />}
      renderSvgEditor={(version,{onOpenModels,entityBindings}={})=>{const task=currentTask(state),input=task.runs.find(r=>r.id===version?.runId)?.input;return slot(<WorkspaceSvgEditor key={`${account.user?.id}:${task.id}`} entityBindings={entityBindings} onComposePanels={()=>openPanels(task.projectId,true)} figureTools={{models,settings:d.settings[d.mode],sourceSettings:input?.settings[input.mode],plusEnabled,plusSimulation:plus.catalog?.executionMode==='simulation',plusSummary,onPlusMembership:plus.setMembership,onPlusRefresh:plus.refreshMembership,base:API_BASE_DEFAULT,userId:account.user?.id,onOpenModels,defaults:figureDefaults(state,task,input?.settings[input.mode]||{figureStyle:d.settings[d.mode].figureStyle})}} version={version} versionIds={task.branches.svg.groups.flatMap(g=>g.candidates.filter(c=>!version||c.id===version.candidateId).flatMap(c=>c.versions.map(v=>v.id)))} registerFlush={registerSvgFlush} syncStatus={sync.status} syncError={sync.error} onRetrySync={sync.retry} taskId={task.id} userId={account.user?.id} base={API_BASE_DEFAULT} ratio={d.settings[d.mode].ratio} readOnly={!!task.activeRunId} dataProtected={!!version&&(version.vectorEngineUsed==='plot'||protectsData(input))} onInteract={()=>dispatch({type:'INTERACT',taskId:task.id,path:'svg'})} onSave={(svg,identity)=>saveSvg(svg,{...identity,taskId:task.id})}/>);}}
      renderFigureTool={(kind,version,run,onClose,{onOpenModels,...options}={})=><Suspense fallback={null}><WorkspaceFigureTool {...options} key={version.id} taskId={currentTask(state).id} dataProtected={protectsData(run?.input)} onSave={(svg,identity)=>saveSvg(svg,{...identity,taskId:currentTask(state).id,derivedFromVersionId:version.id})} kind={kind} version={version} run={run} models={models} settings={d.settings[d.mode]} defaults={figureDefaults(state,currentTask(state),run?.input.settings[run.input.mode]||d.settings[d.mode])} base={API_BASE_DEFAULT} userId={account.user?.id} onOpenModels={onOpenModels} onClose={onClose}/></Suspense>}
      renderModels={({ management, onManage, initialView, headerTarget, intent, focusRole, onHosted }) => {
        const origin = intent || workspaceIntent(stateRef.current,models.userId);
        function bind(references,thinking) {
          const current=stateRef.current;
          if (!alive.current || current.selectedTaskId!==origin.taskId || !matchesIntent(origin,current,models.userId)) return;
          const draft=currentDraft(current), settings=draft.settings[origin.mode];
          const next={...settings,models:{...settings.models,...references},...(thinking && {thinking:{...settings.thinking,...thinking}})};
          if(origin.mode==='simple')rememberSimpleModels(API_BASE_DEFAULT,models.userId,next.models);
          dispatch({type:'EDIT_DRAFT',patch:{settings:{...draft.settings,[origin.mode]:next}}});
        }
        return slot(management ? <WorkspaceModelManager headerTarget={headerTarget} initialView={initialView} models={models}
          health={execution.health} onSignIn={account.onSignIn} onBind={bind}
          onUseApi={({role,reference,thinking})=>bind({[role]:reference},thinking && {[role]:{libraryModelId:reference.libraryModelId,options:thinking.options}})}/>
          : <WorkspaceModelConfig models={models} draft={d} path={path} editing={!!currentBranch(state).versionId || d.attachments.some(a=>a.purpose==='source')} focusRole={focusRole} onHosted={onHosted} onManage={onManage} onChange={next => {
        if (d.mode==='simple') rememberSimpleModels(API_BASE_DEFAULT,models.userId,next.models);
        dispatch({ type: 'EDIT_DRAFT', patch: { settings: { ...d.settings, [d.mode]: next } } });
      }}/>);}}
      renderOptimize={children=><WorkspaceOptimize key={account.user?.id} plusPlanName={plusPlanName} stateRef={stateRef} models={models} userId={account.user?.id} health={execution.health} sync={sync} dispatch={dispatch} plusEnabled={plusEnabled} plusSimulation={plus.catalog?.executionMode==='simulation'} onPlusMembership={plus.setMembership} onPlusRefresh={plus.refreshMembership}>{children}</WorkspaceOptimize>}
      renderAccount={(navigation={}) => slot(<WorkspaceAccountPage plusAccess={plusAccess} plusSummary={plusSummary} {...navigation} preview={preview} account={account} sync={sync} state={state} models={models} onExport={exportDraft}/>)}
      renderSettings={({focusSection} = {}) => slot(<WorkspaceDrawingSettings journal={currentJournal(state)} onJournalChange={selection=>dispatch({type:'SET_JOURNAL',taskId:currentTask(state).id,path,selection,sourceId:currentJournal(state).refineContext?.sourceId})} plus={plusEnabled?plus:null} focusSection={focusSection} target={refinementTarget(state)} userId={account.user?.id} base={API_BASE_DEFAULT} draft={d} path={path} editing={!!currentBranch(state).versionId || d.attachments.some(a=>a.purpose==='source')} models={models} onChange={next => dispatch({ type: 'EDIT_DRAFT', patch: { settings: { ...d.settings, [d.mode]: next } } })}/>)}
      renderPage={(page,onClose,onNavigate,options) => <HostedTrial.Provider value={tryHosted}><WorkspacePages {...options} availability={plus} onSaveSvg={saveSvg} key={options.pageId} page={page} onClose={onClose} onNavigate={onNavigate} account={account} models={models} health={execution.health} isAdmin={isAdmin} plusAccess={plusAccess} onPlusMembership={membership => plus.setMembership(account.user?.id, membership)}/></HostedTrial.Provider>}
    />

  </div></EntitlementProvider>;
}
