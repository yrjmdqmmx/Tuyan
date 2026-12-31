import { isPublicationPaletteUnlocked } from '@paperbanana/api/entitlements';
import { useEntitlements } from '../plus/EntitlementContext.jsx';
import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import InfoTip from '../components/InfoTip.jsx';
import { FIGURE_STYLE_PRESETS, resolveFigureStyle } from '../../../../packages/figure-taxonomy/src/figure-style.js';
import { smartPlot, TIKZ_UNAVAILABLE } from '../../../../packages/api/src/smart-vector.js';
import { PUBLICATION_PALETTES, VECTOR_ENGINES, ADVANCED_VECTOR_ENGINES } from './workspaceVector.js';
import { STYLE_LABELS, vectorStyle } from './vectorStyle.js';
import PublicationWidthField, { usePublicationSpecs } from '../components/PublicationWidthField.jsx';
import { semanticPalette } from '@paperbanana/api/semantic-palettes';
import { ProjectLockBadge } from './TaskProjectFolders.jsx';
import './vectorSettings.css';

const GENERIC_SPECS = { widthPresets: [{ label: ui('单栏'), widthMm: 85 }, { label: ui('1.5 栏'), widthMm: 120 }, { label: ui('双栏'), widthMm: 175 }] };
const TOGGLES = [['showGrid', ui('网格')], ['showValues', ui('数值标签')], ['transparent', ui('透明背景')]];

function StyleSample({ preset, palette, profile }) {
  const { colors: [a,b,c], roles, strokes } = resolveFigureStyle({stylePreset:preset,palette}, profile && { ...profile, lockMode: 'inherit' });
  return <svg viewBox="0 0 88 40" fill="none" stroke={strokes.color} strokeWidth="1.5" aria-hidden="true">
    {preset === 'mechanism' ? <>
      <path d="M20 24 38 14m11 0 19 10m-6-7 6 7-9 1"/>
      <circle cx="14" cy="27" r="8" fill={roles.input.fill} stroke={c}/>
      <circle cx="44" cy="11" r="8" fill={roles.module.fill} stroke={a}/>
      <circle cx="74" cy="27" r="8" fill={roles.trainable.fill} stroke={b}/>
      <path d="M22 29q22 13 44 0" strokeDasharray="3 3"/>
    </> : preset === 'architecture' ? <>
      <path d="M44 14v7M17 27v-6h54v6"/>
      <rect x="25" y="2" width="38" height="13" rx="2" fill={roles.module.fill} stroke={a}/>
      <path d="M25 5h38" stroke={a} strokeWidth="3"/>
      {[c,a,b].map((color,i)=><rect key={i} x={5+i*27} y="26" width="24" height="11" rx="2" stroke={color} fill={roles.input.fill}/>)}
    </> : <>
      <path d="M8 4v31h73"/>
      {[12,22,16,29].map((h,i)=><rect key={i} x={16+i*16} y={34-h} width="10" height={h}
        fill={[a,c,a,b][i]} stroke="none" opacity={preset==='grayscale'? .45+i*.18 : .9}/>)}
      {preset==='journal' && <path d="M21 16 37 7 53 13 69 2" stroke={strokes.color}/>}
    </>}
  </svg>;
}

export default function WorkspaceVectorSettings({ tier, onUpgrade, settings, journalSelection = settings.journalSelection, attachments = [], text, onChange, managed = !!settings.plusMode }) {
  const access = useEntitlements(tier,onUpgrade);
  const profile = access.entitlements.projectEntityLock && settings.visualProfile;
  const active = profile && !settings.customVisualProfile;
  const projectPalette = active && semanticPalette(profile.palettes.categorical);
  const engine = settings.vectorEngine==='mermaid'?'elk':settings.vectorEngine || 'auto';
  const style = settings.figureStyle || {}, common = vectorStyle({ ...settings, journalSelection });
  const { specs } = usePublicationSpecs(journalSelection, 'svg');
  const advancedEngines = ADVANCED_VECTOR_ENGINES.filter(([id])=>!managed||id==='graphviz');
  const advanced = advancedEngines.find(([id])=>id===engine);
  const invalid = !advanced && !VECTOR_ENGINES.some(([id])=>id===engine);
  const choose = id=>onChange({ ...settings, vectorEngine: id === 'auto' ? undefined : id });
  const plot = smartPlot({generationPath:'smart-v2',vectorEngine:engine,figureTypeId:settings.figureTypeId,
    requirements:text,materialFiles:attachments.filter(a=>a.purpose!=='source')});
  const setStyle = (key, value) => {
    if (key==='palette' && !isPublicationPaletteUnlocked(access.tier,value)) return access.onUpgrade('plus','publication_palette');
    if (key==='dpi' && value>access.entitlements.maxExportDpi) return access.onUpgrade('pro','export_dpi_600');
    const next = { ...style };
    if (value === '' || value == null) delete next[key]; else next[key] = value;
    // The width is one task-level layout decision shared with the journal rule.
    onChange({ ...settings, figureStyle: next,
      ...(active && ['palette','stylePreset'].includes(key) && {customVisualProfile:true}),
      ...(journalSelection && key === 'widthMm' && { journalSelection: { ...journalSelection, widthMm: value } }) });
  };
  return <section className="tw-settings-section tw-vector-settings">
    <div className="tw-vector-head"><h3>{ui('矢量引擎')}</h3><InfoTip label={ui("矢量引擎说明")}>{ui('自动识别表格和源码。结构拓扑由 ELK 排版，兼容基础 Mermaid 语法。')}{managed?ui('托管模式按套餐自动选用模型。'):ui('Recraft 需要对应的矢量绘图型号。')}</InfoTip></div>
    <ControlField className="tw-setting-row" label={<>{ui('引擎')}</>}>
      <MenuSelect value={invalid?'':engine} onChange={e => choose(e.target.value)}>
        {invalid&&<option value="" disabled>{ui('请重新选择')}</option>}
        {advanced&&<option value={engine} disabled>{advanced[1]}</option>}
        {VECTOR_ENGINES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </MenuSelect>
    </ControlField>
    {invalid&&<p className="tw-figure-error" role="alert">{engine==='tikz'?TIKZ_UNAVAILABLE:ui('当前模式不支持原引擎，请重新选择。')}</p>}
    <details className="tw-figure-style" open={!!advanced||undefined}>
      <summary>{ui('高级引擎')}</summary>
      <div className="tw-figure-style-toggles" role="group" aria-label={ui("高级引擎")}>
        {advancedEngines.map(([id,label])=><button type="button" key={id} aria-pressed={id===engine} onClick={()=>choose(id)}>{label}</button>)}
      </div>
    </details>
    {profile && <div className="tw-vector-head">
      <button type="button" className="tw-text-button" aria-pressed={!!active}
        onClick={() => onChange({...settings, customVisualProfile: !!active})}>{active ? ui('沿用项目配色') : ui('自定义配色')}</button>
      {active && <ProjectLockBadge profile={profile}/>}
    </div>}
    <div className="tw-style-cards" role="group" aria-label={ui("视觉风格")}>
      {FIGURE_STYLE_PRESETS.map(id=><button key={id} type="button" aria-pressed={common.stylePreset===id} onClick={()=>setStyle('stylePreset',id)}>
        <StyleSample preset={id} palette={common.palette} profile={active ? profile : undefined}/>{STYLE_LABELS[id]}
      </button>)}
    </div>
    <ControlField className="tw-setting-row" label={<>{ui('出版色板')}</>}>
      <MenuSelect value={active ? 'project' : common.palette} onChange={e => setStyle('palette', e.target.value)}>
        {active && <option value="project">{ui('项目 ·')} {globalSite ? projectPalette.label : projectPalette.labelZh}</option>}
        {PUBLICATION_PALETTES.map(([id, label]) => <option key={id} value={id}>
          {globalSite && id==='okabe_ito' ? 'Okabe-Ito (colorblind friendly)' : ui(label)}
          {!isPublicationPaletteUnlocked(access.tier,id) && ' · Plus'}
        </option>)}
      </MenuSelect>
    </ControlField>
    <PublicationWidthField key={journalSelection?.journalId} validOnly value={common.widthMm} onChange={value => setStyle('widthMm', value)}
      specs={specs?.effective?.widthPresets?.length ? specs.effective : GENERIC_SPECS} />
    {plot && <details className="tw-figure-style" open={Object.keys(style).some(k=>!Object.hasOwn(common,k))||undefined}>
      <summary>{ui('统计图选项')}</summary>
      {settings.figureTypeId === 'bar' && <ControlField className="tw-setting-row" label={<>{ui('方向')}</>}>
        <MenuSelect value={style.orientation || ''} onChange={e => setStyle('orientation', e.target.value)}>
          <option value="">{ui('默认')}</option><option value="vertical">{ui('纵向')}</option><option value="horizontal">{ui('横向')}</option>
        </MenuSelect>
      </ControlField>}
      <ControlField className="tw-setting-row" label={<>DPI</>}>
        <MenuSelect value={String(style.dpi || '')} onChange={e => setStyle('dpi', e.target.value ? Number(e.target.value) : '')}>
          <option value="">{ui('默认')}</option><option value="300">300</option><option value="600">600{access.entitlements.maxExportDpi<600 && ' · Pro'}</option>
        </MenuSelect>
      </ControlField>
      <div className="tw-figure-style-toggles" role="group" aria-label={ui("出版样式开关")}>
        {TOGGLES.map(([key, label]) => <label key={key}><input type="checkbox" checked={!!style[key]} onChange={e => setStyle(key, e.target.checked)} />{label}</label>)}
      </div>
    </details>}
  </section>;
}
