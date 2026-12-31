import { withSimpleModels } from './simpleRouting.js';
import { hasDialogLayer } from '../components/AccessibleDialog.jsx';
import { workspaceIntent, matchesIntent } from './workspaceIntent.js';
import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import { JournalRulePicker } from '../components/JournalEntry.jsx';
import { clearStudioReturn, studioReturn } from '../infographic/studioDrafts.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import { PanelLeft, ArrowLeft, ChevronLeft, X } from 'lucide-react';
import TaskSidebarRail from './TaskSidebarRail.jsx';
import { WorkspaceFooterSlot } from './WorkspaceFrame.jsx';
import TaskSidebar from './TaskSidebar.jsx';
import TaskComposer from './TaskComposer.jsx';
import useComposerViewport from './useComposerViewport.js';
import { useWorkspaceEntrance } from './useWorkspaceMotion.js';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import WorkspaceSegments from './WorkspaceSegments.jsx';
import WelcomeTypewriter from './WelcomeTypewriter.jsx';
import { currentTask, currentBranch, currentJournal, PATHS, currentDraft, hasRequirements, taskHasContent } from './workspaceState.js';
import { taskProject } from './workspaceJournal.js';
import { ACCOUNT_SETTINGS_SECTIONS } from './accountSettingsSections.js';
import { WIDE_WORKSPACE_PAGES, workspacePageId, workspacePageLabel } from './workspacePageIds.js';
import { media as layout } from '../../../../packages/design-tokens/src/index.ts';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Opened on demand from the composer, so it stays off the first-screen bundle.
const RatioCanvas = lazyWithRetry(() => import('./RatioCanvas.jsx'));
const ResultWorkspace = lazyWithRetry(() => import('./ResultWorkspace.jsx'));
const HomeTemplateCarousel = lazyWithRetry(() => import('./HomeTemplateCarousel.jsx'));
const InfographicStudio = lazyWithRetry(() => import('../infographic/InfographicStudio.jsx'));
const WorkspaceReferences = lazyWithRetry(() => import('./WorkspaceReferences.jsx'));
const WorkspaceSearch = lazyWithRetry(() => import('./WorkspaceSearch.jsx'));
const WorkspacePromptGuide = lazyWithRetry(() => import('./WorkspacePromptGuide.jsx'));
// Project category and 已搞定 controls render beside the title once they load.
const TaskHeaderMeta = lazyWithRetry(() => import('./TaskHeaderMeta.jsx'));

export default function TaskWorkspace({ simpleDefaults, library, availability, recovery, pendingQuotes, projectLock, refreshEntitlements, allowExtreme, onUpgrade, projectFull, onSaveSvg, onComposePanels, onMapTable, plusEnabled=false, plusPlanName='Plus', plusSummary=null, navigation, state, dispatch, onDeleteTask, onSubmit, onFiles, busy = false, uploadError = '', missingOriginal, onRestoreOriginal, saveStatus = '', user = null, onSignIn, onSignOut, onAccountSettings, accountPending = false, renderModels, renderRecovery, renderSettings, renderOptimize, renderPage, renderAccount, isAdmin = false, plusAccess = isAdmin, renderSvgEditor, renderFigureTool, onDownload, onCloseUnaccepted, headerTools, executionProgress, presentationOnly = false }) {
  const [blankTask, setBlankTask] = useState(null);
  const captionDrafts = useRef(new Map());
  const task = currentTask(state), branch = currentBranch(state);
  const nickname = user?.name?.trim();
  const [welcomeStoppedTasks, setWelcomeStoppedTasks] = useState(() => new Set());
  const stopWelcome = () => setWelcomeStoppedTasks(ids => ids.has(task.id) ? ids : new Set(ids).add(task.id));
  const draft = currentDraft(state);
  const welcomeStopped = welcomeStoppedTasks.has(task.id) || hasRequirements(draft);
  const [collapsed, setCollapsed] = useState(false), [mobile, setMobile] = useState(false), [mobileOpen, setMobileOpen] = useState(false);
  const [modelHeaderTarget, setModelHeaderTarget] = useState(null);
  const shellRef = useComposerViewport(mobile);
  const composerDialogTriggerRef = useRef(null);
  const searchTriggerRef = useRef(null);
  const searchStateRef = useRef({query:'', archived:false});
  const [panel, setPanel] = useState(null), [localPage, setPageState] = useState('workspace');
  function openInfographic(template) {
    if (!panel) composerDialogTriggerRef.current = document.activeElement;
    setPanel({template});
  }
  const page = navigation?.route.page || localPage;
  const [accountSection, setAccountSection] = useState(navigation?.route.accountSection || null);
  const accountHeadingRef = useRef(null);
  const [modelView, setModelView] = useState(null), [settingsTarget, setSettingsTarget] = useState(null);
  const [modelIntent,setModelIntent] = useState(null);
  const [modelRole,setModelRole] = useState(null);
  const canReturn = modelIntent?.taskId===task.id && matchesIntent({...modelIntent,draftRevision:draft.revision},state,user?.id);
  function manageModels(role, connect=false) {
    setModelIntent({...workspaceIntent(state,user?.id),role:role || modelRole});
    setPanel(null);
    setPage('models');
    if (connect) setModelView('connect');
  }
  function backToTask() {
    setPage('workspace');
    if (page==='models' && canReturn) {
      setModelRole(modelIntent.role);
      setPanel('models');
    }
    setModelIntent(null);
  }
  const profile=taskProject(state,task)?.visualProfile;
  const styleLock=profile && (task.customVisualProfile ? ui('本图自定义') : projectLock ? ui('继承项目') : ui('本次暂停'));
  const journal = panel === 'settings' && settingsTarget?.journalId && currentJournal(state);
  const [modelVisit, setModelVisit] = useState(0);
  const [pageTool, setPageTool] = useState(null);
  const [composerFocus, setComposerFocus] = useState(null);
  function setPage(target) { const next = workspacePageId(target) || 'workspace'; if (navigation) navigation.navigate(next); else setPageState(next); setModelView(null); setPageTool(null); setAccountSection(null); }
  function changeAccountSection(next) {
    const previous = accountSection;
    setAccountSection(next);
    if (mobile) requestAnimationFrame(() => {
      const scroller = shellRef.current?.querySelector('.tw-settings-page');
      if (scroller) scroller.scrollTop = 0;
      if (next) accountHeadingRef.current?.focus({preventScroll:true});
      else shellRef.current?.querySelector(`[data-settings-section="${previous}"]`)?.focus({preventScroll:true});
    });
  }
  useEffect(() => {
    if (!navigation) return;
    setAccountSection(navigation.route.accountSection || null);
    if (navigation.route.page !== 'workspace') setPanel(null);
    setMobileOpen(false);
    if (navigation.route.composerAction) setComposerFocus({action:navigation.route.composerAction});
  }, [navigation?.route.href]);
  // Clear the previous task's dialog before applying any saved return intent.
  useEffect(() => { setPanel(null); }, [state.selectedTaskId]);
  useEffect(() => {
    if (presentationOnly || page !== 'workspace') return;
    function restoreStudio() {
      const intent = studioReturn(user?.id);
      if (!intent || !state.tasks.some(t => !t.deleted && t.id === intent.taskId && (t.projectId || null) === intent.projectId)) return;
      if (intent.taskId !== task.id) {
        dispatch({type:'SELECT_TASK', id:intent.taskId});
        return;
      }
      clearStudioReturn(user?.id);
      refreshEntitlements?.();
      setPanel({template:intent.templateId});
    }
    restoreStudio();
    window.addEventListener('pageshow', restoreStudio);
    return () => window.removeEventListener('pageshow', restoreStudio);
  }, [presentationOnly, page, user?.id, task.id, task.projectId, state.tasks]);
  const mobileSettings = mobile && page === 'account';
  const accountSectionTitle = ACCOUNT_SETTINGS_SECTIONS.find(section => section.id === accountSection)?.label;
  const deleteTriggerRef=useRef(null);
  const [deletion,setDeletion]=useState(null),[deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState('');
  const askDelete=onDeleteTask&&!busy?(t,trigger)=>{deleteTriggerRef.current=trigger;setDeletion({id:t.id,title:t.title});setDeleteError('');}:null;
  async function confirmDelete(){setDeleting(true);setDeleteError('');try{await onDeleteTask(deletion.id);setDeletion(null);}catch(error){setDeleteError(error.message);}finally{setDeleting(false);}}
  const [rename, setRename] = useState(null), [title, setTitle] = useState('');
  useEffect(() => {
    const media = window.matchMedia(layout.compact);
    const update = () => { setMobile(media.matches); if (!media.matches) setMobileOpen(false); };
    update(); media.addEventListener('change', update); return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (presentationOnly) return;
    const key = e => {
      if (e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      if (!panel && !hasDialogLayer() && !document.querySelector('[role="dialog"][aria-modal="true"]')) openSearch();
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [presentationOnly,panel]);
  useEffect(() => {
    if (!composerFocus) return;
    // Reveal the existing controls, then focus one. Never click an action.
    shellRef.current?.querySelector('.tw-composer textarea')?.focus({preventScroll:true});
    const frame = requestAnimationFrame(() => shellRef.current?.querySelector(`[data-composer-action="${composerFocus.action}"]`)?.focus({preventScroll:true}));
    return () => cancelAnimationFrame(frame);
  }, [composerFocus]);
  function toggleSidebar(next) {
    setCollapsed(next);
    requestAnimationFrame(() => {
      // Restore focus after replacing the sidebar, without stealing a newer menu/input focus.
      if (document.activeElement === document.body) document.querySelector(next ? '.tw-rail [data-sidebar-toggle="expand"]' : '.tw-sidebar [data-sidebar-toggle="collapse"]')?.focus();
    });
  }
  const accountActions = {
    onPlans: (plusAccess || !user || availability?.status === 'error') && renderPage ? () => { setMobileOpen(false); setPage('plus'); } : undefined,
    onAdmin: isAdmin ? () => { setMobileOpen(false); setPage('admin'); } : undefined,
    onPlus: plusAccess ? () => { setMobileOpen(false); setPage('plus'); } : undefined,
    plusSummary: plusAccess ? plusSummary : null,
    onSignIn: onSignIn && (() => { setMobileOpen(false); onSignIn(); }),
    onSignOut: onSignOut && (() => { setMobileOpen(false); onSignOut(); }),
    onAccountSettings: (renderAccount || onAccountSettings) && (() => { setMobileOpen(false); if (renderAccount) setPage('account'); else onAccountSettings(); }),
  };
  const hasStarted = task.runs.length > 0 || (task.path === 'svg' && blankTask === task.id);
  const entityBindings = projectLock && !task.customVisualProfile ? profile?.entityBindings?.filter(item => item.color && item.label) : undefined;
  const showWelcome = !hasStarted && task.automaticTitle && !task.done && !welcomeStopped;
  useWorkspaceEntrance(shellRef, !presentationOnly && page === 'workspace' && showWelcome && !task.deleted);
  const settings = draft.settings[draft.mode];
  const selectedIds = settings.retrievalSetting === 'manual' ? settings.manualReferenceIds || [] : [];
  const canReference = !task.deleted && !branch.versionId && !draft.attachments.some(file => file.purpose === 'source');
  function openGallery(tab, event) {
    composerDialogTriggerRef.current = mobileOpen ? shellRef.current?.querySelector('[data-sidebar-toggle="open"]') : event?.currentTarget || document.activeElement;
    setMobileOpen(false);
    setPanel(tab);
  }
  const openTemplates = (event, infographic) => openGallery(infographic ? 'infographics' : 'templates', event);
  function applyGalleryChoice(update) {
    if (update(state, dispatch) === false) return;
    setPanel(null);
    setPage('workspace');
  }
  function setReferences(ids, figureTypeId) {
    const next = { ...settings, manualReferenceIds:ids, retrievalSetting:ids.length ? 'manual' : 'auto' };
    if (!next.figureTypeId && figureTypeId) next.figureTypeId = figureTypeId;
    dispatch({ type:'EDIT_DRAFT', patch:{ settings:{...draft.settings, [draft.mode]:next} } });
    if (page !== 'workspace') setPage('workspace');
  }
  const attachReference = canReference ? template => {
    const id = template.sourceReferenceId;
    if (!selectedIds.includes(id) && selectedIds.length < 10) setReferences([...selectedIds,id], template.figureTypeId);
    setPanel(null);
  } : undefined;
  const galleryProps = {
    selectedIds, onInfographic: openInfographic, onReference: attachReference,
    onApply: template => applyGalleryChoice(() => dispatch({type:'APPLY_TEMPLATE', template})),
  };
  function openComposerPanel(next, event) {
    composerDialogTriggerRef.current = event.currentTarget;
    setSettingsTarget(null);
    setPanel(next);
  }
  function openSearch(event) {
    searchTriggerRef.current = event?.currentTarget || document.activeElement;
    setPanel('search');
  }
  function selectSearchResult(target) {
    setMobileOpen(false);
    setPanel(target.panel || null);
    if (target.taskId) dispatch({type:'SELECT_TASK', id:target.taskId});
    if (target.path) dispatch({type:'SET_PATH', path:target.path});
    setPage(target.page || 'workspace');
    setModelView(target.view || null);
    if (target.page) setModelVisit(visit => visit + 1);
    setPageTool(target.tool || null);
    setSettingsTarget(target.panel === 'settings' ? target : null);
    if (target.composer) setComposerFocus({action:target.composer});
    if (target.panel) composerDialogTriggerRef.current = shellRef.current?.querySelector('.tw-topbar [data-sidebar-toggle="open"], .tw-brand [data-workspace-search], .tw-rail [data-workspace-search]');
    if (workspacePageId(target.page) === 'account' && !renderAccount) onAccountSettings?.();
  }
  const sidebar = <TaskSidebar pendingQuotes={pendingQuotes} projectFull={projectFull} onGallery={openTemplates} onComposePanels={onComposePanels} page={page} state={state} dispatch={dispatch} onClose={() => mobile ? setMobileOpen(false) : toggleSidebar(true)} onSearch={openSearch} onNavigate={next => { setPage(next); setMobileOpen(false); }} onDelete={askDelete} onRename={t => { setRename(t); setTitle(t.title); }} {...accountActions} accountPending={accountPending} user={user} mobile={mobile} />;
  // Figure tools open the model dialog over the result instead of leaving the page.
  const figureContext = { onOpenModels: renderModels ? () => { composerDialogTriggerRef.current = null; setSettingsTarget(null); setPanel('models'); } : undefined };
  const renderComposer = (optimization = {}) => <TaskComposer entityBindings={entityBindings} availability={availability} recovery={recovery} styleLock={styleLock} library={library} guest={!user && !!onSignIn} allowExtreme={allowExtreme} onUpgrade={onUpgrade} onGallery={canReference ? event=>openGallery('papers',event) : undefined} onMapTable={onMapTable} plusEnabled={plusEnabled} plusPlanName={plusPlanName} plusSummary={plusAccess ? plusSummary : null} onOpenPlus={plusAccess ? () => setPage('plus') : undefined} onInputStart={stopWelcome} mobile={mobile} toolDialogOpen={panel === 'models' || panel === 'settings' || panel === 'prompt-guide' || panel === 'papers'} key={`${task.id}:${task.path}`} state={withSimpleModels(state,simpleDefaults)} dispatch={dispatch} onSubmit={onSubmit} onFiles={onFiles} busy={busy} uploadError={uploadError} missingOriginal={missingOriginal} onRestoreOriginal={onRestoreOriginal} saveStatus={saveStatus} onModels={(event,role) => { setModelRole(role); openComposerPanel('models', event); }} onSettings={event => openComposerPanel('settings', event)} onPromptGuide={event => openComposerPanel('prompt-guide', event)} onOptimize={optimization.start} optimizing={optimization.optimizing} optimizationContent={optimization.content} />;
  const composer = renderOptimize ? <div className="tw-optimization-host" key={`${task.id}:${task.path}`}>{renderOptimize(renderComposer)}</div> : renderComposer();
  function navigate(path) {
    dispatch({ type: 'SET_PATH', path });
  }
  return <div ref={shellRef} className={`tw-shell ${collapsed ? 'tw-collapsed' : ''} ${mobile && mobileOpen ? 'tw-mobile-nav-open' : ''}`}>
    {!mobile && (!collapsed ? sidebar : <TaskSidebarRail
      onGallery={openTemplates} onExpand={() => toggleSidebar(false)} onSearch={openSearch}
      onCreate={() => { if (dispatch({ type: 'CREATE_TASK', fresh:true }) !== false) setPage('workspace'); }}
      onModels={() => setPage('models')} onNavigate={setPage}
      {...accountActions} accountPending={accountPending} user={user} page={page}
    />)}
    <main inert={mobile && mobileOpen ? true : undefined} className={`tw-main ${!hasStarted && page === 'workspace' ? 'tw-empty' : ''}`}>
      {mobileSettings ? <header className="tw-topbar tw-mobile-settings-topbar" data-settings-view={accountSection ? 'detail' : 'index'}>
        {accountSection ? <button type="button" className="tw-settings-header-button" aria-label={ui("返回账户设置")} onClick={() => changeAccountSection(null)}><ChevronLeft size={24} aria-hidden="true"/></button> : <span aria-hidden="true"/>}
        <h1 ref={accountHeadingRef} tabIndex={-1}>{accountSectionTitle || ui('账户设置')}</h1>
        {!accountSection ? <button type="button" className="tw-settings-header-button" aria-label={ui("关闭账户设置，返回任务")} onClick={() => setPage('workspace')}><X size={22} aria-hidden="true"/></button> : <span aria-hidden="true"/>}
      </header> : <header className={`tw-topbar ${page !== 'workspace' ? 'tw-management-topbar' : ''} ${page === 'models' ? 'tw-models-topbar' : ''}`}>{mobile && <button type="button" className="tw-icon" aria-label={ui("打开侧边栏")} data-sidebar-toggle="open" onClick={() => setMobileOpen(true)}><PanelLeft size={21} /></button>}
        {page === 'workspace' ? <div className="tw-title"><h1>{task.automaticTitle && task.title === '新任务' ? ui(task.title) : task.title}</h1>{!presentationOnly && !task.deleted && taskHasContent(task) && <Suspense fallback={null}><TaskHeaderMeta styleLock={styleLock} locked={projectLock && !task.customVisualProfile} canFinish={task.runs.some(run => run.status === 'succeeded')} onComposePanels={onComposePanels && (id => onComposePanels(id, true))} taskId={task.id} projectId={task.projectId || null} done={!!task.done} projects={state.projects} dispatch={dispatch} /></Suspense>}</div> : <h1>{ui(workspacePageLabel(page))}</h1>}{task.archived && page === 'workspace' && <button type="button" className="tw-text-button" onClick={() => dispatch({ type: 'ARCHIVE' })}>{ui('恢复已归档任务')}</button>}
        {page !== 'workspace' && <button type="button" className="tw-text-button" onClick={backToTask}><ArrowLeft size={16} />{page==='models' && canReturn ? ui('返回任务配置') : ui('返回任务')}</button>}
        {page === 'workspace' && <WorkspaceSegments className="tw-paths" label={ui("创作路径")} value={task.path} onChange={navigate} options={Object.entries(PATHS).map(([path, label]) => ({ value: path, label, suffix: task.activeRunId && task.runs.find(r => r.id === task.activeRunId)?.path === path ? <span className="tw-path-running" aria-label={ui("执行中")} /> : null }))} />}
        {page === 'models' && <div className="tw-model-header-actions" ref={setModelHeaderTarget} />}
        {headerTools && <div className="tw-header-tools">{headerTools}</div>}
      </header>}
      {page !== 'workspace' ? <div key={`${page}:${modelView || ""}:${modelVisit}:${pageTool || ""}`} data-settings-view={page === 'account' ? (accountSection ? 'detail' : 'index') : undefined} className={`tw-page ${WIDE_WORKSPACE_PAGES.has(page) ? 'tw-page-wide' : ''} ${page === 'account' ? 'tw-settings-page' : ''}`}><div className="tw-page-body">{page === 'models' ? renderModels?.({ management: true, intent:canReturn ? {...modelIntent,draftRevision:draft.revision} : null, headerTarget: modelHeaderTarget, initialView: modelView, onClose: () => setPage('workspace') }) : page === 'account' && renderAccount ? renderAccount({mobile,section:accountSection,onSectionChange:changeAccountSection,onOpenPlus:plusAccess?()=>setPage('plus'):undefined,onOpenTask:id=>{if(state.tasks.some(t=>t.id===id&&!t.deleted)){dispatch({type:'SELECT_TASK',id});setPage('workspace');}}}) : renderPage?.(workspacePageLabel(page), () => setPage('workspace'), setPage, {pageId:page, initialTool:pageTool, navigation, tasks:state.tasks, onSelectTask:id=>selectSearchResult({taskId:id})})}</div></div>
        : task.deleted ? <div className="tw-empty-body"><p role="status">{ui('此任务由旧版本移除，内容仍保留。')}</p><button type="button" onClick={()=>dispatch({type:'RESTORE_TASK'})}>{ui('恢复任务')}</button><button type="button" disabled={!askDelete} onClick={()=>askDelete(task)}>{ui('彻底删除')}</button></div> : !hasStarted ? <div className="tw-empty-body"> {showWelcome && <>
          <div className="tw-welcome"><WelcomeTypewriter key={task.id} nickname={nickname} stopped={presentationOnly} paused={Boolean(panel || mobileOpen)} /></div>
          <Suspense fallback={<div className="tw-template-deck" aria-busy="true" />}><HomeTemplateCarousel key={task.id} mobile={mobile} stopped={presentationOnly} paused={Boolean(panel || mobileOpen)} {...galleryProps} onGallery={openTemplates} /></Suspense>
        </>}{settings.ratio !== 'auto' && <Suspense fallback={null}><RatioCanvas ratio={settings.ratio}/></Suspense>}{composer}
          {task.path === 'svg' && renderSvgEditor && <button type="button" className="tw-start-blank" onClick={() => setBlankTask(task.id)}>{ui('打开空白矢量画布')} <span aria-hidden="true">→</span></button>}
        </div> : <><Suspense fallback={<div className="tw-results" aria-busy="true" />}><ResultWorkspace captionDrafts={captionDrafts.current} onComposePanels={onComposePanels && (() => onComposePanels(task.projectId, true))} executionProgress={executionProgress} renderRecovery={renderRecovery} userId={user?.id} key={`${task.id}:${task.path}`} state={state} dispatch={dispatch} renderSvgEditor={renderSvgEditor && (version => renderSvgEditor(version, { ...figureContext, entityBindings }))} renderFigureTool={renderFigureTool && ((kind, version, run, onClose, options) => renderFigureTool(kind, version, run, onClose, { ...figureContext, ...options }))} onDownload={onDownload} onCloseUnaccepted={!busy ? onCloseUnaccepted : null} /></Suspense><div className="tw-docked">{composer}</div></>}
      {!presentationOnly && <WorkspaceFooterSlot activeCanvas={page === 'workspace' && hasStarted && !task.deleted} />}
    </main>
    {panel?.template && <Suspense fallback={null}>
      <InfographicStudio key={JSON.stringify([user?.id,task.id,task.projectId,panel.template])} templateId={panel.template} ownerTaskId={task.id} returnFocusRef={composerDialogTriggerRef}
        projectId={task.projectId} projectVisualProfile={task.customVisualProfile ? undefined : taskProject(state,task)?.visualProfile}
        onBack={()=>setPanel('infographics')} onClose={()=>setPanel(null)} userId={user?.id}
        onSaveSvg={onSaveSvg && (async (svg,identity)=>{
          await onSaveSvg(svg,identity);
          if (page!=='workspace') setPage('workspace');
        })}/>
    </Suspense>}
    {['templates','papers','infographics','journalStyles'].includes(panel) && <Suspense fallback={null}>
      <WorkspaceReferences {...galleryProps} key={task.id} initialTab={panel} userId={user?.id} returnFocusRef={composerDialogTriggerRef}
        onApplyJournalStyle={task.deleted ? undefined : applyGalleryChoice} onClose={()=>setPanel(null)}
        onChange={canReference ? setReferences : undefined} />
    </Suspense>}
    {mobile && mobileOpen && <div inert={panel === 'search' || deletion ? true : undefined} aria-hidden={panel === 'search' || deletion ? true : undefined}><WorkspaceDialog title={ui("任务导航")} className="tw-mobile-nav-dialog" backdropClassName="tw-mobile-nav-backdrop" onClose={() => setMobileOpen(false)}>{sidebar}</WorkspaceDialog></div>}
    {panel === 'search' && <Suspense fallback={null}><WorkspaceSearch tasks={state.tasks} searchStateRef={searchStateRef} returnFocusRef={searchTriggerRef} onClose={() => setPanel(null)} onSelect={selectSearchResult}
      capabilities={{isAdmin, plus:plusAccess, models:!!renderModels, settings:!!renderSettings && !task.deleted, account:!!(renderAccount || onAccountSettings), pages:!!renderPage, svg:!!renderSvgEditor && !task.deleted, composer:!task.deleted && !busy, optimize:!!renderOptimize && !task.activeRunId}} /></Suspense>}
    {deletion && <WorkspaceDialog title={ui("彻底删除任务")} returnFocusRef={deleteTriggerRef} onClose={()=>{if(!deleting)setDeletion(null);}}>
      <p>{ui('确定彻底删除“')}{deletion.title}{ui('”吗？')}</p><p>{ui('任务的草稿、执行记录、结果版本和关联恢复副本将被删除，无法恢复。其他任务共用的文件会保留，已下载或自行导出的文件不受影响。')}</p>
      {deleteError && <p role="alert">{deleteError}</p>}
      <div className="tw-delete-actions"><button type="button" data-autofocus disabled={deleting} onClick={()=>setDeletion(null)}>{ui('取消')}</button><button type="button" className="tw-danger" disabled={deleting} onClick={confirmDelete}>{deleting?ui('正在彻底删除…'):ui('彻底删除')}</button></div>
    </WorkspaceDialog>}
    {rename && <WorkspaceDialog title={ui("重命名任务")} onClose={() => setRename(null)}><form onSubmit={e => { e.preventDefault(); dispatch({ type: 'RENAME', taskId: rename.id, title, baseTitle: rename.title }); setRename(null); }}><ControlField className="tw-field" label={<>{ui('任务名称')}</>}><input data-autofocus value={title} maxLength={120} onChange={e => setTitle(e.target.value)} /></ControlField><button type="submit" className="tw-primary">{ui('保存名称')}</button></form></WorkspaceDialog>}
    {panel === 'models' && <WorkspaceDialog title={ui("模型配置")} returnFocusRef={composerDialogTriggerRef} onClose={() => setPanel(null)}>{renderModels?.({ management: false, focusRole:modelRole, onClose: () => setPanel(null), onManage:manageModels,
      onHosted:()=>{setPanel(null); if (!user) return onSignIn?.(); if (!plusEnabled || !plusSummary?.active) return setPage('plus');
        dispatch({type:'EDIT_DRAFT',patch:{settings:{...draft.settings,[draft.mode]:{...settings,plusMode:'fast'}}}});} })}</WorkspaceDialog>}
    {panel === 'settings' && (journal
      ? <Suspense fallback={<span role="status">{ui('正在打开期刊书架…')}</span>}>
          <JournalRulePicker initialJournalId={settingsTarget.journalId} value={journal.selection}
            inherited={journal.inherited} figureTypeId={journal.figureTypeId} refineContext={journal.refineContext}
            outputFormat={task.path} returnFocusRef={composerDialogTriggerRef} onClose={() => setPanel(null)}
            onChange={selection => dispatch({type:'SET_JOURNAL',taskId:task.id,path:task.path,selection,sourceId:journal.refineContext?.sourceId})}/>
        </Suspense>
      : <WorkspaceDialog title={ui("绘图设置")} returnFocusRef={composerDialogTriggerRef} onClose={() => setPanel(null)}>{renderSettings?.({focusSection:settingsTarget?.section})}</WorkspaceDialog>)}
    {panel === 'prompt-guide' && <Suspense fallback={null}><WorkspacePromptGuide onInsert={example => {
      dispatch({ type:'EDIT_DRAFT', patch:{ text:[draft.text, example].filter(Boolean).join('\n\n') } });
      setPanel(null);
    }} path={task.path} returnFocusRef={composerDialogTriggerRef} onClose={() => setPanel(null)} /></Suspense>}
  </div>;
}
