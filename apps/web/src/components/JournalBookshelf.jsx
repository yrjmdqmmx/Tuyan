import { forwardRef, memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Check, ChevronLeft, ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { media } from '../../../../packages/design-tokens/src/index.ts';
import { JOURNALS } from '@paperbanana/api/journal-rules';
import { normalize } from '../lib/normalizeSearch.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import books from '../data/journal-books.json';
import './journal-bookshelf.css';

export const JOURNAL_CATEGORIES = [...new Set(JOURNALS.map(j => books[j.id]?.category).filter(Boolean))];
const types = {'':'全部类型',journal:'期刊',conference:'顶会','publisher-baseline':'集团通用',template:'科研场景'};
const identities = {journal:'学术期刊',conference:'国际学术会议','publisher-baseline':'出版集团通用基线',template:'科研场景参考模板'};
// Keep bindings stable when filtering, paginating or animating the same book.
const cloth = new Set(['nsfc-proposal','academic-poster','springer-nature-general','wiley-general','ieee-transactions',
  'rsc-general','taylor-francis-general','science','cell','lancet','jama','nature-methods','jacs','advanced-materials',
  'prl','cvpr','icml','acl','acm-chi','chinese-science-bulletin','journal-of-software','management-world']);
const index = JOURNALS.map(journal => {
  const meta = books[journal.id];
  const aliases = [journal.name, ...(meta?.aliases || [])].map(normalize);
  const terms = [journal.publisher, journal.publisherGroup, ...(journal.subjects || []), meta?.category, ...(meta?.tags || [])];
  return { journal, meta, aliases, terms: [...aliases, ...terms.map(normalize)] };
}).sort((a,b) => JOURNAL_CATEGORIES.indexOf(a.meta?.category) - JOURNAL_CATEGORIES.indexOf(b.meta?.category));

const sections = Object.fromEntries(Object.entries(types).map(([id,label]) => {
  const items = id ? index.filter(item => item.journal.kind === id) : index;
  const categories = [...new Set(items.map(item => item.meta.category))];
  return [id, { categories, title:id ? label + ' ' + items.length : label }];
}));

export function filterJournalBooks(query = '', category = '', tag = '', kind = '') {
  const words = query.normalize('NFKC').split(/\s+/).map(normalize).filter(Boolean);
  const exact = normalize(query);
  const results = index.filter(({journal, meta, terms}) => (!kind || journal.kind === kind) &&
    (!category || meta?.category === category) && (!tag || meta?.tags.includes(tag))
    && words.every(word => terms.some(term => term.includes(word))));
  if (exact) results.sort((a,b) => Number(b.aliases.includes(exact)) - Number(a.aliases.includes(exact)));
  return results.map(item => item.journal);
}

// Set a line measure in cover units, so the same typesetting follows the
// thumbnail, the moving leaf and the larger book in the reader.
function titleSize(title) {
  const measure = line => [...line].reduce((n,c) => n + (/\p{Script=Han}|[MWm]/u.test(c) ? 1
    : /[A-Z&w]/.test(c) ? .78 : /[il. ]/.test(c) ? .35 : .58), 0);
  return Math.min(29, 74 / Math.max(...title.split('\n').map(measure))) + 'cqw';
}

export const JournalCover = memo(function JournalCover({ id, name, generic = false, eager = false }) {
  const meta = books[id], cover = meta?.cover;
  const [failed, setFailed] = useState(false);
  const src = cover?.src && `${import.meta.env?.BASE_URL || '/'}${cover.src.slice(1)}`;
  return <span className={`journal-book-cover${generic ? ' is-generic' : ''}${!src || failed ? ' is-placeholder' : ''}`}
    data-binding={meta?.coverTitle ? meta.category : undefined}
    data-cloth={cloth.has(id) || undefined}
    style={{ '--cover-ratio': cover?.width / cover?.height || .72 }}>
    {src && !failed ? <img src={src} alt={`${name} 展示图`} width={cover.width} height={cover.height}
      loading={eager ? 'eager' : 'lazy'} decoding={eager ? 'sync' : 'async'} onError={() => setFailed(true)}/>
      : meta?.coverTitle ? <span className="journal-type-cover" aria-hidden="true">
          <small>{meta.imprint}</small>
          <strong style={{fontSize:titleSize(meta.coverTitle)}}>{meta.coverTitle}</strong>
          <span className="journal-binding-rule"/>
        </span>
      : <span className="journal-cover-lettering">
          {generic && <BookOpen size={25} strokeWidth={1.4} aria-hidden="true"/>}
          {!generic && <strong>{name}</strong>}{failed && <small>封面暂未载入</small>}
        </span>}
  </span>;
});

const JournalBookCard = memo(function JournalBookCard({ journal, selected, reading, onSelect }) {
  return <button type="button" className="journal-book" data-journal={journal.id}
    data-reading={reading || undefined} aria-current={selected || undefined}
    aria-label={[journal.name, selected && '已选择', journal.status === 'pending' && '待核实'].filter(Boolean).join(' · ')}
    onClick={e => onSelect(journal, e.currentTarget)}>
    <span className="journal-cover-space">
      <JournalCover id={journal.id} name={journal.name}/>
      {selected && <span className="journal-selected"><Check size={13} aria-hidden="true"/>已选择</span>}
      {!selected && journal.status === 'pending' && <span className="journal-pending">待核实</span>}
    </span>
    <span className="journal-book-caption" data-long={journal.name.length > 35 || undefined} title={journal.name}>{journal.name}</span>
  </button>;
});

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.Element.prototype.animate;
const styleOf = (el, key, otherwise) => el ? getComputedStyle(el)[key] || otherwise : otherwise;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const TURN_EASE = 'cubic-bezier(0.32, 0.08, 0.24, 1)';
const spread = 'translate3d(0,0,0) scale(1)';
const fullPaper = 'translate3d(0,0,0) scale(1,1)';
const folded = 'rotateY(0deg)', unfolded = 'rotateY(-180deg)';

// Keep one moving leaf and compositor-only properties (transform + opacity) on
// every animated layer. The reader and its typography never scale. On an
// interrupted turn, sample all visible layers before cancel.
function frame(reader, flight, pages) {
  const paperEl = reader.querySelector('.journal-paper');
  const paperTransform = styleOf(paperEl, 'transform', fullPaper);
  return {
    position: styleOf(flight, 'transform', spread),
    leaf: styleOf(flight?.querySelector('.journal-flight-leaf'), 'transform', unfolded),
    shine: styleOf(flight?.querySelector('.journal-flight-shine'), 'opacity', '0'),
    cover: styleOf(flight, 'opacity', '0'),
    paperTransform: paperTransform === 'none' ? fullPaper : paperTransform,
    paper: styleOf(paperEl, 'opacity', '1'),
    text: styleOf(pages, 'opacity', '1'),
  };
}

function turnBook({ body, shelf, book, reader, pages, flight, opening, current }) {
  const box = body.getBoundingClientRect(), background = shelf.getBoundingClientRect();
  const slot = book.querySelector('.journal-book-cover').getBoundingClientRect();
  // Reverse the shelf's depth transform before computing the resting slot.
  const depth = background.width / box.width || 1;
  const width = slot.width / depth, height = slot.height / depth;
  const narrow = window.matchMedia?.(media.compact).matches;
  const hinge = narrow ? box.width / 2 : pages.querySelector('.journal-introduction').getBoundingClientRect().width;
  const ratio = Math.max(.01, width / height || .72);
  const leafWidth = Math.max(1, Math.min(hinge, box.width - hinge, box.height * ratio));
  const leafHeight = leafWidth / ratio, top = (box.height - leafHeight) / 2;
  Object.assign(flight.style, { left: `${hinge}px`, top: `${top}px`, width: `${leafWidth}px`, height: `${leafHeight}px` });
  const x = (slot.left - background.left) / depth - hinge, y = (slot.top - background.top) / depth - top;
  const resting = `translate3d(${x}px,${y}px,0) scale(${width / leafWidth})`;
  // Pure GPU transform for the blank paper backdrop behind the moving leaf
  // (avoids main-thread clip-path/box-shadow repaints every frame).
  const closedPaper = `translate3d(${hinge}px,${top}px,0) scale(${leafWidth / Math.max(1, box.width)},${leafHeight / Math.max(1, box.height)})`;
  const options = { duration: opening ? 400 : 320, easing: EASE, fill: 'both' };
  const motion = reader.animate([{ opacity: 1 }, { opacity: 1 }], options);
  const move = flight.animate(opening ? [{ transform: resting }, { transform: spread }] :
    [{ transform: current.position }, { transform: resting }], { ...options, delay: opening ? 0 : 120, duration: opening ? 220 : 200 });
  const leaf = flight.querySelector('.journal-flight-leaf').animate(opening ? [
    { transform: folded }, { transform: unfolded },
  ] : [{ transform: current.leaf }, { transform: folded }], { ...options, easing: TURN_EASE, delay: opening ? 60 : 20, duration: opening ? 240 : 175 });
  const light = flight.querySelector('.journal-flight-shine').animate([
    { opacity: opening ? 0 : current.shine }, { opacity: opening ? .55 : .45, offset: .5 }, { opacity: 0 },
  ], { ...options, easing: TURN_EASE, delay: opening ? 60 : 20, duration: opening ? 240 : 175 });
  const cover = flight.animate(opening ? [{ opacity: 1 }, { opacity: 0 }] :
    [{ opacity: current.cover }, { opacity: 1 }], { ...options, delay: opening ? 250 : 0, duration: opening ? 115 : 55 });
  const paper = reader.querySelector('.journal-paper').animate(opening ? [
    { transform: closedPaper, opacity: 0 }, { transform: closedPaper, opacity: 1, offset: .14 },
    { transform: fullPaper, opacity: 1 },
  ] : [
    { transform: current.paperTransform, opacity: current.paper }, { transform: closedPaper, opacity: current.paper, offset: .88 },
    { transform: closedPaper, opacity: 0 },
  ], { ...options, duration: opening ? 225 : 165, delay: opening ? 85 : 20 });
  const text = pages.animate(opening ? [{ opacity: 0 }, { opacity: 1 }] :
    [{ opacity: current.text }, { opacity: 0 }], { ...options, delay: opening ? 300 : 0, duration: opening ? 100 : 70 });
  return [motion, move, leaf, light, cover, paper, text];
}

function JournalLinks({ meta, kind }) {
  const home = {conference:'会议官网','publisher-baseline':'出版方官网',template:'官方网站'}[kind] || '期刊官网';
  const guide = kind === 'template' ? '参考文件' : meta?.coverTitle ? '作者指南' : '官方投稿入口';
  return <div className="journal-profile-links">{[
    [meta?.homepageUrl, home], [meta?.submissionUrl !== meta?.homepageUrl && meta?.submissionUrl, guide],
  ].map(([url, name]) => url && <a key={name} href={url} aria-label={`${name} ↗`} target="_blank" rel="noreferrer">
    {name}<ExternalLink size={12} aria-hidden="true"/>
  </a>)}</div>;
}

const JournalBookshelf = forwardRef(function JournalBookshelf({ value, initialJournalId, onBrowse, onNone, onDismiss, header, children, footer }, ref) {
  const [query, setQuery] = useState(''), [category, setCategory] = useState(''), [clearing, setClearing] = useState(false);
  const [kind, setKind] = useState('');
  const [active, setActive] = useState(null), [flight, setFlight] = useState(null), [phase, setPhase] = useState('shelf');
  const body = useRef(null), shelf = useRef(null), reader = useRef(null), pages = useRef(null), scroll = useRef(null);
  const heading = useRef(null), origin = useRef(null), leaf = useRef(null), detail = useRef(null), generic = useRef(null);
  const serial = useRef(0), animations = useRef([]), afterClose = useRef(null), restore = useRef(false);
  const started = useRef(false);
  const categories = sections[kind].categories;
  const found = useMemo(() => filterJournalBooks(query, '', '', kind), [query, kind]);
  const selectedJournalId = value?.journalId;
  const matches = useMemo(() => {
    const list = found.filter(j => !category || books[j.id]?.category === category);
    if (!query.trim()) list.sort((a, b) => Number(b.id === selectedJournalId) - Number(a.id === selectedJournalId));
    return list;
  }, [found, category, query, selectedJournalId]);
  const activeIndex = matches.findIndex(j => j.id === active), journal = matches[activeIndex], meta = books[active];
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const onBrowseRef = useRef(onBrowse); onBrowseRef.current = onBrowse;
  function cancel() {
    ++serial.current;
    animations.current.forEach(animation => animation.cancel());
    animations.current = [];
  }
  const browse = useCallback((next, button) => {
    if (phaseRef.current !== 'shelf') return;
    origin.current = button;
    button.blur();
    onBrowseRef.current(next.id); setActive(next.id); setClearing(false);
    if (reducedMotion()) setPhase('open');
    else { setPhase('opening'); setFlight({ opening: true }); }
  }, []);
  function switchBook(by) {
    if (phase !== 'open' || matches.length < 2) return;
    const next = matches[(activeIndex + by + matches.length) % matches.length];
    const button = scroll.current.querySelector(`[data-journal="${next.id}"]`);
    if (!button) return;
    origin.current = button;
    button.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    onBrowse(next.id); setActive(next.id);
  }
  function finishClose() {
    setActive(null); setFlight(null); setPhase('shelf');
    const done = afterClose.current; afterClose.current = null;
    if (done) done();
    else restore.current = true;
  }
  function back(done) {
    if (done) afterClose.current = done;
    if (!active) { finishClose(); return; }
    if (phase === 'closing') return;
    if (reducedMotion() || !origin.current?.isConnected) { cancel(); finishClose(); return; }
    const current = frame(reader.current, leaf.current, pages.current);
    cancel(); setPhase('closing'); setFlight({ opening: false, current });
  }
  useImperativeHandle(ref, () => ({ dismiss: back, backToShelf: () => {
    if (clearing) { setClearing(false); generic.current?.focus(); return true; }
    if (!active) return false;
    back(); return true;
  } }));
  useLayoutEffect(() => {
    if (!flight || !leaf.current) return;
    const token = ++serial.current;
    const running = turnBook({ body: body.current, shelf: shelf.current, book: origin.current,
      reader: reader.current, pages: pages.current, flight: leaf.current, ...flight });
    animations.current = running;
    running[0].onfinish = () => {
      if (token !== serial.current) return;
      if (flight.opening) { setFlight(null); setPhase('open'); }
      else finishClose();
    };
    return cancel;
  }, [flight]);
  useLayoutEffect(() => {
    if (phase === 'shelf' && restore.current) {
      restore.current = false;
      origin.current?.focus({ preventScroll: true });
    }
    if (phase === 'open') {
      detail.current.scrollTop = 0;
      pages.current.scrollTop = 0;
      heading.current.focus({ preventScroll: true });
    }
  }, [phase, active]);
  useLayoutEffect(() => { scroll.current.scrollTop = 0; }, [query, category, kind]);
  useLayoutEffect(() => {
    if (!initialJournalId || started.current) return;
    const next = matches.find(j => j.id === initialJournalId);
    if (!next) return;
    started.current = true;
    const button = scroll.current.querySelector(`[data-journal="${next.id}"]`);
    button.scrollIntoView?.({block:'nearest',behavior:'instant'});
    browse(next,button);
  }, [initialJournalId]);

  const none = <button type="button" ref={generic} key="generic" className="journal-book journal-generic"
    aria-current={!value || undefined} aria-label={`不指定期刊${!value ? ' · 已选择' : ''}`} onClick={() => value ? setClearing(true) : onNone()}>
    <span className="journal-cover-space"><JournalCover generic name="不指定期刊"/></span>
    <span className="journal-book-caption">不指定期刊</span>
  </button>;
  const cards = matches.map(j => (
    <JournalBookCard key={j.id} journal={j} selected={selectedJournalId === j.id} reading={active === j.id} onSelect={browse}/>
  ));
  cards.splice(value && matches[0]?.id === value.journalId ? 1 : 0, 0, none);
  return <div ref={body} className={`journal-library phase-${phase}`}>
    <div className="journal-shelf-view" ref={shelf} inert={phase === 'open' ? true : undefined} aria-hidden={phase === 'open' ? true : undefined}>
      <div className="journal-shelf-tools" data-single-category={categories.length === 1 || undefined}>
        {header}
        <MenuSelect className="journal-type-filter" aria-label="类型筛选" value={kind}
          onChange={event => { setKind(event.target.value); setCategory(''); setClearing(false); }}>
          {Object.entries(sections).map(([id,section]) => <option key={id} value={id}>{section.title}</option>)}
        </MenuSelect>
        <ControlField className="journal-search" label={<Search size={17} aria-hidden="true"/>}>
          <input data-autofocus={(!active && !window.matchMedia?.(media.compact).matches) || undefined}
            type="search" aria-label="搜索期刊" placeholder="搜索名称、简称或出版社" value={query}
            onChange={e => { setQuery(e.target.value); setClearing(false); }}/>
        </ControlField>
        {onDismiss && <button type="button" className="journal-close" aria-label="关闭期刊规则" onClick={onDismiss}><X size={19}/></button>}
      </div>
      {categories.length > 1 && <div className="journal-tag-filters" role="group" aria-label="学科筛选">
        {['', ...categories].map(c => <button type="button" key={c} aria-pressed={category === c}
          onClick={() => { setCategory(c === category ? '' : c); setClearing(false); }}>{c || '全部'}
          <span>{c ? found.filter(j => books[j.id]?.category === c).length : found.length}</span>
        </button>)}
      </div>}
      {clearing && <div className="journal-clear" role="group" aria-label="清除期刊设置">
        <span>清除当前期刊及其投稿设置？</span>
        <button type="button" autoFocus onClick={() => { setClearing(false); generic.current.focus(); }}>取消</button>
        <button type="button" onClick={onNone}>确认清除</button>
      </div>}
      <nav ref={scroll} className="journal-shelves" aria-label="期刊列表">
        <div className="journal-shelf-grid">{cards}
          {!matches.length && <div className="journal-shelf-empty" role="status"><p>没有符合条件的规范</p>
            <button type="button" onClick={() => { setQuery(''); setCategory(''); setKind(''); }}>重置搜索与筛选</button></div>}
        </div>
      </nav>
    </div>
    {journal && <section ref={reader} className="journal-reader" aria-label={`${journal.name} 详情`}>
      <div className="journal-paper" aria-hidden="true"/>
      <div ref={pages} className="journal-reading-pages" inert={phase === 'open' ? undefined : true}>
        <div className="journal-reader-nav">
          <button type="button" className="journal-back" onClick={() => back()}><ArrowLeft size={16}/>返回书架</button>
        </div>
        <div className="journal-introduction">
          <div className="journal-introduction-copy">
            <div className="journal-reader-cover"><JournalCover eager key={active} id={active} name={journal.name}/></div>
            <div className="journal-identity">
              <span className="journal-identity-kind">{identities[journal.kind]}</span>
              <h3 ref={heading} tabIndex={-1} data-autofocus>{journal.name}</h3>
              {journal.publisher !== journal.name && <p className="journal-publisher">{journal.publisher}</p>}
              <div className="journal-subjects">{meta?.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
            </div>
            <div className="journal-profile-more">
              <JournalLinks meta={meta} kind={journal.kind}/>
              <details className="journal-description" key={journal.id}><summary>{journal.kind === 'journal' ? '刊物简介' : '适用范围'}</summary>
                <p>{meta?.description} {meta?.descriptionSource && <a href={meta.descriptionSource} aria-label="介绍来源 ↗" target="_blank" rel="noreferrer"><ExternalLink size={13}/></a>}</p>
              </details>
            </div>
          </div>
          <div className="journal-pagination">
            <button type="button" disabled={matches.length < 2} onClick={() => switchBook(-1)}><ChevronLeft size={16}/>上一本</button>
            <span>{activeIndex + 1} / {matches.length}</span>
            <button type="button" disabled={matches.length < 2} onClick={() => switchBook(1)}>下一本<ChevronRight size={16}/></button>
          </div>
        </div>
        <div className="journal-rule-page">
          <div className="journal-detail" ref={detail} key={active}>{children}</div>
          <div className="journal-reader-actions">{footer}</div>
        </div>
      </div>
      {onDismiss && <button type="button" className="journal-close journal-reader-close" aria-label="关闭期刊规则" onClick={onDismiss}><X size={19}/></button>}
      {flight && <div className="journal-book-flight" ref={leaf} aria-hidden="true">
        <div className="journal-flight-leaf">
          <JournalCover eager id={active} name={journal.name}/>
          <span className="journal-flight-verso"/>
          <span className="journal-flight-shine"/>
        </div>
      </div>}
    </section>}
  </div>;
});
export default JournalBookshelf;
