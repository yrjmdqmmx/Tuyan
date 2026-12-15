import {useLayoutEffect,useRef} from 'react';
import {Subscript,Superscript} from 'lucide-react';
import {insertScript} from '../lib/svgInlineText.js';

export default function SvgInlineEditor({value,onChange,onCommit,onCancel,style}){
  const input=useRef(null),selection=useRef(null);
  useLayoutEffect(()=>{
    if(!selection.current)return;
    const {start,end}=selection.current;
    input.current.focus();input.current.setSelectionRange(start,end);selection.current=null;
  },[value]);
  function script(kind){
    const {selectionStart,selectionEnd}=input.current;
    selection.current=insertScript(value,selectionStart,selectionEnd,kind);
    onChange(selection.current.value);
  }
  return <div className="svg-inline-text" style={style} onBlur={e=>{
    if(!e.relatedTarget?.nodeType||!e.currentTarget.contains(e.relatedTarget))onCommit();
  }} onKeyDown={e=>{
    if(e.nativeEvent.isComposing)return;
    if(e.key==='Escape'){e.stopPropagation();onCancel();return;}
    if(e.metaKey||e.ctrlKey){
      if(e.key==='Enter'){e.preventDefault();onCommit();}
      if(e.key===','||e.key==='.'){e.preventDefault();script(e.key===','?'sub':'super');}
    }
  }}>
    <textarea ref={input} autoFocus aria-label="直接修改文字" value={value} onChange={e=>onChange(e.target.value)}/>
    <div className="svg-tool-row">
      <button type="button" aria-label="下标" title="下标 · Ctrl/⌘ + ," onClick={()=>script('sub')}><Subscript size={16}/></button>
      <button type="button" aria-label="上标" title="上标 · Ctrl/⌘ + ." onClick={()=>script('super')}><Superscript size={16}/></button>
      <button type="button" onClick={onCommit}>确定文字</button>
      <button type="button" onClick={onCancel}>取消</button>
    </div>
  </div>;
}
