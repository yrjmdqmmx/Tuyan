import { globalSite } from '../lib/siteEdition.js';
import { sci } from '../i18n/scientificTools.js';
import { Plus, X } from 'lucide-react';
import { SEMANTIC_PALETTES, SEMANTIC_PALETTE_ROLES, semanticPalette } from '@paperbanana/api/semantic-palettes';
import ControlField from './ControlField.jsx';
import InfoTip from './InfoTip.jsx';
import MenuSelect from './MenuSelect.jsx';
import './projectVisualProfile.css';

const roles = { categorical: sci("分类对比"), softFill: sci("柔和填充"), sequential: sci("顺序渐变"), diverging: sci("双极发散 (0锚点)"), periodic: sci("周期相位") };
const presets = { journal: sci("期刊"), mechanism: sci("机制图"), minimal: sci("极简"), grayscale: sci("灰阶") };
const panels = { 'bold-lower': sci("a, b · 粗体"), 'bold-upper': sci("A, B · 粗体"), 'lower-paren': '(a), (b)', upper: 'A, B' };
const lines = { solid: sci("实线"), dashed: sci("虚线"), dotted: sci("点线"), dashdot: sci("点划线") };
const markers = { circle: sci("圆形"), square: sci("方形"), triangle: sci("三角形"), diamond: sci("菱形"), none: sci("无标记") };
const options = values => Object.entries(values).map(([key, text]) => <option key={key} value={key}>{text}</option>);

function Pills({ label, choices, value, onChange }) {
  return <div role="group" aria-label={label} className="pv-pills">
    {Object.entries(choices).map(([id, text]) => <button type="button" key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}
  </div>;
}

function PaletteRow({ role, value, onChange }) {
  const palette = semanticPalette(value);
  return <div className="pv-palette">
    <span>{roles[role]}</span>
    <MenuSelect aria-label={roles[role]} value={value ?? ''} onChange={e => onChange(e.target.value)}>
      {role !== 'categorical' && <option value="">{sci("不指定")}</option>}
      {SEMANTIC_PALETTES.filter(entry => entry.role === role).map(entry => <option key={entry.id} value={entry.id}>{globalSite ? entry.label : entry.labelZh}</option>)}
    </MenuSelect>
    <div className="pv-strip" aria-hidden="true" data-role={role} title={palette?.colors.join(' · ')}>
      {palette?.colors.map((color, index) => <i key={index} style={{ backgroundColor: color }} />)}
      {palette?.zeroAnchor && <b />}
    </div>
  </div>;
}

function EntityTable({ rows, colors, onChange }) {
  const labels = rows.map(row => row.label.trim().normalize('NFKC').toLowerCase());
  function add() {
    const occupied = new Set(rows.map(row => row.color.toUpperCase()));
    const color = colors.find(hex => !occupied.has(hex)) || colors[rows.length % colors.length];
    onChange([...rows, { id: crypto.randomUUID(), label: '', role: 'categorical', color, lineStyle: 'solid', marker: 'circle' }]);
  }
  const update = (index, patch) => onChange(rows.map((row, i) => i === index ? {...row,...patch} : row));
  return <section className="pv-entities" aria-label={sci("对象-颜色绑定表")}>
    <div className="pv-heading"><strong>{sci("对象配色")}</strong><button type="button" onClick={add} disabled={rows.length >= 24}><Plus size={15} aria-hidden="true"/>{sci("添加对象")}</button></div>
    {rows.map((row,i) => {
      const duplicate = labels.indexOf(labels[i]) !== i;
      return <div key={row.id} className="pv-entity" role="group" aria-label={sci("对象 {0}", i+1)}>
        <input aria-label={sci("对象 {0} 名称", i+1)} type="text" required maxLength={60} placeholder={sci("对象名称")} value={row.label}
          aria-invalid={duplicate || !labels[i] || undefined} onChange={e => update(i,{label:e.target.value})}/>
        <div className="pv-color">
          <input aria-label={sci("对象 {0} 颜色", i+1)} type="color" value={row.color} onChange={e => update(i,{color:e.target.value.toUpperCase()})}/>
          <code aria-hidden="true">{row.color}</code>
        </div>
        <MenuSelect aria-label={sci("对象 {0} 线型", i+1)} value={row.lineStyle || 'solid'} onChange={e => update(i,{lineStyle:e.target.value})}>{options(lines)}</MenuSelect>
        <MenuSelect aria-label={sci("对象 {0} 标记", i+1)} value={row.marker || 'none'} onChange={e => update(i,{marker:e.target.value})}>{options(markers)}</MenuSelect>
        <button type="button" className="pv-remove" aria-label={sci("移除对象 {0}", row.label || i+1)} onClick={() => onChange(rows.filter((_,j) => i !== j))}><X size={16} aria-hidden="true"/></button>
        {duplicate && <span role="alert">{sci("对象名称重复")}</span>}
      </div>;
    })}
  </section>;
}

export default function ProjectVisualProfileEditor({ value, onChange }) {
  const update = patch => onChange({ ...value, ...patch });
  function palette(role, id) {
    const palettes = { ...value.palettes };
    if (id) palettes[role] = id;
    else delete palettes[role];
    update({palettes});
  }
  function number(key, raw) {
    const next = { ...value };
    if (raw === '') delete next[key];
    else next[key] = Number(raw);
    onChange(next);
  }
  return <div className="pv-editor">
    <div className="pv-style">
      <Pills label={sci("视觉风格")} choices={presets} value={value.stylePreset || 'journal'} onChange={stylePreset => update({stylePreset})}/>
      <ControlField className="pv-field" label={sci("面板编号")}><MenuSelect value={value.panelLabelStyle || 'bold-lower'} onChange={e => update({panelLabelStyle:e.target.value})}>{options(panels)}</MenuSelect></ControlField>
      <div className="pv-sizes">
        <ControlField label={sci("最小字号 (pt)")}><input type="number" min="4" max="24" step="any" value={value.minFontPt ?? ''} onChange={e => number('minFontPt',e.target.value)}/></ControlField>
        <ControlField label={sci("最小线宽 (pt)")}><input type="number" min="0.1" max="4" step="any" value={value.minStrokePt ?? ''} onChange={e => number('minStrokePt',e.target.value)}/></ControlField>
      </div>
      <div className="pv-mode">
        <Pills label={sci("锁定模式")} choices={{inherit:sci("沿用"),strict:sci("严格锁定")}} value={value.lockMode || 'inherit'} onChange={lockMode => update({lockMode})}/>
        <InfoTip label={sci("锁定模式说明")}>{sci("沿用模式允许单张图件覆盖默认样式。严格锁定要求整篇论文使用相同的对象颜色、线型和标记。")}</InfoTip>
      </div>
    </div>
    <div className="pv-palettes">
      {SEMANTIC_PALETTE_ROLES.map(role => <PaletteRow key={role} role={role} value={value.palettes[role]} onChange={id => palette(role,id)}/>)}
    </div>
    <EntityTable rows={value.entityBindings || []} colors={semanticPalette(value.palettes.categorical).colors} onChange={entityBindings => update({ entityBindings })}/>
  </div>;
}
