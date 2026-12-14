import { useEffect, useRef, useState } from 'react';
import { Check, Download, FileOutput, LoaderCircle, RefreshCw, Wand2 } from 'lucide-react';
import { preflightFigureRequest } from '@paperbanana/api/figure-preflight';
import { JOURNALS, defaultJournalSelection } from '../../../../packages/api/src/journal-rules.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import { simulateHex } from '../../../../packages/api/src/colorblind.mjs';
import { COLORBLIND_LABELS } from './ColorblindPreviewControl.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { blobBase64, downloadBase64File, exportSource, versionReference } from '../workspace/workspaceFigureTools.js';
import { vectorErrorMessage } from '../workspace/vectorErrors.js';
import { paletteById } from '../lib/journalPalettes.js';
import './figureDialogs.css';
import './figurePreflight.css';

const WIDTHS = [['85', '单栏 85 mm'], ['175', '双栏 175 mm'], ['custom', '自定义']];
const CHECK_STATUS = { unmet: ['未满足', 'fail'], pending: ['待确认', 'warn'], uncheckable: ['人工核对', 'muted'], checked: ['达标', 'pass'] };
const CHECK_ORDER = Object.keys(CHECK_STATUS);
const PALETTE_STATUS = { pass: ['通过', 'pass'], warn: ['注意', 'warn'], fail: ['存在混淆', 'fail'] };
const VECTOR_FIXES = ['scale-min-font', 'widen-thin-strokes', 'flatten-white-background'];
const EXPORT_FIXES = { 'export-tiff-300dpi': 'tiff', 'export-pdf-vector': 'pdf' };
const OKABE_ITO = paletteById('okabe_ito').colors;
const MAX_PAIRS = 6;

const round = v => Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '—';
const pt = v => Number.isFinite(v) ? `${round(v)} pt` : '—';
const yesNo = v => v == null ? '—' : v ? '是' : '否';
const fontRange = t => !Number.isFinite(t.minFontPt) ? '—' : t.minFontPt === t.maxFontPt ? pt(t.minFontPt) : `${round(t.minFontPt)}–${pt(t.maxFontPt)}`;
// Before / after rows for an auto-fix preview.
const COMPARE = [
  ['最小字号', s => pt(s.typography.minFontPt)],
  ['偏小文字', s => String(s.typography.smallTextCount)],
  ['最细线宽', s => pt(s.strokes.minStrokePt)],
  ['过细线条', s => String(s.strokes.thinStrokeCount)],
  ['白色背景', s => yesNo(s.hasWhiteBackground)],
];

/**
 * Journal fields of a preflightFigure request. Core rejects `journalSelection`
 * together with `journalId`, and a selection's width wins over `widthMm`, so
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
function widthState(mm) {
  const n = Number(mm);
  return [85, 175].includes(n) ? [String(n), '120'] : n >= 10 && n <= 1000 ? ['custom', String(n)] : ['85', '120'];
}
const errorMessage = e => e.status === 401 || e.status === 403 ? '请先登录后再检查。' : e.status === 429 ? '预检服务繁忙，请稍后再试。' : e.message || '预检失败，原图保持不变。';

function Pill({ tone, children }) { return <span className={`tw-preflight-pill is-${tone}`}>{children}</span>; }
function Metric({ label, value, warn, note }) {
  return <div className={warn ? 'is-warn' : undefined}><dt>{label}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>;
}
function Swatches({ colors, label }) {
  return <span className="tw-preflight-swatches" role="img" aria-label={`${label}：${colors.join('、')}`}>
    {colors.map((color, i) => <span key={`${color}-${i}`} style={{ background: color }} title={color} aria-hidden="true" />)}
  </span>;
}

/**
 * Submission preflight of a saved result (`target.version`) or of the open
 * canvas (`target.layeredDocument`). Vector fixes are previewed first; the
 * canvas changes only through `onApply`, and a saved result only through an
 * explicit download of the fixed copy. Export fixes hand over to publication
 * export with `onExport(format, widthMm)`.
 */
export default function FigurePreflightDialog({ target, subject, defaults, base, userId, onApply, onExport, onClose, request = preflightFigureRequest, download = downloadBase64File }) {
  const selection = defaults?.journalSelection || null;
  const [journalId, setJournalId] = useState(() => JOURNALS.some(j => j.id === selection?.journalId) ? selection.journalId : '');
  const [initialWidth] = useState(() => {
    const doc=target.layeredDocument;
    const mm=defaults?.widthMm??(doc?.unit==='mm'?doc.width:selection?.widthMm??85);
    return mm<10||mm>1000?['custom',String(mm)]:widthState(mm);
  });
  const [width, setWidth] = useState(initialWidth[0]), [customWidth, setCustomWidth] = useState(initialWidth[1]);
  const [report, setReport] = useState(null), [preview, setPreview] = useState(null), [chosen, setChosen] = useState(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const controller = useRef(null), source = useRef(null);
  const widthMm = width === 'custom' ? Number(customWidth) : Number(width);
  const widthInvalid = !(widthMm >= 10 && widthMm <= 1000);
  const vector = !!target.layeredDocument || target.version?.format === 'svg';

  async function check(autoFix) {
    if (widthInvalid) return;
    controller.current?.abort();
    const abort = controller.current = new AbortController();
    setBusy(autoFix ? 'fix' : 'check'); setError(''); setPreview(null);
    try {
      source.current ||= target.layeredDocument ? { source: { kind: 'layered', layeredDocument: target.layeredDocument } }
        : exportSource(await versionReference(target.version, { run: target.run, base, userId }));
      const payload = { ...source.current, ...preflightPayload({ journalId, widthMm, selection }), ...(autoFix && { autoFix }) };
      const response = await request(base, payload, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      if (autoFix) setPreview(response); else { setReport(response); setChosen(null); }
    } catch (e) { if (!abort.signal.aborted) setError(vectorErrorMessage(e) || errorMessage(e)); }
    finally { if (controller.current === abort) { controller.current = null; setBusy(''); } }
  }
  // The first check runs on open; later checks only when asked.
  useEffect(() => { void check(); return () => controller.current?.abort(); }, []);

  function pick(setter, value) { setter(value); setPreview(null); setError(''); }
  function pickJournal(id) {
    pick(setJournalId, id);
    const mm = JOURNALS.find(j => j.id === id)?.defaults?.widthMm;
    if (mm) { const [next, custom] = widthState(mm); setWidth(next); setCustomWidth(custom); }
  }
  function close() { controller.current?.abort(); onClose(); }
  async function confirm() {
    setError('');
    try {
      if (target.layeredDocument) { onApply(preview.fixedLayeredDocument, preview.appliedFixes); onClose(); return; }
      const stem = target.version ? `Tuyan-${target.version.candidateLabel}-v${target.version.number}` : 'Tuyan';
      download({ filename: `${stem}-preflight.svg`, mimeType: 'image/svg+xml', base64: await blobBase64(new Blob([preview.fixedSvg])) });
    } catch (e) { setError(e.message); }
  }

  const fixes = report?.fixes || [];
  const autoFixes = vector ? fixes.filter(f => VECTOR_FIXES.includes(f.kind) && f.autoApplicable) : [];
  const manualFixes = fixes.filter(f => VECTOR_FIXES.includes(f.kind) && !autoFixes.includes(f));
  const exportFixes = fixes.filter(f => EXPORT_FIXES[f.kind]);
  const selected = chosen ?? autoFixes.map(f => f.kind);
  const fixLabel = kind => fixes.find(f => f.kind === kind)?.label || kind;
  const palette = report?.colorblind;
  const pairs = palette?.confusablePairs || [];
  const overlaps = [...new Set([
    ...(preview?.afterSummary?.textOverlapWarnings || []),
    ...[...(preview?.afterSummary?.checks || []), ...(preview?.checks || [])]
      .filter(check=>check.id==='publication-text-overlap' && check.status!=='checked')
      .map(check=>check.text),
  ].filter(text=>typeof text==='string' && text.trim()))];
  const checks = [...(report?.checks || [])].sort((a, b) => CHECK_ORDER.indexOf(a.status) - CHECK_ORDER.indexOf(b.status));
  const canConfirm = preview?.appliedFixes?.length > 0 && (target.layeredDocument ? !!onApply && !!preview.fixedLayeredDocument : !!preview.fixedSvg);

  return <WorkspaceDialog title="投稿预检" className="tw-figure-dialog tw-preflight-dialog" onClose={close}>
    {subject && <p className="tw-figure-subject">{subject}</p>}
    <div className="tw-figure-options tw-preflight-options">
      <ControlField className="tw-setting-row" label={<>期刊规则</>}>
        <MenuSelect value={journalId} disabled={!!busy} onChange={e => pickJournal(e.target.value)}>
          <option value="">通用出版规范</option>
          {JOURNALS.map(j => <option key={j.id} value={j.id}>{j.name}</option>)}
        </MenuSelect>
      </ControlField>
      <ControlField className="tw-setting-row" label={<>幅宽</>}>
        <MenuSelect value={width} disabled={!!busy} onChange={e => pick(setWidth, e.target.value)}>{WIDTHS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</MenuSelect>
      </ControlField>
      {width === 'custom' && <ControlField className="tw-setting-row" label={<>自定义幅宽（mm）</>}>
        <input type="number" min="10" max="1000" step="0.01" value={customWidth} disabled={!!busy} aria-invalid={widthInvalid || undefined} onChange={e => pick(setCustomWidth, e.target.value)} />
      </ControlField>}
    </div>
    <div className="tw-figure-actions">
      <InfoTip label="投稿预检说明">按最终排版幅宽测量字号、线宽、位图分辨率、背景与面板标签，并在三种色觉模拟下检查抽样颜色。期刊规则仅覆盖已核验的条目。</InfoTip>
      <button type="button" disabled={!!busy || widthInvalid} onClick={() => check()}>{busy === 'check' ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}{busy === 'check' ? '正在检查…' : '重新检查'}</button>
    </div>
    <p className="tw-sr" role="status">{busy === 'check' ? '正在检查' : busy === 'fix' ? '正在生成修复预览' : ''}</p>
    {widthInvalid && <p className="tw-figure-error" role="alert">幅宽需在 10–1000 mm 之间。</p>}
    {error && <p className="tw-figure-error" role="alert">{error}</p>}
    {report && <div className="tw-preflight-report" aria-busy={busy === 'check' || undefined}>
      <dl className="tw-preflight-metrics" aria-label="关键指标">
        <Metric label="排版尺寸" value={`${round(report.widthMm)} × ${round(report.heightMm)} mm`} />
        <Metric label="字号" value={fontRange(report.typography)} warn={report.typography.smallTextCount > 0} note={report.typography.smallTextCount > 0 ? `${report.typography.smallTextCount} 处 < ${report.typography.minRequiredPt} pt` : ''} />
        <Metric label="最细线宽" value={pt(report.strokes.minStrokePt)} warn={report.strokes.thinStrokeCount > 0} note={report.strokes.thinStrokeCount > 0 ? `${report.strokes.thinStrokeCount} 处 < ${report.strokes.minRequiredPt} pt` : ''} />
        <Metric label="嵌入位图" value={report.embeddedRasterMinDpi == null ? '—' : `${Math.round(report.embeddedRasterMinDpi)} ppi`} warn={report.embeddedRasterMinDpi != null && report.embeddedRasterMinDpi < 300} />
        <Metric label="白色背景" value={yesNo(report.hasWhiteBackground)} warn={report.hasWhiteBackground === false} />
        <Metric label="面板标签" value={report.panelLabels.labels.length ? report.panelLabels.labels.join(' ') : '—'} warn={!report.panelLabels.consistent} note={report.panelLabels.consistent ? '' : '大小写不一'} />
      </dl>

      <section className="tw-preflight-section" aria-label="色觉审计">
        <h3>色觉审计<Pill tone={PALETTE_STATUS[palette.status][1]}>{PALETTE_STATUS[palette.status][0]}</Pill></h3>
        {palette.sampledColors.length > 0 && <Swatches colors={palette.sampledColors} label="抽样颜色" />}
        {pairs.length > 0 && <ul className="tw-preflight-pairs" aria-label="易混淆颜色">
          {pairs.slice(0, MAX_PAIRS).map(p => { const sim = [simulateHex(p.a, p.cvd), simulateHex(p.b, p.cvd)]; return <li key={`${p.a}-${p.b}-${p.cvd}`}>
            <Swatches colors={[p.a, p.b]} label="原色" />
            <span aria-hidden="true">→</span>
            <Swatches colors={sim} label={COLORBLIND_LABELS[p.cvd]} />
            <span>{COLORBLIND_LABELS[p.cvd]}</span>
            <span className="tw-preflight-delta">ΔE {round(p.normalDeltaE)} → {round(p.simulatedDeltaE)}</span>
          </li>; })}
        </ul>}
        {pairs.length > MAX_PAIRS && <p className="tw-muted">另有 {pairs.length - MAX_PAIRS} 组</p>}
        {palette.status !== 'pass' && <p className="tw-preflight-hint"><Swatches colors={OKABE_ITO} label="Okabe–Ito 色板" />推荐 Okabe–Ito 色盲友好色板</p>}
      </section>

      <section className="tw-preflight-section" aria-label="规范检查">
        <h3>规范检查</h3>
        <ul className="tw-preflight-checks">
          {checks.map(c => <li key={c.id}><Pill tone={CHECK_STATUS[c.status]?.[1] || 'muted'}>{CHECK_STATUS[c.status]?.[0] || c.status}</Pill><span>{c.text}</span></li>)}
          {report.policy.map(p => <li key={p.code}><Pill tone={p.blocking ? 'fail' : 'muted'}>{p.blocking ? '限制' : '提示'}</Pill><span>{p.text}</span></li>)}
        </ul>
        {report.notice && <p className="tw-preflight-notice">{report.notice}</p>}
      </section>

      {(autoFixes.length > 0 || manualFixes.length > 0 || exportFixes.length > 0) && <section className="tw-preflight-section" aria-label="修复">
        <h3>修复</h3>
        {autoFixes.length > 0 && <div className="tw-preflight-fixes" role="group" aria-label="自动修复项目">
          {autoFixes.map(f => <label key={f.id}><input type="checkbox" checked={selected.includes(f.kind)} disabled={!!busy}
            onChange={e => { setChosen(e.target.checked ? [...selected, f.kind] : selected.filter(k => k !== f.kind)); setPreview(null); }} />{f.label}<InfoTip label={`${f.label}说明`}>{f.description}</InfoTip></label>)}
        </div>}
        {manualFixes.length > 0 && <ul className="tw-preflight-checks">{manualFixes.map(f => <li key={f.id}><Pill tone="muted">人工调整</Pill><span>{f.label}</span></li>)}</ul>}
        <div className="tw-figure-actions">
          {exportFixes.map(f => <button type="button" key={f.id} disabled={!onExport || !!busy} onClick={() => onExport(EXPORT_FIXES[f.kind], report.widthMm)}><FileOutput size={16} aria-hidden="true" />{f.label}</button>)}
          {autoFixes.length > 0 && <button type="button" className="tw-figure-primary" disabled={!!busy || !selected.length} onClick={() => check(autoFixOptions(report, selected))}>{busy === 'fix' ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <Wand2 size={16} aria-hidden="true" />}{busy === 'fix' ? '正在生成预览…' : '预览修复'}</button>}
        </div>
      </section>}

      {preview && <section className="tw-preflight-section tw-preflight-preview" aria-label="修复预览">
        {preview.appliedFixes?.length ? <>
          <p>修复副本：{preview.appliedFixes.map(fixLabel).join('、')}</p>
          {preview.afterSummary && <table className="tw-preflight-compare">
            <thead><tr><th scope="col">指标</th><th scope="col">当前</th><th scope="col">修复后</th></tr></thead>
            <tbody>{COMPARE.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value(preview)}</td><td>{value(preview.afterSummary)}</td></tr>)}</tbody>
          </table>}
          {overlaps.length>0&&<div className="tw-preflight-hint" role="alert">
            <strong>放大字号后可能出现文字重叠</strong>
            <ul>{overlaps.map(text=><li key={text}>{text}</li>)}</ul>
          </div>}
          {canConfirm && <div className="tw-figure-actions">
            {target.layeredDocument ? <button type="button" className="tw-figure-primary" onClick={confirm}><Check size={16} aria-hidden="true" />应用到画布</button>
              : <button type="button" className="tw-figure-primary" onClick={confirm}><Download size={16} aria-hidden="true" />下载修复后 SVG</button>}
          </div>}
        </> : <p role="status">没有可自动修复的内容。</p>}
      </section>}
    </div>}
  </WorkspaceDialog>;
}
