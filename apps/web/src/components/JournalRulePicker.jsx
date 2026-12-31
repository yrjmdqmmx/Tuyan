import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink } from 'lucide-react';
import { getFigureType } from '../../../../packages/figure-taxonomy/src/index.js';
import { JOURNAL_VERSION, journalStageLabels, JOURNAL_PURPOSES, JOURNAL_CONTENT, JOURNAL_LEVELS } from '@paperbanana/api/journal-constants';
import { defaultJournalSelection, journalSnapshot, journalPreflight, journalPolicyIssues, journalFigureContent, journalSelectionForFigure } from '@paperbanana/api/journal-rules';
import { resolveJournalSpecs } from '@paperbanana/api/journal-specs';
import { validWidth, widthLabel, widthOptions, WIDTH_ERROR } from '../lib/publicationWidths.js';
import AccessibleDialog from './AccessibleDialog.jsx';
import ControlField from './ControlField.jsx';
import InfoTip from './InfoTip.jsx';
import MenuSelect from './MenuSelect.jsx';
import JournalSpecs from './JournalSpecs.jsx';
import { isJournalUnlocked, requiredTierForJournal } from '@paperbanana/api/entitlements';
import { TierBadge, planName, useEntitlements } from '../plus/EntitlementContext.jsx';
import JournalBookshelf from './JournalBookshelf.jsx';
import { JournalTrigger } from './JournalEntry.jsx';
import './journal-entry.css';
import './journal-rules.css';

const sourceTypes = { schematic: ui('示意图'), data: ui('数据图'), primary: ui('原始科研图像'), illustration: ui('艺术插图') };
const core = new Set(['stage','format','width','height','dpi','dimensions','pixelDimensions','color','font','stroke','labels','layout','panels','vector','ai']);
const linkable = source => source && !['unverified-404','unverified-connection'].includes(source.verification);

function manualContent(selection, contentType) {
  const { contentSource, figureTypeId, ...rest } = selection;
  return { ...rest, contentType };
}

function RuleList({ rules, sources }) {
  if (!rules.length) return null;
  return <ul className="journal-rules">{rules.map(rule => <li key={rule.id}>
    <span className={`journal-level ${rule.requirement}`}>{ui(JOURNAL_LEVELS[rule.requirement])}</span>
    <span>{rule.text}{rule.sourceIds.map(id => {
      const src = sources.find(s => s.id === id);
      return linkable(src) && <a className="journal-rule-source" key={id} href={src.url} target="_blank" rel="noreferrer" title={src.title}
        aria-label={`${ui('官方来源 ·')} ${src.title}`}><ExternalLink size={13}/></a>;
    })}</span>
  </li>)}</ul>;
}

// A single explanation may cover both creation and editing. Never deduplicate
// away a blocking verdict in favour of its non-blocking counterpart.
function distinctNotices(issues) {
  const byText = new Map();
  for (const issue of issues) if (!byText.has(issue.text) || issue.blocking) byText.set(issue.text, issue);
  return [...byText.values()];
}

function ScopeSelect({ label, entries, value, onChange }) {
  return <ControlField label={<>{ui(label)}</>}><MenuSelect value={value} onChange={e => onChange(e.target.value)}>
    {Object.entries(entries).map(([id, name]) => <option key={id} value={id}>{ui(name)}</option>)}
  </MenuSelect></ControlField>;
}

function Reader({ renderSpecimen, tier, onUpgrade, value, initialJournalId, inherited, figureTypeId, refineContext, outputFormat = 'png', onChange, onClose, returnFocusRef, backdropClassName = '' }) {
  const shelf = useRef(null), title = useId(), warning = useId();
  const [draft, setDraft] = useState(value || null);
  const [shelfSelection] = useState(value);
  const [declared, setDeclared] = useState(refineContext?.contentType);
  const figure = getFigureType(figureTypeId), automatic = figure && journalFigureContent(figure.id);
  const reuse = selection => journalSelectionForFigure({ ...selection, contentSource: 'figure-type', contentType: automatic }, figure.id);
  const close = () => shelf.current.dismiss(onClose);
  const back = () => { if (!shelf.current.backToShelf()) close(); };
  const field = name => next => setDraft(old => ({ ...old, [name]: next }));
  function browse(id) {
    const previous = draft || value, same = id === value?.journalId;
    let next = same ? { ...value } : defaultJournalSelection(id);
    // Switching journals changes defaults, never the identity of the original.
    if (refineContext) next = manualContent(next, declared || next.contentType);
    else if (!same && previous) {
      const { contentType, contentSource, figureTypeId } = previous;
      next = { ...next, contentType, ...(contentSource && { contentSource, figureTypeId }) };
    }
    if (!refineContext && automatic && (!previous || next.contentSource === 'figure-type') &&
      !['primary','illustration'].includes(next.contentType)) next = reuse(next);
    setDraft(next);
  }
  function chooseContent(type) {
    if (refineContext) setDeclared(type);
    setDraft(type === 'figure-type' ? reuse(draft) : manualContent(draft, type));
  }

  let snapshot = null, error = '';
  const access = useEntitlements(tier,onUpgrade);
  const locked = id => id !== value?.journalId && !isJournalUnlocked(access.tier,id) ? requiredTierForJournal(id) : null;
  const required = locked(draft?.journalId);
  const invalidWidth = draft && !validWidth(draft.widthMm);
  try {
    // Keep editing controls mounted while the numeric input is empty.
    snapshot = journalSnapshot(invalidWidth ? { ...draft, widthMm: 85 } : draft);
  } catch (e) { error = e.message; }
  const { effective, sourceStages, stageRules, productionTarget, rules } = resolveJournalSpecs(snapshot, outputFormat || undefined);
  const missing = refineContext && !declared;
  const operation = refineContext && outputFormat === 'png' ? 'generative-refine' : 'generate';
  const issues = outputFormat ? journalPreflight(snapshot, outputFormat, operation) : journalPolicyIssues(snapshot);
  const notices = distinctNotices(issues);
  const blocked = notices.filter(i => i.blocking);
  const primary = rule => core.has(rule.field) && !['conflict','pending','unspecified','manual'].includes(rule.requirement);
  const visibleRules = stageRules.filter(rule => rule.text !== snapshot.summary && !issues.some(i => i.code === `policy-${rule.id}`));
  const coreRules = visibleRules.filter(primary);
  const general = snapshot?.kind && snapshot.kind !== 'journal';
  const stageLabels = journalStageLabels(draft?.journalId);
  const showScope = general || snapshot?.status === 'pending';
  const disable = !snapshot || invalidWidth || missing || issues.some(i => i.blocking);
  const inheritedLabel = inherited === undefined || !value || value.journalId !== draft?.journalId ? '' : inherited ? ui('继承自项目') : ui('本任务自定义');
  return createPortal(<AccessibleDialog open onClose={back} returnFocusRef={returnFocusRef} labelledBy={title}
    className="journal-dialog journal-bookshelf-dialog" backdropClassName={`journal-backdrop ${backdropClassName}`}>
    <JournalBookshelf ref={shelf} badge={(id,pending) => locked(id) && <TierBadge tier={locked(id)} style={{position:'absolute',right:2,bottom:pending?35:9,boxShadow:'0 1px 4px #0002'}}/>} value={shelfSelection} initialJournalId={initialJournalId} onBrowse={browse} onDismiss={close} onNone={() => { onChange(null); onClose(); }}
      header={<div><h2 id={title}>{ui('期刊规则')}</h2>{error && <p className="journal-version-alert" role="alert">{error}</p>}</div>}
      footer={<>
        {disable && <div id={warning} className="journal-blockers">
          {missing && <p role="status">{ui('请先选择精修原图性质。')}</p>}
          {invalidWidth && <p role="alert">{WIDTH_ERROR}</p>}
          {blocked.map(i => <p role="status" key={i.code}>{ui('当前不可执行：')}{i.text}</p>)}
          {error && <p role="alert">{error}</p>}
        </div>}
        <div className="journal-confirm-row">
          {snapshot && <div className="journal-verification">
            <span>{ui('规则版本')} {snapshot.version} {ui('· 核验')} {snapshot.verifiedOn}</span>
            <InfoTip label={ui("期刊核验范围")}>{ui('核验日期记录本次查阅时间。请区分官方要求、建议与待核实的工作预设，另行核对科研真实性、AI 使用与披露。')}</InfoTip>
          </div>}
          {required ? <button type="button" className="journal-confirm" onClick={()=>access.onUpgrade(required,'journal_preset')}>
            {ui('升级')} {planName(required)} {ui('采用此规范')}</button> :
          <button type="button" className="journal-confirm" disabled={!!disable} aria-describedby={disable ? warning : undefined}
            onClick={() => { if (!disable) { onChange(snapshot.selection); close(); } }}>{general ? ui('采用此规范') : ui('选择此期刊')}</button>}
        </div>
      </>}>
      <div className="journal-reader-title"><h3>{ui('图件规格')}</h3>{inheritedLabel && <span>{inheritedLabel}</span>}</div>
      {draft && draft.version !== JOURNAL_VERSION && <div className="journal-version-note">
        <span>{ui('当前沿用')} {draft.version}</span>
        <button type="button" onClick={() => field('version')(JOURNAL_VERSION)}>{ui('采用当前规则')} {JOURNAL_VERSION}</button>
      </div>}
      {snapshot && <>
        {renderSpecimen?.(draft.journalId)}
        {showScope && <p className="journal-scope-summary">{snapshot.summary}</p>}
        {refineContext && <fieldset className="journal-original">
          <legend>{ui('精修原图性质')}</legend>
          <div>{Object.entries(sourceTypes).map(([id, name]) => <button type="button" key={id}
            aria-pressed={declared === id} onClick={() => chooseContent(id)}>{name}</button>)}</div>
        </fieldset>}
        <div className="journal-scope">
          <ScopeSelect label={stageLabels.label} entries={stageLabels.stages} value={draft.stage} onChange={field('stage')}/>
          <ScopeSelect label={ui("图件用途")} entries={JOURNAL_PURPOSES} value={draft.purpose} onChange={field('purpose')}/>
          {stageRules.concat(productionTarget).some(r => r.field === 'dpi' && r.value?.byKind) &&
            <ScopeSelect label={ui("图像构成")} entries={{ color: ui('彩色'), grayscale: ui('灰度'), lineart: ui('纯线稿') }} value={draft.rasterKind} onChange={field('rasterKind')}/>}
        </div>
        <div className="journal-width">
          <ControlField label={<>{ui('版面宽度（mm）')}</>}><input type="number" min="10" max="1000" step="any" value={draft.widthMm}
            aria-invalid={invalidWidth || undefined} onChange={e => field('widthMm')(e.target.value)}/></ControlField>
          <div role="group" aria-label={ui("版面宽度预设")}>
            <span>{!effective.widthPresets.length ? ui('通用预设') : sourceStages.width === 'production' && draft.stage !== 'production' ? ui('终稿参考') : general ? ui('版面预设') : ui('期刊预设')}</span>
            {widthOptions(effective).map(p => <button type="button" key={p.widthMm} aria-pressed={Number(draft.widthMm) === p.widthMm}
              onClick={() => field('widthMm')(p.widthMm)}>{widthLabel(p)}</button>)}
          </div>
        </div>
        <JournalSpecs compact specs={effective} sourceStages={sourceStages} stage={draft.stage} rules={rules}/>
        {!refineContext && (automatic ? <details className="journal-content-basis">
          <summary>{draft.contentSource === 'figure-type' ? `${ui('沿用信息图类别：')}${globalSite ? figure.en : figure.label}` : `${ui('图像性质 ·')} ${ui(JOURNAL_CONTENT[draft.contentType])}`}</summary>
          <ScopeSelect label={ui("图像性质")} entries={{ 'figure-type': `${ui('沿用信息图类别（')}${globalSite ? figure.en : figure.label}）`, ...JOURNAL_CONTENT }}
            value={draft.contentSource === 'figure-type' ? 'figure-type' : draft.contentType} onChange={chooseContent}/>
        </details> : <div className="journal-content-basis">
          <ScopeSelect label={ui("图像性质")} entries={JOURNAL_CONTENT} value={draft.contentType} onChange={chooseContent}/>
        </div>)}
        {coreRules.length > 0 && <><h4>{ui('核心要求')}</h4><RuleList rules={coreRules} sources={snapshot.sources}/></>}
        {notices.filter(i => !i.blocking && !['pending','conflict'].includes(i.kind)).map(i =>
          <p key={i.code} role="status" className="journal-notice">{i.text}</p>)}
        {productionTarget.length > 0 && <details className="journal-production"><summary>{ui('终稿排版参考')}</summary>
          <RuleList rules={productionTarget} sources={snapshot.sources}/>
        </details>}
        <details className="journal-evidence"><summary>{ui('详细要求与官方来源')}</summary>
          {!showScope && <p>{snapshot.summary}</p>}
          {notices.filter(i => !i.blocking && ['pending','conflict'].includes(i.kind)).map(i =>
            <p key={i.code} role="status" className="journal-notice">{i.text}</p>)}
          <RuleList rules={visibleRules.filter(r => !primary(r))} sources={snapshot.sources}/>
          {snapshot.inheritance.map(item => <p key={item.sourceId}>{ui('继承关系 ·')} {item.scope} · {item.status === 'verified' ? ui('已核实') : item.status === 'conflict' ? ui('官方口径差异') : ui('待确认')}</p>)}
          {snapshot.sources.map(src => <p key={src.id}>{linkable(src) ? <a href={src.url} target="_blank" rel="noreferrer">{src.title} <ExternalLink size={12}/></a> : src.title}<br/>
            <small>{src.scope}{src.publishedOn ? ` ${ui('· 发布')} ${src.publishedOn}` : ''}{src.updatedOn ? ` ${ui('· 来源更新')} ${src.updatedOn}` : ''} {ui('· 核验')} {src.verifiedOn}{src.note ? ` · ${src.note}` : src.verification?.includes('403') ? ui(' · 页面直连 403') : ''}</small></p>)}
        </details>
      </>}
    </JournalBookshelf>
  </AccessibleDialog>, document.body);
}

// Also supports the original standalone settings control. Workspace launchers
// use the dialog-only form, so no second settings sheet or trigger is mounted.
export default function JournalRulePicker({ onClose, saveFailed, ...props }) {
  const [open, setOpen] = useState(false), trigger = useRef(null);
  if (onClose) return <Reader {...props} onClose={onClose}/>;
  return <>
    <JournalTrigger {...props} triggerRef={trigger} disabled={props.refineContext && !props.refineContext.hasSource} onOpen={() => setOpen(true)}/>
    {saveFailed && <p role="status">{ui('本次选择有效，刷新后可能丢失。')}</p>}
    {open && <Reader {...props} onClose={() => setOpen(false)} returnFocusRef={trigger}/>}
  </>;
}
