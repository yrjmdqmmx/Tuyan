import {useEffect,useMemo,useState} from 'react';
import {Check,Copy,RotateCcw,WandSparkles,X} from 'lucide-react';
import {applySvgSource,formatSvgSource} from '../lib/svgSource.js';

/** Formatted SVG source; edits pass the canvas safety parser and join the undo stack. */
export default function SvgSourceDrawer({svg,revision=svg,readOnly=false,onApply,onClose}) {
  const formatted=useMemo(()=>{try{return formatSvgSource(svg);}catch{return svg;}},[svg]);
  // Keep the original revision with a dirty draft even if the canvas changes
  // and is later undone to a byte-identical SVG.
  const [edit,setEdit]=useState(null),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  const draft=edit?.text??formatted,dirty=!!edit,conflict=dirty&&edit.base!==revision;
  const setDraft=text=>setEdit(prev=>text===formatted?null:{text,base:prev?.base??revision});
  useEffect(()=>{if(!copied)return undefined;const timer=setTimeout(()=>setCopied(false),1600);return()=>clearTimeout(timer);},[copied]);
  function format(){try{setDraft(formatSvgSource(applySvgSource(draft)));setError('');}catch(e){setError(e.message);}}
  function apply(){
    if(readOnly||conflict||!dirty)return;
    try{const next=applySvgSource(draft);setError('');if(onApply(next,edit.base)!==false)setEdit(null);}catch(e){setError(e.message);}
  }
  async function copy(){try{await navigator.clipboard.writeText(draft);setCopied(true);}catch{setError('浏览器未允许写入剪贴板，请手动选择源码复制。');}}
  return <div className="svg-tool-panel svg-source-drawer" role="dialog" aria-label="SVG 源码" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head"><strong>源码</strong><span className="svg-tree-header-actions">
      <button type="button" className="svg-layer-action" aria-label="格式化源码" title="格式化" onClick={format}><WandSparkles size={15} aria-hidden="true"/></button>
      <button type="button" className="svg-layer-action" aria-label={copied?'已复制源码':'复制源码'} title={copied?'已复制':'复制'} onClick={copy}>{copied?<Check size={15} aria-hidden="true"/>:<Copy size={15} aria-hidden="true"/>}</button>
      <button type="button" className="svg-layer-action" aria-label="放弃源码修改" title="放弃修改" disabled={!dirty} onClick={()=>{setDraft(formatted);setError('');}}><RotateCcw size={15} aria-hidden="true"/></button>
      <button type="button" className="svg-layer-action" aria-label="关闭源码" title="关闭" onClick={onClose}><X size={15} aria-hidden="true"/></button>
    </span></div>
    <textarea aria-label="SVG 源码内容" spellCheck={false} wrap="off" value={draft} readOnly={readOnly} onChange={e=>{setDraft(e.target.value);setError('');}} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();apply();}}}/>
    {conflict&&<p className="svg-notice svg-warning" role="alert">画布已变化，源码与当前版本冲突。请先复制修改，再放弃源码修改以载入最新画布。</p>}
    {error&&<p className="svg-notice svg-warning" role="alert">{error}</p>}
    <div className="svg-tool-panel-actions"><button type="button" className="is-primary" disabled={readOnly||!dirty||conflict} onClick={apply} title="Ctrl / ⌘ Enter · 可撤销">应用源码</button></div>
  </div>;
}
