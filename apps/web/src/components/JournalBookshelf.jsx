import { ui } from '../lib/siteText.js';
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
const types = {'':ui('全部类型'),journal:ui('期刊'),conference:ui('顶会'),'publisher-baseline':ui('集团通用'),template:ui('科研场景')};
const identities = {journal:ui('学术期刊'),conference:ui('国际学术会议'),'publisher-baseline':ui('出版集团通用基线'),template:ui('科研场景参考模板')};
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
    {src && !failed ? <img src={src} alt={`${name} ${ui('展示图')}`} width={cover.width} height={cover.height}
      loading={eager ? 'eager' : 'lazy'} decoding={eager ? 'sync' : 'async'} onError={() => setFailed(true)}/>
      : meta?.coverTitle ? <span className="journal-type-cover" aria-hidden="true">
          <small>{ui(meta.imprint)}</small>
          <strong style={{fontSize:titleSize(meta.coverTitle)}}>{ui(meta.coverTitle)}</strong>
          <span className="journal-binding-rule"/>
        </span>
      : <span className="journal-cover-lettering">
          {generic && <BookOpen size={25} strokeWidth={1.4} aria-hidden="true"/>}
          {!generic && <strong>{name}</strong>}{failed && <small>{ui('封面暂未载入')}</small>}
        </span>}
  </span>;
});

const JournalBookCard = memo(function JournalBookCard({ badge, journal, selected, reading, onSelect }) {
  return <button type="button" className="journal-book" data-journal={journal.id}
    data-reading={reading || undefined} aria-current={selected || undefined}
    aria-label={[ui(journal.name), selected && ui('已选择'), journal.status === 'pending' && ui('待核实')].filter(Boolean).join(' · ')}
    onClick={e => onSelect(journal, e.currentTarget)}>
    <span className="journal-cover-space">
      <JournalCover id={journal.id} name={ui(journal.name)}/>
      {!selected && badge?.(journal.id,journal.status==='pending')}
      {selected && <span className="journal-selected"><Check size={13} aria-hidden="true"/>{ui('已选择')}</span>}
      {!selected && journal.status === 'pending' && <span className="journal-pending">{ui('待核实')}</span>}
    </span>
    <span className="journal-book-caption" data-long={journal.name.length > 35 || undefined} title={ui(journal.name)}>{ui(journal.name)}</span>
  </button>;
});

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.Element.prototype.animate;
// One opening timeline (ms). Closing plays the same choreography backwards, so
// an interrupted turn reverses from exactly where it is and a full close is the
// physical inverse: the spread folds to the closed book, the cover swings shut
// on the spine and the book settles back into its slot.
const OPEN_MS = 520, CLOSE_RATE = 1.4;
const GLIDE = { delay: 0, duration: 210 }, TURN = { delay: 140, duration: 220 };
const LIFT_EASE = 'cubic-bezier(0.3, 0, 0.3, 1)', GLIDE_EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';
const TURN_EASE = 'cubic-bezier(0.55, 0, 0.45, 1)', SPREAD_EASE = 'cubic-bezier(0.3, 0.45, 0.15, 1)';
// TURN_EASE is symmetric: the cover stands upright (90 degrees) half way.
const UPRIGHT = TURN.delay + TURN.duration / 2, LANDED = TURN.delay + TURN.duration;
const TYPE = { delay: 465, duration: OPEN_MS - 465 };
const folded = 'rotateY(0deg)', unfolded = 'rotateY(-180deg)';
const place = ({ x, y, r, s }) => `translate3d(${x}px,${y}px,0) rotate(${r}deg) scale(${s})`;
const numbers = (value, pattern) => value?.match(pattern)?.[1].split(/[\s,]+/).map(parseFloat);

// Where the cover rests on the shelf: its layout box in the library's unscaled
// coordinates (the shelf's depth scale settles back to 1) plus any hover lift,
// replayed about the same transform origin. The flight therefore starts
// exactly where the cover is seen and lands where it will reappear.
function shelfSlot(book, shelf, box) {
  const cover = book.querySelector('.journal-book-cover'), room = cover.parentElement.getBoundingClientRect();
  const frame = shelf.getBoundingClientRect(), depth = frame.width / box.width || 1, rect = cover.getBoundingClientRect();
  const width = cover.offsetWidth || rect.width / depth, height = cover.offsetHeight || rect.height / depth;
  const style = getComputedStyle(cover);
  const [ox = width / 2, oy = height] = numbers(style.transformOrigin, /^(\S+px \S+px)/) || [];
  return { width, height, ox, oy, matrix: numbers(style.transform, /^matrix\((.+)\)$/) || [1, 0, 0, 1, 0, 0],
    left: (room.left - frame.left) / depth + (room.width / depth - width) / 2, top: (room.bottom - frame.top) / depth - height };
}
function restingPose({ width, left, top, ox, oy, matrix: [a, b, c, d, e, f] }, stage) {
  return { x: left + ox - (a * ox + c * oy) + e - stage.left, y: top + oy - (b * ox + d * oy) + f - stage.top,
    r: Math.atan2(b, a) * 180 / Math.PI, s: Math.hypot(a, b) * width / stage.width };
}

// Lift the closed book a little off the shelf about its centre before it glides.
function lifted({ x, y, r, s }, stage) {
  const turn = (angle, scale) => { const t = angle * Math.PI / 180;
    return [scale * (stage.width / 2 * Math.cos(t) - stage.height / 2 * Math.sin(t)),
      scale * (stage.width / 2 * Math.sin(t) + stage.height / 2 * Math.cos(t))]; };
  const [cx, cy] = turn(r, s), next = { r: -2, s: s * 1.06 }, [nx, ny] = turn(next.r, next.s);
  return { ...next, x: x + cx - nx, y: y + cy - ny - 10 };
}

// Only transform and opacity move. The closed book is a cover over a page of
// the same size, hinged on the reader's spine. Nothing exists left of the spine
// until the cover has turned past 90 degrees and landed as the left page; then
// both pages and the spine (which only grows vertically, so it never drifts)
// take over at the identical closed size and unfold to the reading spread.
function turnBook({ body, shelf, book, reader, pages, flight, opening, from = OPEN_MS }) {
  const box = body.getBoundingClientRect(), W = box.width, H = box.height;
  const narrow = window.matchMedia?.(media.compact).matches;
  const hinge = narrow ? 0 : pages.querySelector('.journal-introduction').getBoundingClientRect().width;
  const slot = shelfSlot(book, shelf, box), ratio = Math.max(.01, slot.width / slot.height || .72);
  const width = Math.max(1, Math.min(narrow ? W : Math.min(hinge, W - hinge), H * ratio));
  const stage = { left: hinge, top: (H - width / ratio) / 2, width, height: width / ratio };
  Object.assign(flight.style, { left: `${hinge}px`, top: `${stage.top}px`, width: `${width}px`, height: `${stage.height}px`,
    perspective: `${Math.round(Math.max(1400, width * 5.5))}px` });
  const resting = restingPose(slot, stage), up = lifted(resting, stage);
  const part = (target, keyframes, timing, easing = 'linear') => target.animate(keyframes, { fill: 'both', easing, ...timing });
  // A phone shows one page: the hinge is the reader's left edge and the cover
  // leaves the screen once upright, so that page takes over there. On wider
  // screens the cover lands as the left page first.
  const whole = { duration: OPEN_MS }, turn = { ...TURN }, at = (narrow ? UPRIGHT + 8 : LANDED) / OPEN_MS;
  const unfold = (target, closed, { open = 'scale(1,1)', end = 1, appear = at } = {}) => part(target, [
    { transform: closed, opacity: 0 }, { transform: closed, opacity: 0, offset: appear },
    { transform: closed, opacity: 1, offset: at, easing: SPREAD_EASE }, { transform: open, opacity: end },
  ], whole);
  const leafEl = flight.querySelector('.journal-flight-leaf'), sheet = reader.querySelector('.journal-paper');
  const scaleY = stage.height / H, spread = narrow ? width : 2 * width;
  const running = [
    part(reader, [{ opacity: 1 }, { opacity: 1 }], whole),
    part(flight, [
      { transform: place(resting), easing: LIFT_EASE }, { transform: place(up), offset: .3, easing: GLIDE_EASE },
      { transform: place({ x: 0, y: 0, r: 0, s: 1 }) },
    ], GLIDE),
    part(flight.querySelector('.journal-flight-shadow'), [
      { transform: 'translate3d(0,0,0)', opacity: 0 }, { transform: `translate3d(${width * .04}px,${stage.height * .05}px,0)`, opacity: 1, offset: .2 },
      { transform: 'translate3d(0,0,0)', opacity: .6, offset: GLIDE.duration / UPRIGHT }, { transform: 'translate3d(0,0,0)', opacity: 0 },
    ], { duration: UPRIGHT }),
    part(leafEl, [{ transform: folded }, { transform: unfolded }], turn, TURN_EASE),
    // Keyframe offsets below follow the cover's angle (offset .5 = upright).
    // Its shadow leaves the page by the time the cover stands upright.
    part(flight.querySelector('.journal-flight-cast'), [{ opacity: 1 }, { opacity: .5, offset: .28 }, { opacity: 0, offset: .5 }, { opacity: 0 }], turn, TURN_EASE),
    part(flight.querySelector('.journal-flight-shine'), [{ opacity: 0 }, { opacity: .7, offset: .24 }, { opacity: 0, offset: .48 }, { opacity: 0 }], turn, TURN_EASE),
    part(flight.querySelector('.journal-flight-dim'), [{ opacity: 0 }, { opacity: 1, offset: .5 }, { opacity: 1 }], turn, TURN_EASE),
    part(flight.querySelector('.journal-flight-verso-shade'), [{ opacity: 1 }, { opacity: 1, offset: .5 }, { opacity: 0 }], turn, TURN_EASE),
    // Hand over in one frame: the landed leaf and page vanish exactly as the
    // reader's pages appear underneath at the same size.
    part(flight, [{ opacity: 1 }, { opacity: 1, offset: at }, { opacity: 0, offset: at }, { opacity: 0 }], whole),
    // The open book rests on the desk: its contact shadow gathers while the
    // cover comes down and stays under the spread (outside it, so clipped away
    // once the spread fills the reader).
    unfold(sheet.querySelector('.journal-spread-shadow'), `translate3d(${hinge + width - spread}px,${stage.top}px,0) scale(${spread / W},${scaleY})`,
      { open: 'translate3d(0px,0px,0) scale(1,1)', appear: Math.min(at, (narrow ? GLIDE.duration : UPRIGHT) / OPEN_MS) }),
    unfold(sheet.querySelector('.journal-page.is-left'), `scale(${width / Math.max(1, hinge)},${scaleY})`),
    unfold(sheet.querySelector('.journal-page.is-right'), `scale(${width / Math.max(1, W - hinge)},${scaleY})`),
    unfold(sheet.querySelector('.journal-spine'), `scale(1,${scaleY})`, { end: narrow ? 0 : 1 }),
    part(pages, [{ opacity: 0 }, { opacity: 1 }], TYPE),
  ];
  if (!opening) for (const animation of running) { animation.currentTime = from; animation.playbackRate = -CLOSE_RATE; }
  return running;
}

function JournalLinks({ meta, kind }) {
  const home = {conference:ui('会议官网'),'publisher-baseline':ui('出版方官网'),template:ui('官方网站')}[kind] || ui('期刊官网');
  const guide = kind === 'template' ? ui('参考文件') : meta?.coverTitle ? ui('作者指南') : ui('官方投稿入口');
  return <div className="journal-profile-links">{[
    [meta?.homepageUrl, home], [meta?.submissionUrl !== meta?.homepageUrl && meta?.submissionUrl, guide],
  ].map(([url, name]) => url && <a key={name} href={url} aria-label={`${name} ↗`} target="_blank" rel="noreferrer">
    {name}<ExternalLink size={12} aria-hidden="true"/>
  </a>)}</div>;
}

const JournalBookshelf = forwardRef(function JournalBookshelf({ badge, value, initialJournalId, onBrowse, onNone, onDismiss, header, children, footer }, ref) {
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
    // Reverse from the current moment of an unfinished opening, or from the
    // fully open spread. The old animations are cancelled in the same commit.
    const elapsed = phase === 'opening' ? Number(animations.current[0]?.currentTime) : NaN;
    ++serial.current;
    setPhase('closing'); setFlight({ opening: false, from: Number.isFinite(elapsed) ? elapsed : OPEN_MS });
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
      if (detail.current) detail.current.scrollTop = 0;
      if (pages.current) pages.current.scrollTop = 0;
      heading.current?.focus({ preventScroll: true });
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
    aria-current={!value || undefined} aria-label={`${ui('不指定期刊')}${!value ? ui(' · 已选择') : ''}`}
    onClick={() => { if (phase === 'shelf') value ? setClearing(true) : onNone(); }}>
    <span className="journal-cover-space"><JournalCover generic name={ui("不指定期刊")}/></span>
    <span className="journal-book-caption">{ui('不指定期刊')}</span>
  </button>;
  const cards = matches.map(j => (
    <JournalBookCard badge={badge} key={j.id} journal={j} selected={selectedJournalId === j.id} reading={active === j.id} onSelect={browse}/>
  ));
  cards.splice(value && matches[0]?.id === value.journalId ? 1 : 0, 0, none);
  return <div ref={body} className={`journal-library phase-${phase}`}>
    <div className="journal-shelf-view" ref={shelf} aria-hidden={active ? true : undefined}>
      <div className="journal-shelf-tools" inert={active ? true : undefined} data-single-category={categories.length === 1 || undefined}>
        {header}
        <MenuSelect className="journal-type-filter" aria-label={ui("类型筛选")} value={kind}
          onChange={event => { if (phase !== 'shelf') return; setKind(event.target.value); setCategory(''); setClearing(false); }}>
          {Object.entries(sections).map(([id,section]) => <option key={id} value={id}>{section.title}</option>)}
        </MenuSelect>
        <ControlField className="journal-search" label={<Search size={17} aria-hidden="true"/>}>
          <input data-autofocus={(!active && !window.matchMedia?.(media.compact).matches) || undefined}
            type="search" aria-label={ui("搜索期刊")} placeholder={ui("搜索名称、简称或出版社")} value={query}
            onChange={e => { if (phase !== 'shelf') return; setQuery(e.target.value); setClearing(false); }}/>
        </ControlField>
        {onDismiss && <button type="button" className="journal-close" aria-label={ui("关闭期刊规则")} onClick={onDismiss}><X size={19}/></button>}
      </div>
      {categories.length > 1 && <div className="journal-tag-filters" inert={active ? true : undefined} role="group" aria-label={ui("学科筛选")}>
        {['', ...categories].map(c => <button type="button" key={c} aria-pressed={category === c}
          onClick={() => { if (phase !== 'shelf') return; setCategory(c === category ? '' : c); setClearing(false); }}>{ui(c) || ui('全部')}
          <span>{c ? found.filter(j => books[j.id]?.category === c).length : found.length}</span>
        </button>)}
      </div>}
      {clearing && <div className="journal-clear" inert={active ? true : undefined} role="group" aria-label={ui("清除期刊设置")}>
        <span>{ui('清除当前期刊及其投稿设置？')}</span>
        <button type="button" autoFocus onClick={() => { setClearing(false); generic.current.focus(); }}>{ui('取消')}</button>
        <button type="button" onClick={onNone}>{ui('确认清除')}</button>
      </div>}
      <nav ref={scroll} className="journal-shelves" inert={phase === 'open' ? true : undefined} aria-label={ui("期刊列表")}>
        <div className="journal-shelf-grid">{cards}
          {!matches.length && <div className="journal-shelf-empty" role="status"><p>{ui('没有符合条件的规范')}</p>
            <button type="button" onClick={() => { if (phase !== 'shelf') return; setQuery(''); setCategory(''); setKind(''); }}>{ui('重置搜索与筛选')}</button></div>}
        </div>
      </nav>
    </div>
    {journal && <section ref={reader} className="journal-reader" aria-label={`${ui(journal.name)} ${ui('详情')}`}>
      <div className="journal-paper" aria-hidden="true">
        <span className="journal-spread-shadow"/><span className="journal-page is-left"/><span className="journal-page is-right"/><span className="journal-spine"/>
      </div>
      <div ref={pages} className="journal-reading-pages" inert={phase === 'open' ? undefined : true}>
        <div className="journal-reader-nav">
          <button type="button" className="journal-back" onClick={() => back()}><ArrowLeft size={16}/>{ui('返回书架')}</button>
        </div>
        <div className="journal-introduction">
          <div className="journal-introduction-copy">
            <div className="journal-reader-cover"><JournalCover eager key={active} id={active} name={ui(journal.name)}/></div>
            <div className="journal-identity">
              <span className="journal-identity-kind">{identities[journal.kind]}</span>
              <h3 ref={heading} tabIndex={-1} data-autofocus>{ui(journal.name)}</h3>
              {journal.publisher !== journal.name && <p className="journal-publisher">{ui(journal.publisher)}</p>}
              <div className="journal-subjects">{meta?.tags.map(tag => <span key={tag}>{tag}</span>)}</div>
            </div>
            <div className="journal-profile-more">
              <JournalLinks meta={meta} kind={journal.kind}/>
              <details className="journal-description" key={journal.id}><summary>{journal.kind === 'journal' ? ui('刊物简介') : ui('适用范围')}</summary>
                <p>{meta?.description} {meta?.descriptionSource && <a href={meta.descriptionSource} aria-label={ui("介绍来源 ↗")} target="_blank" rel="noreferrer"><ExternalLink size={13}/></a>}</p>
              </details>
            </div>
          </div>
          <div className="journal-pagination">
            <button type="button" disabled={matches.length < 2} onClick={() => switchBook(-1)}><ChevronLeft size={16}/>{ui('上一本')}</button>
            <span>{activeIndex + 1} / {matches.length}</span>
            <button type="button" disabled={matches.length < 2} onClick={() => switchBook(1)}>{ui('下一本')}<ChevronRight size={16}/></button>
          </div>
        </div>
        <div className="journal-rule-page">
          <div className="journal-detail" ref={detail} key={active}>{children}</div>
          <div className="journal-reader-actions">{footer}</div>
        </div>
      </div>
      {flight && <div className="journal-book-flight" ref={leaf} aria-hidden="true">
        <span className="journal-flight-shadow"/>
        <span className="journal-flight-page"><span className="journal-flight-cast"/></span>
        <div className="journal-flight-leaf">
          <JournalCover eager id={active} name={ui(journal.name)}/>
          <span className="journal-flight-shine"/>
          <span className="journal-flight-dim"/>
          <span className="journal-flight-verso"/>
          <span className="journal-flight-verso-shade"/>
          <span className="journal-flight-edge"/>
        </div>
      </div>}
    </section>}
  </div>;
});
export default JournalBookshelf;
