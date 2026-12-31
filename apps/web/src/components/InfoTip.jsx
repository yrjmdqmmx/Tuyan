import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import './InfoTip.css';

const GAP = 6;
const MARGIN = 8;
// Close callbacks of open tips: opening one note closes any other.
const openTips = new Set();

function keyboardFocusWithin(element) {
  try { return Boolean(element?.querySelector(':focus-visible')); } catch { return false; }
}

/**
 * The shared "i" help toggletip. Hover or keyboard focus previews the note,
 * a click or tap pins it, and a second click, an outside press or Escape
 * closes it. Escape is consumed only while the note is open, so it never
 * also closes an enclosing dialog. The note is fixed-positioned beside the
 * trigger (escaping scroll clipping) and flips or clamps inside the viewport.
 */
export default function InfoTip({
  label,
  title,
  children,
  className = '',
  buttonClassName = '',
  bubbleClassName = '',
  bubbleRole = 'tooltip',
  preferRight = false,
  icon: Icon = Info,
  iconSize = 16,
}) {
  const bubbleId = `${useId()}-note`;
  const wrapper = useRef(null);
  const trigger = useRef(null);
  const bubble = useRef(null);
  const pointerType = useRef('');
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState(null);
  const close = useCallback(() => { setOpen(false); setPinned(false); }, []);

  const place = useCallback(() => {
    const note = bubble.current;
    const anchor = trigger.current;
    if (!note || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const b = note.getBoundingClientRect();
    // A transformed or filtered ancestor offsets fixed positioning; measure
    // that origin from where the current coordinates actually rendered.
    const originX = b.left - (parseFloat(note.style.left) || 0);
    const originY = b.top - (parseFloat(note.style.top) || 0);
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight;
    if (preferRight && a.right + GAP + b.width <= viewportWidth - MARGIN) {
      const top = Math.max(MARGIN, Math.min(a.top + (a.height - b.height) / 2, viewportHeight - b.height - MARGIN));
      setPosition({left: a.right + GAP - originX, top: top - originY, side: 'right'});
      return;
    }
    const below = a.bottom + GAP;
    const above = a.top - GAP - b.height;
    const side = below + b.height <= viewportHeight - MARGIN || viewportHeight - a.bottom >= a.top ? 'bottom' : 'top';
    const left = Math.max(MARGIN, Math.min(a.left + a.width / 2 - b.width / 2, viewportWidth - b.width - MARGIN));
    const top = Math.max(MARGIN, Math.min(side === 'bottom' ? below : above, viewportHeight - b.height - MARGIN));
    setPosition({ left: left - originX, top: top - originY, side });
  }, [preferRight]);

  useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    for (const other of [...openTips]) if (other !== close) other();
    openTips.add(close);
    let frame = 0;
    const reposition = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    // Capture phase on document runs before an enclosing dialog's window
    // listener, so this Escape closes only the note.
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const onPointerDown = (event) => { if (!wrapper.current?.contains(event.target)) close(); };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    return () => {
      openTips.delete(close);
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
    };
  }, [open, close, place]);

  return (
    <span
      ref={wrapper}
      className={`info-tip ${className}`.trim()}
      onPointerEnter={(event) => { pointerType.current = event.pointerType; }}
      onMouseEnter={() => { if (pointerType.current !== 'touch') setOpen(true); }}
      onMouseLeave={() => { if (!pinned && pointerType.current !== 'touch' && !keyboardFocusWithin(wrapper.current)) setOpen(false); }}
      onBlur={(event) => { if (!pinned && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={trigger}
        type="button"
        className={`info-tip-button ${buttonClassName}`.trim()}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? bubbleId : undefined}
        aria-describedby={open ? bubbleId : undefined}
        onFocus={() => setOpen(true)}
        onClick={() => { const next = !pinned; setPinned(next); setOpen(next); }}
      >
        <Icon size={iconSize} aria-hidden="true" />
      </button>
      {open ? (
        <span
          ref={bubble}
          id={bubbleId}
          role={bubbleRole}
          aria-label={bubbleRole === 'tooltip' ? undefined : label}
          className={`info-tip-bubble ${bubbleClassName}`.trim()}
          data-side={position?.side || 'bottom'}
          style={position ? { left: position.left, top: position.top } : { left: 0, top: 0, visibility: 'hidden' }}
        >
          {title ? <strong className="info-tip-title">{title}</strong> : null}
          {children}
        </span>
      ) : null}
    </span>
  );
}
