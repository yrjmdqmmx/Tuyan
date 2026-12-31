import { globalSite } from '../lib/siteEdition.js';
import { sci } from '../i18n/scientificTools.js';
import {useMemo,useState} from 'react';
import {Search,X} from 'lucide-react';
import { isScientificIconUnlocked } from '@paperbanana/api/entitlements';
import { TierBadge, planName, useEntitlements } from '../plus/EntitlementContext.jsx';
import {SCIENTIFIC_ICONS,SCIENTIFIC_ICON_CATEGORIES,scientificIconMarkup,searchScientificIcons} from '../lib/scientificIcons.js';

// Rank the full catalog once. Filtering or searching must never change access.
const ranks = new Map();
for (const {id} of SCIENTIFIC_ICON_CATEGORIES) {
  const icons = SCIENTIFIC_ICONS.filter(icon=>icon.category===id);
  icons.forEach((icon,index)=>ranks.set(icon.id,[index,icons.length]));
}
const previewUrl=item=>`data:image/svg+xml;charset=utf-8,${encodeURIComponent(scientificIconMarkup(item,{size:32,color:'#2f5f73'}))}`;

/** Searchable vector icon library; each icon is inserted as an editable group. */
export default function SvgIconLibrary({tier,onUpgrade,disabled=false,embedded=false,onInsert,onClose}) {
  const access=useEntitlements(tier,onUpgrade);
  const [query,setQuery]=useState(''),[category,setCategory]=useState('');
  const items=useMemo(()=>searchScientificIcons(query,category),[query,category]);
  return <div className="svg-tool-panel svg-icon-library" role={embedded?'group':'dialog'} aria-label={sci("科研素材库")} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head"><strong>{embedded?sci("科研图标"):sci("素材")}</strong><button type="button" className="svg-layer-action" aria-label={sci("关闭素材库")} title={sci("关闭")} onClick={onClose}><X size={15} aria-hidden="true"/></button></div>
    <label className="svg-icon-search"><Search size={14} aria-hidden="true"/><input data-autofocus={embedded||undefined} type="search" aria-label={sci("搜索素材")} placeholder={sci("细胞、烧杯、神经网络…")} value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="svg-icon-categories" role="group" aria-label={sci("素材分类")}>
      <button type="button" aria-pressed={!category} onClick={()=>setCategory('')}>{sci("全部")}</button>
      {SCIENTIFIC_ICON_CATEGORIES.map(item=><button type="button" key={item.id} aria-pressed={category===item.id} onClick={()=>setCategory(category===item.id?'':item.id)}>{sci(item.label)}</button>)}
    </div>
    <div className="svg-icon-grid" role="group" aria-label={sci("素材")}>
      {items.map(item=>{
        const name=globalSite ? item.nameEn : item.name;
        const [index,total]=ranks.get(item.id);
        const required=isScientificIconUnlocked(access.tier,item.id,index,total) ? null :
          isScientificIconUnlocked('plus',item.id,index,total) ? 'plus' : 'pro';
        return <button type="button" key={item.id} disabled={disabled}
          aria-label={sci("插入素材：{0}{1}", name, required?' · '+planName(required):'')} title={globalSite ? name : name+' · '+item.nameEn}
          onClick={()=>required ? access.onUpgrade(required,'scientific_icon') : onInsert(item)}>
          <img src={previewUrl(item)} alt="" width="32" height="32"/><span>{name}</span><TierBadge tier={required}/>
        </button>;
      })}
    </div>
    {!items.length&&<p className="svg-small" role="status">{sci("无匹配素材")}</p>}
  </div>;
}
