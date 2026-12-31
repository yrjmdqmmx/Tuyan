import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import { MenuPopover, useMenuTrigger } from './TaskActionMenu.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LockKeyhole, ArrowUp, Images, Plus, SlidersHorizontal, Boxes, Sparkles, Lightbulb, X, FileText, ChevronDown } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { figureTypeSummary } from '../lib/journalFigureContent.js';
import JournalEntry from '../components/JournalEntry.jsx';
import { journalIssue, sourceIssue } from './workspaceJournal.js';
import { thumbnailSrc, thumbnailFallback } from '../lib/thumbnailSource.js';
import { resolutionLabel } from '../lib/aspectRatios.js';
import { MATERIAL_ACCEPT } from '../lib/materials.js';
import WorkspaceSegments from './WorkspaceSegments.jsx';
import { currentTask, currentBranch, currentDraft, refinementTarget, locateVersion, activeRun, versionLabel, PATHS, submissionReadiness, submitIssue, currentJournal } from './workspaceState.js';

const FigureTypeDialog = lazyWithRetry(() => import('../components/FigureTypeDialog.jsx'));

// When the expanded toolbar exposes 绘图设置, the summary becomes plain text.
function SettingsSummary({mobile, onSettings, children}) {
  return mobile ? <button className="tw-composer-settings-summary" type="button" onClick={onSettings} aria-haspopup="dialog">{children}</button>
    : <span className="tw-composer-settings-summary">{children}</span>;
}

const TEXT_FIELDS = ['text', 'caption', 'avoid'];
const credits = value => value.toLocaleString('en-US');
export const DRAFT_COMMIT_DELAY_MS = 200;
const textOf = d => ({ text: d.text, caption: d.caption, avoid: d.avoid });
// Admission checks see the characters on screen, not only committed ones.
function withLocalText(state, values) {
  const t = currentTask(state), b = t.branches[t.path], d = currentDraft(state);
  if (TEXT_FIELDS.every(field => values[field] === d[field])) return state;
  const next = { ...d, ...values }, key = Object.keys(b.refinements).find(id => b.refinements[id] === d);
  const branch = key ? { ...b, refinements: { ...b.refinements, [key]: next } } : { ...b, draft: next };
  return { ...state, tasks: state.tasks.map(task => task === t ? { ...t, branches: { ...t.branches, [t.path]: branch } } : task) };
}
// Typing stays in local state and reaches the workspace store after a short
// pause, on blur, before submit, on task/version change, unmount or page hide.
// Edits made while the field is not focused commit immediately. An external
// store change replaces a field only when no local edit to it is pending.
function useDraftText(d, address, nav, dispatch) {
  const [values, setValues] = useState(() => textOf(d));
  const committed = useRef(textOf(d)), pending = useRef(null), timer = useRef(null);
  const addressRef = useRef(address); addressRef.current = address;
  // A host may pass a new dispatch each render; commit must stay stable so the
  // cleanup below does not flush on every keystroke.
  const dispatchRef = useRef(dispatch); dispatchRef.current = dispatch;
  const addressKey = `${address.taskId}:${address.path}:${address.draftTargetId || ''}`;
  const last = useRef({ key: addressKey, nav });
  // Always addressed: a late commit must not follow a newly selected task.
  const commit = useCallback(() => {
    clearTimeout(timer.current); timer.current = null;
    const edit = pending.current; if (!edit) return;
    pending.current = null;
    dispatchRef.current({ type: 'EDIT_DRAFT', ...edit.address, patch: edit.patch });
  }, []);
  const change = useCallback((field, value, focused) => {
    setValues(previous => ({ ...previous, [field]: value }));
    committed.current = { ...committed.current, [field]: value };
    pending.current = { address: { ...addressRef.current }, patch: { ...pending.current?.patch, [field]: value } };
    clearTimeout(timer.current);
    if (focused) timer.current = setTimeout(commit, DRAFT_COMMIT_DELAY_MS);
    else commit();
  }, [commit]);
  useLayoutEffect(() => {
    if (last.current.key !== addressKey) {
      // A result the composer follows automatically (no navigation by the
      // user) carries unsaved typing into the new source draft.
      const automatic = last.current.nav === nav, edit = pending.current;
      last.current = { key: addressKey, nav };
      if (edit && automatic) {
        edit.address = { ...addressRef.current };
        const next = { ...textOf(d), ...edit.patch };
        committed.current = next; setValues(next); commit(); return;
      }
      commit(); committed.current = textOf(d); setValues(textOf(d)); return;
    }
    last.current.nav = nav;
    const patch = pending.current?.patch || {}, adopted = {};
    for (const field of TEXT_FIELDS) {
      if (d[field] === committed.current[field]) continue;
      committed.current = { ...committed.current, [field]: d[field] };
      if (!(field in patch)) adopted[field] = d[field];
    }
    if (Object.keys(adopted).length) setValues(previous => ({ ...previous, ...adopted }));
  }, [addressKey, nav, d.text, d.caption, d.avoid, commit]);
  useLayoutEffect(() => () => commit(), [commit]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState !== 'visible') commit(); };
    window.addEventListener('pagehide', commit); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('pagehide', commit); document.removeEventListener('visibilitychange', hide); commit(); };
  }, [commit]);
  return { values, change, commit };
}

// One hidden textarea per composer, kept in <body> and re-synced with the
// input's font metrics; its content box matches the mobile textarea.
const MEASURE_FONT = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'wordSpacing', 'textTransform', 'fontFeatureSettings', 'tabSize'];
function measureTextarea(ref, input) {
  let measure = ref.current;
  if (!measure?.isConnected) {
    measure = input.ownerDocument.createElement('textarea');
    measure.setAttribute('aria-hidden', 'true');
    measure.tabIndex = -1;
    measure.rows = 1;
    Object.assign(measure.style, {position:'absolute', left:'-9999px', top:'0', visibility:'hidden', pointerEvents:'none', overflow:'hidden', resize:'none',
      height:'0px', minHeight:'0px', maxHeight:'none', boxSizing:'border-box', border:'0', margin:'0',
      padding:'10px 9px', lineHeight:'24px', whiteSpace:'pre-wrap', overflowWrap:'anywhere', transition:'none'});
    input.ownerDocument.body.appendChild(measure);
    ref.current = measure;
  }
  const style = input.ownerDocument.defaultView.getComputedStyle(input);
  for (const name of MEASURE_FONT) if (measure.style[name] !== style[name]) measure.style[name] = style[name];
  measure.style.width = `${input.clientWidth}px`;
  return measure;
}
// Never show a previous task's verdict, even for one render while the next
// policy chunk or a newly selected original is being checked.
function useJournalGate(context) {
  const key = context.selection ? JSON.stringify(context) : '';
  const [verdict, setVerdict] = useState(null);
  useEffect(() => {
    if (!key) return;
    let active = true;
    journalIssue(JSON.parse(key)).then(issue => { if (active) setVerdict({ key, issue }); });
    return () => { active = false; };
  }, [key]);
  const pending = key && verdict?.key !== key;
  return { pending, warning: sourceIssue(context) || (key && !pending ? verdict.issue : '') };
}

export default function TaskComposer({ entityBindings, availability, recovery, styleLock, library, guest, allowExtreme=false, onUpgrade, onGallery, onMapTable, plusEnabled=false, plusPlanName='Plus', plusSummary=null, onOpenPlus, state, dispatch, onSubmit, onFiles, busy, uploadError, missingOriginal, onRestoreOriginal, onModels, onSettings, onPromptGuide, onInputStart, onOptimize, optimizing, optimizationContent, saveStatus, mobile = false, toolDialogOpen = false }) {
  const t = currentTask(state), b = currentBranch(state), d = currentDraft(state), target = refinementTarget(state), run = activeRun(state);
  const colors = useMenuTrigger();
  const inputId = useId(), fileRef = useRef(), restoreRef=useRef(), textRef = useRef(), regionRef = useRef(), measureRef = useRef(null);
  useEffect(() => () => { measureRef.current?.remove(); measureRef.current = null; }, []);
  const [expanded, setExpanded] = useState(false);
  const local = useDraftText(d, { taskId: t.id, path: t.path, draftTargetId: b.versionId || null }, b.navRevision, dispatch), text = local.values;
  // A saved or blurred draft still needs a readable, scrollable text area.
  // Only an empty, inactive composer uses the compact single-line layout.
  const multiline = expanded || Boolean(text.text);
  useEffect(() => {
    if (!mobile || !expanded) return;
    // A touch blur may have no relatedTarget, even when the user is tapping a
    // composer control. Keep that control mounted through pointerup/click and
    // collapse only when the user actually interacts outside the editing area.
    const leave = event => {
      if (!toolDialogOpen && !regionRef.current?.contains(event.target)) setExpanded(false);
    };
    document.addEventListener('pointerdown', leave, true);
    document.addEventListener('focusin', leave);
    return () => {
      document.removeEventListener('pointerdown', leave, true);
      document.removeEventListener('focusin', leave);
    };
  }, [mobile, expanded, toolDialogOpen]);
  const source=d.attachments.find(a=>a.purpose==='source'), editing=!!(target||source), pngEditing=editing&&t.path==='png';
  const targets = b.groups.flatMap(g => g.candidates.flatMap(c => [...c.versions].reverse().map(v => locateVersion(t, v.id))));
  const [figureOpen,setFigureOpen] = useState(false), trigger = useRef(null);
  const [supplements,setSupplements] = useState(null);
  const showSupplements = supplements ?? Boolean(text.caption || text.avoid);
  const settings = d.settings[d.mode], figure = figureTypeSummary(settings.figureTypeId);
  const ready = submissionReadiness({...d,...text}, t.path, pngEditing, library);
  const guide = !guest && library && ready.action;
  const checking = ['unknown','loading'].includes(availability?.status);
  const failed = availability?.status === 'error';
  const blockedMode=Boolean(d.settings[d.mode].plusMode)&&!(plusEnabled||(import.meta.env?.DEV&&import.meta.env?.VITE_PLUS_PREPARATION_UI==='true'));
  const journal = currentJournal(state), { pending, warning } = useJournalGate(journal);
  const issue = blockedMode && !guest ? (checking ? ui('正在加载订阅套餐…') : failed ? ui('无法读取托管模型') : ui('此任务使用的模式暂不可用')) : busy ? ui('正在准备提交，请稍候') : warning || (pending ? ui('正在核对期刊规则…') : submitIssue(withLocalText(state, text)) || ready.issue);
  const sendLabel = guide && !issue ? ready.label : target ? `${ui('修改')} ${target.candidateLabel} · v${target.number}` : source ? ui('修改原图') : t.path === 'png' ? ui('生成图像') : ui('生成矢量图');
  const edit = patch => dispatch({ type: 'EDIT_DRAFT', patch });
  const editText = (field, event) => { onInputStart?.(); local.change(field, event.target.value, document.activeElement === event.target); };
  const plusUi=plusEnabled || failed || (checking && !!settings.plusMode)||(import.meta.env?.DEV&&import.meta.env?.VITE_PLUS_PREPARATION_UI==='true'),isPlus=plusUi&&Boolean(settings.plusMode);
  const setPlus=plusMode=>plusMode==='extreme'&&!allowExtreme ? onUpgrade?.('pro','managed_mode_extreme') : edit({settings:{...d.settings,[d.mode]:{...settings,plusMode:plusMode||undefined}}});
  useLayoutEffect(() => {
    const input = textRef.current;
    if (!mobile) { input.style.height = ''; return; }
    const resize = () => {
      if (!multiline) { input.style.height = '44px'; input.scrollTop = 0; input.scrollLeft = 0; return; }
      // Measure a hidden twin so typing/width changes never reset the animated,
      // focused textarea to zero height (which also makes Safari scroll it).
      // The twin persists outside the composer: each keystroke only updates
      // its value instead of inserting and removing a node in the input's subtree.
      const measure = measureTextarea(measureRef, input);
      measure.value = input.value;
      const height = Math.min(136, Math.max(88, measure.scrollHeight));
      input.style.height = `${height}px`;
    };
    resize();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => { if (input.clientWidth !== width) { width = input.clientWidth; resize(); } });
    observer.observe(input);
    return () => observer.disconnect();
  }, [mobile, text.text, multiline]);
  const modeControl = isPlus?<WorkspaceSegments className={globalSite ? "tw-mode tw-hosted-mode" : "tw-mode"} label={ui("托管模式")} value={settings.plusMode} onChange={setPlus} options={[{value:'fast',label:ui('快速')},{value:'balanced',label:ui('均衡')},{value:'extreme',label:allowExtreme?ui('极致'):<span style={{lineHeight:1}}>{ui('极致')}<small style={{display:'block',fontSize:10,color:'var(--tw-accent)'}}>Pro</small></span>}]}/>:<WorkspaceSegments className="tw-mode" label={ui("设置深度")} value={d.mode} onChange={mode => edit({ mode })} options={[{ value: 'simple', label: ui('普通') }, { value: 'advanced', label: ui('专业') }]} />;
  function openFigure(event) {
    local.commit();
    trigger.current = event.currentTarget;
    setFigureOpen(true);
  }
  const sendButton = <button type="submit" className="tw-send" disabled={!!issue} aria-label={sendLabel} title={issue || sendLabel} aria-describedby={`${inputId}-status`}><ArrowUp size={21} /><span>{target && sendLabel.startsWith(ui('修改')) ? ui('修改') : sendLabel}</span></button>;
  const statusText = uploadError || (busy ? ui('正在准备提交，请稍候…') : issue && text.text && !t.activeRunId ? issue : saveStatus);
  const gallery = onGallery && <button type="button" className="tw-tool tw-gallery-tool" onClick={event => {local.commit();onGallery(event);}}
    aria-label={ui("从图库选择")} aria-haspopup="dialog" title={ui("从图库选择")} disabled={busy}><Images size={18} aria-hidden="true" />
    {settings.retrievalSetting === 'manual' && settings.manualReferenceIds?.length > 0 && <small>{settings.manualReferenceIds.length}</small>}</button>;
  const summary = <div className="tw-composer-summary">
    {!!entityBindings?.length && <>
      <button type="button" className="tw-journal-chip tw-entity-chip" disabled={busy} {...colors.props}>
        <LockKeyhole size={14}/><span>{ui('已锁定 {n} 个对象配色').replace('{n}',entityBindings.length)}</span><ChevronDown size={12}/>
      </button>
      {colors.open && <MenuPopover id={colors.id} label={ui('对象配色')} triggerRef={colors.trigger} firstIndex={colors.firstIndex.current} onClose={colors.close}>
        {entityBindings.map(({id,label,color}) => <button key={id || label} type="button" role="menuitem" tabIndex={-1}
          onClick={() => colors.act(() => {
            onInputStart?.();
            local.change('text', [text.text,label].filter(Boolean).join(' '), false);
            textRef.current?.focus();
          })}><i className="tw-entity-color" style={{backgroundColor:color}}/>{label}</button>)}
      </MenuPopover>}
    </>}
    <JournalEntry compact key={`${t.id}:${t.path}:${journal.refineContext?.sourceId || ''}`} value={journal.selection}
      inherited={journal.inherited} issue={warning} disabled={busy} figureTypeId={journal.figureTypeId} outputFormat={t.path}
      refineContext={journal.refineContext} onChange={selection => dispatch({ type: 'SET_JOURNAL', taskId: t.id, path: t.path, selection, sourceId: journal.refineContext?.sourceId })} />
    {!pngEditing && <button type="button" className="tw-journal-chip tw-type-chip" aria-haspopup="dialog" disabled={busy}
      title={figure?.[globalSite ? 'en' : 'label'] || ui('选择图型')} onClick={openFigure}>
      <span aria-hidden="true">❖</span><span>{!globalSite && ui('图型：')}{figure?.[globalSite ? 'en' : 'label'] || settings.figureTypeId || (globalSite?'Figure type':ui('选择图型'))}</span><ChevronDown size={13} aria-hidden="true"/>
    </button>}
    {mobile && gallery}
    {styleLock && <span className="tw-style-state">{styleLock}</span>}
    <SettingsSummary mobile={mobile && !expanded} onSettings={onSettings}><span className="tw-composer-summary-label">{mobile && !isPlus && <span>{d.mode === 'advanced' ? ui('专业') : ui('普通')} · </span>}{!globalSite && ui('比例 ')}{settings.ratio === 'auto' ? ui('自动') : settings.ratio} · {pngEditing ? ui('单张精修') : <>{editing ? ui('版本修改') : `${settings.candidates} ${globalSite && settings.candidates === 1 ? 'candidate' : ui('个候选')}`} · {settings.reviews} {globalSite && settings.reviews === 1 ? 'review' : ui('轮评审')}</>}{t.path === 'png' && settings.imageSize ? ` · ${resolutionLabel(settings.imageSize)}` : ''}{!target && settings.retrievalSetting === 'none' ? ui(' · 不检索') : ''}{!isPlus && !target && settings.pipelineMode === 'planner_critic' ? ui(' · 快速生成') : ''}</span>{mobile && !expanded && <ChevronDown size={12} />}</SettingsSummary></div>;
  function submit(e) {
    e.preventDefault();
    local.commit();
    if (issue) return;
    const currentTarget = e.nativeEvent.submitter || textRef.current;
    if (guide === 'figure') return openFigure({currentTarget});
    if (guide) return onModels({currentTarget}, guide);
    onSubmit();
  }
  function optimize() { local.commit(); onOptimize?.(); }
  return <section ref={regionRef} className={`tw-composer-region ${mobile ? 'is-mobile' : ''} ${mobile && multiline ? 'is-multiline' : ''} ${mobile && expanded ? 'is-input-focused' : ''}`} aria-label={ui("任务输入区")}>
    {!target && <div className="tw-composer-intent"><span>{source ? `${ui('修改对象：')}${source.filename}` : run ? ui('正在生成，可准备下一轮要求') : ui('新方案')} · {PATHS[t.path]}</span></div>}
    {target?.loadError && <span role="status" className="tw-target-error">{target.loadError}</span>}
    <div className="tw-composer-topline">
      {target && <ControlField className="tw-target-field" label={<span className="tw-sr">{ui('当前修改对象')}</span>}><MenuSelect className="tw-target-pill" aria-label={ui('当前修改对象')} title={versionLabel(target,true)}
        displayValue={<>{!target.loadError && target.url && <img src={thumbnailSrc(target)} alt={ui('修改目标缩略图')} decoding="async" onError={thumbnailFallback(target)}/>}
          {target.candidateLabel} · v{target.number}</>}
        value={target.id} onChange={event => { local.commit(); dispatch({ type:'VIEW', versionId:event.target.value }); }}>
        {targets.map(v => <option key={v.id} value={v.id}>{versionLabel(v,true)}{v.loadError ? ui(' · 图片不可用') : ''}</option>)}
      </MenuSelect></ControlField>}
      {onPromptGuide && <button type="button" className="tw-prompt-guide-trigger" aria-haspopup="dialog" onClick={onPromptGuide}><Lightbulb size={15} aria-hidden="true" /><span>{ui('提示词建议')}</span></button>}
      {plusUi && <div className="tw-source-switch">
        <WorkspaceSegments className="tw-source" label={ui("模型使用方式")} value={isPlus ? 'plus' : 'personal'} disabled={busy || !!run} onChange={value => setPlus(value === 'plus' ? 'fast' : null)}
          options={[{ value: 'plus', label: <><Sparkles size={13} aria-hidden="true" />{plusPlanName} {ui('积分')}</> }, { value: 'personal', label: ui('我的模型') }]} />
        {isPlus && plusSummary?.active && <button type="button" className="tw-plus-balance" onClick={onOpenPlus} disabled={!onOpenPlus}
          aria-label={`${ui('可用')} ${credits(plusSummary.available)} ${ui('积分')}${plusSummary.held > 0 ? `${ui('，预留')} ${credits(plusSummary.held)}` : ''}${ui('，查看套餐')}`}
          title={plusSummary.held > 0 ? `${ui('预留')} ${credits(plusSummary.held)} ${ui('积分')}` : undefined}>{credits(plusSummary.available)} {ui('积分')}</button>}
      </div>}
    </div>
    {blockedMode && !plusUi && availability && <div className="tw-recovery"><button type="button" onClick={()=>setPlus(null)}>{ui('改用我的模型')}</button></div>}
    {failed && <div className="tw-recovery" role="status">{ui('无法读取托管模型')}<button type="button" onClick={availability.retry}>{ui('重试')}</button></div>}
    {recovery && isPlus && <div className="tw-recovery" role="alert"><strong>{recovery.message}</strong>
      <button type="button" onClick={recovery.refresh}>{ui('刷新余额')}</button>
      {onOpenPlus && <button type="button" onClick={onOpenPlus}>{ui('查看套餐')}</button>}
      <button type="button" disabled={!!run} onClick={()=>{recovery.clear(); setPlus(null);}}>{ui('改用我的模型')}</button>
    </div>}
    <form className="tw-composer" onSubmit={submit}>
      <label className="tw-sr" htmlFor={inputId}>{target ? ui('修改要求') : ui('绘图要求')}</label>
      <input className="tw-sr" type="file" tabIndex={-1} ref={fileRef} accept={MATERIAL_ACCEPT} multiple onChange={e => { const files = [...e.target.files]; e.target.value = ''; onFiles(files); }} />
      <textarea onBeforeInput={onInputStart} onCompositionStart={onInputStart} onFocus={() => setExpanded(true)} onBlur={local.commit} wrap="soft" ref={textRef} id={inputId} value={text.text} maxLength={100000} rows={mobile ? 1 : 3} placeholder={mobile ? target ? ui('描述修改要求…') : ui('描述你想绘制的图…') : target ? ui('说明希望修改什么，以及哪些内容需要保持…') : ui('描述研究内容、绘图目标，以及需要保留或避免的细节…')} onChange={e => editText('text', e)} onKeyDown={e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(e);
      }} />
      {!!d.attachments.length && <div className="tw-attachments">
        {onMapTable && (t.path === 'svg' || figure?.kind === 'data') && d.attachments.some(a => /^(csv|tsv|xlsx)$/i.test(a.format)) &&
        <button type="button" className="tw-text-button" disabled={busy || !!t.activeRunId} onClick={() => { local.commit(); onMapTable(); }}>{ui('表格快速绘图（零模型费）')}</button>}
        {d.attachments.map(a => <div className="tw-attachment" key={a.id}><FileText size={17} /><span title={a.filename}>{a.filename}</span><MenuSelect aria-label={`${a.filename} ${ui('的用途')}`} value={a.purpose || ''} onChange={e => edit({ attachments: d.attachments.map(item => item.id === a.id ? { ...item, purpose: e.target.value } : item) })}>
        <option value="">{ui('确认用途')}</option><option value="research">{ui('研究材料')}</option><option value="reference">{ui('参考图片')}</option><option value="source">{ui('待修改原图')}</option>
      </MenuSelect>{pngEditing && a.purpose === 'reference' && <MenuSelect aria-label={`${a.filename} ${ui('的参考目的')}`} value={a.referencePurpose || ''} onChange={e => edit({attachments:d.attachments.map(item => item.id===a.id ? {...item,referencePurpose:e.target.value} : item)})}><option value="">{ui('确认参考目的')}</option><option value="content">{ui('内容')}</option><option value="layout">{ui('布局')}</option><option value="color">{ui('配色')}</option><option value="style">{ui('风格')}</option></MenuSelect>}<button type="button" className="tw-icon" aria-label={`${ui('移除')} ${a.filename}`} onClick={() => edit({ attachments: d.attachments.filter(item => item.id !== a.id) })}><X size={15} /></button></div>)}</div>}
      {showSupplements && <div className="tw-supplements"><ControlField label={<>{ui('指定图注')}</>}><input value={text.caption} onBlur={local.commit} onChange={e => editText('caption', e)} /></ControlField><ControlField label={<>{ui('避免出现')}</>}><input value={text.avoid} onBlur={local.commit} onChange={e => editText('avoid', e)} /></ControlField></div>}
      {mobile ? <div className="tw-mobile-composer-toolbar" role="group" aria-label={ui("绘图工具")} onPointerDown={e => {
        // Keep the keyboard and toolbar still until the button's click fires.
        if (e.target.closest('button') && document.activeElement === textRef.current) e.preventDefault();
      }}>
        <button type="button" data-composer-action="attachments" aria-label={ui("添加附件")} title={ui("上传文件")} disabled={busy} onClick={() => fileRef.current?.click()}><Plus size={23} /></button>
        <div className="tw-mobile-composer-options" inert={!expanded ? true : undefined} aria-hidden={!expanded ? true : undefined}>
          {modeControl}
          <span className="tw-toolbar-spacer" />
          {onOptimize && <button type="button" aria-label={optimizing ? ui('优化中…') : ui('优化输入')} title={optimizing ? ui('优化中…') : ui('优化输入')} disabled={busy || !!run || optimizing} data-composer-action="optimize" onClick={optimize}><Sparkles size={19} /></button>}
          {!isPlus&&<button type="button" aria-label={ui("模型配置")} title={ui("模型配置")} onClick={onModels}><Boxes size={20} /></button>}
          <button type="button" aria-label={ui("绘图设置")} title={ui("绘图设置")} onClick={onSettings}><SlidersHorizontal size={20} /></button>
        </div>
        {sendButton}
      </div> : <div className="tw-composer-toolbar">
        <button type="button" className="tw-icon tw-upload" data-composer-action="attachments" aria-label={ui("添加附件")} disabled={busy} onClick={() => fileRef.current?.click()}><Plus size={22} /></button>
        {gallery}
        {modeControl}
        <div className="tw-toolbar-spacer" />
        <div className="tw-composer-actions">
        {onOptimize && <button type="button" className="tw-tool" disabled={busy || !!run || optimizing} data-composer-action="optimize" onClick={optimize}><Sparkles size={17} /><span>{optimizing ? ui('优化中…') : ui('优化输入')}</span></button>}
        {!isPlus&&<button type="button" className="tw-tool" onClick={onModels}><Boxes size={17} /><span>{ui('模型配置')}</span></button>}
        <button type="button" className="tw-tool" onClick={onSettings}><SlidersHorizontal size={17} /><span>{ui('绘图设置')}</span></button>
        {sendButton}
        </div>
      </div>}
      {summary}
    </form>
    <div className="tw-composer-foot" id={`${inputId}-status`}><span role="status">{statusText}</span>
      {missingOriginal && <><input ref={restoreRef} className="tw-sr" type="file" tabIndex={-1} aria-label={ui("选择补传原件")} accept={MATERIAL_ACCEPT} onChange={e=>{const file=e.target.files[0];e.target.value='';onRestoreOriginal?.(file);}}/><button type="button" disabled={busy} onClick={()=>restoreRef.current?.click()}>{ui('补传')} {missingOriginal.filename}</button></>}
      <button type="button" className="tw-extra-toggle" aria-expanded={showSupplements} onClick={()=>setSupplements(!showSupplements)}>{ui('图注与排除')} <ChevronDown size={13}/></button>
      {!!text.text && <span className="tw-length" data-warning={text.text.length>=10800 || undefined} role={text.text.length>=10800?'status':undefined}>{credits(text.text.length)} / 12,000</span>}
    </div>
    {figureOpen && <Suspense fallback={<span role="status">{ui('正在载入图型…')}</span>}>
      <FigureTypeDialog value={settings.figureTypeId} onClose={()=>setFigureOpen(false)} returnFocusRef={trigger}
        onChange={figureTypeId=>edit({settings:{...d.settings,[d.mode]:{...d.settings[d.mode],figureTypeId}}})}/>
    </Suspense>}
    {optimizationContent}
  </section>;
}
