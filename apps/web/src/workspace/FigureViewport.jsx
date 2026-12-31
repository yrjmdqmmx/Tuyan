import { ui } from '../lib/siteText.js';
import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Expand, LoaderCircle, Minimize2, Minus, Plus, Scan } from 'lucide-react';
import { versionLabel } from './workspaceState.js';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Color vision simulation (matrices included) stays off the first screen.
const cvd = () => import('../components/ColorblindPreviewControl.jsx');
const ColorblindPreviewControl = lazyWithRetry(cvd), ColorblindPill = lazyWithRetry(() => cvd().then(m => ({ default: m.ColorblindPill })));

const EDGE = 4;

// A stored result has no URL while its bytes are read from this browser. An
// empty `src` would fire `onError` at once and stick in the failure state.
export function PreviewLoading() {
  return <div className="tw-preview-loading" role="status"><LoaderCircle size={18} className="tw-spin" aria-hidden="true" /><span>{ui('正在载入预览…')}</span></div>;
}

// Read-only preview for both saved PNG and SVG results. The actual SVG editor
// owns its separate grid, selection handles and editing tools.
export default function FigureViewport({ version, linkedView, onView, onFullscreen, fullscreen = false, onInteract, interactionKey = 'idle', requestedVision, previewLabel }) {
  const viewport = useRef(null), previous = useRef(null), interacted = useRef(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(null), [failed, setFailed] = useState(false), [vision, setVision] = useState(null);
  const ready = natural.width > 0 && natural.height > 0 && !failed;
  const fit = ready && box.width && box.height ? Math.min(Math.max(1, box.width - EDGE * 2) / natural.width, Math.max(1, box.height - EDGE * 2) / natural.height) : 1;
  const scale = linkedView ? fit * linkedView.factor : zoom ?? fit;
  const fitting = linkedView ? linkedView.factor === 1 : zoom === null;
  const size = { width: natural.width * scale, height: natural.height * scale };
  const stage = { width: Math.max(box.width, size.width + EDGE * 2), height: Math.max(box.height, size.height + EDGE * 2) };

  useLayoutEffect(() => {
    const node = viewport.current;
    const measure = () => setBox(old => node.clientWidth === old.width && node.clientHeight === old.height ? old : { width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = viewport.current, old = previous.current;
    if (linkedView) {
      // Normalize against the image, not the frame. Ignore programmatic
      // scroll events, including the less scrollable panel's clamped center.
      node.scrollLeft = (stage.width - box.width) / 2 + (linkedView.x - .5) * size.width;
      node.scrollTop = (stage.height - box.height) / 2 + (linkedView.y - .5) * size.height;
      previous.current = { left: node.scrollLeft, top: node.scrollTop };
      return;
    }
    // Keep the viewed center reachable when zooming, including portrait images.
    const x = zoom === null || !old ? .5 : (node.scrollLeft + old.boxWidth / 2) / old.width;
    const y = zoom === null || !old ? .5 : (node.scrollTop + old.boxHeight / 2) / old.height;
    node.scrollLeft = Math.max(0, stage.width * x - box.width / 2);
    node.scrollTop = Math.max(0, stage.height * y - box.height / 2);
    previous.current = { ...stage, boxWidth: box.width, boxHeight: box.height };
  }, [stage.width, stage.height, box.width, box.height, zoom, linkedView, size.width, size.height]);

  function pan(event) {
    const node = event.currentTarget, last = previous.current;
    if (!ready || !linkedView || fitting || (last?.left === node.scrollLeft && last?.top === node.scrollTop)) return;
    onView({ factor: linkedView.factor,
      x: stage.width > box.width ? .5 + (node.scrollLeft - (stage.width - box.width) / 2) / size.width : linkedView.x,
      y: stage.height > box.height ? .5 + (node.scrollTop - (stage.height - box.height) / 2) / size.height : linkedView.y,
    });
  }

  function interact() {
    if (interacted.current !== interactionKey) { interacted.current = interactionKey; onInteract?.(); }
  }
  function changeZoom(next) {
    interact();
    if (linkedView) {
      const factor = next === null ? 1 : Math.min(16, Math.max(1, next / fit));
      onView(factor === 1 ? { factor, x:.5, y:.5 } : { ...linkedView, factor });
    } else setZoom(next === null ? null : Math.max(.05, Math.min(4, next)));
  }
  return <div data-image-ready={ready || undefined} className={`tw-figure-viewport ${fitting ? 'is-fit' : ''} ${fullscreen ? 'is-fullscreen' : ''}`}>
    <div ref={viewport} onScroll={pan} className="tw-figure-scroll" tabIndex={0} role="region" aria-label={ui("作品预览，放大后可滚动查看")} onPointerDown={interact} onWheel={interact} onKeyDown={e => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) interact(); }}>
      {!version.url ? <PreviewLoading />
        : failed ? <div className="tw-preview-failure" role="alert">{ui('此版本预览加载失败，原记录仍保留。')}<button type="button" onClick={() => { setFailed(false); setNatural({ width: 0, height: 0 }); }}>{ui('重新载入')}</button></div>
        : <div className="tw-figure-stage" style={ready ? stage : undefined}><img src={version.url} alt={previewLabel || versionLabel(version, true)} draggable={false} style={ready ? { ...size, filter: vision?.filter } : { visibility: 'hidden' }} onLoad={e => setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} onError={() => setFailed(true)} /></div>}
    </div>
    {vision && <Suspense fallback={null}><ColorblindPill vision={vision} onReset={() => setVision(null)} /></Suspense>}
    <div className="tw-view-tools" role="toolbar" aria-label={ui("预览工具")}>
      <span className="tw-view-meta">{ui(version.review)}<span> · {ui(version.origin)}</span></span>
      <Suspense fallback={null}><ColorblindPreviewControl requestedVision={requestedVision} vision={vision} onChange={setVision} disabled={!ready} /></Suspense>
      <span className="tw-view-divider" aria-hidden="true" />
      <button type="button" aria-label={ui("缩小预览")} title={ui("缩小")} disabled={!ready || (linkedView ? fitting : scale <= .05)} onClick={() => changeZoom(scale / 1.25)}><Minus size={16} /></button>
      <button type="button" className="tw-zoom-value" aria-label={ui("按原始大小查看（100%）")} title={ui("按原始大小查看（100%）")} disabled={!ready} onClick={() => changeZoom(1)}>{ready ? `${Math.round(scale * 100)}%` : '—'}</button>
      <button type="button" aria-label={ui("放大预览")} title={ui("放大")} disabled={!ready || (linkedView ? linkedView.factor >= 16 : scale >= 4)} onClick={() => changeZoom(scale * 1.25)}><Plus size={16} /></button>
      <span className="tw-view-divider" aria-hidden="true" />
      <button type="button" aria-label={ui("适应画布")} aria-pressed={fitting} title={ui("完整显示图片")} disabled={!ready} onClick={() => changeZoom(null)}><Scan size={16} /><span>{ui('适应')}</span></button>
      {onFullscreen && <button type="button" aria-label={fullscreen ? ui('退出全屏预览') : ui('全屏预览')} title={fullscreen ? ui('退出全屏') : ui('全屏预览')} onClick={onFullscreen}>{fullscreen ? <Minimize2 size={16} /> : <Expand size={16} />}</button>}
    </div>
  </div>;
}
