import { sci, reportText } from '../i18n/scientificTools.js';
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Image as ImageIcon, LayoutGrid, PanelsTopLeft, TriangleAlert } from 'lucide-react';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import { panelLabelText } from '../lib/svgCanvasSize.js';
import { parseSvg, parseFigureOutput } from '../lib/svgDocument.js';
import { dataUrlBytes } from '../workspace/workspaceAssets.js';
import Field from './ControlField.jsx';
import Select from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import './figureDialogs.css';
import './multiPanelComposer.css';

// These shared JS controls infer optional event handlers as required in checkJs.
/** @type {(props: {label: string, children: unknown}) => ReturnType<typeof Field>} */
const ControlField = Field;
/** @type {(props: {value: string, children: unknown, onChange: (e: {target: {value: string}}) => void}) => ReturnType<typeof Select>} */
const MenuSelect = Select;

const WIDTHS = [[85, sci("单栏")], [120, sci("1.5 栏")], [175, sci("双栏")]];
// The same tracks drive the layout buttons, draft preview and print-width estimate.
const LAYOUTS = [
  { id: '1x2', name: '1×2', columns: [1, 1], rows: 1 },
  { id: '2x1', name: '2×1', columns: [1], rows: 2 },
  { id: '2x2', name: '2×2', columns: [1, 1], rows: 2 },
  { id: '2x3', name: '2×3', columns: [1, 1, 1], rows: 2 },
  { id: '1+2', name: '1+2', description: sci("左主右两小"), columns: [2, 1], rows: 2, main: 'left' },
  { id: '2+1', name: '2+1', description: sci("上主下两小"), columns: [1, 1], rows: 2, main: 'top' },
];
const capacity = layout => layout.main ? 3 : layout.rows * layout.columns.length;
const positive = n => Number.isFinite(Number(n)) && Number(n) > 0;
const validWidth = n => n >= 10 && n <= 500;

function panelDpi(panel, index, layout, widthMm) {
  if (!positive(panel.widthPx) || !validWidth(widthMm)) return null;
  const { columns, main } = layout;
  const tracks = columns.reduce((a, b) => a + b, 0);
  const span = main === 'top' && index === 0 ? tracks : main === 'left' && index === 0 ? 2 : 1;
  // Ignore margins and gutters for a conservative estimate, in pixels per inch.
  return Math.floor(panel.widthPx * 25.4 * tracks / (span * widthMm) + 1e-8);
}

function compositionPreview(result) {
  if (!result?.svg) return { result, src: previewSource(result), editorLimit: '' };
  const { svg, editorLimit } = parseFigureOutput(result.svg);
  return { result, src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), editorLimit };
}

function previewSource(value) {
  const svg = typeof value === 'string' && value.trimStart().startsWith('<') ? value : value?.svg;
  if (svg) return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(parseSvg(svg).svg);
  const inline = value?.delivery === 'inline' && value.base64 && ['svg', 'png'].includes(value.format)
    ? `data:image/${value.format === 'svg' ? 'svg+xml' : 'png'};base64,${value.base64}` : '';
  const url = typeof value === 'string' ? value : value?.previewUrl || value?.url || inline;
  if (typeof url === 'string' && /^data:image\/svg\+xml[;,]/i.test(url)) {
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(dataUrlBytes(url).bytes);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(parseSvg(xml).svg);
  }
  if (typeof url === 'string' && /^(?:https?:\/\/|blob:|\/(?!\/)|data:image\/(?:png|jpeg|webp)[;,])/i.test(url)) return url;
  throw Error(sci("未收到可预览的拼版结果。"));
}

function figureChoices(items) {
  const choices = new Map();
  for (const item of items) {
    const id = item?.id ?? item?.versionId ?? item?.resultId;
    if (id == null || !String(id).trim() || choices.has(id)) continue;
    const format = String(item.format || (item.svg ? 'svg' : '')).toLowerCase();
    if (!['svg', 'png'].includes(format)) continue;
    let thumbnail = '';
    try {
      thumbnail = previewSource(item.thumbUrl || item.thumbnailUrl || item.previewUrl || item);
    } catch { /* An absent thumbnail does not invalidate a workspace version ID. */ }
    choices.set(id, {
      id, format, thumbnail, taskId:item.taskId, projectTitle:item.projectTitle, taskTitle:item.taskTitle, badge:item.badge, versionId: item.versionId, title: item.title || item.name || item.label || String(id),
      widthPx: item.widthPx ?? item.width, heightPx: item.heightPx ?? item.height,
    });
  }
  return choices;
}

function PanelGrid({ layout, panels = null }) {
  const tracks = {
    gridTemplateColumns: layout.columns.map(n => `minmax(0, ${n}fr)`).join(' '),
    gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
  };
  if (!panels) return <span className="mp-diagram" style={tracks} data-main={layout.main} aria-hidden="true">
    {Array.from({ length: capacity(layout) }, (_, index) => <span key={index} />)}
  </span>;
  return <div className="mp-sheet" style={tracks} data-main={layout.main} role="group" aria-label={sci("面板排布")}>
    {Array.from({ length: capacity(layout) }, (_, index) => {
      const item = panels[index];
      return <div key={index} className={item ? 'mp-filled' : undefined}>
        {item && <><strong>{item.label}</strong>
          {item.thumbnail ? <img src={item.thumbnail} alt={item.title} /> : <span>{item.title}</span>}</>}
      </div>;
    })}
  </div>;
}

/**
 * Pass stable SVG / PNG version IDs and optional thumbUrl, widthPx, heightPx.
 * The host resolves ordered panel references to original assets, never thumbnails.
 * onCompose returns an SVG string or {svg, ...} / {previewUrl, ...}. The original
 * result is handed to onSaveToWorkspace only after explicit confirmation.
 */
export default function MultiPanelComposerDialog({ initialId, project, items = [], onCompose, onSaveToWorkspace, onClose, returnFocusRef = null }) {
  const choices = useMemo(() => figureChoices(items), [items]);
  const width = [project?.widthMm, project?.journalSelection?.widthMm, 175].map(Number).find(validWidth);
  const key = JSON.stringify([project?.id, width, ...Array.from(choices.values(), p => [p.id, p.versionId, p.format])]);
  return <WorkspaceDialog title={sci("多面板拼版")} className="tw-figure-dialog mp-dialog" wide onClose={onClose} returnFocusRef={returnFocusRef}>
    <Composer key={key} initialId={initialId} project={project} choices={choices} defaultWidth={width}
      onCompose={onCompose} onSaveToWorkspace={onSaveToWorkspace} />
  </WorkspaceDialog>;
}

function TaskGroup({ items, initialId, first, children }) {
  const task = items[0];
  if (!task.taskId) return children;
  const expanded = initialId ? items.some(item => item.id === initialId) : first;
  return <details open={expanded}>
    <summary>{task.projectTitle} / {task.taskTitle}</summary>
    {children}
  </details>;
}

function Composer({ initialId, project, choices, defaultWidth, onCompose, onSaveToWorkspace }) {
  const [ids, setIds] = useState(() => choices.has(initialId) ? [initialId] : []);
  const [layout, setLayout] = useState(LAYOUTS[0]);
  const [labelStyle, setLabelStyle] = useState('lower');
  const [width, setWidth] = useState(WIDTHS.some(([n]) => n === defaultWidth) ? String(defaultWidth) : 'custom');
  const [customWidth, setCustomWidth] = useState(String(defaultWidth));
  const [independentScales, setIndependentScales] = useState(true);
  const [sharedLegend, setSharedLegend] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const widthMm = Number(width === 'custom' ? customWidth : width);
  const panels = ids.map((id, index) => ({ ...choices.get(id), label: panelLabelText(index, labelStyle) }));
  const warnings = [...new Set([...(preview?.result?.warnings || []), ...(preview?.result?.degradations || [])])]
    .map(message => reportText(message, 'Check the layout and exported file for conversion changes.'));
  if (preview?.editorLimit) {
    const notice = sci(preview.editorLimit) + sci("，保存后可直接下载 SVG 或使用出版级导出。");
    const index = warnings.indexOf(sci(preview.editorLimit) + sci("，可下载 SVG 原件。"));
    if (index < 0) warnings.push(notice);
    else warnings[index] = notice;
  }
  if (!preview) panels.forEach((panel, index) => {
    if (panel.format !== 'png' || !validWidth(widthMm)) return;
    const dpi = panelDpi(panel, index, layout, widthMm);
    if (dpi == null || dpi < 300) warnings.push(`${panel.label} · ${panel.title}${dpi == null ? sci(" 缺少像素宽度，无法估算 DPI") : sci(" 约 {0} DPI，低于 300 DPI", dpi)}`);
  });

  function change(setter, value) {
    setPreview(null);
    setError('');
    setter(value);
  }
  function toggle(id) {
    const next = ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
    if (next.length > 6) return;
    if (capacity(layout) < next.length) setLayout(LAYOUTS.find(l => l.id === (next.length <= 4 ? '2x2' : '2x3')));
    change(setIds, next);
  }
  function move(index, offset) {
    const next = [...ids];
    next.splice(index + offset, 0, next.splice(index, 1)[0]);
    change(setIds, next);
  }

  async function compose(replaceIndex = -1, replacementId = '') {
    if (busy || !onCompose || panels.length < 2 || panels.length > capacity(layout) || !validWidth(widthMm)) return;
    setError('');
    setBusy('compose');
    try {
      const result = await onCompose({
        projectId: project?.id, layout: layout.id, widthMm, labelStyle, independentScales, sharedLegend,
        panels: panels.map(({ id, format, label }) => ({ id, format, label })),
        ...(replacementId && { replaceIndex, replacement: { id: replacementId, format: choices.get(replacementId).format, label: panels[replaceIndex].label } }),
      });
      setPreview(compositionPreview(result));
      if (replacementId) setIds(ids.map((id, i) => i === replaceIndex ? replacementId : id));
    } catch (e) { setError(e?.message || sci("拼版失败，请重试。")); }
    finally { setBusy(''); }
  }
  async function save() {
    if (busy || !preview || preview.saved || !onSaveToWorkspace) return;
    setError('');
    setBusy('save');
    try {
      if (await onSaveToWorkspace(preview.result) !== false) setPreview({ ...preview, saved: true });
    } catch (e) { setError(e?.message || sci("保存失败，请重试。")); }
    finally { setBusy(''); }
  }

  const ordered = [...panels, ...Array.from(choices.values()).filter(p => !ids.includes(p.id))];
  const groups = new Map();
  for (const item of ordered) {
    if (!groups.has(item.taskId)) groups.set(item.taskId, []);
    groups.get(item.taskId).push(item);
  }
  return <>
    <fieldset className="mp-body" disabled={!!busy} aria-busy={!!busy}>
      <section className="mp-choices" aria-label={sci("项目图件")}>
        <header><strong>{project?.title || project?.name || sci("项目图件")}</strong><span aria-live="polite">{sci("已选 ")}{ids.length} / 6</span></header>
        {choices.size < 2 && <p role="status">{sci("项目中至少需要两张 SVG 或 PNG 图件。")}</p>}
        <div className="mp-groups">{[...groups].map(([taskId,items]) => <TaskGroup key={taskId || 'standalone'} items={items} initialId={initialId} first={items[0]===ordered[0]}>
          <ul>{items.map(item => {
          const index = ids.indexOf(item.id), checked = index >= 0;
          const size = positive(item.widthPx) && positive(item.heightPx) ? `${item.widthPx} × ${item.heightPx} px` : (item.format === 'svg' ? sci("矢量") : sci("尺寸未知"));
          return <li key={item.id} className={checked ? 'is-selected' : ''}>
            <label>
              <input type="checkbox" aria-label={item.title} checked={checked} disabled={!checked && ids.length === 6}
                onChange={() => toggle(item.id)} />
              {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" /> : <ImageIcon aria-hidden="true" size={20} />}
              <span><b>{checked && <em>{item.label}</em>}{item.badge || item.title}</b><small><span>{item.format.toUpperCase()}</span>{size}</small></span>
            </label>
            {checked && <div className="mp-order">
              <button type="button" aria-label={sci("上移{0}", item.title)} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" size={15} /></button>
              <button type="button" aria-label={sci("下移{0}", item.title)} disabled={index === ids.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" size={15} /></button>
            </div>}
          </li>;
        })}</ul></TaskGroup>)}</div>
      </section>
      <section className="mp-workbench" aria-label={sci("拼版设置")}>
        <div className="mp-preview">
          {preview ? <img alt={sci("拼版结果")} src={preview.src} /> : <PanelGrid layout={layout} panels={panels} />}
          {!panels.length && <span>{sci("选择 2–6 张图件")}</span>}
        </div>
        <div className="mp-layouts" role="group" aria-label={sci("版式")}>
          {LAYOUTS.map(l => <button type="button" key={l.id} aria-pressed={layout === l} disabled={capacity(l) < panels.length}
            title={l.description || l.name} aria-label={[l.name, l.description].filter(Boolean).join(' ')}
            onClick={() => change(setLayout, l)}><PanelGrid layout={l} />{l.name}</button>)}
        </div>
        <div className="mp-fields tw-figure-options">
          <ControlField label={sci("期刊栏宽")}><MenuSelect value={width} onChange={e => change(setWidth, e.target.value)}>
            {WIDTHS.map(([n, label]) => <option key={n} value={n}>{label} {n} mm</option>)}
            <option value="custom">{sci("自定义")}</option>
          </MenuSelect></ControlField>
          {width === 'custom' && <ControlField label={sci("自定义栏宽（mm）")}>
            <input type="number" min="10" max="500" step="any" value={customWidth} aria-invalid={!validWidth(widthMm)}
              onChange={e => change(setCustomWidth, e.target.value)} />
          </ControlField>}
          <ControlField label={sci("面板标号")}><MenuSelect value={labelStyle} onChange={e => change(setLabelStyle, e.target.value)}>
            <option value="lower">a / b / c</option><option value="upper">A / B / C</option><option value="paren">(a) / (b) / (c)</option>
          </MenuSelect></ControlField>
        </div>
        {preview && <div className="mp-fields tw-figure-options">
          {panels.map(({ label, id, title }, index) => {
            const dpi = preview.result?.composition?.panels?.[index]?.effectiveDpi;
            return <ControlField key={id} label={sci("替换面板 ") + label + (Number.isFinite(dpi) ? ' · ' + dpi + ' DPI' : '')}>
              <MenuSelect value={id} onChange={e => compose(index, e.target.value)}>
                <option value={id}>{title}</option>
                {ordered.slice(ids.length).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </MenuSelect>
            </ControlField>;
          })}
        </div>}
        <div className="mp-flags">
          <label><input type="checkbox" checked={independentScales} onChange={e => change(setIndependentScales, e.target.checked)} />{sci("独立坐标")}</label>
          <label><input type="checkbox" checked={sharedLegend} onChange={e => change(setSharedLegend, e.target.checked)} />{sci("共享图例")}</label>
          <InfoTip label={sci("图例与分辨率说明")} title={sci("印刷设置")}>{sci("仅在颜色、分组和单位一致时共享图例。PNG 按面板占栏宽比例估算有效 DPI，未扣除留白。")}</InfoTip>
        </div>
        {!validWidth(widthMm) && <p className="tw-figure-error" role="alert">{sci("栏宽需在 10–500 mm 之间。")}</p>}
        {!!warnings.length && <div className="mp-warning" role="alert"><TriangleAlert size={16} aria-hidden="true" /><span>{warnings.map(message => message.replace(/。$/, '')).join('。')}</span></div>}
      </section>
    </fieldset>
    {error && <p className="tw-figure-error" role="alert">{reportText(error,'Could not complete this action. Check your settings and try again.')}</p>}
    <div className="tw-figure-actions mp-actions">
      {preview && <button type="button" disabled={!!busy} onClick={() => change(setPreview, null)}>{sci("返回排版")}</button>}
      {preview
        ? <button type="button" className="tw-figure-primary" disabled={!!busy || !onSaveToWorkspace || preview.saved} onClick={save}>
          <PanelsTopLeft size={16} aria-hidden="true" />{busy === 'save' ? sci("正在保存…") : preview.saved ? sci("已保存至工作区") : preview.editorLimit ? sci("保存至工作区") : sci("保存并进入画布")}</button>
        : <button type="button" className="tw-figure-primary" disabled={!!busy || !onCompose || panels.length < 2 || !validWidth(widthMm)} onClick={() => compose()}>
          <LayoutGrid size={16} aria-hidden="true" />{busy === 'compose' ? sci("正在拼版…") : sci("拼版预览")}</button>}
    </div>
  </>;
}
