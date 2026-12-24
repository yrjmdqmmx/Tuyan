import {useMemo,useState} from 'react';
import {Search,X} from 'lucide-react';
import {SCIENTIFIC_ICON_CATEGORIES,scientificIconMarkup,searchScientificIcons} from '../lib/scientificIcons.js';

const previewUrl=item=>`data:image/svg+xml;charset=utf-8,${encodeURIComponent(scientificIconMarkup(item,{size:32,color:'#2f5f73'}))}`;

/** Searchable vector icon library; each icon is inserted as an editable group. */
export default function SvgIconLibrary({disabled=false,embedded=false,onInsert,onClose}) {
  const [query,setQuery]=useState(''),[category,setCategory]=useState('');
  const items=useMemo(()=>searchScientificIcons(query,category),[query,category]);
  return <div className="svg-tool-panel svg-icon-library" role={embedded?'group':'dialog'} aria-label="科研素材库" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head"><strong>{embedded?'科研图标':'素材'}</strong><button type="button" className="svg-layer-action" aria-label="关闭素材库" title="关闭" onClick={onClose}><X size={15} aria-hidden="true"/></button></div>
    <label className="svg-icon-search"><Search size={14} aria-hidden="true"/><input data-autofocus={embedded||undefined} type="search" aria-label="搜索素材" placeholder="细胞、烧杯、神经网络…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="svg-icon-categories" role="group" aria-label="素材分类">
      <button type="button" aria-pressed={!category} onClick={()=>setCategory('')}>全部</button>
      {SCIENTIFIC_ICON_CATEGORIES.map(item=><button type="button" key={item.id} aria-pressed={category===item.id} onClick={()=>setCategory(category===item.id?'':item.id)}>{item.label}</button>)}
    </div>
    <div className="svg-icon-grid" role="group" aria-label="素材">
      {items.map(item=><button type="button" key={item.id} disabled={disabled} aria-label={`插入素材：${item.name}`} title={item.name+' · '+item.nameEn} onClick={()=>onInsert(item)}><img src={previewUrl(item)} alt="" width="32" height="32"/><span>{item.name}</span></button>)}
    </div>
    {!items.length&&<p className="svg-small" role="status">无匹配素材</p>}
  </div>;
}
