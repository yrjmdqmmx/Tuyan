import { useEffect, useRef, useState } from 'react';
import { FileDown, LoaderCircle } from 'lucide-react';
import { exportFigureRequest } from '@paperbanana/api/figure-export';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { downloadBase64File, exportSource, versionReference } from '../workspace/workspaceFigureTools.js';
import { vectorErrorMessage } from '../workspace/vectorErrors.js';
import './figureDialogs.css';

export const EXPORT_FORMATS = Object.freeze([
  { id: 'pdf', label: 'PDF', note: '矢量' },
  { id: 'eps', label: 'EPS', note: '矢量' },
  { id: 'pptx', label: 'PPTX', note: '可编辑' },
  { id: 'tiff', label: 'TIFF', note: '白底 LZW' },
  { id: 'png', label: 'PNG', note: '高清' },
  { id: 'svg', label: 'SVG', note: '分层' },
]);
const WIDTHS = [['85', '单栏 85 mm'], ['175', '双栏 175 mm'], ['custom', '自定义']];

/** The exportFigure payload for the chosen options (Phase 1B contract). */
export function exportPayload({ format, width, customWidth, dpi, background, slideLayout }) {
  const widthMm = width === 'custom' ? Number(customWidth) : Number(width);
  return {
    format, widthMm,
    ...(['png', 'tiff'].includes(format) ? { dpi: Number(dpi) } : {}),
    ...(format === 'png' ? { background } : {}),
    ...(format === 'pptx' ? { slideLayout } : {}),
  };
}

/** Width menu value and custom field for a preset width (10–500 mm), else the 85 mm default. */
export function widthChoice(widthMm) {
  const mm = Number(widthMm);
  if (!(mm >= 10 && mm <= 500)) return ['85', '120'];
  return [85, 175].includes(mm) ? [String(mm), '120'] : ['custom', String(mm)];
}

/**
 * Publication export of a saved result version or of the canvas as a layered
 * document. Loaded only when opened; downloads the returned file directly.
 * `initialFormat` / `initialWidthMm` preselect a format handed over by preflight.
 */
export default function PublicationExportDialog({ target, subject, base, userId, onClose, initialFormat, initialWidthMm, request = exportFigureRequest, download = downloadBase64File }) {
  const [initialWidth] = useState(() => {
    const doc=target.layeredDocument;
    const mm=initialWidthMm??(doc?.unit==='mm'?doc.width:undefined);
    return mm!=null&&(mm<10||mm>500)?['custom',String(mm)]:widthChoice(mm);
  });
  const [format, setFormat] = useState(EXPORT_FORMATS.some(item => item.id === initialFormat) ? initialFormat : 'pdf'), [width, setWidth] = useState(initialWidth[0]), [customWidth, setCustomWidth] = useState(initialWidth[1]);
  const [dpi, setDpi] = useState('300'), [background, setBackground] = useState('white'), [slideLayout, setSlideLayout] = useState('fit');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  const custom = Number(customWidth), widthInvalid = width === 'custom' && !(custom >= 10 && custom <= 500);
  const label = EXPORT_FORMATS.find(item => item.id === format).label;
  async function run() {
    if (busy || widthInvalid) return;
    controller.current?.abort();
    const abort = controller.current = new AbortController();
    setBusy(true); setError(''); setResult(null);
    try {
      const source = target.layeredDocument ? { source: { kind: 'layered', layeredDocument: target.layeredDocument } }
        : exportSource(await versionReference(target.version, { run: target.run, base, userId }));
      const response = await request(base, { ...source, ...exportPayload({ format, width, customWidth, dpi, background, slideLayout }) }, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      download(response.file);
      setResult({ filename: response.file.filename, widthMm: response.widthMm, heightMm: response.heightMm, degradations: response.degradations || [] });
    } catch (e) { if (!abort.signal.aborted) setError(vectorErrorMessage(e) || (e.status === 401 || e.status === 403 ? '请先登录后再导出。' : e.status === 429 ? '导出服务繁忙，请稍后再试。' : e.message || '导出失败，原图保持不变。')); }
    finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  }
  const pick = (value, setter) => { setter(value); setResult(null); setError(''); };
  return <WorkspaceDialog title="出版级导出" className="tw-figure-dialog" onClose={() => { controller.current?.abort(); onClose(); }}>
    {subject && <p className="tw-figure-subject">{subject}</p>}
    <div className="tw-format-grid" role="group" aria-label="导出格式">
      {EXPORT_FORMATS.map(item => <button type="button" key={item.id} aria-pressed={format === item.id} disabled={busy} onClick={() => pick(item.id, setFormat)}><strong>{item.label}</strong><small>{item.note}</small></button>)}
    </div>
    <div className="tw-figure-options">
      <ControlField className="tw-setting-row" label={<>幅宽</>}>
        <MenuSelect value={width} disabled={busy} onChange={e => pick(e.target.value, setWidth)}>{WIDTHS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</MenuSelect>
      </ControlField>
      {width === 'custom' && <ControlField className="tw-setting-row" label={<>自定义幅宽（mm）</>}>
        <input type="number" min="10" max="500" step="0.01" value={customWidth} disabled={busy} aria-invalid={widthInvalid || undefined} onChange={e => pick(e.target.value, setCustomWidth)} />
      </ControlField>}
      {['png', 'tiff'].includes(format) && <ControlField className="tw-setting-row" label={<>DPI</>}>
        <MenuSelect value={dpi} disabled={busy} onChange={e => pick(e.target.value, setDpi)}><option value="300">300</option><option value="600">600</option></MenuSelect>
      </ControlField>}
      {format === 'png' && <ControlField className="tw-setting-row" label={<>背景</>}>
        <MenuSelect value={background} disabled={busy} onChange={e => pick(e.target.value, setBackground)}><option value="white">白色</option><option value="transparent">透明</option></MenuSelect>
      </ControlField>}
      {format === 'pptx' && <ControlField className="tw-setting-row" label={<>幻灯片</>}>
        <MenuSelect value={slideLayout} disabled={busy} onChange={e => pick(e.target.value, setSlideLayout)}><option value="fit">适配图件</option><option value="16:9">16:9</option><option value="4:3">4:3</option></MenuSelect>
      </ControlField>}
    </div>
    {widthInvalid && <p className="tw-figure-error" role="alert">幅宽需在 10–500 mm 之间。</p>}
    <div className="tw-figure-actions">
      <InfoTip label="出版级导出说明">按所选幅宽排版，高度按原图比例推导。PDF 嵌入字体；TIFF 固定白底 8-bit LZW；EPS 透明度按白底处理。无法精确转换的部分会在导出后列出。</InfoTip>
      <button type="button" className="tw-figure-primary" disabled={busy || widthInvalid} onClick={run}>{busy ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <FileDown size={16} aria-hidden="true" />}{busy ? '正在导出…' : `导出 ${label}`}</button>
    </div>
    {busy && <p className="tw-muted" role="status">正在生成 {label} 文件…</p>}
    {error && <p className="tw-figure-error" role="alert">{error}</p>}
    {result && <div className="tw-figure-result" role="status">
      <p>已下载 {result.filename}{Number.isFinite(result.widthMm) && Number.isFinite(result.heightMm) ? ` · ${result.widthMm.toFixed(1)} × ${result.heightMm.toFixed(1)} mm` : ''}</p>
      {result.degradations.length > 0 && <><h3>格式近似说明</h3><ul aria-label="导出变化">{result.degradations.map((item,index) => <li key={index}>{item}</li>)}</ul></>}
    </div>}
  </WorkspaceDialog>;
}
