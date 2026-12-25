import { normalizeProjectVisualProfile, semanticPalette, legacyPaletteForProfile } from '../../api/src/semantic-palettes.mjs'
import { getPublicationPalette, normalizePublicationPaletteId } from './publication-style.js'

export const FIGURE_STYLE_PRESETS = Object.freeze(['journal', 'mechanism', 'architecture', 'grayscale'])
export const FIGURE_NODE_ROLES = Object.freeze([
  'input',
  'module',
  'frozen',
  'trainable',
  'output',
  'decision',
  'container',
  'database',
  'stack'
])
export const FIGURE_ARROW_KINDS = Object.freeze(['arrow', 'bidirectional', 'inhibition', 'reversible'])
const presets = {
  journal: { radius: 5, tint: 0.085, thin: 1.35, strong: 1.7, container: 'solid', header: false, arrow: 5.0 },
  mechanism: {
    radius: 12,
    tint: 0.16,
    thin: 1.5,
    strong: 1.9,
    container: 'dashed',
    header: false,
    arrow: 5.4
  },
  architecture: { radius: 4, tint: 0.12, thin: 1.5, strong: 2, container: 'solid', header: true, arrow: 4.8 },
  grayscale: { radius: 2, tint: 0.11, thin: 1.4, strong: 2, container: 'dashed', header: false, arrow: 5.0 }
}
const invalid = (name) => {
  throw Error('FIGURE_STYLE_INVALID: ' + name)
}
const range = (key, value, min, max) =>
  Number.isFinite(value) && value >= min && value <= max ? value : invalid(key)

/** Only these scalar choices cross the trust boundary. All paints, geometry and
 * typography are derived here, never accepted as arbitrary CSS from the caller. */
export function normalizeFigureStyle(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('figureStyle')
  const allowed = ['stylePreset', 'palette', 'widthMm', 'minFontPt', 'minStrokePt']
  for (const key of Object.keys(input)) if (!allowed.includes(key)) invalid('unknown field')
  const style = {}
  if (input.stylePreset !== undefined) {
    if (!FIGURE_STYLE_PRESETS.includes(input.stylePreset)) invalid('stylePreset')
    style.stylePreset = input.stylePreset
  }
  if (input.palette !== undefined && input.palette !== 'default')
    style.palette = normalizePublicationPaletteId(input.palette) || invalid('palette')
  if (input.widthMm !== undefined) style.widthMm = range('widthMm', input.widthMm, 10, 1000)
  if (input.minFontPt !== undefined) style.minFontPt = range('minFontPt', input.minFontPt, 1, 72)
  if (input.minStrokePt !== undefined) style.minStrokePt = range('minStrokePt', input.minStrokePt, 0.05, 12)
  return style
}

/** Existing project/journal and plot width selections also govern vector layout. */
export function figureStyleForRequest(body = {}) {
  const plot = body.figureData?.options
  const metadata = body.projectVisualProfile ?? body.visualProfile
  const profile = metadata === undefined ? undefined : normalizeProjectVisualProfile(metadata)
  const style = normalizeFigureStyle({
    stylePreset: body.stylePreset,
    palette: body.palette ?? plot?.palette,
    widthMm: body.widthMm ?? plot?.widthMm ?? body.journalSelection?.widthMm,
    minFontPt: body.minFontPt,
    minStrokePt: body.minStrokePt,
    ...normalizeFigureStyle(body.figureStyle)
  })
  if (profile) {
    // Minimal uses journal geometry. Preserve the project-only name in the prompt.
    const preset = profile.stylePreset === 'minimal' ? 'journal' : profile.stylePreset
    const defaults = normalizeFigureStyle({
      stylePreset: preset, palette: legacyPaletteForProfile(profile), widthMm: profile.widthMm,
      minFontPt: profile.minFontPt, minStrokePt: profile.minStrokePt
    })
    return { ...defaults, ...style, ...(profile.lockMode === 'strict' && preset && { stylePreset: preset }) }
  }
  return style
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const hex = (channels) => '#' + channels.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')
const mix = (color, ratio, base = 255) => hex(rgb(color).map((x) => base + ratio * (x - base)))
const gray = (color) => {
  const [r, g, b] = rgb(color)
  return hex(Array(3).fill(0.2126 * r + 0.7152 * g + 0.0722 * b))
}

/** SVG units use an 18-unit reference body. Point sizes are independent of the
 * pixel tier. Consumers fit the whole design to the requested physical width. */
export function resolveFigureStyle(input = {}, visualProfile) {
  const profile = visualProfile === undefined ? undefined : normalizeProjectVisualProfile(visualProfile)
  const {
    stylePreset = 'journal',
    palette = 'tuyan',
    widthMm = 85,
    minFontPt = 6,
    minStrokePt = 0.25
  } = profile ? figureStyleForRequest({figureStyle:input, visualProfile:profile}) : normalizeFigureStyle(input)
  const preset = presets[stylePreset]
  const mono = stylePreset === 'grayscale' || palette === 'grayscale'
  const series = profile ? semanticPalette(profile.palettes.categorical) : getPublicationPalette(palette)
  const colors = series.colors.map((c) => (mono ? gray(c) : c))
  const bodyPt = Math.max(minFontPt, widthMm <= 90 ? 7.5 : widthMm <= 130 ? 8 : 9)
  const ink = mix(colors[0], 0.225, 20)
  const line = mix(colors[0], 0.47, 39)
  const thin = Math.max(preset.thin, (18 * minStrokePt) / minFontPt)
  const strong = Math.max(preset.strong, thin * 1.2)
  const roles = {}
  const accents = [2, 0, 5, 1, 3, 4, 0, 2, 0]
  FIGURE_NODE_ROLES.forEach((role, index) => {
    const accent = colors[accents[index] % colors.length]
    const emphasis = ['output', 'trainable', 'decision'].includes(role)
    const container = role === 'container'
    const dashed = role === 'frozen' || (container && preset.container === 'dashed')
    const ratio = container
      ? 0.045
      : mono
        ? [0.08, 0.16, 0.04, 0.28, 0.34, 0.21, 0.04, 0.12, 0.24][index]
        : preset.tint * (emphasis ? 1.45 : 1)
    roles[role] = Object.freeze({
      fill: mix(accent, ratio),
      stroke: mix(accent, 0.62, 42),
      accent,
      lineWidth: emphasis ? strong : thin,
      radius: preset.radius,
      dash: dashed ? (container ? '8 4' : '4 3') : mono && role === 'input' ? '2 2' : '',
      weight: container || emphasis || (preset.header && role === 'module') ? 700 : 400
    })
  })
  return Object.freeze({
    version: 1,
    stylePreset,
    palette,
    widthMm,
    minFontPt,
    minStrokePt,
    background: 'white',
    colors: Object.freeze(colors),
    text: ink,
    container: roles.container.fill,
    primary: roles.module.fill,
    secondary: roles.input.fill,
    accent: colors[1],
    roles: Object.freeze(roles),
    radius: preset.radius,
    headerBar: preset.header,
    strokes: Object.freeze({ thin, strong, color: line }),
    arrow: Object.freeze({
      length: preset.arrow,
      halfWidth: 2.15,
      inhibitionHalfWidth: 3.7,
      inhibitionDepth: 2.2,
      reversibleHalfWidth: 2.5,
      dash: '5 3',
      kinds: FIGURE_ARROW_KINDS
    }),
    typography: Object.freeze({
      family: 'Noto Sans',
      title: Object.freeze({ fontSize: 21, pt: (bodyPt * 21) / 18, weight: 700 }),
      body: Object.freeze({ fontSize: 18, pt: bodyPt, weight: 400 }),
      caption: Object.freeze({ fontSize: 16, pt: Math.max(minFontPt, (bodyPt * 16) / 18), weight: 400 }),
      latinItalic: true
    })
  })
}
export const createFigureStyleToken = resolveFigureStyle
