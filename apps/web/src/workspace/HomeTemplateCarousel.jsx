import { ui } from '../lib/siteText.js';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ArrowRight, Images, Plus } from 'lucide-react';
import { referenceLibraryRequest } from '../../../../packages/api/src/jobs.js';
import { attachFeaturedTemplateImages, featuredTemplateRequest, FEATURED_TEMPLATE_REFERENCE_IDS } from '../lib/featuredTemplates.js';
import { appPath } from '../appPaths.js';
import { API_BASE_DEFAULT } from '../config.js';
import WorkspaceDialog from './WorkspaceDialog.jsx';

import { lazyWithRetry } from '../lib/chunkRecovery.js';
const InfographicGallery = lazyWithRetry(()=>import('../infographic/InfographicGallery.jsx'));

const categories = { method_framework:ui('方法框架'), workflow:ui('实验流程'), mechanism:ui('机制通路'), system_architecture:ui('系统架构'), data_stat:ui('统计图表') };
const localImage = (template, preview = true) => appPath(`/reference-library/${preview ? 'previews/' : ''}${template.sourceReferenceId.replace('journal_', '')}.${preview ? 'webp' : 'png'}`);
const wrap = (value, length) => ((value % length) + length) % length;
const distance = (index, center, length) => { const d = wrap(index - center, length); return d > length / 2 ? d - length : d; };
const filters = {
  '热门': null,
  '方法框架': ['method_framework','system_architecture'],
  '信息图': [],
  '实验流程': ['workflow'],
  '统计图表': ['data_stat'],
};
function pose(d, stride) {
  return { transform:'translate3d(' + d * stride + 'px,0px,0px)', opacity:Math.max(0, Math.min(1, 2 - Math.abs(d))) };
}

export default function HomeTemplateCarousel({ onApply, onGallery, onInfographic, onReference, selectedIds = [], all = false, stopped = false, paused = false, mobile = false }) {
  const [templates, setTemplates] = useState(() => attachFeaturedTemplateImages([]));
  const [category, setCategory] = useState('热门');
  const grid = all || !!filters[category];
  const showcase = !all && category==='信息图' && onInfographic;
  const visibleTemplates = templates.filter(template => !filters[category] || filters[category].includes(template.category));
  const [active, setActive] = useState(0), [selectedId, setSelectedId] = useState('');
  const [sourceLoaded, setSourceLoaded] = useState(false), [attempt, setAttempt] = useState(0), [sourceError, setSourceError] = useState(false);
  const [reduced, setReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true);
  const [hidden, setHidden] = useState(() => document.hidden), [dragging, setDragging] = useState(false), [focused, setFocused] = useState(false);
  const cards = useRef([]), deckRef = useRef(null), triggerRef = useRef(null), position = useRef(0), frame = useRef(null), focusAfterSnap = useRef(false), gesture = useRef(null), ignoreClick = useRef(false);
  const selected = templates.find(template => template.id === selectedId);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const motion = () => setReduced(media?.matches ?? true), visibility = () => setHidden(document.hidden);
    media?.addEventListener('change', motion); document.addEventListener('visibilitychange', visibility);
    return () => { media?.removeEventListener('change', motion); document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    if (grid || stopped || paused || reduced || hidden || selectedId || dragging || focused) return;
    const timer = setTimeout(() => setActive(index => (index + 1) % templates.length), 4000);
    return () => clearTimeout(timer);
  }, [grid, active, stopped, paused, reduced, hidden, selectedId, dragging, focused, templates.length]);
  // Keep the homepage local and lightweight; reuse the existing source/permission lookup only for a preview.
  useEffect(() => {
    if (!selectedId || sourceLoaded) return;
    const ac = new AbortController(); setSourceError(false);
    referenceLibraryRequest(API_BASE_DEFAULT, { runtime:'gateway' }, { ...featuredTemplateRequest(), signal:ac.signal })
      .then(result => {
        if (ac.signal.aborted) return;
        if (result.references?.length !== FEATURED_TEMPLATE_REFERENCE_IDS.length || result.references.some((reference, index) => reference?.id !== FEATURED_TEMPLATE_REFERENCE_IDS[index])) throw new Error('Template sources unavailable');
        setTemplates(attachFeaturedTemplateImages(result.references)); setSourceLoaded(true);
      })
      .catch(() => { if (!ac.signal.aborted) setSourceError(true); });
    return () => ac.abort();
  }, [selectedId, sourceLoaded, attempt]);
  function stopAnimation() { cancelAnimationFrame(frame.current); frame.current = null; }
  function stride() {
    const width = deckRef.current?.clientWidth;
    return width ? (width + 12) / 3 : (mobile ? 100 : 145);
  }
  function paint(value) {
    position.current = value;
    const width = stride();
    cards.current.forEach((card, index) => {
      if (card) Object.assign(card.style, pose(distance(index, value, templates.length), width));
    });
  }
  function settle(index) {
    stopAnimation();
    const from = position.current, to = from + distance(index, from, templates.length);
    if (reduced || Math.abs(to - from) < .001) { paint(to); return; }
    const started = performance.now();
    const step = now => {
      const t = Math.min(1, (now - started) / 480);
      paint(from + (to - from) * (1 - (1 - t) ** 3));
      frame.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    frame.current = requestAnimationFrame(step);
  }
  useLayoutEffect(() => {
    if (grid) return;
    const observer = new ResizeObserver(() => paint(position.current));
    observer.observe(deckRef.current);
    if (!gesture.current) settle(active);
    if (focusAfterSnap.current) { focusAfterSnap.current = false; cards.current[active]?.focus({preventScroll:true}); }
    return () => { stopAnimation(); observer.disconnect(); };
  }, [grid, active, reduced, mobile, templates.length]);
  // Losing the window mid-drag must never leave the deck grabbed or autoplay paused.
  useEffect(() => {
    const cancel = () => endGesture({type:'pointercancel'});
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => { window.removeEventListener('blur', cancel); document.removeEventListener('visibilitychange', cancel); };
  }, [active, mobile, reduced]);
  function move(delta, focusCard = false) {
    const next = (active + delta + templates.length) % templates.length;
    setActive(next);
    if (focusCard) cards.current[next]?.focus({preventScroll:true});
  }
  function startGesture(event) {
    if (event.button !== 0 || event.isPrimary === false || gesture.current) return;
    stopAnimation(); ignoreClick.current = false;
    const capture = event.target.closest('button') || event.currentTarget;
    gesture.current = { id:event.pointerId, x:event.clientX, y:event.clientY, dx:0, start:position.current, dragged:false, capture, samples:[{x:event.clientX, t:event.timeStamp}] };
    setDragging(true); capture.setPointerCapture?.(event.pointerId);
  }
  function trackGesture(event) {
    const g = gesture.current; if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    if (!g.dragged && Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 10) { endGesture({type:'pointercancel'}); return; }
    g.dx = dx;
    g.samples = [...g.samples, {x:event.clientX, t:event.timeStamp}].filter(sample => event.timeStamp - sample.t <= 100);
    if (g.dragged || Math.abs(dx) > 8) {
      g.dragged = true;
      paint(g.start - dx / stride());
    }
  }
  function endGesture(event) {
    const g = gesture.current; if (!g || (event.pointerId != null && g.id !== event.pointerId)) return;
    // Include the release sample: a held drag has no flick momentum.
    if (event.type === 'pointerup') trackGesture(event);
    if (gesture.current !== g) return;
    gesture.current = null; setDragging(false);
    if (g.capture?.hasPointerCapture?.(g.id)) g.capture.releasePointerCapture(g.id);
    let next = active;
    if (g.dragged) {
      ignoreClick.current = true;
      const first = g.samples[0], last = g.samples.at(-1);
      const velocity = last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
      const width = stride();
      if (event.type === 'pointerup' && (Math.abs(g.dx) >= width * .28 || Math.abs(velocity) >= .45)) {
        const projected = position.current - Math.max(-1, Math.min(1, velocity * 180 / width));
        const direction = Math.sign(position.current - g.start || -velocity);
        next = wrap(Math.round(projected), templates.length);
        if (next === active) next = wrap(active + direction, templates.length);
      }
    }
    if (next === active) settle(active);
    else {
      if (cards.current.includes(document.activeElement)) {
        document.activeElement.blur(); focusAfterSnap.current = true;
      }
      setActive(next);
    }
  }
  return <>
    <section className={all ? 'tw-all-templates' : 'tw-home-templates'} aria-label={all ? ui('结构模板') : ui('绘图模板轮播')} data-template-index={active} aria-roledescription={grid ? undefined : ui("轮播")}
      onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
      onKeyDown={event => { ignoreClick.current = false; if (!grid && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); move(event.key === 'ArrowRight' ? 1 : -1, true); } }}>
      <div className="tw-template-nav">
        <div role="group" aria-label={ui("模板分类")}>{Object.keys(filters).filter(label => label!=='信息图' || (!all && onInfographic)).map(label =>
          label==='信息图' && onGallery ? <button key={label} type="button" aria-haspopup="dialog" onClick={e=>onGallery(e,true)}>{ui('信息图模板')}</button> :
          <button key={label} type="button" aria-pressed={category === label} onClick={() => {ignoreClick.current=false;setCategory(label);}}>{all && label === '热门' ? ui('全部') : ui(label)}</button>)}</div>
        {onGallery && <button type="button" onClick={event=>onGallery(event,Boolean(showcase))} aria-haspopup="dialog">{ui('全部模板与参考')} <ArrowRight size={15} aria-hidden="true"/></button>}
      </div>
      {showcase ? <Suspense fallback={<div className="tw-template-deck" aria-busy="true"/>}>
        <InfographicGallery compact onOpen={onInfographic}/>
      </Suspense> : <div ref={deckRef} className={grid ? 'tw-template-grid' : 'tw-template-deck' + (dragging ? ' is-dragging' : '')}
        onPointerDown={grid ? undefined : startGesture} onPointerMove={trackGesture} onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}>
        {visibleTemplates.map((template, index) => {
          const d = distance(index, active, templates.length), visible = grid || Math.abs(d) <= 1;
          return <button type="button" key={template.id} ref={node => {cards.current[index]=node;}} className="tw-home-template" data-active={index === active}
            style={grid ? undefined : {...pose(distance(index, position.current, templates.length),stride()), pointerEvents:visible?'auto':'none'}} aria-hidden={!visible} tabIndex={visible ? 0 : -1}
            aria-label={(grid || index === active ? ui('预览') : ui('查看')) + template.title} onClick={event => {
              if (ignoreClick.current) return;
              triggerRef.current=event.currentTarget; setSelectedId(template.id);
            }}>
            <img src={localImage(template)} alt={`${template.title}${ui('参考图')}`} draggable="false" loading={visible ? 'eager' : 'lazy'} decoding="async" onError={event => { const fallback = localImage(template,false); if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src=fallback; }}/>
            <span className="tw-home-template-label"><strong>{template.title}</strong><small>{categories[template.category]}</small><ArrowUpRight size={14} aria-hidden="true"/></span>
          </button>;
        })}
      </div>}
    </section>
    {selected && createPortal(<WorkspaceDialog title={selected.title} wide backdropClassName={all ? "tw-nested-preview" : ""} returnFocusRef={triggerRef} onClose={() => setSelectedId('')}>
      <div className="tw-template-detail">
        <img src={localImage(selected,false)} alt={`${selected.title}${ui('参考图')}`} decoding="async"/>
        <details className="tw-template-source"><summary>{ui('论文原图仅参考结构 · 来源与许可')}</summary><p>{selected.attribution || (sourceError ? ui('来源信息暂未加载。') : ui('正在加载来源信息…'))}</p>
          {sourceError && <button type="button" onClick={() => setAttempt(value=>value+1)}>{ui('重试加载来源')}</button>}
          <div>{selected.sourceUrl && <a href={selected.sourceUrl} target="_blank" rel="noreferrer">{ui('查看原论文')} <ArrowUpRight size={14}/></a>}{selected.licenseUrl && <a href={selected.licenseUrl} target="_blank" rel="noreferrer">{ui('查看许可')} <ArrowUpRight size={14}/></a>}</div>
        </details>
        <h3>{ui('绘图要求')}</h3><p>{selected.methodContent}</p><p className="tw-muted">{selected.caption}</p>
        <div className="tw-template-apply">
          {onReference && <button type="button" data-action="use-reference" disabled={!sourceLoaded || selectedIds.length>=10 || selectedIds.includes(selected.sourceReferenceId)}
            onClick={() => {onReference(selected);setSelectedId('');}}><Images size={16}/>{selectedIds.includes(selected.sourceReferenceId) ? ui('已设为参考图') : ui('设为参考图')}</button>}
          <button type="button" data-action="use-structure" className="tw-primary" title={ui("使用此结构新建任务")} onClick={() => {onApply(selected);setSelectedId('');}}><Plus size={16}/>{ui('使用此结构')}</button>
        </div>
      </div>
    </WorkspaceDialog>, document.body)}
  </>;
}
