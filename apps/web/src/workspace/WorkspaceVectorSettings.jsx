import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import InfoTip from '../components/InfoTip.jsx';
import { getFigureType } from '../../../../packages/figure-taxonomy/src/index.js';
import { isTabularMaterial, TIKZ_UNAVAILABLE } from '../../../../packages/api/src/smart-vector.js';
import { PUBLICATION_PALETTES, VECTOR_ENGINES, ADVANCED_VECTOR_ENGINES } from './workspaceVector.js';
import { normalizePublicationPaletteId } from './publicationPalettes.js';

const WIDTHS = [['', '默认'], ['85', '单栏 85 mm'], ['120', '1.5 栏 120 mm'], ['175', '双栏 175 mm']];
const TOGGLES = [['showGrid', '网格'], ['showValues', '数值标签'], ['transparent', '透明背景']];

/** Smart vector engine (Phase 2) and optional journal styling for code plots (Phase 1B). */
export default function WorkspaceVectorSettings({ settings, attachments = [], onChange }) {
  const engine = settings.vectorEngine==='mermaid'?'elk':settings.vectorEngine || 'auto', style = settings.figureStyle || {};
  const advanced = ADVANCED_VECTOR_ENGINES.find(([id])=>id===engine);
  const choose = id=>onChange({ ...settings, vectorEngine: id === 'auto' ? undefined : id });
  const data = getFigureType(settings.figureTypeId)?.kind === 'data', materials = attachments.filter(a => a.purpose !== 'source');
  // Style options reach the plot renderer only on the smart route; a data
  // figure without material keeps the classic path, which ignores them.
  const plot = !(data && !materials.length) && (engine === 'plot' || engine==='auto'&&(data || materials.some(isTabularMaterial)));
  const setStyle = (key, value) => {
    const next = { ...style };
    if (value === '' || value === undefined) delete next[key]; else next[key] = value;
    onChange({ ...settings, figureStyle: Object.keys(next).length ? next : undefined });
  };
  return <section className="tw-settings-section tw-vector-settings"><div className="tw-vector-head"><h3>矢量引擎</h3><InfoTip label="矢量引擎说明">自动识别表格和源码。结构拓扑由 ELK 排版，兼容基础 Mermaid 语法。Recraft 需要对应的矢量绘图型号。</InfoTip></div>
    <ControlField className="tw-setting-row" label={<>引擎</>}>
      <MenuSelect value={engine==='tikz'?'':engine} onChange={e => choose(e.target.value)}>
        {engine==='tikz'&&<option value="" disabled>请重新选择</option>}
        {advanced&&<option value={engine} disabled>{advanced[1]}</option>}
        {VECTOR_ENGINES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </MenuSelect>
    </ControlField>
    {engine==='tikz'&&<p className="tw-figure-error" role="alert">{TIKZ_UNAVAILABLE}</p>}
    <details className="tw-figure-style" open={!!advanced||undefined}>
      <summary>高级引擎</summary>
      <div className="tw-figure-style-toggles" role="group" aria-label="高级引擎">
        {ADVANCED_VECTOR_ENGINES.map(([id,label])=><button type="button" key={id} aria-pressed={id===engine} onClick={()=>choose(id)}>{label}</button>)}
      </div>
    </details>
    {plot && <details className="tw-figure-style" open={Object.keys(style).length > 0 || undefined}>
      <summary>出版样式</summary>
      <ControlField className="tw-setting-row" label={<>色板</>}>
        <MenuSelect value={normalizePublicationPaletteId(style.palette) || ''} onChange={e => setStyle('palette', e.target.value)}>
          <option value="">默认</option>
          {PUBLICATION_PALETTES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </MenuSelect>
      </ControlField>
      {settings.figureTypeId === 'bar' && <ControlField className="tw-setting-row" label={<>方向</>}>
        <MenuSelect value={style.orientation || ''} onChange={e => setStyle('orientation', e.target.value)}>
          <option value="">默认</option><option value="vertical">纵向</option><option value="horizontal">横向</option>
        </MenuSelect>
      </ControlField>}
      <ControlField className="tw-setting-row" label={<>幅宽</>}>
        <MenuSelect value={String(style.widthMm || '')} onChange={e => setStyle('widthMm', e.target.value ? Number(e.target.value) : '')}>
          {WIDTHS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </MenuSelect>
      </ControlField>
      <ControlField className="tw-setting-row" label={<>DPI</>}>
        <MenuSelect value={String(style.dpi || '')} onChange={e => setStyle('dpi', e.target.value ? Number(e.target.value) : '')}>
          <option value="">默认</option><option value="300">300</option><option value="600">600</option>
        </MenuSelect>
      </ControlField>
      <div className="tw-figure-style-toggles" role="group" aria-label="出版样式开关">
        {TOGGLES.map(([key, label]) => <label key={key}><input type="checkbox" checked={!!style[key]} onChange={e => setStyle(key, e.target.checked || undefined)} />{label}</label>)}
      </div>
    </details>}
  </section>;
}
