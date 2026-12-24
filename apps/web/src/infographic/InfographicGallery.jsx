import {useMemo, useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {categories, templates} from './templates.js';
import {renderInfographic} from './render.js';
import './gallery.css';

function Card({template, onOpen}) {
  const src = useMemo(()=> 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderInfographic(template.spec)), [template]);
  return <button type="button" className="tw-home-template" onClick={()=>onOpen(template.id)}
    aria-label={'编辑'+template.name}>
    <img src={src} alt="" draggable="false"/>
    <span className="tw-home-template-label"><strong>{template.name}</strong><small>{categories[template.category]}</small><ArrowUpRight size={15} aria-hidden="true"/></span>
  </button>;
}

export default function InfographicGallery({onOpen, compact=false}) {
  const [category,setCategory] = useState('');
  const list = compact ? templates.filter((_,i)=>i%2===0).slice(0,3) : templates.filter(t=>!category||t.category===category);
  return <section aria-label="信息图模板" className={compact?'ig-showcase':'ig-gallery'}>
    {!compact && <div className="tw-template-nav"><div role="group" aria-label="信息图分类">
      {Object.entries({'':'全部',...categories}).map(([id,label])=>
        <button type="button" key={id} aria-pressed={category===id} onClick={()=>setCategory(id)}>{label}</button>)}
    </div></div>}
    <div className="tw-template-grid">{list.map(t=><Card key={t.id} template={t} onOpen={onOpen}/>)}</div>
  </section>;
}
