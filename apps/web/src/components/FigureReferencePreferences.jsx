import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import {useId} from 'react'
import {SlidersHorizontal} from 'lucide-react'
import InfoTip from './InfoTip.jsx'
import './generationSettingsDrawer.css'

export default function FigureReferencePreferences({mode='none',draft={},onChange}) {
 const titleId=useId()
 if(mode!=='auto')return null
 const value=draft.analysis?.referencePreferences||{}
 const update=(key,next)=>onChange({...draft,analysis:{...draft.analysis,referencePreferences:{...value,[key]:next}}})
 const title=globalSite?'Reference preferences':'参考图偏好'
 return <section className="figure-reference-preferences" aria-labelledby={titleId}>
  <header className="reference-preferences-head">
   <span className="reference-preferences-icon" aria-hidden="true"><SlidersHorizontal size={18}/></span>
   <h3 id={titleId}>{title}</h3>
   <InfoTip className="reference-preferences-help" label={globalSite?'About reference preferences':'参考图偏好说明'} title={title}>
    <span className="info-tip-line">{globalSite?'References match the figure type first, then the research field, layout and density.':'优先匹配当前图型，再按研究领域、排布和内容密度选择论文案例。'}</span>
    <span className="info-tip-line">{globalSite?'Leave these fields blank for any match. Describe the final layout in your figure instructions.':'留空或选择“不限”即可。偏好用于选参考案例，最终图的排版要求请写在研究内容中。'}</span>
   </InfoTip>
   <span className="reference-preferences-mode">{ui('自动检索')}</span>
  </header>
  <div className="reference-preferences-fields">
   <ControlField className="field reference-preferences-topic" label={<span>{globalSite?'Topic or field':'研究主题或学科关键词'} <small>{ui('可选')}</small></span>}>
    <input value={value.discipline||''} onChange={e=>update('discipline',e.target.value)} placeholder={globalSite?'e.g. immunology, materials, ecology':'例如：免疫、材料、ecology'}/>
   </ControlField>
   <ControlField className="field" label={<span>{globalSite?'Layout':'排布偏好'}</span>}>
    <MenuSelect value={value.layout||''} onChange={e=>update('layout',e.target.value)}>
     <option value="">{ui('不限')}</option><option value="grid">{globalSite?'Panel grid':'面板网格'}</option>
     <option value="horizontal">{globalSite?'Horizontal':'横向展开'}</option><option value="vertical">{globalSite?'Vertical':'纵向展开'}</option>
     <option value="radial">{globalSite?'Radial':'环形展开'}</option>
    </MenuSelect>
   </ControlField>
   <ControlField className="field" label={<span>{globalSite?'Density':'内容密度'}</span>}>
    <MenuSelect value={value.density||''} onChange={e=>update('density',e.target.value)}>
     <option value="">{ui('不限')}</option><option value="low">{globalSite?'Low':'疏朗'}</option>
     <option value="medium">{globalSite?'Medium':'适中'}</option><option value="high">{globalSite?'High':'密集'}</option>
    </MenuSelect>
   </ControlField>
  </div>
 </section>
}
