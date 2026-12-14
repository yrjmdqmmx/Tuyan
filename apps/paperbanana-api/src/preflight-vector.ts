import {
  identity,
  multiply,
  transform,
  textBounds,
  textOverlaps,
  type Matrix,
  type TextBounds
} from './text-geometry.js'
import { svgElements, type SvgElement } from './svg-semantic-layers.js'
import { namedColors } from './svg-named-colors.js'
import type { PreflightAutoFixOptions } from '../../../packages/types/src/index.js'

const units: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, in: 96, mm: 96 / 25.4, cm: 96 / 2.54 }
function length(value: string | undefined, emRelative = NaN, percentRelative = emRelative) {
  const m = value?.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|pt|pc|in|mm|cm|em|%)?$/i)
  if (!m) return NaN
  const unit = m[2]?.toLowerCase()
  return (
    Number(m[1]) * (unit === 'em' ? emRelative : unit === '%' ? percentRelative / 100 : units[unit || 'px'])
  )
}
export function paintHex(value: string): string | undefined {
  const s = value.trim().toLowerCase()
  if (Object.hasOwn(namedColors, s)) return namedColors[s].toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + [...s.slice(1)].map((c) => c + c).join('')
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{4}$/.test(s)) return s.endsWith('0') ? undefined : paintHex(s.slice(0, 4))
  if (/^#[0-9a-f]{8}$/.test(s)) return s.endsWith('00') ? undefined : s.slice(0, 7)
  const m = /^rgba?\(([^()]+)\)$/.exec(s)
  if (!m) return
  const channels = m[1].trim().split(/[\s,/]+/)
  if (channels.length < 3 || channels.length > 4 || (channels[3] && parseFloat(channels[3]) === 0)) return
  const values = channels.slice(0, 3).map((c) => Number(c.replace(/%$/, '')) * (c.endsWith('%') ? 2.55 : 1))
  if (values.every(Number.isFinite))
    return (
      '#' +
      values
        .map((c) =>
          Math.max(0, Math.min(255, Math.round(c)))
            .toString(16)
            .padStart(2, '0')
        )
        .join('')
    )
}

function box(el: SvgElement) {
  const a = el.attributes
  return a.viewBox
    ? a.viewBox
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [0, 0, length(a.width), length(a.height)]
}
type State = {
  matrix: Matrix
  viewportWidth: number
  viewportHeight: number
  font: number
  fixedFont: number
  weight: string
  slant: string
  anchor: string
  x: number
  y: number
  family: string
  strokeWidth: number
  stroke: string
  fill: string
  color: string
  hidden: boolean
  fillOpacity: number
  strokeOpacity: number
}
const defaults: State = {
  matrix: identity,
  viewportWidth: NaN,
  viewportHeight: NaN,
  font: 16,
  fixedFont: 16,
  weight: '400',
  slant: 'normal',
  anchor: 'start',
  x: 0,
  y: 0,
  family: 'sans-serif',
  strokeWidth: 1,
  stroke: 'none',
  fill: 'black',
  color: 'black',
  hidden: false,
  fillOpacity: 1,
  strokeOpacity: 1
}
const shapes = new Set([
  'rect',
  'line',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'path',
  'text',
  'tspan',
  'textPath',
  'use'
])
export function auditVector(
  svg: string,
  widthPt: number,
  minFont: number,
  minStroke: number,
  fix?: PreflightAutoFixOptions,
  layerHeightPt?: number
) {
  const elements = svgElements(svg, false, true),
    root = elements[0],
    bounds = box(root)
  const declared = length(root.attributes.height) / length(root.attributes.width)
  const heightPt =
    layerHeightPt ?? widthPt * (Number.isFinite(declared) && declared > 0 ? declared : bounds[3] / bounds[2])
  // Publication export fits both the outer document and each placed SVG
  // with xMidYMid meet. Auto-fix must measure the same physical font size.
  const scale = Math.min(widthPt / bounds[2], heightPt / bounds[3])
  const states = new Map<SvgElement, State>(),
    colors = new Set<string>(),
    families = new Set<string>()
  const measuredText: TextBounds[] = [],
    fixedText: TextBounds[] = []
  const sizes: number[] = [],
    strokes: number[] = [],
    labels: string[] = [],
    images: { data: string; dpi: number }[] = []
  const edits: { start: number; end: number; value: string }[] = [],
    applied = new Set<string>()
  const hasCss = elements.some((e) => e.name === 'style')
  let uncertain = hasCss,
    white = false,
    paintSeen = false
  for (const el of elements) {
    const a = el.attributes,
      parent = states.get(el.parent!) || defaults
    const important = new Set<string>()
    const style = Object.fromEntries(
      (a.style || '')
        .split(';')
        .map((item) => item.split(/:(.*)/s).slice(0, 2))
        .filter((item) => item.length === 2)
        .map(([k, v]) => {
          const key = k.trim().toLowerCase()
          if (/!\s*important\s*$/i.test(v)) important.add(key)
          return [key, v.replace(/!\s*important\s*$/i, '').trim()]
        })
    )
    const attrs = { ...a, ...style }
    const inherited = (k: string) => (attrs[k] && attrs[k] !== 'inherit' ? attrs[k] : undefined)
    let mat = multiply(
      el.parent ? parent.matrix : [scale, 0, 0, scale, -bounds[0] * scale, -bounds[1] * scale],
      transform(attrs.transform || '')
    )
    // Composed sources fill their panel with a nested width/height of 100%.
    // Resolve each percentage in the parent's user space before scaling to pt.
    let viewportWidth = el.parent ? parent.viewportWidth : bounds[2]
    let viewportHeight = el.parent ? parent.viewportHeight : bounds[3]
    if (el.parent && el.name === 'svg') {
      const width = length(a.width || '100%', parent.font, viewportWidth)
      const height = length(a.height || '100%', parent.font, viewportHeight)
      const [vx, vy, w, h] = a.viewBox ? box(el) : [0, 0, width, height]
      let x = width / w,
        y = height / h
      const alignment = a.preserveAspectRatio ?? 'xMidYMid meet'
      if (alignment !== 'none') x = y = alignment.includes('slice') ? Math.max(x, y) : Math.min(x, y)
      const dx =
        length(a.x || '0', parent.font, viewportWidth) -
        vx * x +
        (width - w * x) * (alignment.includes('xMin') ? 0 : alignment.includes('xMax') ? 1 : 0.5)
      const dy =
        length(a.y || '0', parent.font, viewportHeight) -
        vy * y +
        (height - h * y) * (alignment.includes('YMin') ? 0 : alignment.includes('YMax') ? 1 : 0.5)
      mat = multiply(mat, [x, 0, 0, y, dx, dy])
      viewportWidth = w
      viewportHeight = h
    }
    const viewportDiag = Math.hypot(viewportWidth, viewportHeight) / Math.SQRT2
    const font = inherited('font-size') ? length(attrs['font-size'], parent.font) : parent.font
    const fixedFont = inherited('font-size') ? length(attrs['font-size'], parent.fixedFont) : parent.fixedFont
    const strokeWidth = inherited('stroke-width')
      ? length(attrs['stroke-width'], font, viewportDiag)
      : parent.strokeWidth
    const state: State = {
      matrix: mat,
      weight: inherited('font-weight') ?? parent.weight,
      slant: inherited('font-style') ?? parent.slant,
      anchor: inherited('text-anchor') ?? parent.anchor,
      x:
        (a.x ? length(a.x, font, viewportWidth) : el.name === 'tspan' ? parent.x : 0) +
        length(a.dx || '0', font, viewportWidth),
      y:
        (a.y ? length(a.y, font, viewportHeight) : el.name === 'tspan' ? parent.y : 0) +
        length(a.dy || '0', font, viewportHeight),
      viewportWidth,
      viewportHeight,
      font,
      fixedFont,
      strokeWidth,
      family: inherited('font-family') ?? parent.family,
      color: inherited('color') ?? parent.color,
      stroke: inherited('stroke') ?? parent.stroke,
      fill: inherited('fill') ?? parent.fill,
      fillOpacity: Number(inherited('fill-opacity') ?? parent.fillOpacity),
      strokeOpacity: Number(inherited('stroke-opacity') ?? parent.strokeOpacity),
      hidden:
        parent.hidden ||
        ['defs', 'symbol', 'clipPath', 'marker', 'pattern'].includes(el.name) ||
        attrs.display === 'none' ||
        attrs.visibility === 'hidden' ||
        Number(attrs.opacity) === 0
    }
    states.set(el, state)
    if (state.hidden) continue
    if (el.name === 'use' || attrs['font'] || (style.transform && !a.transform)) uncertain = true
    const changes: Record<string, string> = {}
    const maybeFix = (
      attr: string,
      target: number | undefined,
      scale: number,
      actual: number,
      id: string
    ) => {
      if (!hasCss && target && actual + 1e-8 < target && scale > 0 && Number.isFinite(scale)) {
        changes[attr] = String(Math.ceil((target / scale) * 1e8) / 1e8)
        applied.add(id)
      }
    }
    if (shapes.has(el.name)) {
      for (const [paint, opacity] of [
        [state.fill, state.fillOpacity],
        [state.stroke, state.strokeOpacity]
      ] as const) {
        const hex = paintHex(paint.toLowerCase() === 'currentcolor' ? state.color : paint)
        if (hex && opacity > 0) colors.add(hex)
      }
      if (state.stroke !== 'none' && state.strokeOpacity > 0 && strokeWidth > 0) {
        // Least singular value gives the conservative minimum under anisotropic scaling.
        const [a, b, c, d] = mat,
          sum = a * a + b * b + c * c + d * d,
          det = Math.abs(a * d - b * c)
        const max = Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2)
        const scale = det / max,
          pt = strokeWidth * scale
        if (Number.isFinite(pt) && !attrs['vector-effect']) {
          strokes.push(pt)
          maybeFix('stroke-width', fix?.minStrokePt, scale, pt, 'widen-thin-strokes')
        } else uncertain = true
      } else if (state.stroke !== 'none' && !Number.isFinite(strokeWidth)) uncertain = true
    }
    if (el.directText?.trim()) {
      const scale = Math.hypot(mat[2], mat[3]),
        pt = font * scale
      if (Number.isFinite(pt)) {
        sizes.push(pt)
        maybeFix('font-size', fix?.scaleMinFontPt, scale, pt, 'scale-min-font')
        // An enlarged parent must not enlarge an already-legible relative-size span.
        if (fix?.scaleMinFontPt && !hasCss && font !== fixedFont && !changes['font-size'])
          changes['font-size'] = String(font)
        if (changes['font-size']) state.fixedFont = Number(changes['font-size'])
        if (font >= 0 && [state.x, state.y, ...mat].every(Number.isFinite)) {
          const original = textBounds(el.directText, mat, state.x, state.y, state)
          measuredText.push(original)
          if (fix?.scaleMinFontPt)
            fixedText.push(
              font === state.fixedFont
                ? original
                : textBounds(el.directText, mat, state.x, state.y, { ...state, font: state.fixedFont })
            )
        }
      } else uncertain = true
      state.family.split(',').forEach((f) => families.add(f.trim().replace(/^['"]|['"]$/g, '')))
      const panel = /^\(?([A-Za-z])(?:[.)])?$/.exec(el.directText.trim())
      if (panel) labels.push(panel[1])
    }
    if (el.name === 'image') {
      const href = a.href || a['xlink:href']
      if (href?.startsWith('data:image/png;base64,')) {
        const data = href.slice(22),
          header = Buffer.from(data.slice(0, 36), 'base64')
        if (header.length >= 24) {
          let x = length(a.width) / header.readUInt32BE(16),
            y = length(a.height) / header.readUInt32BE(20)
          if (a.preserveAspectRatio !== 'none')
            x = y = a.preserveAspectRatio?.includes('slice') ? Math.max(x, y) : Math.min(x, y)
          const dpi = 72 / Math.max(x * Math.hypot(mat[0], mat[1]), y * Math.hypot(mat[2], mat[3]))
          images.push({ data, dpi })
        }
      }
    }
    if (
      !paintSeen &&
      (el.parent === root ||
        (el.parent?.parent === root &&
          el.parent.name === 'g' &&
          el.parent.attributes['data-tuyan-layer'] === 'background' &&
          Object.keys(el.parent.attributes).every((k) => ['data-tuyan-layer', 'id'].includes(k)))) &&
      el.name === 'rect' &&
      !a.transform &&
      !attrs.rx &&
      !attrs.ry &&
      Number(a.x || 0) === bounds[0] &&
      Number(a.y || 0) === bounds[1] &&
      length(a.width, bounds[2]) >= bounds[2] &&
      length(a.height, bounds[3]) >= bounds[3] &&
      paintHex(state.fill) === '#ffffff' &&
      Number(attrs.opacity ?? 1) === 1 &&
      state.fillOpacity === 1
    )
      white = true
    if (shapes.has(el.name) || el.name === 'image') paintSeen = true
    if (Object.keys(changes).length) {
      // Change only presentation values. Re-serializing unrelated attributes can
      // change entity-encoded whitespace or data attached to the same element.
      let tag = svg.slice(el.start, el.openEnd)
      const extra: Record<string, string> = { ...changes }
      tag = tag.replace(/(\s+)([^\s=/>]+)(\s*=\s*)(["'])([\s\S]*?)\4/g, (raw, ws, key, eq, q, value) => {
        if (key === 'style') {
          const suffix = Object.entries(changes)
            .filter(([k]) => Object.hasOwn(style, k))
            .map(([k, v]) => {
              delete extra[k]
              return k + ':' + v + (important.has(k) ? ' !important' : '')
            })
            .join(';')
          return suffix ? ws + key + eq + q + value + ';' + suffix + q : raw
        }
        if (!Object.hasOwn(changes, key) || Object.hasOwn(style, key)) return raw
        delete extra[key]
        return ws + key + eq + q + changes[key] + q
      })
      const attrs = Object.entries(extra)
        .map(([k, v]) => ' ' + k + '="' + v + '"')
        .join('')
      tag = tag.replace(/\/?>$/, (end) => attrs + end)
      edits.push({ start: el.start, end: el.openEnd, value: tag })
    }
  }
  if (fix?.whiteBackground && !hasCss && !white) {
    const [x, y, w, h] = bounds
    const rect =
      '<rect data-tuyan-document-background="true" x="' +
      x +
      '" y="' +
      y +
      '" width="' +
      w +
      '" height="' +
      h +
      '" fill="#ffffff"/>'
    if (svg[root.openEnd - 2] === '/')
      edits.push({ start: root.openEnd - 2, end: root.openEnd, value: '>' + rect + '</' + root.name + '>' })
    else edits.push({ start: root.openEnd, end: root.openEnd, value: rect })
    applied.add('flatten-white-background')
  }
  let cursor = 0
  const parts = edits
    .sort((a, b) => a.start - b.start)
    .flatMap((e) => {
      const prefix = svg.slice(cursor, e.start)
      cursor = e.end
      return [prefix, e.value]
    })
  return {
    measuredText,
    textOverlapWarnings: applied.has('scale-min-font') ? textOverlaps(fixedText, measuredText) : [],
    typography: {
      textCount: sizes.length,
      minFontPt: sizes.length ? Math.min(...sizes) : null,
      maxFontPt: sizes.length ? Math.max(...sizes) : null,
      fontFamilies: [...families],
      smallTextCount: sizes.filter((n) => n + 1e-7 < minFont).length,
      minRequiredPt: minFont
    },
    strokes: {
      strokedCount: strokes.length,
      minStrokePt: strokes.length ? Math.min(...strokes) : null,
      thinStrokeCount: strokes.filter((n) => n + 1e-7 < minStroke).length,
      minRequiredPt: minStroke
    },
    panelLabels: {
      labels,
      consistent: !(labels.some((l) => l === l.toUpperCase()) && labels.some((l) => l === l.toLowerCase()))
    },
    hasWhiteBackground: hasCss ? null : white,
    colors: [...colors],
    images,
    heightMm: (heightPt * 25.4) / 72,
    uncertain,
    fixed: edits.length ? parts.join('') + svg.slice(cursor) : svg,
    applied: [...applied]
  }
}
