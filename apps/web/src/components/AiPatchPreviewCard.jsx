import { sci, reportText } from '../i18n/scientificTools.js';
import { useMemo, useState } from 'react';
import { AlignStartVertical, Check, Paintbrush, Palette } from 'lucide-react';
import { parseSvg, topSelection } from '../lib/svgDocument.js';
import { assertSvgEditable } from '../lib/svgLayers.js';
import { inspectSvgWrite } from '../lib/svgTransaction.js';
import { PUBLICATION_PALETTES, normalizePublicationPaletteId } from '../workspace/publicationPalettes.js';
import Field from './ControlField.jsx';
import InfoTip from './InfoTip.jsx';
import Select from './MenuSelect.jsx';
import './figureDialogs.css';
import './vectorP2Panels.css';

/** @type {(props: {label: string, children: unknown}) => ReturnType<typeof Field>} */
const ControlField = Field;
/** @type {(props: {value: string, children: unknown, disabled?: boolean, onChange: (e: {target: {value: string}}) => void}) => ReturnType<typeof Select>} */
const MenuSelect = Select;

const ALIGNMENTS = [['left', sci("左对齐")], ['centerX', sci("水平居中")], ['right', sci("右对齐")], ['top', sci("顶部对齐")], ['centerY', sci("垂直居中")], ['bottom', sci("底部对齐")]];
const idOf = node => node.getAttribute('data-tuyan-id');
const imageUrl = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

// Host measurements are in shared parent coordinates, after transforms.
// Infer only plain primitives; never guess text metrics or path extents.
function primitiveBounds(node) {
  if (node.hasAttribute('transform')) return null;
  const attr = key => Number(node.getAttribute(key) || 0);
  if (node.localName === 'rect') return { x: attr('x'), y: attr('y'), width: attr('width'), height: attr('height') };
  if (node.matches('circle,ellipse')) {
    const rx = attr(node.localName === 'circle' ? 'r' : 'rx'), ry = attr(node.localName === 'circle' ? 'r' : 'ry');
    return { x: attr('cx') - rx, y: attr('cy') - ry, width: 2 * rx, height: 2 * ry };
  }
  if (node.localName === 'line') {
    const x1 = attr('x1'), x2 = attr('x2'), y1 = attr('y1'), y2 = attr('y2');
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  }
  return null;
}

/** Produce only the model-free subset of SvgPatchOperation. The host owns
 * the live revision check, atomic transaction and undo stack. */
export function localPatchOperations(action, { svg, targetIds, bboxes, palette, align }) {
  const { root } = parseSvg(svg);
  const ids = [...new Set(targetIds)];
  if (!ids.length || ids.length > 256 || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    throw Error(sci("请选择 1–256 个可编辑对象。"));
  }
  assertSvgEditable(root, ids);
  const nodes = topSelection(root, ids);
  if (nodes.some(n => n.closest('defs, symbol, clipPath, mask, marker, pattern, [data-tuyan-formula]') ||
      !n.matches('g, rect, circle, ellipse, line, polyline, polygon, path, use, text, tspan, textPath'))) {
    throw Error(sci("请选择可编辑的文字或图形。"));
  }
  if (action === 'style') {
    if (nodes.length > 64) throw Error(sci("一次最多统一 64 个对象的样式。"));
    return nodes.map(n => n.matches('text, tspan, textPath')
      ? { op: 'setTypography', targetId: idOf(n), fontFamily: 'Arial' }
      : { op: 'setStrokeWidth', targetId: idOf(n), value: 1.5 });
  }
  if (action === 'palette') {
    const id = normalizePublicationPaletteId(palette);
    if (!id) throw Error(sci("请选择出版色板。"));
    const fill = [], stroke = [];
    for (const node of nodes) {
      const paint = node.style?.getPropertyValue('fill') || node.getAttribute('fill');
      (node.matches('line, polyline') || paint === 'none' ? stroke : fill).push(idOf(node));
    }
    return [['fill', fill], ['stroke', stroke]].filter(([, group]) => group.length)
      .map(([property, targetIds]) => ({ op: 'applyPalette', targetIds, palette: id, property }));
  }
  if (action !== 'align' || !ALIGNMENTS.some(([id]) => id === align)) throw Error(sci("请选择对齐方式。"));
  if (nodes.length < 2) throw Error(sci("请至少选择两个独立对象。"));
  const frame = node => node.parentElement?.closest('[transform],svg');
  if (nodes.some(node => frame(node) !== frame(nodes[0]))) throw Error(sci("请在同一坐标系内选择对象。"));
  const boxes = nodes.map(node => {
    const id = idOf(node);
    const box = bboxes && Object.hasOwn(bboxes, id) ? bboxes[id] : primitiveBounds(node);
    if (!box || ![box.x, box.y, box.width, box.height].every(v => Number.isFinite(v) && Math.abs(v) <= 100000)
      || box.width < 0 || box.height < 0) throw Error(sci("缺少有效的对象边界，请在画布中重新选择。"));
    const { x, y, width, height } = box;
    return [id, { x, y, width, height }];
  });
  return [{ op: 'alignElements', targetIds: nodes.map(idOf), align, bboxes: Object.fromEntries(boxes) }];
}

function changedObjects(before, after) {
  // Compare own attributes and direct text, without counting every enclosing
  // group again for a change to a single child.
  function records(root) {
    return new Map([...root.querySelectorAll('[data-tuyan-id]')].map(node => [
      idOf(node), JSON.stringify([node.localName, [...node.attributes].map(a => [a.name, a.value]).sort(),
        [...node.childNodes].map(n => n.nodeType === 1 ? idOf(n) : n.nodeValue)]),
    ]));
  }
  const a = records(before), b = records(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter(id => a.get(id) !== b.get(id)).length;
}

function compare(beforeSvg, afterSvg, ids) {
  try {
    const before = parseSvg(beforeSvg);
    const inspected = inspectSvgWrite(before.svg, afterSvg, ids || []);
    if (before.svg === inspected.svg) return { count: 0, error: sci("本次没有修改。") };
    // Claimed targets can be incomplete. Count changes in the inspected SVG.
    const count = changedObjects(before.root, parseSvg(inspected.svg).root);
    return { before: imageUrl(before.svg), after: imageUrl(inspected.svg), next: inspected.svg, geometry: inspected.geometry, count };
  } catch (e) { return { error: e.message || sci("无法安全预览这次修改。") }; }
}

/**
 * Accept a patchSvgElements response or the individual comparison props.
 * onApply(nextSvg, summary) follows SvgAiPatchDialog. Both actions are opt-in:
 * no inference request, canvas write or local operation happens on render.
 */
export default function AiPatchPreviewCard({ patch = null, afterSvg = patch?.svg, ...props }) {
  return <PatchCard key={afterSvg} patch={patch} afterSvg={afterSvg} {...props} />;
}

function PatchCard({
  svg = undefined, patch, beforeSvg: suppliedBefore = patch?.beforeSvg, afterSvg, summary = patch?.summary,
  patchedIds = patch?.patchedIds ?? patch?.changedIds, targetIds = [], bboxes = null, defaultPalette = '',
  revision = undefined, baseRevision = patch?.baseRevision, readOnly = false, dataProtected = false, geometryAllowed = false,
  confirmGeometryOnApply = false, onLocalOps = null, onApply = null, onDiscard = null,
}) {
  // Pin an implicit base for the lifetime of this proposal. A live canvas
  // update cannot silently turn an old AI response into a patch on a new base.
  const [base] = useState(() => ({ svg, revision }));
  const beforeSvg = suppliedBefore ?? base.svg;
  const originalRevision = baseRevision ?? base.revision;
  const [palette, setPalette] = useState(normalizePublicationPaletteId(defaultPalette) || 'tuyan');
  const [align, setAlign] = useState('left');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [settled, setSettled] = useState(false);
  const preview = useMemo(() => afterSvg == null ? null : compare(beforeSvg, afterSvg, patchedIds),
    [beforeSvg, afterSvg, patchedIds]);
  const pending = preview && !settled;
  const stale = (originalRevision !== undefined && revision !== originalRevision) || (svg !== undefined && svg !== beforeSvg);
  const protect = dataProtected && !geometryAllowed && !confirmGeometryOnApply;
  const title = patch?.local ? sci("快捷修改预览") : sci("AI 修改预览");
  const blocked = stale || readOnly || busy || !onLocalOps || !targetIds.length;
  const warning = preview?.error || (stale ? sci("画布已变化，请放弃本次预览并重新生成。")
    : protect && preview?.geometry ? sci("数据图几何受保护，请先在画布中确认允许修改。") : '');

  async function run(action) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'discard' || action === 'apply') {
        if (!pending || (action === 'apply' && (readOnly || warning || !onApply))) return;
        const result = action === 'apply' ? await onApply(preview.next, summary) : await onDiscard?.();
        if (result !== false) setSettled(true);
      } else {
        if (blocked || (action === 'align' && protect)) return;
        const ops = localPatchOperations(action, { svg: svg ?? beforeSvg, targetIds, bboxes, palette, align });
        await onLocalOps(ops);
      }
    } catch (e) { setError(e?.message || sci("修改未应用，请重试。")); }
    finally { setBusy(false); }
  }

  return <section className="vp-panel vp-patch" aria-label={sci("画布修改")} aria-busy={busy}>
    {onLocalOps && <section className="vp-local" aria-label={sci("本地快捷操作")}>
      <header className="vp-head">
        <strong>{sci("本地快捷操作")}</strong><span>{sci("零模型费")}</span>
        <InfoTip label={sci("快捷操作说明")} title={sci("所选对象")}>{sci("统一样式将文字字体设为 Arial、图形描边宽度设为 1.5，保留字号。")}</InfoTip>
      </header>
      <div className="vp-tools">
        <button type="button" disabled={blocked} onClick={() => run('style')}><Paintbrush size={15} aria-hidden="true" />{sci("统一样式")}</button>
        <div className="vp-tool-pair">
          <ControlField label={sci("期刊色板")}><MenuSelect value={palette} disabled={blocked} onChange={e => setPalette(e.target.value)}>
            {PUBLICATION_PALETTES.map(([id, name]) => <option key={id} value={id}>{reportText(name,id)}</option>)}
          </MenuSelect></ControlField>
          <button type="button" disabled={blocked} onClick={() => run('palette')}><Palette size={15} aria-hidden="true" />{sci("换期刊色板")}</button>
        </div>
        <div className="vp-tool-pair">
          <ControlField label={sci("对齐方式")}><MenuSelect value={align} disabled={blocked || protect || targetIds.length < 2} onChange={e => setAlign(e.target.value)}>
            {ALIGNMENTS.map(([id, name]) => <option key={id} value={id}>{reportText(name,id)}</option>)}
          </MenuSelect></ControlField>
          <button type="button" disabled={blocked || protect || targetIds.length < 2} onClick={() => run('align')}>
            <AlignStartVertical size={15} aria-hidden="true" />{sci("对齐")}</button>
        </div>
      </div>
    </section>}
    {pending && <section className="vp-comparison" aria-label={title}>
      <header className="vp-head"><strong>{title}</strong>
        {preview.count != null && <span>{preview.count}{sci(" 个对象变更")}</span>}
      </header>
      {summary && <p className="vp-summary">{summary}</p>}
      {Number.isInteger(patch?.appliedOps) && <span className="vp-note">{patch.appliedOps}{sci(" 项操作")}</span>}
      {patch?.warnings?.map((note, i) => <p className="vp-note" key={i}>{reportText(note)}</p>)}
      {confirmGeometryOnApply && dataProtected && !geometryAllowed && preview.geometry &&
        <p className="vp-note">{sci("应用前需确认数据图几何变化。")}</p>}
      {preview.next && <div className="vp-stage">
        <figure><figcaption>{sci("修改前")}</figcaption><img className="vp-image" alt={sci("修改前")} src={preview.before} /></figure>
        <figure><figcaption>{sci("修改后")}</figcaption><img className="vp-image" alt={sci("修改后")} src={preview.after} /></figure>
      </div>}
      {warning && <p role="alert" className="tw-figure-error">{reportText(warning,'Check the selection and canvas before continuing.')}</p>}
      <div className="tw-figure-actions">
        <button type="button" disabled={busy} onClick={() => run('discard')}>{sci("放弃")}</button>
        <button type="button" className="tw-figure-primary" disabled={!!warning || busy || readOnly || !onApply} onClick={() => run('apply')}>
          <Check size={15} aria-hidden="true" />{sci("应用到画布（可撤销）")}</button>
      </div>
    </section>}
    {error && <p role="alert" className="tw-figure-error">{reportText(error,'Could not complete this action. Check your settings and try again.')}</p>}
  </section>;
}
