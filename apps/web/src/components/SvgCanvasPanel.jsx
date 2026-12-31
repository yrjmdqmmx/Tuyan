import {useEffect,useState} from 'react';
import {Columns2,Crop,Grid2x2,Rows2,Tag,X} from 'lucide-react';
import InfoTip from './InfoTip.jsx';
import MenuSelect from './MenuSelect.jsx';
import ControlField from './ControlField.jsx';
import {usePublicationSpecs} from './PublicationWidthField.jsx';
import {validWidth, WIDTH_ERROR} from '../lib/publicationWidths.js';
import {canvasPresets,PANEL_LABEL_STYLES,PANEL_LAYOUTS} from '../lib/svgCanvasSize.js';

const LAYOUT_ICONS={'1x2':Columns2,'2x1':Rows2,'2x2':Grid2x2};
const AXES=[['X','画布 X'],['Y','画布 Y'],['宽','画布宽度'],['高','画布高度']];

/** viewBox, journal width presets, fit-to-content crop and multi-panel tools. */
export default function SvgCanvasPanel({box,physical,journalSelection,preferredWidth,readOnly=false,selectedCount=0,onViewBox,onPreset,onClearPhysical,onFit,onPanelLabels,onArrange,onComposePanels,onClose}) {
  const [draft,setDraft]=useState(box.map(String)),[padding,setPadding]=useState('8'),[labelStyle,setLabelStyle]=useState('lower');
  const { specs } = usePublicationSpecs(journalSelection, 'svg');
  const width = physical?.widthMm ?? preferredWidth ?? journalSelection?.widthMm ?? 85;
  const [mm, setMm] = useState(String(width));
  useEffect(() => { setMm(String(width)); }, [width]);
  const boxKey=box.join(' ');
  useEffect(()=>{setDraft(boxKey.split(' '));},[boxKey]);
  const values=draft.map(Number),valid=values.every(Number.isFinite)&&values[2]>0&&values[3]>0,changed=valid&&values.some((v,i)=>v!==box[i]);
  const commit=()=>{if(changed)onViewBox(values);else setDraft(box.map(String));};
  return <div className="svg-tool-panel svg-canvas-panel" role="dialog" aria-label="画布与拼版" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
    <div className="svg-tool-panel-head"><strong>画布</strong><InfoTip label="画布尺寸说明">导出 SVG 时按版面宽度写入宽高。修改画布范围只调整可见区域，不缩放对象。</InfoTip><span className="svg-small">{physical?`${physical.widthMm} × ${physical.heightMm} mm`:'未设版面宽度'}</span><button type="button" className="svg-layer-action" aria-label="关闭画布面板" title="关闭" onClick={onClose}><X size={15} aria-hidden="true"/></button></div>
    <div className="svg-canvas-fields">{AXES.map(([short,label],i)=><ControlField key={label} label={short}><input type="number" aria-label={label} value={draft[i]} disabled={readOnly} step="any" onChange={e=>setDraft(d=>d.map((v,j)=>j===i?e.target.value:v))} onBlur={commit} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){setDraft(box.map(String));}}}/></ControlField>)}</div>
    <div className="svg-canvas-presets" role="group" aria-label="画布预设">
      {canvasPresets(specs?.effective).map(preset=><button type="button" key={preset.id} disabled={readOnly} aria-pressed={!!preset.widthMm&&physical?.widthMm===preset.widthMm} title={preset.widthMm?'设置版面宽度，比例不变':'扩展画布到该比例，内容不缩放'} onClick={()=>onPreset(preset)}>{preset.label}</button>)}
      {physical&&<button type="button" disabled={readOnly} onClick={onClearPhysical}>移除版面宽度</button>}
    </div>
    <div className="svg-tool-panel-actions">
      <ControlField className="svg-inline-number" label="版面宽度（mm）"><input type="number" min="10" max="1000" step="any" value={mm} disabled={readOnly}
        aria-label="版面宽度（mm）" aria-invalid={!validWidth(mm)} onChange={e=>setMm(e.target.value)}/></ControlField>
      <button type="button" disabled={readOnly || !validWidth(mm) || physical?.widthMm===Number(mm)} onClick={()=>onPreset({widthMm:Number(mm)})}>应用宽度</button>
    </div>
    {!validWidth(mm)&&<p role="alert">{WIDTH_ERROR}</p>}
    <div className="svg-tool-panel-actions">
      <ControlField className="svg-inline-number" label="留白"><input type="number" min="0" max="10000" value={padding} aria-label="裁切留白" onChange={e=>setPadding(e.target.value)}/></ControlField>
      <button type="button" disabled={readOnly||!(Number(padding)>=0)} onClick={()=>onFit(Number(padding))} title="按可见内容外接框重设 viewBox"><Crop size={15} aria-hidden="true"/>裁切到内容</button>
    </div>
    <div className="svg-tool-panel-head svg-panel-subhead"><strong>排列当前对象</strong>{onComposePanels&&<button type="button" onClick={()=>{onClose();onComposePanels();}}>多图拼版</button>}<InfoTip label="拼版说明">选中多个对象后，按阅读顺序排入网格。标号也按此顺序添加。</InfoTip></div>
    <div className="svg-tool-panel-actions">
      <MenuSelect aria-label="面板标号样式" value={labelStyle} onChange={e=>setLabelStyle(e.target.value)}>{PANEL_LABEL_STYLES.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</MenuSelect>
      <button type="button" disabled={readOnly} onClick={()=>onPanelLabels(labelStyle)} title={selectedCount?'按阅读顺序为所选对象逐个编号':'在画布左上角添加下一个标号'}><Tag size={15} aria-hidden="true"/>添加面板标号</button>
    </div>
    <div className="svg-canvas-layouts" role="group" aria-label="网格布局">{PANEL_LAYOUTS.map(layout=>{const Icon=LAYOUT_ICONS[layout.id];return <button type="button" key={layout.id} disabled={readOnly||selectedCount<2} aria-label={`网格布局 ${layout.label}`} title={selectedCount<2?'先选中 2 个以上面板对象':`按阅读顺序排入 ${layout.label}`} onClick={()=>onArrange(layout.id)}><Icon size={15} aria-hidden="true"/>{layout.label}</button>;})}</div>
  </div>;
}
