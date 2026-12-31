import { sci, reportText } from '../i18n/scientificTools.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileDown, LoaderCircle } from 'lucide-react';
import { isJournalUnlocked } from '@paperbanana/api/entitlements';
import { TierBadge, planName, useEntitlements } from '../plus/EntitlementContext.jsx';
import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import { exportFigureRequest } from '@paperbanana/api/figure-export';
import { journalStageLabels } from '@paperbanana/api/journal-constants';
import { journalName } from '../lib/journalNames.js';
import { validWidth } from '../lib/publicationWidths.js';
import { rasterFormat, recommendedDpi, recommendedFormat } from '../lib/publicationOptions.js';
import PublicationWidthField, { usePublicationSpecs } from './PublicationWidthField.jsx';
import DownloadChoices from './DownloadChoices.jsx';
import JournalCheckReport from './JournalCheckReport.jsx';
import JournalSpecs from './JournalSpecs.jsx';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { downloadBase64File, publicationSource } from '../workspace/workspaceFigureTools.js';
import { vectorErrorMessage } from '../workspace/vectorErrors.js';
import './figureDialogs.css';

export const EXPORT_FORMATS = Object.freeze([
  { id: 'pdf', label: 'PDF', note: sci("矢量") },
  { id: 'eps', label: 'EPS', note: sci("矢量") },
  { id: 'pptx', label: 'PPTX', note: sci("可编辑") },
  { id: 'tiff', label: 'TIFF', note: sci("白底 LZW") },
  { id: 'png', label: 'PNG', note: sci("高清") },
  { id: 'svg', label: 'SVG', note: sci("分层") },
]);

export function exportPayload({ format, width, customWidth, dpi, background, slideLayout, journalSelection, preserveNativePixels }) {
  const widthMm = width === 'custom' ? Number(customWidth) : Number(width);
  return {
    format, widthMm,
    ...(journalSelection && { journalSelection: { ...journalSelection, widthMm } }),
    ...(rasterFormat(format) && (preserveNativePixels ? { preserveNativePixels: true } : { dpi: Number(dpi) })),
    ...(format === 'png' && { background }),
    ...(format === 'pptx' && { slideLayout }),
  };
}

export function widthChoice(widthMm) {
  const mm = Number(widthMm);
  if (!validWidth(mm)) return ['85', '120'];
  return [85, 175].includes(mm) ? [String(mm), '120'] : ['custom', String(mm)];
}

function PixelFacts({ facts }) {
  const native = facts.nativeWidth != null && facts.nativeHeight != null;
  return <div className="tw-pixel-facts">
    <span>{native ? sci("原图 {0} × {1} px → ", facts.nativeWidth, facts.nativeHeight) : ''}{sci("导出 ")}{facts.exportedWidth} × {facts.exportedHeight} px</span>
    <span>{sci("有效分辨率 ")}{Number(facts.effectiveDpi).toFixed(1)} ppi</span>
    {native && <strong data-resampled={facts.resampled}>{facts.resampled ? sci("已重采样，放大不会增加原图细节。") : sci("保留原像素尺寸")}</strong>}
  </div>;
}

export default function PublicationExportDialog({
  tier, onUpgrade, onEditLayers, target, subject, base, userId, defaults, journalSelection:selection = defaults?.journalSelection, onClose, onBack,
  initialFormat, initialWidthMm, initialDpi, preserveNativePixels, checkMode = 'stage',
  request, download = downloadBase64File,
}) {
  const access = useEntitlements(tier,onUpgrade);
  const {entitlements} = access;
  const journalSelection = isJournalUnlocked(access.tier,selection?.journalId) ? selection : null;
  const required = id => entitlements.exportFormats.includes(id) ? null : id==='pptx' ? 'pro' : 'plus';
  const png = target.version?.format === 'png' && !target.layeredDocument;
  // A canvas already measured in mm is its own layout width when no default applies.
  const [width, setWidth] = useState(() => {
    const doc = target.layeredDocument;
    return initialWidthMm ?? defaults?.widthMm ?? (doc?.unit === 'mm' && validWidth(doc.width) ? doc.width : journalSelection?.widthMm) ?? 85;
  });
  const [chosen, setChosen] = useState(() => EXPORT_FORMATS.some(item => item.id === initialFormat) ? initialFormat : null);
  const [density, setDensity] = useState(() => [300, 600].includes(Number(initialDpi)) ? Number(initialDpi) : null);
  const [background, setBackground] = useState('white'), [slideLayout, setSlideLayout] = useState('fit');
  const [keepOriginal, setKeepOriginal] = useState(preserveNativePixels ?? !!journalSelection);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null);
  const controller = useRef(null);
  const scope = usePublicationSpecs(journalSelection, undefined, checkMode);
  const recommended = recommendedFormat(scope.specs?.effective, png);
  const format = chosen || recommended || (!globalSite && required('pdf') ? (png ? 'png' : 'svg') : 'pdf');
  const imageDownload = !globalSite && (rasterFormat(format) || format==='svg');
  const options = usePublicationSpecs(journalSelection, format, checkMode);
  const specs = options.specs?.effective, specError = scope.error || options.error;
  const dpiHint = recommendedDpi(specs?.dpi), dpi = Math.min(density || dpiHint || 300,entitlements.maxExportDpi);
  const locked = required(format);
  const native = png && rasterFormat(format) && keepOriginal;
  const ready = !busy && validWidth(width) && !scope.loading && !options.loading && !specError;
  const label = EXPORT_FORMATS.find(item => item.id === format).label;
  const formats = scope.specs?.effective.acceptedFormats || [];
  const unsupported = formats.length && !formats.includes('*') && !formats.includes(format);
  useEffect(() => () => controller.current?.abort(), []);
  function pick(value, setter) { setter(value); setResult(null); setError(''); }
  function close() { controller.current?.abort(); onClose(); }
  async function run(watermarkMode = 'none') {
    if (locked) return access.onUpgrade(locked,'export_format');
    if (!ready || controller.current) return;
    const abort = controller.current = new AbortController();
    setBusy(true); setError(''); setResult(null);
    try {
      const payload = exportPayload({ format, width, dpi, background, slideLayout, journalSelection, preserveNativePixels: native });
      // An explicitly provided export transport owns all six formats. The
      // built-in route keeps editable local content on this device.
      if (format === 'pptx' && !png && !request) {
        const { localPptxSource, exportSvgToPptx, downloadPptxResult, fidelitySummary } = await import('../lib/svgToPptx.js');
        const svg = await localPptxSource(target);
        if (abort.signal.aborted) return;
        if (svg) {
          const file = await exportSvgToPptx(svg, payload);
          if (abort.signal.aborted) return;
          downloadPptxResult(file);
          setResult({ filename: file.filename, widthMm: file.widthMm, heightMm: file.heightMm,
            fidelity: fidelitySummary(file.stats), degradations: file.warnings });
          return;
        }
      }
      const source = await publicationSource(target, { base, userId, signal: abort.signal });
      if (abort.signal.aborted) return;
      const audited = !globalSite && watermarkMode!=='explicit' && (imageDownload || source.jobId || source.resultId || source.pngBase64 || source.source?.kind==='png');
      if (audited && !await (await import('./DownloadConfirmation.jsx')).confirmDownload(abort.signal)) return;
      const response = await (request || exportFigureRequest)(base, { ...source, ...payload, ...(imageDownload && {watermarkMode}), ...(audited && {confirmedNoWatermark:true}) }, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      download(response.file);
      const { widthMm, heightMm, pixelFacts, journalReport, degradations = [] } = response;
      // Every reported change stays visible, repeats included; report conversions are added once.
      const conversions = (journalReport?.conversions || []).filter(item => !degradations.includes(item));
      setResult({ filename: response.file.filename, widthMm, heightMm, pixelFacts, journalReport,
        degradations: [...degradations, ...new Set(conversions)] });
    } catch (e) {
      if (!abort.signal.aborted) setError(vectorErrorMessage(e) || (e.status === 401 || e.status === 403 ? sci("请先登录后再导出。") : e.status === 429 ? sci("导出服务繁忙，请稍后再试。") : e.message || sci("导出失败，原图保持不变。")));
    } finally {
      if (controller.current === abort) { controller.current = null; setBusy(false); }
    }
  }
  return <WorkspaceDialog title={sci("出版级导出")} className="tw-figure-dialog tw-publication-export" onClose={close}>
    <div className="tw-export-head">
      {onBack && <button type="button" disabled={busy} onClick={() => onBack(validWidth(width) ? { widthMm: Number(width) } : {})}>
        <ArrowLeft size={15}/>{sci("返回预检")}</button>}
      {journalSelection && <strong>{journalName(journalSelection.journalId)} · {sci(journalStageLabels(journalSelection.journalId).stages[journalSelection.stage])}</strong>}
      <InfoTip label={sci("出版级导出说明")}>{subject && `${subject}。`}{sci("高度按原图比例推导。PDF 嵌入字体，TIFF 固定白底，EPS 透明度按白底处理。")}{journalSelection && sci("PNG、TIFF 和 SVG 附当前投稿阶段的期刊检查报告。")}</InfoTip>
    </div>
    <div className="tw-format-grid" role="group" aria-label={sci("导出格式")}>
      {EXPORT_FORMATS.map(item => <button type="button" key={item.id} aria-pressed={format === item.id} disabled={busy} onClick={() => pick(item.id, setChosen)}>
        <strong>{item.label}{required(item.id) ? <TierBadge tier={required(item.id)}/> : recommended === item.id && <small>{sci("推荐")}</small>}</strong><small>{png && !rasterFormat(item.id) ? sci("整图嵌入") : item.note}</small>
      </button>)}
    </div>
    {png && <div className="tw-raster-note">
      {sci("如需单独修改文字或对象，请先拆分图层。")}
      {onEditLayers && <button type="button" disabled={busy} onClick={onEditLayers}>{ui('图层编辑')} →</button>}
    </div>}
    {specs && <JournalSpecs specs={specs} rules={options.specs.rules} sourceStages={options.specs.sourceStages} stage={journalSelection?.stage} checkMode={checkMode} compact/>}
    {!!unsupported && <p className="tw-export-caution">{label}{sci(" 不在本次期刊规格列出的格式中。")}</p>}
    <div className="tw-figure-options">
      <PublicationWidthField value={width} onChange={next => pick(next, setWidth)} specs={specs} disabled={busy}/>
      {rasterFormat(format) && <>
        {png && <ControlField className="tw-retain-pixels" label={<>{sci("保持原像素")}<small>{sci("仅写入排版密度，不放大重采样")}</small></>}>
          <input type="checkbox" disabled={busy} checked={keepOriginal} onChange={e => pick(e.target.checked, setKeepOriginal)}/>
        </ControlField>}
        {!native && <ControlField className="tw-setting-row" label={<>DPI</>}>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
          <MenuSelect style={{flex:1}} value={String(dpi)} disabled={busy} onChange={e => Number(e.target.value)>entitlements.maxExportDpi ? access.onUpgrade('pro','export_dpi_600') : pick(Number(e.target.value), setDensity)}>
            {[300, 600].map(n => <option key={n} value={String(n)}>{n}{n>entitlements.maxExportDpi ? ' · Pro' : specs?.dpi && dpiHint === n ? sci(" · 推荐") : ''}</option>)}
          </MenuSelect>
          {entitlements.maxExportDpi < 600 && <button type="button" disabled={busy} className="tw-text-button"
            onClick={()=>access.onUpgrade('pro','export_dpi_600')}>600 DPI <TierBadge tier="pro"/></button>}
          </div>
        </ControlField>}
        {!native && specs?.dpi && !dpiHint && <p className="tw-export-caution">{sci("可选 DPI 未覆盖本次期刊要求，需另行核对。")}</p>}
      </>}
      {format === 'png' && <ControlField className="tw-setting-row" label={<>{sci("背景")}</>}>
        <MenuSelect value={background} disabled={busy} onChange={e => pick(e.target.value, setBackground)}><option value="white">{sci("白色")}</option><option value="transparent">{sci("透明")}</option></MenuSelect>
      </ControlField>}
      {format === 'pptx' && <ControlField className="tw-setting-row" label={<>{sci("幻灯片")}</>}>
        <MenuSelect value={slideLayout} disabled={busy} onChange={e => pick(e.target.value, setSlideLayout)}><option value="fit">{sci("适配图件")}</option><option value="16:9">16:9</option><option value="4:3">4:3</option></MenuSelect>
      </ControlField>}
    </div>
    {(specError || error) && <p className="tw-figure-error" role="alert">{reportText(specError || error,'Could not export. Check the format and settings. The original is unchanged.')}</p>}
    <div className="tw-figure-actions">
      {locked ? <button type="button" className="tw-figure-primary" disabled={busy} onClick={run}>
        {ui('升级')} {planName(locked)} {ui('解锁')} {format==='pptx' && !png ? ui('可编辑 PPTX') : label} {ui('导出')}
      </button> : imageDownload ? <DownloadChoices busy={busy} disabled={!ready} onDownload={run} label={sci("导出 {0}", label)}/>
        : <button type="button" className="tw-figure-primary" disabled={!ready} onClick={() => run()}>{busy ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true"/> : <FileDown size={16} aria-hidden="true"/>}{busy ? sci("正在导出…") : sci("导出 {0}", label)}</button>}
    </div>
    {result && <>
      <div className="tw-figure-result" role="status">
        <p>{sci("已下载 ")}{result.filename}{Number.isFinite(result.widthMm) && Number.isFinite(result.heightMm) ? ` · ${result.widthMm.toFixed(1)} × ${result.heightMm.toFixed(1)} mm` : ''}</p>
        {result.fidelity && <p>{result.fidelity}</p>}
        {result.pixelFacts && <PixelFacts facts={result.pixelFacts}/>}
        {result.degradations.length > 0 && <><h3>{sci("转换说明")}</h3><ul aria-label={sci("导出变化")}>{result.degradations.map((item, index) => <li key={index}>{reportText(item)}</li>)}</ul></>}
      </div>
      {result.journalReport && <JournalCheckReport report={result.journalReport}/>}
    </>}
  </WorkspaceDialog>;
}
