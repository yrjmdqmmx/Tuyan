import { createContext, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { ui } from '../lib/siteText.js';

// The editor owns the current working copy. Portal its actions, never a copy
// of the SVG or callbacks captured before the last edit, into the result bar.
export const ResultTools = createContext(null);

export function ExportMenu({ children }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null), trigger = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!root.current.contains(event.target)) setOpen(false); };
    const escape = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        trigger.current.focus({ preventScroll: true });
      }
    };
    // Includes editor actions rendered through a portal.
    const choose = event => {
      if (!event.target.closest('button:enabled, a')) return;
      trigger.current.focus({ preventScroll: true });
      setOpen(false);
    };
    const panel = root.current.querySelector('.tw-export-menu');
    panel.addEventListener('click', choose);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      panel.removeEventListener('click', choose);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const title = ui('导出 / 下载');
  return <div className="tw-export">
    <div ref={root}>
      <button ref={trigger} className="tw-export-trigger" type="button" aria-controls={id} aria-expanded={open}
        aria-label={title} title={title} onClick={() => setOpen(value => !value)}>
        <Download size={16}/><span>{title}</span><ChevronDown size={14}/>
      </button>
      <div className="tw-export-menu" role="group" aria-label={title} id={id} hidden={!open}>{children}</div>
    </div>
  </div>;
}
