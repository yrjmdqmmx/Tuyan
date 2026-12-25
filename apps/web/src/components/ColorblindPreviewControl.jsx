import { ui } from '../lib/siteText.js';
import { useEffect, useId } from 'react';
import { Eye, X } from 'lucide-react';
import MenuSelect from './MenuSelect.jsx';
import { COLORBLIND_MODES, COLORBLIND_MATRICES } from '@paperbanana/api/colorblind';
import './colorblindPreview.css';

export const COLORBLIND_LABELS = Object.freeze({
  normal: ui('正常色觉'),
  protanopia: ui('红色盲'),
  deuteranopia: ui('绿色盲'),
  tritanopia: ui('蓝黄色盲'),
  achromatopsia: ui('全色盲'),
});

/**
 * Color vision simulation for a preview. Renders a hidden SVG filter (Machado
 * 2009 matrices, which are defined in linear RGB) and the mode selector. The
 * caller applies `vision.filter` as a CSS filter to its preview element only;
 * figure bytes, the editor document and exports never change.
 * `onChange(null)` returns to normal vision.
 */
export default function ColorblindPreviewControl({ vision, onChange, disabled = false, requestedVision }) {
  const filterId = `tuyan-cvd-${useId().replace(/[^\w-]/g, '')}`;
  const mode = vision?.mode || 'normal';
  useEffect(() => {
    const requested = requestedVision?.mode;
    if (requested && COLORBLIND_MODES.includes(requested)) {
      onChange(requested === 'normal' ? null : { mode: requested, label: COLORBLIND_LABELS[requested], filter: `url(#${filterId})` });
    }
  }, [requestedVision, filterId, onChange]);
  return <span className="tw-cvd-control">
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute', pointerEvents: 'none' }}>
      <defs><filter id={filterId} colorInterpolationFilters="linearRGB"><feColorMatrix type="matrix" values={COLORBLIND_MATRICES[mode].join(' ')} /></filter></defs>
    </svg>
    <Eye size={15} aria-hidden="true" />
    <MenuSelect aria-label={ui("色觉模拟")} className="tw-cvd-select" value={mode} disabled={disabled}
      onChange={e => onChange(e.target.value === 'normal' ? null : { mode: e.target.value, label: COLORBLIND_LABELS[e.target.value], filter: `url(#${filterId})` })}>
      {COLORBLIND_MODES.map(id => <option key={id} value={id}>{COLORBLIND_LABELS[id]}</option>)}
    </MenuSelect>
  </span>;
}

/** Shown over a simulated preview; a click returns to normal vision. */
export function ColorblindPill({ vision, onReset }) {
  if (!vision) return null;
  return <button type="button" className="tw-cvd-pill" aria-label={`${ui('退出')}${vision.label}${ui('模拟')}`} title={ui("退出色觉模拟")}
    onPointerDown={e => e.stopPropagation()} onClick={onReset}>{vision.label}{ui('模拟')}<X size={12} aria-hidden="true" /></button>;
}
