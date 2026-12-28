import { isPublicationPaletteUnlocked, isSemanticPaletteUnlocked } from '@paperbanana/api/entitlements';
import { TierBadge, useEntitlements } from '../plus/EntitlementContext.jsx';
import {Suspense, useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowDown, ArrowLeft, ArrowUp, Download, LoaderCircle, Minus, PenTool, Plus, Trash2, X} from 'lucide-react';
import AccessibleDialog from '../components/AccessibleDialog.jsx';
import SvgIconLibrary from '../components/SvgIconLibrary.jsx';
import {API_BASE_DEFAULT} from '../config.js';
import {lazyWithRetry} from '../lib/chunkRecovery.js';
import {SCIENTIFIC_ICONS, scientificIconMarkup} from '../lib/scientificIcons.js';
import {downloadSvg} from '../lib/svgDrafts.js';
import {templates, palettes} from './templates.js';
import {categoricalPalette, renderInfographic} from './render.js';
import {exportPng} from './exportPng.js';
import '../components/svgWorkspace.css';
import './studio.css';

const WorkspaceSvgEditor = lazyWithRetry(()=>import('../workspace/WorkspaceSvgEditor.jsx'));
const CaptionConsistencyDialog = lazyWithRetry(()=>import('../components/CaptionConsistencyDialog.jsx'));
const dataUrl = svg => 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
const iconById = new Map(SCIENTIFIC_ICONS.map(i=>[i.id,i]));

function Slot({index, item, count, metric, onChange, onMove, onRemove, onPick}) {
  const n = index+1;
  const icon = iconById.get(item.icon);
  return <div className="ig-slot" role="group" aria-label={'节点 '+n}>
    <button type="button" className="ig-icon" aria-haspopup="dialog" aria-label={'更换图标 '+n+' '+icon.name} onClick={onPick}>
      <img src={dataUrl(scientificIconMarkup(icon,{size:30,color:'#315c50'}))} alt=""/>
    </button>
    <input aria-label={'节点名称 '+n} placeholder="名称" value={item.label} maxLength={36} onChange={e=>onChange({label:e.target.value})}/>
    <div className="ig-order">
      <button type="button" disabled={!index} aria-label={'上移节点 '+n} onClick={()=>onMove(-1)}><ArrowUp size={15}/></button>
      <button type="button" disabled={n===count} aria-label={'下移节点 '+n} onClick={()=>onMove(1)}><ArrowDown size={15}/></button>
      <button type="button" disabled={count<=2} aria-label={'移除节点 '+n} onClick={onRemove}><Trash2 size={15}/></button>
    </div>
    {metric && <input className="ig-value" aria-label={'指标数值 '+n} placeholder="数值与单位" value={item.value} maxLength={36} onChange={e=>onChange({value:e.target.value})}/>}
    <textarea rows={1} className="ig-desc" aria-label={'节点说明 '+n} placeholder="说明" value={item.desc} maxLength={100} onChange={e=>onChange({desc:e.target.value.replace(/[\r\n]+/g,' ')})}/>
  </div>;
}

function Preview({source}) {
  const [zoom,setZoom]=useState(100);
  const viewport=useRef(null);
  function scale(next) {
    setZoom(next);
    requestAnimationFrame(()=>{
      const node=viewport.current;
      if (node) {node.scrollTop=(node.scrollHeight-node.clientHeight)/2;node.scrollLeft=(node.scrollWidth-node.clientWidth)/2;}
    });
  }
  return <section className="ig-preview" aria-label="画布">
    <div ref={viewport} className="ig-scroll"><div style={{width:zoom+'%',height:zoom+'%'}}>
      <img src={dataUrl(source)} alt="信息图预览" draggable="false"/>
    </div></div>
    <div className="ig-zoom" role="group" aria-label="缩放画布">
      <button type="button" aria-label="缩小" disabled={zoom<=50} onClick={()=>scale(zoom-25)}><Minus size={16}/></button>
      <button type="button" aria-label="适合画布" onClick={()=>scale(100)}>{zoom}%</button>
      <button type="button" aria-label="放大" disabled={zoom>=300} onClick={()=>scale(zoom+25)}><Plus size={16}/></button>
    </div>
  </section>;
}

export default function InfographicStudio({tier,onUpgrade,templateId, drafts, projectId, projectVisualProfile, onClose, onBack, userId, onSaveSvg, returnFocusRef}) {
  const template=templates.find(t=>t.id===templateId);
  const draftKey=projectId ? projectId+':'+templateId : templateId;
  const access=useEntitlements(tier,onUpgrade);
  const {entitlements}=access;
  const canExport=entitlements.exportFormats.includes('pptx');
  const projectPalette=entitlements.projectEntityLock && categoricalPalette(projectVisualProfile?.palettes?.categorical);
  const [draft,setDraft]=useState(()=>drafts.get(draftKey) || {
    spec:projectPalette ? {...template.spec,theme:projectPalette.id} : template.spec,
  });
  const {spec,vector}=draft;
  const activePalette=categoricalPalette(spec.theme);
  const choices=[...new Set([projectPalette,activePalette].filter(Boolean)),...palettes];
  const [picking,setPicking]=useState(null), [editing,setEditing]=useState(false);
  const [error,setError]=useState(''), [exporting,setExporting]=useState(false);
  const [caption,setCaption]=useState(false), [notice,setNotice]=useState('');
  useEffect(()=>{
    if (!notice) return;
    const timer=setTimeout(()=>setNotice(''),8000);
    return ()=>clearTimeout(timer);
  },[notice]);
  const taskId=useRef(null);
  const rendered=useMemo(()=>renderInfographic(spec),[spec]);
  const source=vector || rendered;
  const metric = template.category==='key-metrics';
  function remember(next) { drafts.set(draftKey,next); setDraft(next); }
  function change(patch) {
    if (vector && vector!==rendered && !window.confirm('重新排版会替换未保存的矢量精修。继续修改结构？')) return;
    remember({spec:{...spec,...patch}});
  }
  function update(i,patch) {
    change({items:spec.items.map((item,index)=>index===i?{...item,...patch}:item)});
  }
  function move(i,by) {
    const items=[...spec.items];
    items.splice(i+by,0,...items.splice(i,1));
    change({items});
  }
  async function png() {
    setError('');setNotice('');setExporting('png');
    try { await exportPng(source); } catch(e) { setError(e.message); } finally { setExporting(false); }
  }
  async function pptx() {
    if (!canExport) return access.onUpgrade('pro','export_format');
    setError('');setNotice('');setExporting('pptx');
    try {
      const {exportSvgToPptx,downloadPptxResult,fidelitySummary}=await import('../lib/svgToPptx.js');
      const result=await exportSvgToPptx(source,{filename:'Tuyan-infographic.pptx'});
      downloadPptxResult(result);
      setNotice(fidelitySummary(result.stats));
    } catch(e) { setError(e.message); }
    finally { setExporting(false); }
  }
  async function save(svg,identity) {
    taskId.current ||= crypto.randomUUID();
    await onSaveSvg(svg,{...identity,taskId:taskId.current,origin:'信息图',newTaskTitle:spec.title.trim()||template.name});
    onClose();
  }
  const close = () => editing ? setEditing(false) : onClose();
  return createPortal(<AccessibleDialog open label="信息图工作室" onClose={close} returnFocusRef={returnFocusRef}
    backdropClassName="ig-backdrop" className={'ig-studio'+(editing?' ig-vector':'')}>
    {editing ? <Suspense fallback={<span role="status">正在打开矢量画布…</span>}>
      <WorkspaceSvgEditor standalone initialSvg={source} title="信息图 · 矢量精修" closeLabel="返回信息图" onClose={close}
        onDraftChange={svg=>remember({spec,vector:svg})} onSave={onSaveSvg?save:undefined} dataProtected={false}
        figureTools={{base:API_BASE_DEFAULT,userId,defaults:{paletteId:spec.theme==='classic'||activePalette?undefined:spec.theme}}}/>
    </Suspense> : <>
      <header className="ig-toolbar">
        <button type="button" onClick={onBack}><ArrowLeft size={16}/>信息图模板</button>
        <strong>{template.name}</strong>
        <div className="ig-actions" style={{flexWrap:'wrap'}}>
          <button type="button" onClick={()=>downloadSvg(source,'Tuyan-infographic.svg')}><Download size={15}/>导出 SVG</button>
          <button type="button" onClick={png} disabled={!!exporting}>导出高清 PNG</button>
          <button type="button" onClick={pptx} disabled={!!exporting}>{exporting==='pptx'&&<LoaderCircle size={15} className="tw-spin"/>}导出 PPTX {!canExport && <TierBadge tier="pro"/>}</button>
          <button type="button" aria-haspopup="dialog" onClick={()=>entitlements.bilingualCaptionCheck ? setCaption(true) : access.onUpgrade('pro','bilingual_caption_check')}>图注与核对 {!entitlements.bilingualCaptionCheck && <TierBadge tier="pro"/>}</button>
          <button type="button" className="ig-primary" onClick={()=>setEditing(true)}><PenTool size={15}/>在矢量编辑器中精修</button>
        </div>
        <button type="button" aria-label="关闭信息图工作室" onClick={onClose}><X size={19}/></button>
      </header>
      {error && <p role="alert">{error}</p>}
      {notice && <div role="status" style={{padding:'10px 20px',color:'var(--ig-green)',background:'#eff5f0'}}>{notice}</div>}
      {caption && entitlements.bilingualCaptionCheck && <Suspense fallback={null}><CaptionConsistencyDialog svg={source}
        title={vector?undefined:spec.title} subtitle={vector?undefined:spec.subtitle}
        items={vector?undefined:spec.items} onClose={()=>setCaption(false)}/></Suspense>}
      <div className="ig-body">
        <section className="ig-form" aria-label="信息图内容">
          <label>标题<input value={spec.title} maxLength={72} onChange={e=>change({title:e.target.value})}/></label>
          <label>副标题<textarea rows={2} value={spec.subtitle} maxLength={140} onChange={e=>change({subtitle:e.target.value.replace(/[\r\n]+/g,' ')})}/></label>
          <div className="ig-palettes" role="group" aria-label="期刊配色">
            {choices.map(p=>{
              const required=categoricalPalette(p.id) ? (!isSemanticPaletteUnlocked(access.tier,p.id) && (isSemanticPaletteUnlocked('plus',p.id)?'plus':'pro'))
                : (p.id!=='classic' && !isPublicationPaletteUnlocked(access.tier,p.id) && 'plus');
              return <button key={p.id} type="button" aria-pressed={spec.theme===p.id} onClick={()=>{if (spec.theme!==p.id) required ? access.onUpgrade(required,'palette') : change({theme:p.id});}}>
              <span>{p.colors.slice(0,4).map(color=><i key={color} style={{background:color}}/>)}</span>{p.label} <TierBadge tier={required}/>
            </button>;})}
          </div>
          <div className="ig-list-head"><strong>{metric?'指标':template.category==='process-steps'?'实验步骤':'节点'}</strong>
            <button type="button" disabled={spec.items.length>=8} onClick={()=>change({items:[...spec.items,{icon:metric?'chart-bar':'target',label:'',desc:'',value:''}]})}><Plus size={15}/>添加{metric?'指标':'节点'}</button>
          </div>
          {spec.items.map((item,i)=><Slot key={i} item={item} index={i} count={spec.items.length} metric={metric}
            onChange={patch=>update(i,patch)} onMove={by=>move(i,by)} onPick={()=>setPicking(i)}
            onRemove={()=>change({items:spec.items.filter((_,j)=>i!==j)})}/>)}
        </section>
        <Preview source={source}/>
      </div>
      {picking!==null && <AccessibleDialog open label="更换科研图标" className="ig-picker svg-workspace" backdropClassName="ig-picker-backdrop" onClose={()=>setPicking(null)}>
        <SvgIconLibrary tier={access.tier} onUpgrade={access.onUpgrade} embedded onInsert={icon=>{update(picking,{icon:icon.id});setPicking(null);}} onClose={()=>setPicking(null)}/>
      </AccessibleDialog>}
    </>}
  </AccessibleDialog>,document.body);
}
