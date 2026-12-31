import { TierBadge, useEntitlements } from '../plus/EntitlementContext.jsx';
import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import './workspaceResults.css';
import { journalLabel } from '../lib/journalNames.js';
import DownloadChoices from '../components/DownloadChoices.jsx';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { RouteLoading } from '../components/ErrorBoundary.jsx';
import { History, Columns2, Download, LoaderCircle, FileImage, AlertCircle, ArrowRight, FileOutput, Layers, ClipboardCheck, Captions } from 'lucide-react';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import RatioCanvas from './RatioCanvas.jsx';
import FigureViewport, { PreviewLoading } from './FigureViewport.jsx';
import InfoTip from '../components/InfoTip.jsx';
import GenerationCanvas from './GenerationCanvas.jsx';
import GenerationProgressPanel from './GenerationProgressPanel.jsx';
import { currentTask, currentBranch, figureDefaults, selectedVersion, groupLabel, versionLabel, activeRun, currentDraft, canRestoreRun, PATHS } from './workspaceState.js';
import { thumbnailSrc, thumbnailFallback } from '../lib/thumbnailSource.js';

// Execution details pull the model catalog and run evidence; load them when the dialog opens.
const WorkspaceExecutionDetails = lazyWithRetry(() => import('./WorkspaceExecutionDetails.jsx'));
// Only vector results that report an engine or source load this.
const VectorSourceActions = lazyWithRetry(() => import('./VectorSourceActions.jsx'));

function Preview({ version, className = '' }) {
  const [failed, setFailed] = useState(false);
  return <div className={`tw-image-view ${className}`}>{version.loadError ? <p role="status">{version.loadError}</p>
    : !version.url ? <PreviewLoading />
      : failed ? <p role="alert">{ui('此版本预览加载失败，原记录仍保留。')}<button type="button" onClick={() => setFailed(false)}>{ui('重新载入')}</button></p>
        : <img key={version.id} src={version.url} alt={versionLabel(version, true)} decoding="async" onError={() => setFailed(true)} />}</div>;
}
// Every version of the task with its location, in one pass (locating each id
// separately made this quadratic in the number of versions).
function taskVersions(task) {
  const seen = new Set(), list = [];
  for (const [path, branch] of Object.entries(task.branches)) for (const group of branch.groups) for (const candidate of group.candidates) for (const version of candidate.versions) {
    if (seen.has(version.id)) continue;
    seen.add(version.id);
    list.push({ ...version, path, groupId: group.id, groupNumber: group.number, groupLabel: groupLabel(task, group), candidateId: candidate.id, candidateLabel: candidate.label });
  }
  return list;
}
const figurePanels = ['preflight', 'publication', 'layers', 'caption'];

export default function ResultWorkspace({ tier, onUpgrade, state, dispatch, renderSvgEditor, renderFigureTool, onDownload, onCloseUnaccepted, userId, renderRecovery, executionProgress }) {
  const t = currentTask(state), b = currentBranch(state), v = selectedVersion(state), running = activeRun(state);
  const [panel, setPanel] = useState(null), [compareId, setCompareId] = useState(''), [exportPreset, setExportPreset] = useState(null);
  const [vision, setVision] = useState(null);
  // A late sync can replace the selected version even while a report is open.
  // Unmount the old request before it can display or download another file.
  const [toolVersion, setToolVersion] = useState(null);
  useEffect(() => {
    if (toolVersion && toolVersion !== v?.id) {
      setToolVersion(null); setExportPreset(null);
      setPanel(p => figurePanels.includes(p) ? null : p);
    }
  }, [toolVersion, v?.id]);
  const versionRun = t.runs.find(r => r.id === v?.runId);
  const input = versionRun?.input;
  const journal = v && journalLabel(figureDefaults(state, t, input?.settings[input.mode]).journalSelection);
  const [downloading,setDownloading]=useState(false);
  const [progressOpen,setProgressOpen]=useState(false);
  const progressTrigger = useRef(null), progressPanelId = useId();
  const currentRun = running?.path === t.path && (running.groupId === b.groupId || !running.accepted && !v) ? running : null;
  const showGeneration = currentRun && !v;
  const editableCanvas = !showGeneration && t.path === 'svg' && !!renderSvgEditor && !v?.loadError;
  useEffect(() => setProgressOpen(false), [t.id, t.path, currentRun?.id]);
  function closeProgress(restoreFocus) { setProgressOpen(false); if (restoreFocus) progressTrigger.current?.focus({ preventScroll: true }); }
  async function download(mode){if(downloading)return;setDownloading(true);try{if(globalSite) await onDownload(v); else await onDownload(v,mode);}finally{setDownloading(false);}}
  const group = b.groups.find(g => g.id === b.groupId);
  const candidate = group?.candidates.find(c => c.id === b.candidateId);
  const latest = running || t.runs.filter(r => r.path === t.path).at(-1);
  const versions = useMemo(() => taskVersions(t), [t]);
  const versionById = useMemo(() => new Map(versions.map(item => [item.id, item])), [versions]);
  const compare = (compareId !== v?.id && versionById.get(compareId)) || versionById.get(v?.parentId || v?.derivedFromVersionId) || versions.find(item => item.id !== v?.id);
  function open(next) {
    setToolVersion(figurePanels.includes(next) ? v.id : null);
    setExportPreset(null); setProgressOpen(false); dispatch({ type: 'INTERACT' }); setPanel(next);
  }
  function showVersion(id) { dispatch({ type: 'VIEW', versionId: id }); setPanel(null); }
  const status = running ? `${PATHS[running.path]} · ${running.stage}` : latest ? latest.kind === 'edit' ? latest.stage || ui('手工编辑已保存') : ui('本次执行完成') : '';
  const restoreConflict = !canRestoreRun(t, latest);
  const expected = group?.expected || 0;
  const missing = Math.max(0, expected - (group?.candidates.length || 0));
  const availableVersionId=b.unreadVersionId||group?.candidates[0]?.versions.at(-1)?.id;
  // The editor header has its own export while the SVG canvas is open.
  const access=useEntitlements(tier,onUpgrade);
  const captionAllowed=access.entitlements.bilingualCaptionCheck;
  const figureExport = !!renderFigureTool && !!v && (v.format === 'png' || !editableCanvas), figureLayers = !!renderFigureTool && v?.format === 'png';
  const restoreHintId = useId();
  const ready = currentRun && v?.provisional && v.runId === currentRun.id;
  const unread = versionById.get(b.unreadVersionId);
  const refined = unread?.number === 2 && versionById.get(unread.parentId)?.provisional;
  const newVersion = b.unreadVersionId && <button type="button" className="tw-new-version" onClick={() => showVersion(b.unreadVersionId)}>{refined ? ui('评审优化版 v2 已就绪') : ui('有新版本可查看')}<ArrowRight size={14} /></button>;
  const details = <button type="button" onClick={() => open('execution')}>{ui('执行详情')}</button>;
  return <section className={`tw-results ${editableCanvas ? 'is-editing' : ''}`} aria-label={ui("绘图结果")}>
    {latest?.status === 'failed' ? <div className="tw-run-status is-error" role="status">
      <div className="tw-run-message">
        <AlertCircle size={16} aria-hidden="true" />
        <div>
          <div className="tw-run-error">{latest.error}</div>
          <div className="tw-restore-hint" id={restoreHintId}>{restoreConflict ? ui('当前草稿已有新内容；原要求保留在执行详情，不会覆盖。') : ui('先恢复草稿，再由你决定是否重新执行。')}</div>
        </div>
      </div>
      <div className="tw-run-actions">
        {newVersion}
        {details}
        <button type="button" aria-describedby={restoreHintId} disabled={restoreConflict} onClick={() => dispatch({ type: 'RESTORE_RUN', runId: latest.id })}>{ui('恢复本次输入')}</button>
      </div>
    </div> : latest && latest.kind !== 'edit' && <div className="tw-run-status" role="status">
      {ready ? <span className="tw-draft-ready">{ui('首版已就绪 · 后台自动评审优化中…')}</span> : <>{running ? <LoaderCircle size={16} className="tw-spin" /> : <span className="tw-status-dot" />}
      <span>{status}</span></>}
      {running?.accepted && (running.path !== t.path || running.groupId !== b.groupId) && <button type="button" onClick={() => { dispatch({ type: 'SET_PATH', path: running.path }); dispatch({ type: 'VIEW_GROUP', id: running.groupId }); }}>{ui('查看本次结果')}</button>}
      {newVersion}
      {running?.execution && !running.accepted && !running.execution.jobId && onCloseUnaccepted && <button type="button" onClick={onCloseUnaccepted}>{ui('取消未接收提交')}</button>}
      {currentRun && <button type="button" ref={progressTrigger} className="tw-stage-trigger" aria-expanded={progressOpen} aria-controls={progressPanelId} onClick={() => setProgressOpen(value => !value)}>{ui('阶段记录')}</button>}
      {details}
    </div>}
    <div className="tw-result-toolbar">
      {!!b.groups.length && <ControlField label={<span className="tw-sr">{ui('生成组')}</span>}><MenuSelect aria-label={ui("生成组")} value={b.groupId || ''} onChange={e => dispatch({ type: 'VIEW_GROUP', id: e.target.value })}>{b.groups.map(g => <option value={g.id} key={g.id}>{groupLabel(t, g)}</option>)}</MenuSelect></ControlField>}
      {v && <span className="tw-version-label">{versionLabel(v)}<small>{v.format.toUpperCase()}</small></span>}
      {!globalSite && v && <span className="tw-version-journal">AI 生成</span>}
      {journal && <span className="tw-version-journal" title={journal}>{journal}</span>}
      {v && (v.vectorEngineUsed || v.vectorInputSyntax || v.sourceCode) && <Suspense fallback={null}><VectorSourceActions engine={v.vectorEngineUsed} syntax={v.vectorInputSyntax} source={v.sourceCode} omitted={v.sourceSyncOmitted} stem={`Tuyan-${v.candidateLabel}-v${v.number}`} /></Suspense>}
      <div className="tw-toolbar-spacer" />
      {v && !v.loadError && <div className="tw-result-actions">
        {latest?.kind === 'edit' && <button type="button" onClick={() => open('execution')}><span>{ui('执行详情')}</span></button>}
        <button type="button" aria-label={ui('版本')} title={ui('版本')} onClick={() => open('versions')}><History size={16} /><span>{ui('版本')}</span></button>
        <button type="button" aria-label={ui('比较')} title={ui('比较')} onClick={() => open('compare')} disabled={versions.length < 2}><Columns2 size={16} /><span>{ui('比较')}</span></button>
        {figureLayers && <button type="button" aria-label={ui("图层编辑")} onClick={() => open('layers')}><Layers size={16} aria-hidden="true" /><span>{ui('图层编辑')}</span></button>}
        {figureExport && <button type="button" aria-label={ui("投稿预检")} onClick={() => open('preflight')}><ClipboardCheck size={16} aria-hidden="true" /><span>{ui('投稿预检')}</span></button>}
        {figureExport && <button type="button" aria-label={ui("出版级导出")} className="tw-publication-trigger" onClick={() => open('publication')}><FileOutput size={16} aria-hidden="true" /><span>{ui('出版级导出')}</span></button>}
        {figureExport && <button type="button" aria-label={ui("图注与核对")} onClick={() => captionAllowed ? open('caption') : access.onUpgrade('pro','bilingual_caption_check')}><Captions size={16} aria-hidden="true"/><span>{ui('图注与核对')}</span>{!captionAllowed && <TierBadge tier="pro"/>}</button>}
        {!globalSite && onDownload
          ? <DownloadChoices onDownload={download} busy={downloading} groupLabel={`下载 ${v.format.toUpperCase()}`}/>
          : onDownload || !globalSite ? <button type="button" disabled={downloading || !onDownload} onClick={download}><Download size={16} /><span>{downloading?ui('准备下载…'):`${ui('下载')} ${v.format.toUpperCase()}`}</span></button> : <a href={v.url} download={`Tuyan-${v.candidateLabel}-v${v.number}.${v.format}`}><Download size={16} /><span>{ui('下载')} {v.format.toUpperCase()}</span></a>}
      </div>}
    </div>
    {!latest && newVersion}
    <div className={`tw-canvas ${v ? 'has-figure' : ''} ${editableCanvas ? 'is-editing' : ''} ${showGeneration ? 'is-generating' : ''}`}>
      {showGeneration ? <GenerationCanvas key={currentRun.id} run={currentRun} taskId={t.id} progress={executionProgress} /> : editableCanvas ? renderSvgEditor(v && { ...v, captionContext: { title:t.title, methodContent:input?.text, existingCaption:input?.caption } }) : v?.loadError ? <div className="tw-preview-failure" role="alert">{v.loadError}</div> : v ? <FigureViewport key={v.id} version={v} requestedVision={vision?.id === v.id ? vision : null} interactionKey={running?.id} onInteract={() => dispatch({ type: 'INTERACT' })} onFullscreen={() => open('fullscreen')} />
        : <RatioCanvas ratio={(running?.path === t.path ? running.input : currentDraft(state)).settings[(running?.path === t.path ? running.input : currentDraft(state)).mode].ratio}><div className="tw-canvas-empty">{running?.path === t.path ? <LoaderCircle className="tw-spin" size={28} /> : <FileImage size={32} />}<h2>{availableVersionId?ui('已有结果可查看'):running?.path === t.path ? ui('图像正在形成') : ui('此路径尚无结果')}</h2>{availableVersionId?<button type="button" onClick={()=>showVersion(availableVersionId)}>{ui('查看已生成版本')}</button>:<p>{running?.path === t.path ? ui('候选返回后会显示在这里。你可以继续准备下一次操作。') : ui('在下方描述绘图目标，开始一个新方案。')}</p>}</div></RatioCanvas>}
      {progressOpen && currentRun && <GenerationProgressPanel key={currentRun.id} id={progressPanelId} run={currentRun} taskId={t.id} progress={executionProgress} triggerRef={progressTrigger} onClose={closeProgress} />}
    </div>
    {group && <nav className={`tw-candidates ${expected === 1 ? 'is-single' : ''}`} aria-label={ui("候选图")}>
      {group.candidates.map(c => { const cv = c.versions.find(v => v.id === c.viewedVersionId) || c.versions.at(-1); return <button type="button" className={`tw-candidate ${b.candidateId === c.id ? 'is-selected' : ''}`} key={c.id} aria-pressed={b.candidateId === c.id} aria-label={`${ui('查看候选')} ${c.label} · v${cv.number}`} onClick={() => showVersion(cv.id)}>
        {expected !== 1 && !cv.loadError && <img src={thumbnailSrc(cv)} alt="" loading="lazy" decoding="async" onError={thumbnailFallback(cv)} />}{cv.loadError&&<span className="tw-muted">{cv.loadError}</span>}<span>{ui('候选')} {c.label}<small>v{cv.number}{c.versions.at(-1).id !== cv.id ? ui(' · 有更新') : ''}</small></span>
      </button>; })}
      {Array.from({ length: missing }, (_, i) => <div className="tw-candidate-placeholder" key={i}>{running?.groupId === group.id ? <LoaderCircle size={15} className="tw-spin" /> : <AlertCircle size={15} />}<span>{ui('候选')} {String.fromCharCode(65 + group.candidates.length + i)}<small>{running?.groupId === group.id ? ui('等待结果') : ui('未产生结果')}</small></span></div>)}
    </nav>}
    {panel === 'versions' && v && <WorkspaceDialog title={ui("版本记录")} onClose={() => setPanel(null)}><div className="tw-dialog-lead"><span>{groupLabel(t, group)} {ui('· 候选')} {candidate.label}</span><InfoTip label={ui("版本记录说明")}>{ui('选择版本后，下方输入将基于该版本继续修改。')}</InfoTip></div><div className="tw-version-list">{[...candidate.versions].reverse().map(item => <button type="button" key={item.id} aria-pressed={item.id === v.id} onClick={() => showVersion(item.id)}><strong>v{item.number} · {item.origin}</strong><span>{item.parentId ? `${ui('基于 v')}${versionById.get(item.parentId)?.number}` : ui('初始版本')} · {item.review}</span></button>)}</div></WorkspaceDialog>}
    {panel === 'fullscreen' && v && <WorkspaceDialog fullscreen title={versionLabel(v, true)} onClose={() => setPanel(null)}>{v.loadError?<p role="status">{v.loadError}</p>:<FigureViewport key={v.id} version={v} fullscreen onFullscreen={() => setPanel(null)} />}</WorkspaceDialog>}
    {panel === 'compare' && v && compare && <WorkspaceDialog wide title={ui("版本比较")} onClose={() => setPanel(null)}><div className="tw-compare-head"><ControlField className="tw-compare-picker" label={<>{ui('与哪个版本比较')}</>}><MenuSelect value={compare.id} onChange={e => setCompareId(e.target.value)}>{versions.filter(item => item.id !== v.id).map(item => <option value={item.id} key={item.id}>{versionLabel(item, true)}</option>)}</MenuSelect></ControlField><InfoTip label={ui("版本比较说明")}>{ui('比较仅用于查看，底部输入区的修改对象保持不变。')}</InfoTip></div><div className="tw-compare"><figure className="is-current"><figcaption><span>{ui('当前')}</span>{versionLabel(v, true)}</figcaption><Preview key={v.id} version={v} /></figure><figure><figcaption><span>{ui('对照')}</span>{versionLabel(compare, true)}</figcaption><Preview key={compare.id} version={compare} /></figure></div></WorkspaceDialog>}
    {(panel!=='caption'||captionAllowed) && figurePanels.includes(panel) && v && toolVersion === v.id && renderFigureTool?.(panel, v, versionRun, () => { setPanel(null); setExportPreset(null); },
      { exportPreset, ...(panel === 'caption' && { taskTitle:t.title }),
        onVision: mode => setVision({ mode, id: v.id }),
        onBack: exportPreset ? patch => { setExportPreset(previous => ({ ...previous, ...patch })); setPanel('preflight'); } : undefined,
        onExport: (format, widthMm, context) => { setExportPreset({ ...context, format, widthMm }); setPanel('publication'); } })}
    {panel === 'execution' && <WorkspaceDialog className="tw-execution-dialog" title={ui("执行详情")} onClose={() => setPanel(null)}><Suspense fallback={<RouteLoading />}><WorkspaceExecutionDetails task={t} dispatch={dispatch} userId={userId} renderRecovery={renderRecovery} onShowVersion={showVersion}/></Suspense></WorkspaceDialog>}
  </section>;
}
