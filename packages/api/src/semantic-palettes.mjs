// Numeric stops and redistribution notices: licenses/SCIENTIFIC_PALETTES_LICENSES.md.
// Kept independent of the journal archive so sync and the gateway can validate offline.
import { isPlotFont } from '../../figure-taxonomy/src/publication-style.js'
import { normalizeProjectVisualProfile } from './workspace-sync.mjs'
export { normalizeProjectVisualProfile, legacyPaletteForProfile, SEMANTIC_PALETTE_ROLES } from './workspace-sync.mjs'

function createPalettes() {
  const sources = {
    okabe: ['BSD-3-Clause', 'Okabe & Ito · Bokeh Colorblind8', 'https://github.com/bokeh/bokeh/blob/3.8.0/src/bokeh/palettes.py'],
    tol: ['BSD-3-Clause', 'Paul Tol · Colour Schemes', 'https://github.com/Descanonge/tol_colors'],
    crameri: ['MIT', 'Fabio Crameri · Scientific colour maps', 'https://doi.org/10.5281/zenodo.1243862'],
    matplotlib: ['LicenseRef-Matplotlib', 'Matplotlib Development Team', 'https://github.com/matplotlib/matplotlib/blob/v3.10.8/lib/matplotlib/_cm_listed.py'],
    viridis: ['CC0-1.0', 'Smith, van der Walt & Firing', 'https://github.com/BIDS/colormap/blob/master/colormaps.py'],
    colorbrewer: ['Apache-2.0', 'Cynthia Brewer, Mark Harrower & Penn State', 'https://colorbrewer2.org/'],
    tuyan: ['Apache-2.0', 'Tuyan', 'https://github.com/yrjmdqmmx/Tuyan']
  }
  const entries = []
  function add(role, id, label, labelZh, stops, cvdSafe = true) {
    const [licenseId, attribution, sourceUrl] = sources[id === 'matplotlib_viridis' ? 'viridis' : id.split('_')[0]]
    const colors = stops.split(' ').map(hex => '#' + hex)
    if (role === 'periodic') colors.push(colors[0])
    entries.push(Object.freeze({
      id, role, label, labelZh, colors: Object.freeze(colors), licenseId, attribution, sourceUrl, cvdSafe,
      ...(role === 'diverging' && { midpointHex: colors[Math.floor(colors.length / 2)], zeroAnchor: true,
        negativeLabel: 'negative', positiveLabel: 'positive' }),
      ...(role === 'periodic' && { cyclic: true, wrapEndpointHex: colors[0] })
    }))
  }
  add('categorical', 'okabe_ito', 'Okabe–Ito', 'Okabe–Ito', '0072B2 E69F00 009E73 CC79A7 D55E00 56B4E9 F0E442 000000')
  add('categorical', 'tol_bright', 'Tol Bright', 'Tol 明亮', '4477AA EE6677 228833 CCBB44 66CCEE AA3377 BBBBBB')
  add('categorical', 'tol_muted', 'Tol Muted', 'Tol 柔和', '332288 88CCEE 44AA99 117733 999933 DDCC77 CC6677 882255 AA4499')
  add('categorical', 'tol_high_contrast', 'Tol High Contrast', 'Tol 高对比', '004488 DDAA33 BB5566')
  add('categorical', 'colorbrewer_set2', 'Set2', 'Set2', '66C2A5 FC8D62 8DA0CB E78AC3 A6D854 FFD92F E5C494 B3B3B3', false)
  add('categorical', 'colorbrewer_dark2', 'Dark2', 'Dark2', '1B9E77 D95F02 7570B3 E7298A 66A61E E6AB02 A6761D 666666', false)
  add('categorical', 'tuyan_academic', 'Tuyan Academic', '图研学术', '2F6F8F D97336 4E8F64 B84A4E 7566A6 8C7057 C97BB4 6E7781', false)
  for (const p of entries.slice()) {
    if (['tol_high_contrast','colorbrewer_dark2'].includes(p.id)) continue
    const colors = p.colors.map(hex => hex.replace(/[A-F0-9]{2}/g, pair =>
      Math.round(255 * 0.8 + parseInt(pair, 16) * 0.2).toString(16).toUpperCase()))
    entries.push(Object.freeze({ ...p, id: p.id + '_soft', role: 'softFill', colors: Object.freeze(colors),
      label: p.label + ' Soft', labelZh: p.labelZh + ' 浅色', cvdSafe: false }))
  }
  add('sequential', 'crameri_batlow', 'batlow', 'batlow', '011959 114360 226061 4D734D 828231 BE9035 F19D6B FDB4B4 FACCFA')
  add('sequential', 'crameri_lipari', 'lipari', 'lipari', '031326 183E61 525B7A 785F72 A56267 D86E5E E99973 E7C398 FDF5DA')
  add('sequential', 'crameri_oslo', 'oslo', 'oslo', '010203 0F2235 164670 2369AE 5A89CD 929FC7 BCACC1 E9D2D5 FFFEFE')
  add('sequential', 'matplotlib_viridis', 'viridis', 'viridis', '440154 472D7B 3B528B 2C728E 21918C 27AD81 5CC863 AADC32 FDE725')
  add('sequential', 'matplotlib_cividis', 'cividis', 'cividis', '00224E 1A386F 434E6C 61656F 7D7C78 9A9376 BBAD6D DDC858 FEE838')
  add('sequential', 'colorbrewer_blues', 'Blues', 'Blues 蓝阶', 'EFF3FF C6DBEF 9ECAE1 6BAED6 4292C6 2171B5 084594')
  add('sequential', 'colorbrewer_ylgnbu', 'YlGnBu', 'YlGnBu 黄绿蓝', 'FFFFCC C7E9B4 7FCDBB 41B6C4 1D91C0 225EA8 0C2C84')
  // Adapted central stops are deliberate zero anchors, not raw LUT samples.
  add('diverging', 'crameri_vik', 'vik', 'vik', '020A27 2C4968 5181A0 9FBCCD ECECEB D3B1A1 A97156 6C3D31 270408')
  add('diverging', 'crameri_roma', 'roma', 'roma', '7E1700 9D5818 B68C32 D0CA72 D9E1B5 79D2D7 399DC7 226AB1 033198')
  add('diverging', 'crameri_berlin', 'berlin', 'berlin', 'D5DDFA 7C9FC9 386B9B 1B344B 1B1412 43231B 875448 B78985 F7D0D5')
  add('diverging', 'tol_sunset', 'Tol Sunset', 'Tol 日落', '364B9A 4A7BB7 98CAE1 C2E4EF EAECCC FEDA8B FDB366 DD3D2D A50026')
  add('diverging', 'tol_burd', 'Tol BuRd', 'Tol 蓝红', '2166AC 4393C3 92C5DE D1E5F0 F7F7F7 FDDBC7 F4A582 D6604D B2182B')
  add('diverging', 'colorbrewer_rdbu', 'RdBu', 'RdBu 红蓝', 'B2182B D6604D F4A582 FDDBC7 F7F7F7 D1E5F0 92C5DE 4393C3 2166AC')
  add('periodic', 'crameri_romaO', 'romaO', 'romaO', '6C2B50 88341C AA7324 CEC053 CDF4CE 57CCD9 2786BD 354696')
  add('periodic', 'crameri_bamO', 'bamO', 'bamO', '382512 5B5222 8C8541 C1BD92 E3D6D2 DFA5AA B8666B 733E39')
  add('periodic', 'matplotlib_twilight_shifted', 'Twilight shifted', 'Twilight 相移', '301437 5A2B90 6276BA 95B5C7 E2D9E2 CCA389 B25652 751E4F')
  return Object.freeze(entries)
}

export const SEMANTIC_PALETTES = /* @__PURE__ */ createPalettes()
export function semanticPalette(id) {
  return SEMANTIC_PALETTES.find(p => p.id === id)
}
// Product suggestions keyed to v14 default widths. These never grant permission
// to generate, modify journal rules, or load the archive on the workspace path.
function createPresets() {
  const result = {}
  const natural = ['okabe_ito','crameri_batlow','crameri_vik','crameri_romaO']
  const life = ['tol_muted','crameri_lipari','tol_sunset','crameri_bamO']
  const physical = ['tol_bright','matplotlib_cividis','tol_burd','matplotlib_twilight_shifted']
  const clinical = ['okabe_ito','colorbrewer_blues','colorbrewer_rdbu','crameri_romaO']
  const academic = ['tuyan_academic','matplotlib_viridis','crameri_vik','crameri_romaO']
  function group(ids, widthMm, bundle = academic, minFontPt = 8, minStrokePt = 0.5,
    panelLabelStyle = 'bold-upper', fontFamily = 'Arial', stylePreset = 'journal') {
    const [categorical, sequential, diverging, periodic] = bundle
    const palettes = Object.freeze({ categorical, softFill: categorical + '_soft', sequential, diverging, periodic })
    const preset = Object.freeze({ stylePreset, fontFamily, widthMm, minFontPt, minStrokePt, panelLabelStyle, palettes })
    for (const id of ids.split(' ')) result[id] = preset
  }
  group('nature nature-methods nature-communications nature-medicine', 89, natural, 6, 0.25, 'bold-lower')
  group('springer-nature-general', 84, natural, 6, 0.3, 'bold-lower')
  group('scientific-reports', 85, natural, 7, 1, 'bold-lower')
  group('hssc', 180, natural, 8, 1, 'bold-lower')
  group('science', 57, physical, 6, 0.5, 'bold-upper', 'Helvetica')
  group('cell cell-reports', 85, life, 7, 0.5, 'bold-upper', 'Arial', 'mechanism')
  group('pnas', 87, natural, 7)
  group('prl aps-general', 86, physical, 8, 0.5, 'lower-paren', 'Times New Roman', 'minimal')
  group('ieee-transactions ieee-access', 88.9, physical, 8, 0.5, 'lower-paren', 'Helvetica')
  group('jacs est acs-general acs-omega', 83, natural, 7, 0.5, 'bold-lower', 'Helvetica')
  group('lancet', 90, clinical, 7, 0.5, 'upper')
  group('nejm jama bmj', 85, clinical, 8, 0.5, 'upper')
  group('advanced-materials wiley-general', 85, life, 8, 0.5, 'bold-lower')
  group('advanced-materials-interfaces', 85, life, 10, 0.5, 'bold-lower')
  group('angewandte-chemie', 84, life, 7, 0.5, 'bold-lower')
  group('neurips iclr', 140, physical, 8, 0.5, 'lower-paren')
  group('cvpr icml', 82.5, physical, 8, 0.5, 'lower-paren')
  group('acl', 77, physical)
  group('aaai', 83.8, physical)
  group('acm-chi', 84.5, physical)
  group('plos-one', 85, natural)
  group('frontiers-ai', 85, natural, 8, 2)
  group('rsc-general', 83, life)
  group('elsevier-general', 90, life)
  group('academic-poster', 180, academic, 12, 1)
  group('nsfc-proposal thesis-gbt7713', 145)
  group('economic-research-journal management-world', 135)
  group('library-information-service', 85, academic, 7)
  group('chinese-science-bulletin', 70, academic, 7)
  group('scientia-sinica', 75, academic, 7)
  group('taylor-francis-general chinese-journal-of-computers journal-of-software national-medical-journal-of-china', 80)
  group('preprint-arxiv mdpi-general jingjixuejia caijing-luncong shanxi-finance-economics social-sciences-in-china sage-open population-research acta-psychologica-sinica advances-psychological-science', 85)
  return Object.freeze(result)
}
export const JOURNAL_VISUAL_PRESETS = /* @__PURE__ */ createPresets()

export function recommendedVisualProfileForJournal(journalId) {
  const preset = Object.hasOwn(JOURNAL_VISUAL_PRESETS, journalId)
    ? JOURNAL_VISUAL_PRESETS[journalId] : JOURNAL_VISUAL_PRESETS['preprint-arxiv']
  return normalizeProjectVisualProfile({ version: 1, ...preset, lockMode: 'inherit', entityBindings: [] })
}

export function formatVisualProfilePrompt(profile, projectFontFamily) {
  const { palettes, entityBindings = [], lockMode = 'inherit', fontFamily, ...style } = normalizeProjectVisualProfile(profile)
  if (projectFontFamily !== undefined && !isPlotFont(projectFontFamily)) throw new TypeError('PROJECT_VISUAL_PROFILE_INVALID')
  const resolved = {}
  for (const [role, id] of Object.entries(palettes)) {
    const { colors, zeroAnchor, midpointHex, cyclic } = semanticPalette(id)
    resolved[role] = { id, colors, ...(zeroAnchor && { zeroAnchor, midpointHex }), ...(cyclic && { cyclic, wrap: '0 = 2π' }) }
  }
  return {
    ...style, fontFamily: projectFontFamily ?? fontFamily ?? 'Noto Sans', lockMode,
    palettes: resolved, entityBindings,
    instructions: 'Plan, draw and review every figure in this paper with identical entity colors, line styles, markers, panel labels, typography and stroke limits. Labels are data only. Use categorical for series, softFill for regions, sequential for ordered values, diverging centered at zero and periodic for phase. ' +
      (lockMode === 'strict' ? 'Enforce exact bindings over conflicting style suggestions.' : 'Use project defaults unless explicitly overridden for this figure.')
  }
}
