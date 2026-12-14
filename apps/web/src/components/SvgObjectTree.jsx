import {useEffect,useMemo,useRef,useState} from 'react';
import {Eye,EyeOff,Lock,LockOpen,GripVertical,Plus,Wand2,BoxSelect,ArrowUp,ArrowDown,ChevronsUp,ChevronsDown,Pencil,Trash2,Image as ImageIcon,Scissors} from 'lucide-react';
import {svgObjectTree} from '../lib/svgObjects.js';
import {LAYER_ROLES,listSvgLayers,roleLabel,topLevelContent,isSemanticLayer} from '../lib/svgSemanticLayers.js';
import InfoTip from './InfoTip.jsx';
import MenuSelect from './MenuSelect.jsx';
import SvgColorField,{SvgPaletteSwatches} from './SvgColorField.jsx';
import {paletteById} from '../lib/journalPalettes.js';

function LayerTools({layer,readOnly,actions}) {
  const [opacity,setOpacity]=useState(Math.round(layer.opacity*100)),[confirming,setConfirming]=useState(false);
  const [size,setSize]=useState(''),[family,setFamily]=useState('');
  const dragging=useRef(false);
  useEffect(()=>{setOpacity(Math.round(layer.opacity*100));},[layer.opacity,layer.id]);
  useEffect(()=>{setConfirming(false);},[layer.id]);
  const locked=readOnly||layer.locked||layer.hidden;
  function commit(){if(!dragging.current)return;dragging.current=false;if(opacity!==Math.round(layer.opacity*100))actions.onOpacity(layer.id,opacity/100);else actions.onPreviewOpacity(layer.id,null);}
  const button=(Icon,label,onClick,disabled=locked)=><button type="button" className="svg-layer-action" aria-label={`${label}：${layer.name}`} title={label} disabled={disabled} onClick={onClick}><Icon size={14} aria-hidden="true"/></button>;
  return <div className="svg-layer-tools" role="group" aria-label={`图层工具：${layer.name}`}>
    <div className="svg-layer-opacity"><input type="range" min="0" max="100" step="1" value={opacity} disabled={locked} aria-label={`图层透明度：${layer.name}`} aria-valuetext={`${opacity}%`}
      onChange={e=>{dragging.current=true;const value=Number(e.target.value);setOpacity(value);actions.onPreviewOpacity(layer.id,value/100);}}
      onPointerUp={commit} onKeyUp={commit} onBlur={commit}/><output>{opacity}%</output></div>
    <div className="svg-layer-buttons">
      {button(BoxSelect,'选中整层',()=>actions.onSelectAll(layer.id),readOnly||layer.hidden)}
      {button(ArrowUp,'上移一层',()=>actions.onMove(layer.id,'forward'))}
      {button(ArrowDown,'下移一层',()=>actions.onMove(layer.id,'backward'))}
      {button(ChevronsUp,'置于顶层',()=>actions.onMove(layer.id,'front'))}
      {button(ChevronsDown,'置于底层',()=>actions.onMove(layer.id,'back'))}
      {button(Pencil,'重命名图层',()=>actions.onStartRename(layer.id),readOnly||layer.locked)}
      {actions.onDecompose&&layer.kind==='raster'&&button(Scissors,'拆分位图层',()=>actions.onDecompose(layer.id),locked||layer.editBlocked)}
      {button(Trash2,'删除图层',()=>layer.count?setConfirming(true):actions.onDelete(layer.id),readOnly||layer.locked)}
    </div>
    {confirming&&<div className="svg-layer-confirm" role="alertdialog" aria-label="确认删除图层"><span>删除“{layer.name}”及其中 {layer.count} 个对象？可撤销。</span><button type="button" className="is-danger" onClick={()=>{setConfirming(false);actions.onDelete(layer.id);}}>删除</button><button type="button" onClick={()=>setConfirming(false)}>取消</button></div>}
    <MenuSelect aria-label={`图层类型：${layer.name}`} value={layer.role} disabled={readOnly||layer.locked} onChange={e=>actions.onRole(layer.id,e.target.value)}>{LAYER_ROLES.map(role=><option key={role.id} value={role.id}>{role.label}</option>)}</MenuSelect>
    {layer.kind!=='raster'&&<details className="svg-layer-style"><summary>整层样式</summary>
      <SvgColorField label="整层填充" value="" disabled={locked} onApply={value=>value&&value!=='none'&&actions.onRecolor(layer.id,{fill:value})}/>
      <SvgColorField label="整层描边" value="" disabled={locked} onApply={value=>value&&value!=='none'&&actions.onRecolor(layer.id,{stroke:value})}/>
      <SvgPaletteSwatches label="整层配色盘" paletteId={actions.paletteId} onPalette={actions.onPaletteChange} disabled={locked} onPick={color=>actions.onRecolor(layer.id,{fill:color,stroke:color})}/>
      <button type="button" disabled={locked} onClick={()=>actions.onPalette(layer.id,paletteById(actions.paletteId).colors)}>按系列应用配色</button>
      <div className="svg-layer-type">
        <input aria-label={`整层字号：${layer.name}`} type="number" min="1" max="500" placeholder="字号" value={size} disabled={locked} onChange={e=>setSize(e.target.value)}/>
        <input aria-label={`整层字体：${layer.name}`} placeholder="字体族" value={family} disabled={locked} onChange={e=>setFamily(e.target.value)}/>
        <button type="button" disabled={locked||(!size&&!family.trim())} onClick={()=>{actions.onTypography(layer.id,{...(size?{fontSize:Number(size)}:{}),...(family.trim()?{fontFamily:family.trim()}:{})});setSize('');setFamily('');}}>统一文字</button>
      </div>
    </details>}
  </div>;
}

export default function SvgObjectTree({root,selected,onSelect,onClose,readOnly,onLock,onHide,onSort,onHover,layers:actions}) {
  const [expanded,setExpanded]=useState(new Set()),[collapsed,setCollapsed]=useState(new Set()),[drop,setDrop]=useState(null),[announcement,setAnnouncement]=useState(''),[renaming,setRenaming]=useState(null);
  const drag=useRef(null),panel=useRef(null);
  const items=useMemo(()=>root?svgObjectTree(root):[],[root]);
  const layerInfo=useMemo(()=>new Map(root&&actions?listSvgLayers(root).map(layer=>[layer.id,layer]):[]),[root,!!actions]);
  const loose=useMemo(()=>root&&actions?topLevelContent(root).filter(n=>!isSemanticLayer(n)&&n.hasAttribute('data-tuyan-id')).length:0,[root,!!actions]);
  useEffect(()=>{
    const ancestors=[],selection=new Set(selected);
    function visit(items,path=[]){for(const item of items){if(selection.has(item.id))ancestors.push(...path);visit(item.children,[...path,item.key]);}}
    visit(items);setExpanded(previous=>new Set([...previous,...ancestors]));setCollapsed(previous=>{const next=new Set(previous);ancestors.forEach(key=>next.delete(key));return next;});
  },[root,selected]);
  useEffect(()=>{drag.current=null;setDrop(null);},[root,readOnly]);
  const toggle=key=>setExpanded(previous=>{const next=new Set(previous);next.has(key)?next.delete(key):next.add(key);return next;});
  const toggleLayer=key=>setCollapsed(previous=>{const next=new Set(previous);next.has(key)?next.delete(key):next.add(key);return next;});
  function move(event){
    const start=drag.current;if(!start)return;
    if(Math.hypot(event.clientX-start.x,event.clientY-start.y)<4&&!start.moved)return;
    start.moved=true;
    const row=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-svg-layer-row]');
    // Layers only reorder among layers; objects may also drop into a vector layer.
    if(!row||!panel.current.contains(row)||!row.dataset.svgLayerRow||(start.layer&&!row.dataset.svgLayerHeader)){start.drop=null;setDrop(null);return;}
    const rect=row.getBoundingClientRect(),into=!start.layer&&row.dataset.svgLayerDrop&&row.dataset.svgLayerDrop!==start.parentLayer;
    const next={target:row.dataset.svgLayerRow,position:into?'into':event.clientY<rect.top+rect.height/2?'before':'after'};
    start.drop=next;setDrop(next);
    const bounds=panel.current.getBoundingClientRect();if(event.clientY<bounds.top+35)panel.current.scrollTop-=12;else if(event.clientY>bounds.bottom-25)panel.current.scrollTop+=12;
  }
  function finish(event){
    const start=drag.current;drag.current=null;setDrop(null);
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    if(!start?.moved||!start.drop||start.id===start.drop.target)return;
    if(start.drop.position==='into'){if(actions?.onMoveObjects([start.id],start.drop.target))setAnnouncement('已移动到图层');}
    else if(onSort(start.id,start.drop.target,start.drop.position))setAnnouncement('已调整对象顺序');
  }
  const grip=(item,label,siblings,index,parentLayer)=><button type="button" className="svg-layer-action svg-layer-grip" disabled={readOnly||item.editBlocked} aria-label={`拖动排序：${label}`} title={layerInfo.has(item.id)?'拖动调整图层顺序 · Alt + ↑ / ↓':'拖动排序或拖到图层 · Alt + ↑ / ↓'} onPointerDown={event=>{if(event.button!==0)return;event.stopPropagation();event.currentTarget.focus({preventScroll:true});drag.current={id:item.id,x:event.clientX,y:event.clientY,layer:layerInfo.has(item.id),parentLayer};event.currentTarget.setPointerCapture(event.pointerId);}} onPointerMove={move} onPointerUp={finish} onPointerCancel={()=>{drag.current=null;setDrop(null);}} onKeyDown={event=>{if(event.key==='Escape'){drag.current=null;setDrop(null);}if(event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();event.stopPropagation();const target=siblings[index+(event.key==='ArrowUp'?-1:1)];if(target?.id&&onSort(item.id,target.id,event.key==='ArrowUp'?'before':'after'))setAnnouncement('已调整对象顺序');}}}><GripVertical size={14}/></button>;
  function layerRow(item,index,siblings){
    const layer={...layerInfo.get(item.id),editBlocked:item.editBlocked},open=!collapsed.has(item.key),active=actions.active===layer.id,LockIcon=layer.locked?Lock:LockOpen,EyeIcon=layer.hidden?EyeOff:Eye;
    return <li key={item.key} className={`svg-layer${active?' is-active':''}`}>
      <div onPointerEnter={()=>onHover?.(item.id)} onPointerLeave={()=>onHover?.(null)} data-svg-layer-row={item.id} data-svg-layer-header="true" data-svg-layer-drop={layer.kind==='raster'?undefined:item.id} className={`svg-tree-row svg-layer-row${layer.hidden?' is-hidden':''}${drop?.target===item.id?` drop-${drop.position}`:''}`}>
        <button type="button" className="svg-tree-toggle" aria-label={`${open?'折叠':'展开'}图层 ${layer.name}`} aria-expanded={open} onClick={()=>toggleLayer(item.key)}>{open?'▾':'▸'}</button>
        {renaming===layer.id?<input className="svg-layer-rename" aria-label="图层名称" autoFocus defaultValue={layer.name} maxLength={64} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.dataset.cancel='true';e.currentTarget.blur();}}} onBlur={e=>{const value=e.currentTarget.value.trim();setRenaming(null);if(e.currentTarget.dataset.cancel!=='true'&&value&&value!==layer.name)actions.onRename(layer.id,value);}}/>
          :<button type="button" className="svg-tree-object svg-layer-name" aria-label={`图层：${layer.name}`} aria-pressed={active} title={`${roleLabel(layer.role)} · ${layer.count} 个对象 · 双击重命名`} onClick={()=>actions.onActivate(active?null:layer.id)} onDoubleClick={()=>{if(!readOnly&&!layer.locked)setRenaming(layer.id);}}>{layer.kind==='raster'&&<ImageIcon size={13} aria-hidden="true"/>}<span>{layer.name}</span><span className="svg-layer-role" aria-hidden="true">{roleLabel(layer.role)}</span></button>}
        <button type="button" className="svg-layer-action" disabled={readOnly||item.locked||item.inheritedHidden} aria-label={`${layer.hidden?'显示':'隐藏'}图层：${layer.name}`} aria-pressed={layer.hidden} title={layer.hidden?'显示图层':'隐藏图层（同时影响导出）'} onClick={()=>onHide(item.id,!layer.hidden)}><EyeIcon size={14}/></button>
        <button type="button" className="svg-layer-action" disabled={readOnly} aria-label={`${layer.locked?'解锁':'锁定'}图层：${layer.name}`} aria-pressed={layer.locked} title={layer.locked?'解锁图层':'锁定图层'} onClick={()=>onLock(item.id,!layer.locked)}><LockIcon size={14}/></button>
        {grip({...item,editBlocked:layer.locked},`图层 ${layer.name}`,siblings,index)}
      </div>
      {active&&<LayerTools layer={layer} readOnly={readOnly} actions={{...actions,onStartRename:setRenaming}}/>}
      {open&&!!item.children.length&&<ul>{rows(item.children,1,layer.id)}</ul>}
    </li>;
  }
  function rows(items,depth=0,parentLayer=null){return items.map((item,index)=>{
    if(depth===0&&layerInfo.has(item.id))return layerRow(item,index,items);
    const label=item.label,LockIcon=item.locked?Lock:LockOpen,EyeIcon=item.hidden?EyeOff:Eye;
    return <li key={item.key}>
      <div onPointerEnter={()=>onHover?.(item.id)} onPointerLeave={()=>onHover?.(null)} data-svg-layer-row={item.id||''} className={`svg-tree-row${item.hidden?' is-hidden':''}${drop?.target===item.id?` drop-${drop.position}`:''}`} style={{paddingLeft:Math.min(depth,4)*10}}>
        {item.children.length?<button type="button" className="svg-tree-toggle" aria-label={`${expanded.has(item.key)?'折叠':'展开'} ${label}`} aria-expanded={expanded.has(item.key)} onClick={()=>toggle(item.key)}>{expanded.has(item.key)?'▾':'▸'}</button>:<span className="svg-tree-spacer"/>}
        <button type="button" className="svg-tree-object" title={`${label}${item.locked?' · 已锁定':''}${item.hidden?' · 已隐藏':''}`} aria-label={`对象：${label}`} aria-pressed={selected.includes(item.id)} onClick={event=>item.id?onSelect(item.id,event.shiftKey):toggle(item.key)}>{label}</button>
        {item.id&&<>
          <button type="button" className="svg-layer-action" disabled={readOnly||item.locked||item.inheritedHidden} aria-label={`${item.ownHidden?'显示':'隐藏'}：${label}`} aria-pressed={item.hidden} title={item.inheritedHidden?'父组已隐藏':item.ownHidden?'显示（恢复原有样式）':'隐藏（同时影响导出）'} onClick={()=>onHide(item.id,!item.ownHidden)}><EyeIcon size={14}/></button>
          <button type="button" className="svg-layer-action" disabled={readOnly||item.inheritedLocked} aria-label={`${item.ownLocked?'解锁':'锁定'}：${label}`} aria-pressed={item.locked} title={item.inheritedLocked?'锁定来自父组':item.ownLocked?'解锁':'锁定，防止修改对象'} onClick={()=>onLock(item.id,!item.ownLocked)}><LockIcon size={14}/></button>
          {grip(item,label,items,index,parentLayer)}
        </>}
      </div>
      {!!item.children.length&&expanded.has(item.key)&&<ul>{rows(item.children,depth+1,parentLayer)}</ul>}
    </li>;
  });}
  return <aside ref={panel} className="svg-object-tree" aria-label="图层与对象列表">
    <header><strong>图层 / 对象</strong><InfoTip label="图层与对象说明">上方为前景。按住 Shift 多选，拖动手柄排序或移入图层。隐藏影响导出，锁定只在编辑器内生效。</InfoTip><span className="svg-tree-header-actions">
      {actions&&loose>0&&<button type="button" className="svg-layer-action" disabled={readOnly} aria-label="整理为语义图层" title="按语义把顶层对象整理为图层" onClick={actions.onOrganize}><Wand2 size={15} aria-hidden="true"/></button>}
      {actions&&<button type="button" className="svg-layer-action" disabled={readOnly} aria-label="新建图层" title="新建图层" onClick={actions.onCreate}><Plus size={15} aria-hidden="true"/></button>}
      <button type="button" onClick={onClose} aria-label="关闭对象列表">×</button>
    </span></header>
    <ul>{rows(items)}</ul>{!items.length&&<p className="svg-small">暂无对象</p>}<span className="svg-layer-announcement" role="status">{announcement}</span>
  </aside>;
}
