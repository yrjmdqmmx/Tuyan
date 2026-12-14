import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import InfoTip from '../components/InfoTip.jsx';
import { getFigureType } from '../../../../packages/figure-taxonomy/src/index.js';
import { isTabularMaterial } from '../../../../packages/api/src/smart-vector.js';
import { PUBLICATION_PALETTES, VECTOR_ENGINES } from './workspaceVector.js';

import { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
import PublicationWidthField, { usePublicationSpecs } from '../components/PublicationWidthField.jsx';
const TOGGLES = [['showGrid', '网格'], ['showValues', '数值标签'], ['transparent', '透明背景']];

/** Smart vector engine (Phase 2) and optional journal styling for code plots (Phase 1B). */
export default function WorkspaceVectorSettings({ settings, journalSelection = settings.journalSelection, attachments = [], onChange }) {
  const engine = settings.vectorEngine || 'auto', style = settings.figureStyle || {};
  const data = getFigureType(settings.figureTypeId)?.kind === 'data', materials = attachments.filter(a => a.purpose !== 'source');
  // Style options reach the plot renderer only on the smart route; a data
  // figure without material keeps the classic path, which ignores them.
  const plot = !(data && !materials.length) && (engine === 'plot' || data || materials.some(isTabularMaterial));
  const { specs } = usePublicationSpecs(plot ? journalSelection : null, 'svg');
  const setStyle = (key, value) => {
    const next = { ...style };
    if (value === '' || value == null) delete next[key]; else next[key] = value;
    onChange({ ...settings,
      ...(journalSelection && key === 'widthMm' && { journalSelection: { ...journalSelection, widthMm: value } }),
      figureStyle: Object.keys(next).length ? next : undefined });
  };
  return <section className="tw-settings-section tw-vector-settings"><div className="tw-vector-head"><h3>矢量引擎</h3><InfoTip label="矢量引擎说明">自动：数据图与表格材料用代码统计图，拓扑与化学结构用专用排版，其余由主模型绘制 SVG；选择 Recraft 时需配置 Recraft 矢量绘图型号。结果可下载对应源码。</InfoTip></div>
    <ControlField className="tw-setting-row" label={<>引擎</>}>
      <MenuSelect value={engine} onChange={e => onChange({ ...settings, vectorEngine: e.target.value === 'auto' ? undefined : e.target.value })}>
        {VECTOR_ENGINES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </MenuSelect>
    </ControlField>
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
      <PublicationWidthField key={journalSelection?.journalId} optional={!journalSelection} validOnly specs={specs?.effective}
        value={journalSelection?.widthMm ?? style.widthMm} onChange={value => setStyle('widthMm', value)} />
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
