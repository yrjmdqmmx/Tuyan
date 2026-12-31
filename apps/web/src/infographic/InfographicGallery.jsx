import { sci } from '../i18n/scientificTools.js';
import { isInfographicTemplateUnlocked, requiredTierForInfographicTemplate } from '@paperbanana/api/entitlements';
import { TierBadge, planName, useEntitlements } from '../plus/EntitlementContext.jsx';
import {useMemo, useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {categories, templates} from './templates.js';
import {renderInfographic} from './render.js';
import './gallery.css';

function Card({template, onOpen, access}) {
  const required = isInfographicTemplateUnlocked(access.tier,template.id) ? null : requiredTierForInfographicTemplate(template.id);
  const src = useMemo(()=> 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderInfographic(template.spec)), [template]);
  return <button type="button" className="tw-home-template" onClick={()=>required ? access.onUpgrade(required,'infographic_template') : onOpen(template.id)}
    aria-label={sci("编辑{0}",template.name)+(required?' · '+planName(required):'')}>
    <img src={src} alt="" draggable="false"/>
    <span className="tw-home-template-label"><strong>{template.name}</strong>{required ? <TierBadge tier={required}/> : <small>{categories[template.category]}</small>}<ArrowUpRight size={15} aria-hidden="true"/></span>
  </button>;
}

export default function InfographicGallery({tier,onUpgrade,onOpen,compact=false}) {
  const access=useEntitlements(tier,onUpgrade);
  const [category,setCategory] = useState('');
  const list = compact ? templates.filter((_,i)=>i%2===0).slice(0,3) : templates.filter(t=>!category||t.category===category);
  return <section aria-label={sci("信息图模板")} className={compact?'ig-showcase':'ig-gallery'}>
    {!compact && <div className="tw-template-nav"><div role="group" aria-label={sci("信息图分类")}>
      {Object.entries({'':sci("全部"),...categories}).map(([id,label])=>
        <button type="button" key={id} aria-pressed={category===id} onClick={()=>setCategory(id)}>{label}</button>)}
    </div></div>}
    <div className="tw-template-grid">{list.map(t=><Card access={access} key={t.id} template={t} onOpen={onOpen}/>)}</div>
  </section>;
}
