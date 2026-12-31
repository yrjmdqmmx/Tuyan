import { sci, reportText } from '../i18n/scientificTools.js';
import { useEffect, useRef, useState } from 'react';
import { Check, Download, FileOutput, LoaderCircle, RefreshCw, Wand2 } from 'lucide-react';
import { preflightFigureRequest } from '@paperbanana/api/figure-preflight';
import { JOURNALS, defaultJournalSelection } from '@paperbanana/api/journal-rules';
import { journalStageLabels, JOURNAL_PURPOSES } from '@paperbanana/api/journal-constants';
import { journalName } from '../lib/journalNames.js';
import { paletteById } from '../lib/journalPalettes.js';
import { validWidth } from '../lib/publicationWidths.js';
import { recommendedDpi, recommendedFormat } from '../lib/publicationOptions.js';
import PublicationWidthField, { usePublicationSpecs } from './PublicationWidthField.jsx';
import JournalSpecs from './JournalSpecs.jsx';
import { CHECK_STATUS } from './JournalCheckReport.jsx';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import { simulateHex } from '@paperbanana/api/colorblind';
import { COLORBLIND_LABELS } from './ColorblindPreviewControl.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { blobBase64, downloadBase64File, exportSource, versionReference } from '../workspace/workspaceFigureTools.js';
import { vectorErrorMessage } from '../workspace/vectorErrors.js';
import './figureDialogs.css';
import './figurePreflight.css';

const CHECK_ORDER = Object.keys(CHECK_STATUS);
const PALETTE_STATUS = { pass: [sci("达标"), 'pass'], warn: [sci("待确认"), 'warn'], fail: [sci("未满足"), 'fail'] };
const VECTOR_FIXES = ['scale-min-font', 'widen-thin-strokes', 'flatten-white-background'];
const EXPORT_FIXES = { 'export-tiff-300dpi': 'tiff', 'export-pdf-vector': 'pdf' };
const OKABE_ITO = paletteById('okabe_ito').colors;
const MAX_PAIRS = 6;

const round = v => Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '—';
const pt = v => Number.isFinite(v) ? `${round(v)} pt` : '—';
const yesNo = v => v == null ? '—' : v ? sci("是") : sci("否");
const fontRange = t => !Number.isFinite(t.minFontPt) ? '—' : t.minFontPt === t.maxFontPt ? pt(t.minFontPt) : `${round(t.minFontPt)}–${pt(t.maxFontPt)}`;
// Before / after rows for an auto-fix preview.
const COMPARE = [
  [sci("最小字号"), s => pt(s.typography.minFontPt)],
  [sci("偏小文字"), s => String(s.typography.smallTextCount)],
  [sci("最细线宽"), s => pt(s.strokes.minStrokePt)],
  [sci("过细线条"), s => String(s.strokes.thinStrokeCount)],
  [sci("白色背景"), s => yesNo(s.hasWhiteBackground)],
];

/**
 * Journal fields of a preflightFigure request. Core rejects `journalSelection`
 * together with `journalId`, so
 * the chosen width goes inside the selection when a journal is selected.
 */
export function preflightPayload({ journalId, widthMm, selection }) {
  if (!journalId) return { widthMm };
  const chosen = selection?.journalId === journalId ? selection : {
    ...defaultJournalSelection(journalId),
    ...(selection && { contentType: selection.contentType, ...(selection.contentSource && { contentSource: selection.contentSource, figureTypeId: selection.figureTypeId }) }),
  };
  return { journalSelection: { ...chosen, widthMm } };
}
/** `autoFix` for the chosen vector fixes, at the minimums the report measured against. */
export function autoFixOptions(report, kinds) {
  return {
    ...(kinds.includes('scale-min-font') && { scaleMinFontPt: report.typography.minRequiredPt }),
    ...(kinds.includes('widen-thin-strokes') && { minStrokePt: report.strokes.minRequiredPt }),
    ...(kinds.includes('flatten-white-background') && { whiteBackground: true }),
  };
}
const errorMessage = e => e.status === 401 || e.status === 403 ? sci("请先登录后再检查。") : e.status === 429 ? sci("预检服务繁忙，请稍后再试。") : e.message || sci("预检失败，原图保持不变。");

function Pill({ tone, children }) { return <span className={`tw-preflight-pill is-${tone}`}>{children}</span>; }
function Metric({ label, value, warn, note }) {
  return <div className={warn ? 'is-warn' : undefined}><dt>{label}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>;
}
function Swatches({ colors, label }) {
  return <span className="tw-preflight-swatches" role="img" aria-label={`${label}：${colors.join('、')}`}>
    {colors.map((color, i) => <span key={`${color}-${i}`} style={{ background: color }} title={color} aria-hidden="true" />)}
  </span>;
}

function journalScope(selection, journalId, widthMm) {
  return preflightPayload({ journalId, widthMm, selection }).journalSelection || null;
}
const countUnmet = summary => summary.checks.filter(c => c.status === 'unmet' && !c.advisoryInCurrentStage).length;
function verdict(report) {
  const unmet = countUnmet(report);
  if (report.policy.some(p => p.blocking)) return sci("存在期刊政策限制，请先核对。");
  if (unmet) return sci("有 {0} 项未满足，请先处理。", unmet);
  const current = report.checks.filter(c => !c.advisoryInCurrentStage);
  if (!current.some(c => c.status === 'checked')) return current.length ? sci("本次尚无已达标项，请核对待确认项目。") : sci("当前范围没有可自动核验的项目。");
  return current.some(c => c.status !== 'checked') ? sci("可自动核验的项目已通过，仍有项目需核对。") : sci("已核验项目均达标。");
}

function CheckList({ checks, report }) {
  const item = c => <li key={c.id}><Pill tone={CHECK_STATUS[c.status][1]}>{CHECK_STATUS[c.status][0]}</Pill>
    <span>{c.advisoryInCurrentStage && <small>{sci("终稿参考 · ")}</small>}{reportText(c.text,'Review the journal’s '+(c.field || 'artwork')+' requirements.')}</span></li>;
  return <section className="tw-preflight-section" aria-label={sci("规范检查")}>
    <h3>{sci("规范检查")}{report.notice && <InfoTip label={sci("检查范围")}>{reportText(report.notice,'Verify fonts, image quality, AI permissions and scientific accuracy with the journal.')}</InfoTip>}</h3>
    <ul className="tw-preflight-checks">{checks.filter(c => !['checked', 'uncheckable'].includes(c.status) && !c.advisoryInCurrentStage).map(item)}
      {report.policy.map(p => <li key={p.code}><Pill tone={p.blocking ? 'fail' : 'muted'}>{p.blocking ? sci("限制") : sci("提示")}</Pill><span>{reportText(p.text,'Verify journal restrictions and disclosure requirements before submission.')}</span></li>)}
    </ul>
    {['uncheckable', 'checked', 'advisory'].map(status => {
      const group = checks.filter(c => status === 'advisory' ? c.advisoryInCurrentStage : !c.advisoryInCurrentStage && c.status === status);
      if (!group.length) return null;
      return <details key={status}><summary>{status === 'advisory' ? sci("终稿参考") : CHECK_STATUS[status][0]} ({group.length})</summary>
        <ul className="tw-preflight-checks">{group.map(item)}</ul>
      </details>;
    })}
  </section>;
}

function ScopeControl({ label, value, options, onChange }) {
  return <ControlField className="tw-setting-row" label={label}>
    <MenuSelect value={value} onChange={e => onChange(e.target.value)}>
      {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{reportText(name,id)}</option>)}
    </MenuSelect>
  </ControlField>;
}

function ColorAudit({ palette, onVision, onPalette }) {
  const [feedback, setFeedback] = useState('');
  const pairs = palette.confusablePairs || [];
  function simulate(mode) {
    onVision?.(mode);
    setFeedback(onVision ? sci("已切换到{0}模拟，关闭预检后可查看。", COLORBLIND_LABELS[mode]) : sci("可在预览的「色觉模拟」中选择{0}。", COLORBLIND_LABELS[mode]));
  }
  return <section className="tw-preflight-section" aria-label={sci("色觉审计")}>
    <h3>{sci("色觉审计")}<Pill tone={PALETTE_STATUS[palette.status][1]}>{PALETTE_STATUS[palette.status][0]}</Pill></h3>
    {palette.sampledColors.length > 0 && <Swatches colors={palette.sampledColors} label={sci("抽样颜色")} />}
    {pairs.length > 0 && <ul className="tw-preflight-pairs" aria-label={sci("易混淆颜色")}>
      {pairs.slice(0, MAX_PAIRS).map(p => <li key={`${p.a}-${p.b}-${p.cvd}`}>
        <button type="button" aria-label={sci("模拟{0} · {1} 与 {2}", COLORBLIND_LABELS[p.cvd], p.a, p.b)} onClick={() => simulate(p.cvd)}>
          <Swatches colors={[p.a, p.b]} label={sci("原色")} /><span aria-hidden="true">→</span>
          <Swatches colors={[simulateHex(p.a, p.cvd), simulateHex(p.b, p.cvd)]} label={COLORBLIND_LABELS[p.cvd]} />
          <span>{COLORBLIND_LABELS[p.cvd]}</span><span className="tw-preflight-delta">ΔE {round(p.normalDeltaE)} → {round(p.simulatedDeltaE)}</span>
        </button>
      </li>)}
    </ul>}
    {pairs.length > MAX_PAIRS && <p className="tw-muted">{sci("另有 ")}{pairs.length - MAX_PAIRS}{sci(" 组")}</p>}
    {palette.status !== 'pass' && <div className="tw-preflight-hint"><Swatches colors={OKABE_ITO} label={sci("Okabe–Ito 色板")}/>
      {onPalette ? <button type="button" onClick={() => { onPalette('okabe_ito'); setFeedback(sci("已切换画布色板，已有图形颜色保持不变。")); }}>{sci("一键换色板 · Okabe–Ito")}</button> : sci("推荐 Okabe–Ito")}
    </div>}
    {feedback && <p role="status" className="tw-preflight-notice">{feedback}</p>}
  </section>;
}

// Trial checks are local to the dialog. The original task snapshot remains the
// source of truth when the user returns to its journal, even after an export.
export default function FigurePreflightDialog({ target, subject, defaults, preset, base, userId, onApply, onApplySvg, onExport, onPalette, onVision, onClose, request = preflightFigureRequest, download = downloadBase64File }) {
  const original = defaults?.journalSelection || null;
  const [selection, setSelection] = useState(() => preset?.journalSelection !== undefined ? preset.journalSelection : original);
  // A canvas already measured in mm is its own layout width when no default applies.
  const [width, setWidth] = useState(() => {
    const doc = target.layeredDocument;
    return preset?.widthMm ?? defaults?.widthMm ?? (doc?.unit === 'mm' && validWidth(doc.width) ? doc.width : selection?.widthMm) ?? 85;
  });
  const [mode, setMode] = useState(preset?.checkMode || 'stage');
  const [trial, setTrial] = useState(false), [dirty, setDirty] = useState(false);
  const [report, setReport] = useState(null), [preview, setPreview] = useState(null), [chosen, setChosen] = useState(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [before, setBefore] = useState(null);
  const controller = useRef(null), source = useRef(null), heading = useRef(null);
  const widthMm = Number(width), widthInvalid = !validWidth(width);
  const vector = !!target.layeredDocument || target.version?.format === 'svg';
  const journalId = selection?.journalId || '';
  const { specs, error: specError } = usePublicationSpecs(selection, vector ? 'svg' : 'png', mode);
  const checkMode = selection ? mode : 'stage';

  async function check(autoFix) {
    if (widthInvalid || specError) return;
    controller.current?.abort();
    const abort = controller.current = new AbortController();
    setBusy(autoFix ? 'fix' : 'check'); setError(''); setPreview(null); setDirty(false);
    try {
      const input = source.current || (target.layeredDocument ? exportSource({ layeredDocument: target.layeredDocument })
        : exportSource(await versionReference(target.version, { run: target.run, base, userId })));
      if (abort.signal.aborted) return;
      source.current = input;
      const payload = { ...input, ...preflightPayload({ journalId, widthMm, selection }),
        ...(selection && { checkMode }), ...(autoFix && { autoFix }) };
      const response = await request(base, payload, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      if (autoFix) setPreview(response);
      else { setReport(response); setChosen(null); }
    } catch (e) { if (!abort.signal.aborted) setError(vectorErrorMessage(e) || errorMessage(e)); }
    finally { if (controller.current === abort) { controller.current = null; setBusy(''); } }
  }
  // The accepted fix sets source.current before rechecking its own document.
  // Other replacements invalidate both the cached bytes and any in-flight report.
  const applied = useRef(null);
  useEffect(() => {
    if (applied.current && applied.current === target.layeredDocument) {
      applied.current = null;
    } else {
      source.current = null;
      invalidate();
      void check();
    }
  }, [target.layeredDocument, target.version?.id, target.version?.url, target.version?.assetRef, target.version?.resultId,
    target.version?.jobCandidateId, target.run?.execution?.jobId, target.version?.format, userId]);
  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (before != null && report) heading.current?.focus();
  }, [before, report]);

  // Remove obsolete results and reject late replies synchronously. An explicit
  // recheck avoids uploading the figure for every digit of a custom width.
  function invalidate() {
    controller.current?.abort(); controller.current = null;
    setBusy(''); setReport(null); setBefore(null); setChosen(null); setPreview(null); setError(''); setDirty(true);
  }
  function pickJournal(id) {
    invalidate();
    const next = id === original?.journalId ? original : journalScope(original || selection, id, defaultJournalSelection(id)?.widthMm);
    setSelection(next);
    if (next) setWidth(next === original ? defaults.widthMm ?? next.widthMm : next.widthMm);
    setTrial(false);
  }
  function close() { controller.current?.abort(); onClose(); }

  async function confirm() {
    setError('');
    try {
      if (target.layeredDocument) {
        const doc = preview.fixedLayeredDocument;
        onApply(doc, preview.appliedFixes);
        applied.current = doc;
        source.current = exportSource({ layeredDocument: doc });
        setBefore(countUnmet(report)); setReport(null); setPreview(null);
        await check();
        return;
      }
      const stem = target.version ? `Tuyan-${target.version.candidateLabel}-v${target.version.number}` : 'Tuyan';
      download({ filename: `${stem}-preflight.svg`, mimeType: 'image/svg+xml', base64: await blobBase64(new Blob([preview.fixedSvg])) });
    } catch (e) { setError(e.message); }
  }
  function exportAs(format) {
    const mm = report.widthMm;
    const resolved = report.resolvedSpecs || specs?.effective;
    const selectedJournal = report.journalSelection || journalScope(selection, journalId, mm);
    const suggested = format || recommendedFormat(resolved, !vector) || (vector ? 'pdf' : 'tiff');
    onExport(suggested, mm, {
      journalSelection: selectedJournal && { ...selectedJournal, widthMm: mm }, checkMode,
      dpi: format === 'tiff' ? 300 : recommendedDpi(resolved?.dpi) || 300, preserveNativePixels: !vector,
    });
  }

  const fixes = (report?.fixes || []).map(f => ({...f, label:reportText(f.label,f.kind.replaceAll('-',' ')), description:reportText(f.description)}));
  const autoFixes = vector ? fixes.filter(f => VECTOR_FIXES.includes(f.kind) && f.autoApplicable) : [];
  const manualFixes = fixes.filter(f => VECTOR_FIXES.includes(f.kind) && !autoFixes.includes(f));
  const exportFixes = fixes.filter(f => EXPORT_FIXES[f.kind]);
  const selected = chosen ?? autoFixes.map(f => f.kind);
  const fixLabel = kind => fixes.find(f => f.kind === kind)?.label || kind;
  const palette = report?.colorblind;
  // Real font metrics: enlarging text may make labels collide after the fix.
  const overlaps = [...new Set([
    ...(preview?.afterSummary?.textOverlapWarnings || []),
    ...[...(preview?.afterSummary?.checks || []), ...(preview?.checks || [])]
      .filter(c => c.id === 'publication-text-overlap' && c.status !== 'checked')
      .map(c => c.text),
  ].filter(text => typeof text === 'string' && text.trim()))];
  const checks = [...(report?.checks || [])].sort((a, b) => CHECK_ORDER.indexOf(a.status) - CHECK_ORDER.indexOf(b.status));
  const canConfirm = preview?.appliedFixes?.length > 0 && (target.layeredDocument ? !!onApply && !!preview.fixedLayeredDocument : !!preview.fixedSvg);

  const journal = journalName(journalId) || sci("通用出版规范");
  const resolved = report?.resolvedSpecs;
  const stageLabels = journalStageLabels(journalId);
  const header = [journal, selection && sci(stageLabels.stages[selection.stage]), selection && sci(JOURNAL_PURPOSES[selection.purpose]),
    `${round(report?.widthMm ?? widthMm)} mm`].filter(Boolean).join(' · ');
  return <WorkspaceDialog title={sci("投稿预检")} className="tw-figure-dialog tw-preflight-dialog" onClose={close}>
    <div className="tw-preflight-scope">
      <strong>{journal}</strong>
      {selection && <small>{selection.version}</small>}
      <button type="button" aria-expanded={trial} onClick={() => setTrial(!trial)}>{sci("换期刊试检")}</button>
    </div>
    {trial && <ScopeControl label={sci("期刊规则")} value={journalId} onChange={pickJournal}
      options={{ '': sci("通用出版规范"), ...Object.fromEntries(JOURNALS.map(j => [j.id, j.name])) }}/>}
    {selection && <div role="group" aria-label={sci("检查标准")} className="tw-preflight-mode">
      {[['stage', sci("按当前阶段")], ['production-target', sci("按终稿制作标准")]].map(([id, label]) =>
        <button key={id} type="button" aria-pressed={mode === id} onClick={() => { if (mode !== id) { invalidate(); setMode(id); } }}>{label}</button>)}
    </div>}
    <div className="tw-figure-options tw-preflight-options">
      {selection && <>
        <ScopeControl label={sci(stageLabels.label)} value={selection.stage} options={stageLabels.stages} onChange={stage => { invalidate(); setSelection({ ...selection, stage }); }}/>
        <ScopeControl label={sci("图件用途")} value={selection.purpose} options={JOURNAL_PURPOSES} onChange={purpose => { invalidate(); setSelection({ ...selection, purpose }); }}/>
      </>}
      <PublicationWidthField key={journalId} value={width} onChange={value => { invalidate(); setWidth(value); }} specs={specs?.effective}/>
    </div>
    <div className="tw-figure-actions">
      {dirty && <span role="status" className="tw-preflight-dirty">{sci("条件已变更，报告已过期")}</span>}
      <InfoTip label={sci("投稿预检说明")}>{subject && `${subject}。`}{sci("按版面宽度测量图件。换期刊试检不会更改任务设置。")}</InfoTip>
      <button type="button" className={dirty ? 'tw-figure-primary' : undefined} disabled={!!busy || widthInvalid || !!specError} onClick={() => check()}>
        {busy === 'check' ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}{busy === 'check' ? sci("正在检查…") : sci("重新检查")}
      </button>
    </div>
    <span className="tw-sr" role="status">{busy === 'check' ? sci("正在检查") : busy === 'fix' ? sci("正在生成修复预览") : ''}</span>
    {(specError || error) && <p className="tw-figure-error" role="alert">{reportText(specError || error,'Could not run preflight. Check the format and settings. The original is unchanged.')}</p>}
    {before != null && !report && <p role="status" className="tw-preflight-notice">{sci("修复已应用，可撤销。")}{busy ? sci("正在复检…") : sci("请重新检查。")}</p>}
    {report && <div className="tw-preflight-report" aria-busy={busy === 'check' || undefined}>
      <div className="tw-preflight-summary" ref={heading} tabIndex={-1}>
        <h3>{header}</h3>
        {before != null && <p role="status">{sci("已应用修复，可撤销 · 未满足 ")}{before} → {countUnmet(report)}</p>}
        <strong>{verdict(report)}</strong>
      </div>
      {resolved && <JournalSpecs specs={resolved} rules={specs?.rules} sourceStages={resolved.sourceStages} stage={selection?.stage} checkMode={checkMode}/>}
      <dl className="tw-preflight-metrics" aria-label={sci("关键指标")}>
        <Metric label={sci("排版尺寸")} value={`${round(report.widthMm)} × ${round(report.heightMm)} mm`} />
        <Metric label={sci("字号")} value={fontRange(report.typography)} warn={report.typography.smallTextCount > 0} note={report.typography.smallTextCount > 0 ? sci("{0} 处 < {1} pt", report.typography.smallTextCount, report.typography.minRequiredPt) : ''} />
        <Metric label={sci("最细线宽")} value={pt(report.strokes.minStrokePt)} warn={report.strokes.thinStrokeCount > 0} note={report.strokes.thinStrokeCount > 0 ? sci("{0} 处 < {1} pt", report.strokes.thinStrokeCount, report.strokes.minRequiredPt) : ''} />
        <Metric label={sci("嵌入位图")} value={report.embeddedRasterMinDpi == null ? '—' : `${Math.round(report.embeddedRasterMinDpi)} ppi`} warn={report.embeddedRasterMinDpi != null && report.embeddedRasterMinDpi < (resolved?.dpi?.min ?? 300)} />
        <Metric label={sci("白色背景")} value={yesNo(report.hasWhiteBackground)} warn={report.hasWhiteBackground === false} />
        <Metric label={sci("面板标签")} value={report.panelLabels.labels.length ? report.panelLabels.labels.join(' ') : '—'} warn={!report.panelLabels.consistent} note={report.panelLabels.consistent ? '' : sci("大小写不一")} />
      </dl>

      <CheckList checks={checks} report={report}/>
      <ColorAudit palette={palette} onVision={onVision} onPalette={onPalette}/>

      {(autoFixes.length > 0 || manualFixes.length > 0 || exportFixes.length > 0) && <section className="tw-preflight-section" aria-label={sci("修复")}>
        <h3>{sci("修复")}</h3>
        {autoFixes.length > 0 && <div className="tw-preflight-fixes" role="group" aria-label={sci("自动修复项目")}>
          {autoFixes.map(f => <span key={f.id}><label><input type="checkbox" checked={selected.includes(f.kind)} disabled={!!busy}
            onChange={e => { setChosen(e.target.checked ? [...selected, f.kind] : selected.filter(k => k !== f.kind)); setPreview(null); }} />{f.label}</label><InfoTip label={sci("{0}说明", f.label)}>{f.description}</InfoTip></span>)}
        </div>}
        {manualFixes.length > 0 && <ul className="tw-preflight-checks">{manualFixes.map(f => <li key={f.id}><Pill tone="muted">{sci("人工调整")}</Pill><span>{f.label}</span></li>)}</ul>}
        <div className="tw-figure-actions">
          {exportFixes.map(f => <button type="button" key={f.id} disabled={!onExport || !!busy} onClick={() => exportAs(EXPORT_FIXES[f.kind])}><FileOutput size={16} aria-hidden="true" />{f.label}</button>)}
          {autoFixes.length > 0 && <button type="button" className="tw-figure-primary" disabled={!!busy || !selected.length} onClick={() => check(autoFixOptions(report, selected))}>{busy === 'fix' ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <Wand2 size={16} aria-hidden="true" />}{busy === 'fix' ? sci("正在生成预览…") : sci("预览修复")}</button>}
        </div>
      </section>}

      {preview && <section className="tw-preflight-section tw-preflight-preview" aria-label={sci("修复预览")}>
        {preview.appliedFixes?.length ? <>
          <p>{sci("修复副本：")}{preview.appliedFixes.map(fixLabel).join('、')}</p>
          {preview.afterSummary && <table className="tw-preflight-compare">
            <thead><tr><th scope="col">{sci("指标")}</th><th scope="col">{sci("当前")}</th><th scope="col">{sci("修复后")}</th></tr></thead>
            <tbody>{COMPARE.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value(preview)}</td><td>{value(preview.afterSummary)}</td></tr>)}</tbody>
          </table>}
          {overlaps.length > 0 && <div className="tw-preflight-hint" role="alert">
            <strong>{sci("放大字号后可能出现文字重叠")}</strong>
            <ul>{overlaps.map(text => <li key={text}>{reportText(text,'Check for overlapping labels after enlarging text.')}</li>)}</ul>
          </div>}
          {canConfirm && <div className="tw-figure-actions">
            {target.layeredDocument ? <button type="button" className="tw-figure-primary" onClick={confirm}><Check size={16} aria-hidden="true" />{sci("应用到画布")}</button>
              : <button type="button" className="tw-figure-primary" onClick={confirm}><Download size={16} aria-hidden="true" />{sci("下载修复后 SVG")}</button>}
            {preview.fixedSvg && onApplySvg && <button type="button" onClick={() => onApplySvg(preview.fixedSvg)}>{sci("在画布中应用")}</button>}
          </div>}
        </> : <p role="status">{sci("没有可自动修复的内容。")}</p>}
      </section>}
      {onExport && <div className="tw-figure-actions">
        <button type="button" disabled={!!busy} className="tw-figure-primary" onClick={() => exportAs()}><FileOutput size={16}/>{sci("出版级导出")}</button>
      </div>}
    </div>}
  </WorkspaceDialog>;
}
