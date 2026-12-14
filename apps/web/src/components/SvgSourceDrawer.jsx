import {Suspense,useEffect,useId,useMemo,useRef,useState} from 'react';
import {Check,Copy,RotateCcw,WandSparkles,X} from 'lucide-react';
import {applySvgSource,formatSvgSource} from '../lib/svgSource.js';
import {lazyWithRetry} from '../lib/chunkRecovery.js';
import {compileSource} from '../workspace/workspaceVectorDsl.js';
import {sourceSyncNotice} from '../workspace/workspaceVector.js';
import InfoTip from './InfoTip.jsx';

const DslRecompilePanel = lazyWithRetry(() => import('./DslRecompilePanel.jsx'));

/** Formatted SVG source; edits pass the canvas safety parser and join the undo stack. */
export default function SvgSourceDrawer({svg,revision=svg,readOnly=false,onApply,onClose,generatedSource}) {
  const formatted=useMemo(()=>{try{return formatSvgSource(svg);}catch{return svg;}},[svg]);
  // Keep the original revision with a dirty draft even if the canvas changes
  // and is later undone to a byte-identical SVG.
  const [edit,setEdit]=useState(null),[error,setError]=useState(''),[copied,setCopied]=useState(false);
  const [tab,setTab]=useState('svg'),[opened,setOpened]=useState(false);
  const id=useId(), request=useRef(null);
  const {version}=generatedSource||{},hasSource=!!version?.sourceCode?.content,generated=hasSource&&tab==='dsl';
  const draft=edit?.text??formatted,dirty=!!edit,conflict=dirty&&edit.base!==revision;
  const setDraft=text=>setEdit(prev=>text===formatted?null:{text,base:prev?.base??revision});
  useEffect(()=>{if(!copied)return undefined;const timer=setTimeout(()=>setCopied(false),1600);return()=>clearTimeout(timer);},[copied]);
  useEffect(()=>()=>request.current?.abort(),[version?.id]);
  function format(){try{setDraft(formatSvgSource(applySvgSource(draft)));setError('');}catch(e){setError(e.message);}}
  function apply(){
    if(readOnly||conflict||!dirty)return;
    try{const next=applySvgSource(draft);setError('');if(onApply(next,edit.base)!==false)setEdit(null);}catch(e){setError(e.message);}
  }
  async function copy(){try{await navigator.clipboard.writeText(draft);setCopied(true);}catch{setError('浏览器未允许写入剪贴板，请手动选择源码复制。');}}
  function compile(input){
    if(readOnly)throw Error('执行期间暂不可编译。');
    request.current?.abort();
    request.current=new AbortController();
    return compileSource(generatedSource,input,request.current.signal);
  }
  function select(next){setTab(next);if(next==='dsl')setOpened(true);}
  function switchTab(e){
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    const next=e.key==='Home'?'svg':e.key==='End'?'dsl':generated?'svg':'dsl';
    e.preventDefault();e.stopPropagation();select(next);document.getElementById(id+next)?.focus();
  }
  return <div className="svg-tool-panel svg-source-drawer" role="dialog" aria-label="SVG 源码" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head">
      {hasSource?<div role="tablist" aria-label="源码类型" onKeyDown={switchTab}>
        {['svg','dsl'].map(key=><button type="button" key={key} id={id+key} role="tab" aria-selected={key===tab}
          aria-controls={id+'panel'+key} tabIndex={key===tab?0:-1} onClick={()=>select(key)}>{key==='svg'?'SVG 源码':'生成源码'}</button>)}
      </div>:<strong>源码</strong>}
      <span className="svg-tree-header-actions">
        {generated?<InfoTip label="生成源码说明">生成源码不包含后续手工编辑。重编译另存为新候选，原画布稿保留。</InfoTip>:<>
          <button type="button" className="svg-layer-action" aria-label="格式化源码" title="格式化" onClick={format}><WandSparkles size={15} aria-hidden="true"/></button>
          <button type="button" className="svg-layer-action" aria-label={copied?'已复制源码':'复制源码'} title={copied?'已复制':'复制'} onClick={copy}>{copied?<Check size={15} aria-hidden="true"/>:<Copy size={15} aria-hidden="true"/>}</button>
          <button type="button" className="svg-layer-action" aria-label="放弃源码修改" title="放弃修改" disabled={!dirty} onClick={()=>{setDraft(formatted);setError('');}}><RotateCcw size={15} aria-hidden="true"/></button>
        </>}
        <button type="button" className="svg-layer-action" aria-label="关闭源码" title="关闭" onClick={onClose}><X size={15} aria-hidden="true"/></button>
      </span>
    </div>
    <div hidden={generated} role={hasSource?'tabpanel':undefined} aria-labelledby={hasSource?id+'svg':undefined} id={id+'panelsvg'}>
      <textarea aria-label="SVG 源码内容" spellCheck={false} wrap="off" value={draft} readOnly={readOnly} onChange={e=>{setDraft(e.target.value);setError('');}} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();apply();}}}/>
      {conflict&&<p className="svg-notice svg-warning" role="alert">画布已变化，源码与当前版本冲突。请先复制修改，再放弃源码修改以载入最新画布。</p>}
      {error&&<p className="svg-notice svg-warning" role="alert">{error}</p>}
      <div className="svg-tool-panel-actions"><button type="button" className="is-primary" disabled={readOnly||!dirty||conflict} onClick={apply} title="Ctrl / ⌘ Enter · 可撤销">应用源码</button></div>
    </div>
    {hasSource&&<div hidden={!generated} role="tabpanel" aria-labelledby={id+'dsl'} id={id+'paneldsl'}>
      {version.sourceSyncOmitted&&<p role="status" className="svg-notice">{sourceSyncNotice(version.sourceSyncOmitted)}</p>}
      {dirty&&<p className="svg-notice svg-warning" role="alert">SVG 源码有未应用的修改，请先应用或放弃后再另存版本。</p>}
      {opened&&<Suspense fallback={<p role="status">正在载入生成源码…</p>}>
        <DslRecompilePanel sourceCode={version.sourceCode} versionId={version.id} readOnly={readOnly||version.vectorInputSyntax==='mermaid'}
          onCompile={compile} onSaveVersion={dirty?null:generatedSource.onSaveVersion}/>
      </Suspense>}
    </div>}
  </div>;
}
