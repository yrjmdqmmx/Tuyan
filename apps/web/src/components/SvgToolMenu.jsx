import {useEffect,useRef} from 'react';
import {ChevronDown} from 'lucide-react';
export default function SvgToolMenu({label,icon:Icon,disabled=false,children,className=''}){
  const ref=useRef(null);
  useEffect(()=>{const close=e=>{if(!ref.current?.contains(e.target))ref.current?.removeAttribute('open');};const escape=e=>{if(e.key==='Escape'&&ref.current?.open){ref.current.removeAttribute('open');ref.current.querySelector('summary').focus();}};document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape);};},[]);
  // The adaptive rail scrolls independently. Keep flyouts outside its clip.
  function position() {
    const rail = ref.current?.closest('.tw-canvas.is-editing .svg-tool-rail');
    if (!rail) return;
    const menu = ref.current.querySelector('.svg-menu-content');
    if (!ref.current.open) {
      if (menu.hidePopover && menu.matches(':popover-open')) menu.hidePopover();
      return;
    }
    if (menu.showPopover && !menu.matches(':popover-open')) {
      menu.setAttribute('popover','manual');
      menu.showPopover();
    }
    const anchor = ref.current.getBoundingClientRect();
    menu.style.setProperty('--menu-top', Math.max(8,Math.min(anchor.top,window.innerHeight-menu.offsetHeight-8))+'px');
    menu.style.setProperty('--menu-left', Math.min(anchor.right+6,window.innerWidth-menu.offsetWidth-8)+'px');
  }
  useEffect(()=>{
    if (!className.includes('svg-rail-menu')) return;
    window.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
    return ()=>{window.removeEventListener('scroll',position,true);window.removeEventListener('resize',position);};
  },[className]);
  return <details onToggle={position} ref={ref} className={`svg-tool-menu ${className}`} onClick={e=>{if(e.target.closest('button')&&!e.target.closest('button').disabled)ref.current.removeAttribute('open');}}><summary aria-label={label} aria-disabled={disabled} title={label} onClick={e=>{if(disabled)e.preventDefault();}}>{Icon&&<Icon size={17} aria-hidden="true"/>}<span>{label}</span><ChevronDown size={12} aria-hidden="true"/></summary><div className="svg-menu-content">{children}</div></details>;
}
