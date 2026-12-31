import { globalSite } from '../lib/siteEdition.js';
import { sci, reportText } from '../i18n/scientificTools.js';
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
import {discardStudioDraft, prepareStudioReturn, readStudioDraft, saveStudioDraft} from './studioDrafts.js';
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
  const icon = iconById.get(item.icon) || iconById.get('target');
  return <div className="ig-slot" role="group" aria-label={sci("节点 ")+n}>
    <button type="button" className="ig-icon" aria-haspopup="dialog" aria-label={sci("更换图标 ")+n+' '+(globalSite ? icon.nameEn : icon.name)} onClick={onPick}>
      <img src={dataUrl(scientificIconMarkup(icon,{size:30,color:'#315c50'}))} alt=""/>
    </button>
    <input aria-label={sci("节点名称 ")+n} placeholder={sci("名称")} value={item.label} maxLength={36} onChange={e=>onChange({label:e.target.value})}/>
    <div className="ig-order">
      <button type="button" disabled={!index} aria-label={sci("上移节点 ")+n} onClick={()=>onMove(-1)}><ArrowUp size={15}/></button>
      <button type="button" disabled={n===count} aria-label={sci("下移节点 ")+n} onClick={()=>onMove(1)}><ArrowDown size={15}/></button>
      <button type="button" disabled={count<=2} aria-label={sci("移除节点 ")+n} onClick={onRemove}><Trash2 size={15}/></button>
    </div>
    {metric && <input className="ig-value" aria-label={sci("指标数值 ")+n} placeholder={sci("数值与单位")} value={item.value} maxLength={36} onChange={e=>onChange({value:e.target.value})}/>}
    <textarea rows={1} className="ig-desc" aria-label={sci("节点说明 ")+n} placeholder={sci("说明")} value={item.desc} maxLength={100} onChange={e=>onChange({desc:e.target.value.replace(/[\r\n]+/g,' ')})}/>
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
  return <section className="ig-preview" aria-label={sci("画布")}>
    <div ref={viewport} className="ig-scroll"><div style={{width:zoom+'%',height:zoom+'%'}}>
      <img src={dataUrl(source)} alt={sci("信息图预览")} draggable="false"/>
    </div></div>
    <div className="ig-zoom" role="group" aria-label={sci("缩放画布")}>
      <button type="button" aria-label={sci("缩小")} disabled={zoom<=50} onClick={()=>scale(zoom-25)}><Minus size={16}/></button>
      <button type="button" aria-label={sci("适合画布")} onClick={()=>scale(100)}>{zoom}%</button>
      <button type="button" aria-label={sci("放大")} disabled={zoom>=300} onClick={()=>scale(zoom+25)}><Plus size={16}/></button>
    </div>
  </section>;
}

export default function InfographicStudio(props) {
  const template = templates.find(t => t.id === props.templateId);
  if (!template) return null;
  return <StudioEditor {...props} template={template}/>;
}

function StudioEditor({template,tier,onUpgrade,templateId, ownerTaskId, projectId, projectVisualProfile, onClose, onBack, userId, onSaveSvg, returnFocusRef}) {
  const scope={accountId:userId, taskId:ownerTaskId, projectId:projectId||null, templateId};
  const [blocked,setBlocked]=useState(null);
  const access=useEntitlements(tier,onUpgrade);
  const {entitlements}=access;
  const canExport=entitlements.exportFormats.includes('pptx');
  const projectPalette=entitlements.projectEntityLock && categoricalPalette(projectVisualProfile?.palettes?.categorical);
  const [draft,setDraft]=useState(()=>ownerTaskId && readStudioDraft(scope) || {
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
  function remember(next) {
    if (ownerTaskId) saveStudioDraft(scope,next);
    setDraft(next);
  }
  function upgrade(...args) {
    if (!prepareStudioReturn(scope,draft)) return setBlocked(args);
    access.onUpgrade(...args);
  }
  function change(patch) {
    if (vector && vector!==rendered && !window.confirm(sci("重新排版会替换未保存的矢量精修。继续修改结构？"))) return;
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
    if (!canExport) return upgrade('pro','export_format');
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
    await onSaveSvg(svg,{...identity,taskId:taskId.current,origin:sci("信息图"),newTaskTitle:spec.title.trim()||template.name});
    onClose();
  }
  const direct = useRef(null);
  async function saveTask() {
    setExporting('task'); setError('');
    direct.current ||= {runId:crypto.randomUUID(),versionId:crypto.randomUUID(),projectId};
    try { await save(source,direct.current); }
    catch(e) { setError(e.message); }
    finally { setExporting(false); }
  }
  const close = () => editing ? setEditing(false) : onClose();
  return createPortal(<AccessibleDialog open label={sci("信息图工作室")} onClose={close} returnFocusRef={returnFocusRef}
    backdropClassName="ig-backdrop" className={'ig-studio'+(editing?' ig-vector':'')}>
    {blocked && <AccessibleDialog open label={sci("未能保存草稿")} className="ig-recovery" backdropClassName="ig-picker-backdrop" onClose={()=>setBlocked(null)}>
      <p>{sci("浏览器无法保存草稿。放弃后将丢失未保存的修改。")}</p>
      <button type="button" onClick={()=>setBlocked(null)}>{sci("留在此页")}</button>
      <button type="button" onClick={()=>downloadSvg(source,'Tuyan-infographic.svg')}>{sci("下载 SVG")}</button>
      <button type="button" onClick={()=>{discardStudioDraft(scope);onClose();access.onUpgrade(...blocked);}}>{sci("放弃草稿并继续")}</button>
    </AccessibleDialog>}
    {editing ? <Suspense fallback={<span role="status">{sci("正在打开矢量画布…")}</span>}>
      <WorkspaceSvgEditor standalone initialSvg={source} title={sci("信息图 · 矢量精修")} closeLabel={sci("返回信息图")} onClose={close}
        onDraftChange={svg=>remember({spec,vector:svg})} onSave={onSaveSvg?save:undefined} dataProtected={false}
        figureTools={{base:API_BASE_DEFAULT,userId,defaults:{paletteId:spec.theme==='classic'||activePalette?undefined:spec.theme}}}/>
    </Suspense> : <>
      <header className="ig-toolbar">
        <button type="button" onClick={onBack}><ArrowLeft size={16}/>{sci("信息图模板")}</button>
        <strong>{template.name}</strong>
        <div className="ig-actions" style={{flexWrap:'wrap'}}>
          <button type="button" onClick={()=>downloadSvg(source,'Tuyan-infographic.svg')}><Download size={15}/>{sci("导出 SVG")}</button>
          <button type="button" onClick={png} disabled={!!exporting}>{sci("导出高清 PNG")}</button>
          <button type="button" onClick={pptx} disabled={!!exporting}>{exporting==='pptx'&&<LoaderCircle size={15} className="tw-spin"/>}{sci("导出 PPTX ")}{!canExport && <TierBadge tier="pro"/>}</button>
          <button type="button" aria-haspopup="dialog" onClick={()=>entitlements.bilingualCaptionCheck ? setCaption(true) : upgrade('pro','bilingual_caption_check')}>{sci("图注与核对 ")}{!entitlements.bilingualCaptionCheck && <TierBadge tier="pro"/>}</button>
          {onSaveSvg && <button type="button" disabled={!!exporting} onClick={saveTask}>{sci("存为矢量任务")}</button>}
          <button type="button" className="ig-primary" onClick={()=>setEditing(true)}><PenTool size={15}/>{sci("在矢量编辑器中精修")}</button>
        </div>
        <button type="button" aria-label={sci("关闭信息图工作室")} onClick={onClose}><X size={19}/></button>
      </header>
      {error && <p role="alert">{reportText(error,'Could not complete the export. Your draft is still available.')}</p>}
      {notice && <div role="status" style={{padding:'10px 20px',color:'var(--ig-green)',background:'#eff5f0'}}>{notice}</div>}
      {caption && entitlements.bilingualCaptionCheck && <Suspense fallback={null}><CaptionConsistencyDialog svg={source}
        title={vector?undefined:spec.title} subtitle={vector?undefined:spec.subtitle}
        items={vector?undefined:spec.items} onClose={()=>setCaption(false)}/></Suspense>}
      <div className="ig-body">
        <section className="ig-form" aria-label={sci("信息图内容")}>
          <label>{sci("标题")}<input value={spec.title} maxLength={72} onChange={e=>change({title:e.target.value})}/></label>
          <label>{sci("副标题")}<textarea rows={2} value={spec.subtitle} maxLength={140} onChange={e=>change({subtitle:e.target.value.replace(/[\r\n]+/g,' ')})}/></label>
          <div className="ig-palettes" role="group" aria-label={sci("期刊配色")}>
            {choices.map(p=>{
              const required=categoricalPalette(p.id) ? (!isSemanticPaletteUnlocked(access.tier,p.id) && (isSemanticPaletteUnlocked('plus',p.id)?'plus':'pro'))
                : (p.id!=='classic' && !isPublicationPaletteUnlocked(access.tier,p.id) && 'plus');
              return <button key={p.id} type="button" aria-pressed={spec.theme===p.id} onClick={()=>{if (spec.theme!==p.id) required ? upgrade(required,'palette') : change({theme:p.id});}}>
              <span>{p.colors.slice(0,4).map(color=><i key={color} style={{background:color}}/>)}</span>{p.label} <TierBadge tier={required}/>
            </button>;})}
          </div>
          <div className="ig-list-head"><strong>{metric?sci("指标"):template.category==='process-steps'?sci("实验步骤"):sci("节点")}</strong>
            <button type="button" disabled={spec.items.length>=8} onClick={()=>change({items:[...spec.items,{icon:metric?'chart-bar':'target',label:'',desc:'',value:''}]})}><Plus size={15}/>{sci("添加")}{metric?sci("指标"):sci("节点")}</button>
          </div>
          {spec.items.map((item,i)=><Slot key={i} item={item} index={i} count={spec.items.length} metric={metric}
            onChange={patch=>update(i,patch)} onMove={by=>move(i,by)} onPick={()=>setPicking(i)}
            onRemove={()=>change({items:spec.items.filter((_,j)=>i!==j)})}/>)}
        </section>
        <Preview source={source}/>
      </div>
      {picking!==null && <AccessibleDialog open label={sci("更换科研图标")} className="ig-picker svg-workspace" backdropClassName="ig-picker-backdrop" onClose={()=>setPicking(null)}>
        <SvgIconLibrary tier={access.tier} onUpgrade={upgrade} embedded onInsert={icon=>{update(picking,{icon:icon.id});setPicking(null);}} onClose={()=>setPicking(null)}/>
      </AccessibleDialog>}
    </>}
  </AccessibleDialog>,document.body);
}
