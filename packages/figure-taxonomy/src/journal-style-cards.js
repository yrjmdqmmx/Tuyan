// Design recommendations, separate from the versioned journal admission rules.
import { semanticPalette } from '../../api/src/semantic-palettes.mjs'

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

export const JOURNAL_STYLE_DISCIPLINES = freeze([
  { id: 'multidisciplinary', label: '综合顶刊' },
  { id: 'life-science', label: '生命科学' },
  { id: 'physics', label: '物理学' },
  { id: 'chemistry-materials', label: '化学与材料' },
  { id: 'clinical-medicine', label: '临床医学' },
  { id: 'engineering-ai', label: '工程与 AI' },
])

function palette(categorical, sequential, diverging, periodic) {
  const ids = { categorical, softFill: categorical + '_soft', sequential, diverging, periodic }
  const result = { roleSources: {}, licenses: [] }
  for (const [role, id] of Object.entries(ids)) {
    const entry = semanticPalette(id)
    if (entry?.role !== role) throw new Error('Invalid journal palette: ' + id)
    result[role + 'Id'] = id
    result[role + 'Colors'] = entry.colors
    if (entry.zeroAnchor) result.divergingMidpointHex = entry.midpointHex
    if (role === 'softFill') {
      result.roleSources[role] = result.roleSources.categorical
      continue
    }
    const source = { family: entry.label, licenseId: entry.licenseId, sourceUrl: entry.sourceUrl, citation: entry.attribution }
    result.roleSources[role] = source
    result.licenses.push(source)
  }
  return result
}

const paper = (doi, citation, designTakeawayZh) => ({ doi, url: 'https://doi.org/' + doi, citation, designTakeawayZh })
const sample = (archetype, captionZh, captionEn) => ({ archetype, captionZh, captionEn })
const sans = ['Arial', 'Helvetica']
const labelFormats = { 'bold-lower': 'a, b', 'bold-upper': 'A, B', 'lower-paren': '(a), (b)', upper: 'A, B' }

function card({ journalId, name, shortName = name, publisher, discipline, summaryZh, summaryEn, sources,
  widths, fonts = sans, size = [6, 8], stroke = 0.5, labels = 'bold-upper', axes = 'despined',
  axesNoteZh, colorNoteZh, palette, stylePreset = 'journal', specimen, referenceDois }) {
  const [single, middle, last] = widths
  const double = last ?? middle, oneHalf = last && middle
  const [min, max] = size
  // The workspace still persists a legacy palette ID. Never send the entire
  // reference palette or synthetic specimen in a task or generation payload.
  const legacyPaletteId = { okabe_ito: 'okabe_ito', tol_bright: 'tol_bright', tuyan_academic: 'tuyan' }[palette.categoricalId] || 'tol_bright'
  return {
    id: 'style-' + journalId, journalId, name, shortName, publisher, discipline, summaryZh, summaryEn,
    officialGuidelineSourceIds: sources,
    visualAnatomy: {
      columnWidthsMm: oneHalf ? { single, oneHalf, double } : { single, double },
      preferredFonts: fonts, fontRangePt: { min, max }, minStrokePt: stroke,
      panelLabelStyle: labels, panelLabelExample: labelFormats[labels], axesStyle: axes, axesNoteZh, colorNoteZh,
    },
    palette, applyPreset: { journalId, widthMm: single, stylePreset, legacyPaletteId, fontFamily: fonts[0] },
    specimen, referenceDois,
  }
}

export const JOURNAL_STYLE_CARDS = freeze([
  card({
    journalId: 'nature', name: 'Nature', publisher: 'Springer Nature', discipline: 'multidisciplinary',
    summaryZh: '散点保留重复测量，右图对照响应曲线。', summaryEn: 'Replicate dots and paired response curves.',
    sources: ['natureSpecs', 'naturePanels', 'natureFinal'], widths: [89, 183], size: [5, 7], stroke: 0.25, labels: 'bold-lower',
    axesNoteZh: '仅留左轴与底轴，组间刻度等距', colorNoteZh: '组别用色贯穿两图，均值柱用同色浅填充。',
    palette: palette('okabe_ito', 'crameri_batlow', 'crameri_vik', 'crameri_romaO'),
    specimen: sample('multi-panel-assay', '分组测量与剂量响应', 'Grouped measurements and dose response'),
    referenceDois: [
      paper('10.1038/s41586-021-03819-2', 'Jumper et al. (2021) · Nature', '结构模型与精度图并列，局部误差和整体表现分开读。'),
      paper('10.1038/s41467-020-19160-7', 'Crameri et al. (2020) · Nature Communications', '固定数据范围后对比色阶，检查亮度突变造成的假边界。'),
    ],
  }),
  card({
    journalId: 'science', name: 'Science', publisher: 'AAAS', discipline: 'multidisciplinary',
    summaryZh: '趋势与分布并列，比较组内差异。', summaryEn: 'Time trends paired with group distributions.',
    sources: ['science'], widths: [55, 120, 183], fonts: ['Helvetica', 'Arial'],
    axesNoteZh: '短刻度，分布图与趋势图共用量程', colorNoteZh: '线和分布轮廓共享组色。',
    palette: palette('tol_bright', 'crameri_oslo', 'tol_burd', 'crameri_romaO'),
    specimen: sample('dual-trend-dist', '时间趋势与样本分布', 'Time course and sample distributions'),
    referenceDois: [paper('10.1126/science.1225829', 'Jinek et al. (2012) · Science', '按反应顺序排布机制示意与切割读数，保持各泳道顺序一致。')],
  }),
  card({
    journalId: 'cell', name: 'Cell', publisher: 'Cell Press', discipline: 'life-science',
    summaryZh: '沿同一路径读出处理、表达和信号变化。', summaryEn: 'Grouped assays, expression matrix and pathway.',
    sources: ['cellFigures'], widths: [85, 114, 174], fonts: ['Arial'], labels: 'upper', stylePreset: 'mechanism',
    axesNoteZh: '保留分组基线，热图按处理条件分列', colorNoteZh: '通路节点沿用组色，热图用独立色阶。',
    palette: palette('tol_muted', 'matplotlib_viridis', 'colorbrewer_rdbu', 'crameri_bamO'),
    specimen: sample('pathway-heatmap', '分组活性、表达热图与信号通路', 'Activity, expression and signalling'),
    referenceDois: [paper('10.1016/j.cell.2011.02.013', 'Hanahan & Weinberg (2011) · Cell', '将功能类别沿环形排列，借助固定位置建立类别对应。')],
  }),
  card({
    journalId: 'prl', name: 'Physical Review Letters', shortName: 'PRL', publisher: 'APS', discipline: 'physics',
    summaryZh: '衰减振荡主图与相空间内嵌图。', summaryEn: 'Damped oscillation with an inset phase portrait.',
    sources: ['prl', 'apsStyle'], widths: [86, 178], fonts: ['Times New Roman', 'Helvetica'], size: [8, 10],
    labels: 'lower-paren', axes: 'closed-inward-ticks', axesNoteZh: '四边封闭，主次刻度朝内', colorNoteZh: '实线标识振荡，虚线给出包络。',
    palette: palette('tol_bright', 'crameri_lipari', 'crameri_vik', 'matplotlib_twilight_shifted'),
    specimen: sample('physics-inset', '阻尼振荡与相轨迹', 'Damped oscillation and phase portrait'),
    referenceDois: [paper('10.1103/PhysRevLett.116.061102', 'LIGO & Virgo Collaborations (2016) · PRL', '多台探测器波形对齐时间轴，残差另列，便于比较信号与拟合。')],
  }),
  card({
    journalId: 'ieee-transactions', name: 'IEEE Transactions', publisher: 'IEEE', discipline: 'engineering-ai',
    summaryZh: '线型与标记双重编码算法表现。', summaryEn: 'Redundant line and marker encodings for print.',
    sources: ['ieeeArt', 'ieee'], widths: [88.9, 181], fonts: ['Times New Roman', 'Helvetica'], size: [8, 10],
    labels: 'lower-paren', axes: 'grid-framed', axesNoteZh: '细虚线网格，分图编号下置', colorNoteZh: '圆、方、三角标记使黑白打印仍可区分。',
    palette: palette('okabe_ito', 'colorbrewer_blues', 'colorbrewer_rdbu', 'crameri_romaO'),
    specimen: sample('ieee-curves', '精度与误差收敛', 'Accuracy and error convergence'),
    referenceDois: [
      paper('10.1109/TPAMI.2016.2577031', 'Ren et al. (2017) · IEEE TPAMI', '将候选框生成和检测分支对齐到同一特征图。'),
      paper('10.1109/CVPR.2016.90', 'He et al. (2016) · CVPR', '跨层连线绕开主干模块，明确标出相加位置。'),
    ],
  }),
  card({
    journalId: 'jacs', name: 'Journal of the American Chemical Society', shortName: 'JACS', publisher: 'ACS', discipline: 'chemistry-materials',
    summaryZh: '用峰位与能垒描述两个不同量纲。', summaryEn: 'Spectral peaks and reaction energy barriers.',
    sources: ['jacsArt'], widths: [82.5, 178], labels: 'upper',
    axesNoteZh: '光谱保留基线，能量图标注稳态平台', colorNoteZh: '光谱与能量曲线分别着色。',
    palette: palette('colorbrewer_set2', 'crameri_batlow', 'crameri_roma', 'crameri_romaO'),
    specimen: sample('spectra-energy', '吸收光谱与反应能量剖面', 'Absorption spectrum and energy profile'),
    referenceDois: [paper('10.1021/ja809598r', 'Kojima et al. (2009) · JACS', '对比材料吸收与光电响应时，对齐波长刻度和材料标记。')],
  }),
  card({
    journalId: 'pnas', name: 'PNAS', publisher: 'NAS', discipline: 'multidisciplinary',
    summaryZh: '散点呈现个体差异，色带显示拟合区间。', summaryEn: 'Comparative scatter and confidence ribbons.',
    sources: ['pnas'], widths: [87, 114, 178],
    axesNoteZh: '并列坐标轴共享范围和刻度', colorNoteZh: '置信带沿用趋势线的浅色。',
    palette: palette('tuyan_academic', 'crameri_batlow', 'tol_sunset', 'crameri_romaO'),
    specimen: sample('pnas-ribbon', '双组回归与置信带', 'Comparative regression with confidence bands'),
    referenceDois: [paper('10.1073/pnas.0507655102', 'Hirsch (2005) · PNAS', '把排序曲线与对角线放在同一坐标系，用交点解释阈值。')],
  }),
  card({
    journalId: 'lancet', name: 'The Lancet', publisher: 'Elsevier', discipline: 'clinical-medicine',
    summaryZh: '各亚组的效应量与置信区间对齐。', summaryEn: 'Clinical forest plot with aligned subgroup estimates.',
    sources: ['elsevierArt', 'elsevierSizing'], widths: [85, 175], size: [7, 9], axes: 'clinical-table',
    axesNoteZh: '风险比用对数轴，虚线标出无效值 1', colorNoteZh: '汇总估计使用实心菱形，与亚组方块区分。',
    palette: palette('tol_bright', 'colorbrewer_blues', 'tol_burd', 'crameri_romaO'),
    specimen: sample('forest-clinical', '亚组森林图与风险人数', 'Subgroup estimates and numbers at risk'),
    referenceDois: [paper('10.1016/S0140-6736(20)30183-5', 'Huang et al. (2020) · The Lancet', '用统一的起点表示不同临床事件的发生时间。')],
  }),
  card({
    journalId: 'nejm', name: 'New England Journal of Medicine', shortName: 'NEJM', publisher: 'MMS', discipline: 'clinical-medicine',
    summaryZh: '阶梯曲线和风险人数共享随访时间。', summaryEn: 'Kaplan–Meier curves, zoom and aligned risk table.',
    sources: ['nejmArt', 'nejmSubmission'], widths: [84, 176], size: [7, 9], axes: 'clinical-table',
    axesNoteZh: '风险人数逐列对齐时间刻度', colorNoteZh: '两组用实线、虚线区分，局部放大保留组色。',
    palette: palette('okabe_ito', 'colorbrewer_ylgnbu', 'colorbrewer_rdbu', 'crameri_romaO'),
    specimen: sample('km-survival', '生存曲线、局部放大与风险人数', 'Survival, detail and numbers at risk'),
    referenceDois: [paper('10.1056/NEJMoa2034577', 'Polack et al. (2020) · NEJM', '累计发生率曲线与下方风险人数按随访日对应。')],
  }),
  card({
    journalId: 'nature-methods', name: 'Nature Methods', publisher: 'Nature Portfolio', discipline: 'life-science',
    summaryZh: '以零为中心比较方法间相关性。', summaryEn: 'Benchmark dot plot with zero-centred correlation matrix.',
    sources: ['natureSpecs', 'naturePanels'], widths: [89, 183], size: [5, 7], stroke: 0.25, labels: 'bold-lower',
    axesNoteZh: '点图从零起，相关色标显式标零', colorNoteZh: '方法另附字母编码，正负相关用分歧色阶。',
    palette: palette('okabe_ito', 'matplotlib_cividis', 'crameri_vik', 'crameri_bamO'),
    specimen: sample('cvd-diverging-matrix', '方法得分与相关矩阵', 'Method scores and correlation matrix'),
    referenceDois: [paper('10.1038/nmeth.1618', 'Wong (2011) · Nature Methods', '颜色之外再用形状或文字区分组别，便于辨色困难的读者识别。')],
  }),
  card({
    journalId: 'advanced-materials', name: 'Advanced Materials', publisher: 'Wiley-VCH', discipline: 'chemistry-materials',
    summaryZh: '对应器件层次与循环性能。', summaryEn: 'Exploded device stack and cycling stability.',
    sources: ['advancedGuide', 'wileyArt'], widths: [80, 170], stylePreset: 'mechanism',
    axesNoteZh: '器件分层引线，性能图按循环次数等距取点', colorNoteZh: '结构分层着色，曲线沿用活性层标色。',
    palette: palette('colorbrewer_set2', 'crameri_lipari', 'crameri_roma', 'crameri_romaO'),
    specimen: sample('device-cycle', '薄膜堆叠与循环稳定性', 'Film stack and cycling stability'),
    referenceDois: [
      paper('10.1002/adma.201102306', 'Naguib et al. (2011) · Advanced Materials', '剥离示意和显微图并排时，单独标出实测图像的尺度。'),
      paper('10.1002/adma.201401991', 'Kumar et al. (2014) · Advanced Materials', '器件结构与性能曲线使用相同的样品标识。'),
    ],
  }),
  card({
    journalId: 'neurips', name: 'NeurIPS', publisher: 'NeurIPS', discipline: 'engineering-ai',
    summaryZh: '比较计算成本与模型表现，并标出波动范围。', summaryEn: 'Compute–accuracy frontier, uncertainty and model blocks.',
    sources: ['neurips'], widths: [70, 139.7], size: [8, 10], axes: 'grid-framed',
    axesNoteZh: '浅虚线网格，成本和性能分轴', colorNoteZh: '均值线与标准差带同色，标记形状区分模型。',
    palette: palette('tol_bright', 'matplotlib_viridis', 'tol_sunset', 'matplotlib_twilight_shifted'),
    specimen: sample('ml-pareto', '扩展曲线与模型架构', 'Scaling frontier and architecture'),
    referenceDois: [paper('10.48550/arXiv.1706.03762', 'Vaswani et al. (2017) · NeurIPS / arXiv', '编码器与解码器并排，重复单元标次数，跨模块箭头说明信息流。')],
  }),
])

export function getJournalStyleCard(id) {
  return JOURNAL_STYLE_CARDS.find(card => card.id === id || card.journalId === id)
}

export function filterJournalStyleCards({ discipline, query = '' } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return JOURNAL_STYLE_CARDS.filter(card => {
    if (discipline && discipline !== 'all' && card.discipline !== discipline) return false
    const text = [card.journalId, card.name, card.shortName, card.publisher, card.summaryZh, card.summaryEn,
      card.specimen.captionZh, card.specimen.captionEn, ...card.referenceDois.flatMap(p => [p.doi, p.citation])].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
}
