import {useMemo,useRef,useState} from 'react';
import {X} from 'lucide-react';
import {latexToSvg} from '../lib/latexToSvg.js';

const SNIPPETS=[['\\frac{a}{b}','分式'],['x^{2}','上标'],['x_{i}','下标'],['\\sqrt{x}','根号'],['\\sum_{i=1}^{n}','求和'],['\\int_{a}^{b}','积分'],['\\alpha','α'],['\\beta','β'],['\\Delta','Δ'],['\\mu','μ'],['\\pm','±'],['\\times','×'],['\\leq','≤'],['\\rightarrow','→'],['\\mathrm{d}','d']];

/** LaTeX → native SVG insert / re-edit panel. The preview is an inert image. */
export default function SvgFormulaDialog({initial='',initialSize=24,editing=false,disabled=false,onSubmit,onClose}) {
  const [source,setSource]=useState(initial),[size,setSize]=useState(String(initialSize));
  const field=useRef(null);
  const preview=useMemo(()=>{
    if(!source.trim())return {};
    try{return {url:`data:image/svg+xml;charset=utf-8,${encodeURIComponent(latexToSvg(source,{size:28}))}`};}catch(error){return {error:error.message};}
  },[source]);
  const fontSize=Number(size),validSize=fontSize>=4&&fontSize<=400;
  function insert(snippet){
    const node=field.current;if(!node)return;
    const start=node.selectionStart??source.length,end=node.selectionEnd??source.length;
    const next=source.slice(0,start)+snippet+source.slice(end);setSource(next);
    requestAnimationFrame(()=>{node.focus();node.setSelectionRange(start+snippet.length,start+snippet.length);});
  }
  const submit=()=>{if(source.trim()&&!preview.error&&validSize)onSubmit(source.trim(),fontSize);};
  return <div className="svg-tool-panel svg-formula-panel" role="dialog" aria-label={editing?'编辑公式':'插入公式'} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head"><strong>{editing?'编辑公式':'公式'}</strong><button type="button" className="svg-layer-action" aria-label="关闭公式面板" title="关闭" onClick={onClose}><X size={15} aria-hidden="true"/></button></div>
    <textarea ref={field} autoFocus aria-label="LaTeX 公式" spellCheck={false} rows={3} value={source} placeholder="E = mc^{2}" onChange={e=>setSource(e.target.value)} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();submit();}}}/>
    <div className="svg-formula-snippets" role="group" aria-label="常用符号">{SNIPPETS.map(([snippet,label])=><button type="button" key={snippet} title={snippet} aria-label={`插入 ${snippet}`} onClick={()=>insert(snippet)}>{label}</button>)}</div>
    <div className="svg-formula-preview" aria-live="polite">{preview.url?<img src={preview.url} alt="公式预览"/>:preview.error?<span role="alert">{preview.error}</span>:<span className="svg-small">预览</span>}</div>
    <div className="svg-tool-panel-actions">
      <label className="svg-inline-number">字号<input type="number" min="4" max="400" value={size} aria-label="公式字号" onChange={e=>setSize(e.target.value)}/></label>
      <button type="button" className="is-primary" disabled={disabled||!source.trim()||!!preview.error||!validSize} onClick={submit} title="Ctrl / ⌘ Enter">{editing?'更新公式':'插入公式'}</button>
    </div>
  </div>;
}
