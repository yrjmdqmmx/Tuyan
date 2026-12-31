import {useEffect,useRef,useState} from 'react';
import {ui} from '../lib/siteText.js';
import {globalSite} from '../lib/siteEdition.js';
import {Ban} from 'lucide-react';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import {JOURNAL_PALETTES,paletteById,toHexColor} from '../lib/journalPalettes.js';

/** Swatch picker + HEX text + "none" toggle. The HEX field keeps the plain label for screen readers and tests. */
export default function SvgColorField({label,entityBindings,value,onApply,disabled=false}) {
  const pickerLabel = globalSite ? 'Pick color for ' + label : `${label}取色`;
  const noneLabel = globalSite ? 'No ' + label.toLowerCase() : `无${label}`;
  const display = toHexColor(value)?.toUpperCase() || String(value ?? '');
  const [draft,setDraft]=useState(display);
  const cancelled=useRef(false),picker=useRef(null),apply=useRef(onApply);apply.current=onApply;
  const hex=toHexColor(value)||'#000000',none=!value||value==='none'||value==='transparent';
  useEffect(()=>setDraft(display),[display,value]);
  // `change` fires when the native picker closes; per-frame `input` events
  // would otherwise add one undo step for every colour the pointer crosses.
  useEffect(()=>{
    const node=picker.current;if(!node)return undefined;
    const commit=()=>apply.current(node.value);
    node.addEventListener('change',commit);return()=>node.removeEventListener('change',commit);
  },[hex]);
  return <ControlField label={label} className="svg-color-control">
    {!!entityBindings?.length && <div className="svg-entity-swatches" role="group" aria-label={label}>
      {entityBindings.map(({id,label:name,color}) => <button type="button" key={id || name} disabled={disabled}
        title={name+' · '+color} aria-label={label+' · '+name+' '+color} onClick={()=>onApply(color)}>
        <i style={{backgroundColor:color}}/>{name}
      </button>)}
    </div>}
    <div className="svg-color-field">
    <input aria-label={label} value={draft} disabled={disabled} spellCheck={false} onChange={e=>{cancelled.current=false;setDraft(e.target.value);}} onBlur={()=>{if(!cancelled.current&&draft!==display)onApply(draft.trim()||'none');cancelled.current=false;setDraft(display);}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){cancelled.current=true;setDraft(display);e.currentTarget.blur();}}}/>
    <input key={hex} ref={picker} type="color" className={`svg-color-swatch${none?' is-none':''}`} aria-label={pickerLabel} title={pickerLabel} defaultValue={hex} disabled={disabled}/>
    <button type="button" className="svg-color-none" aria-label={noneLabel} aria-pressed={none} title={noneLabel} disabled={disabled} onClick={()=>onApply('none')}><Ban size={14} aria-hidden="true"/></button>
  </div></ControlField>;
}

export function SvgPaletteSwatches({paletteId,onPalette,onPick,disabled=false,label=ui('期刊配色')}) {
  const palette=paletteById(paletteId);
  return <div className="svg-palette">
    <MenuSelect aria-label={ui(label)} value={palette.id} onChange={e=>onPalette(e.target.value)}>{JOURNAL_PALETTES.map(item=><option key={item.id} value={item.id}>{ui(item.name)}</option>)}</MenuSelect>
    <div className="svg-swatches" role="group" aria-label={ui(palette.name) + (globalSite ? ' palette' : ui('色板'))}>{palette.colors.map(color=><button type="button" key={color} className="svg-swatch" style={{'--swatch':color}} aria-label={`应用颜色 ${color}`} title={color} disabled={disabled} onClick={()=>onPick(color)}/>)}</div>
  </div>;
}
