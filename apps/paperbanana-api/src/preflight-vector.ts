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
import { svgViewport } from './figure-export/viewport.cjs'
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
type PanelCandidate = { label: string; explicit: boolean; sizeIndex: number }
function panelSummary(candidates: PanelCandidate[]) {
  // Determine the contiguous prefix before checking case, so A,b,C is not
  // silently turned into a consistent sequence. Axis labels can interleave it.
  const ordinal = (label: string) => label.toLowerCase().charCodeAt(0) - 97
  const seen = new Set(candidates.map(({label}) => ordinal(label)))
  let end = 0
  while (seen.has(end)) end++
  const visible = candidates
    .filter(({label, explicit}) => explicit || ordinal(label) < end || !/^[xyzXYZtnprkijmuvCHON]$/.test(label))
  const labels = visible.map(({label}) => label)
  const panelIndexes = new Set(visible.filter(p => p.explicit || end >= 2).map(p => p.sizeIndex))
  return {panelIndexes, labels, consistent: !(labels.some(l => /[A-Z]/.test(l)) && labels.some(l => /[a-z]/.test(l))) }
}

type Offset = [number, number]
function backgroundOffset(parent: Offset | undefined, attrs: Record<string,string>): Offset | undefined {
  if (!parent || attrs['clip-path'] || attrs.mask || attrs.filter || Number(attrs.opacity ?? 1) !== 1) return
  if (!attrs.transform || attrs.transform === 'none') return parent
  let [x, y] = parent
  const transforms = attrs.transform.trim().split(/(?<=\))[\s,]*(?=[a-z])/i)
  for (const transform of transforms) {
    const match = /^(translate|matrix)\s*\(([^()]+)\)$/.exec(transform)
    if (!match || !match[2].trim()) return
    const args = match[2].trim().split(/[\s,]+/).map(Number)
    if (!args.every(Number.isFinite)) return
    if (match[1] === 'matrix') {
      if (args.length !== 6 || !identity.slice(0, 4).every((n, i) => n === args[i])) return
      x += args[4]
      y += args[5]
    } else {
      if (args.length > 2) return
      x += args[0]
      y += args[1] ?? 0
    }
  }
  return [x, y]
}
function opaqueWhite(fill: string) {
  const value = fill.trim().toLowerCase()
  if (paintHex(value) !== '#ffffff') return false
  if (value.startsWith('#')) return /^#(?:fff|ffff|ffffff|ffffffff)$/.test(value)
  const alpha = value.match(/^rgba?\(([^()]*)\)$/)?.[1].trim().split(/[\s,/]+/)[3]
  return alpha === undefined || alpha === '100%' || Number(alpha) === 1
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
  backgroundOffset?: Offset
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
  strokeOpacity: 1,
  backgroundOffset: [0, 0]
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
  const declaredWidth = length(root.attributes.width), declaredHeight = length(root.attributes.height)
  const declared = declaredHeight / declaredWidth
  const heightPt =
    layerHeightPt ?? widthPt * (Number.isFinite(declared) && declared > 0 ? declared : bounds[3] / bounds[2])
  const { sx, sy, frame } = svgViewport(bounds, widthPt, heightPt, root.attributes.preserveAspectRatio)
  const states = new Map<SvgElement, State>(),
    colors = new Set<string>(),
    families = new Set<string>(),
    primaryFamilies = new Set<string>()
  const measuredText: TextBounds[] = [],
    fixedText: TextBounds[] = []
  const sizes: number[] = [],
    strokes: number[] = [],
    panels: PanelCandidate[] = [],
    images: { data: string; dpi: number; maxDpi: number }[] = []
  const edits: { start: number; end: number; value: string }[] = [],
    applied = new Set<string>()
  const hasCss = elements.some((e) => e.name === 'style')
  let maxStrokePt = 0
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
      el.parent ? parent.matrix : [sx, 0, 0, sy, -frame.x * sx, -frame.y * sy],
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
      const nested = svgViewport([vx, vy, w, h], width, height, a.preserveAspectRatio)
      const dx = length(a.x || '0', parent.font, viewportWidth) - nested.frame.x * nested.sx
      const dy = length(a.y || '0', parent.font, viewportHeight) - nested.frame.y * nested.sy
      mat = multiply(mat, [nested.sx, 0, 0, nested.sy, dx, dy])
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
      backgroundOffset: !paintSeen && (el === root || el.name === 'g' || el.name === 'rect')
        ? backgroundOffset(parent.backgroundOffset, attrs) : undefined,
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
          maxStrokePt = Math.max(maxStrokePt, strokeWidth * max)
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
      state.family.split(',').forEach((f, index) => {
        const family = f.trim().replace(/^['"]|['"]$/g, '')
        families.add(family)
        if (!index) primaryFamilies.add(family)
      })
      const text = el.directText.trim()
      const panel = /^(?:\(([A-Za-z])\)|([A-Za-z])[.)]?)$/.exec(text)
      if (panel) panels.push({ label: panel[1] || panel[2], explicit: text.length > 1, sizeIndex: sizes.length - 1 })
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
          const horizontal = 72 / (x * Math.hypot(mat[0], mat[1]))
          const vertical = 72 / (y * Math.hypot(mat[2], mat[3]))
          images.push({data, dpi:Math.min(horizontal,vertical), maxDpi:Math.max(horizontal,vertical)})
        }
      }
    }
    if (state.backgroundOffset && el.name === 'rect' && !attrs.rx && !attrs.ry &&
        opaqueWhite(state.fill) && state.fillOpacity === 1) {
      const x = length(attrs.x || '0', font, bounds[2]) + state.backgroundOffset[0]
      const y = length(attrs.y || '0', font, bounds[3]) + state.backgroundOffset[1]
      white = x <= frame.x + 1e-8 && y <= frame.y + 1e-8 &&
        x + length(attrs.width, font, bounds[2]) >= frame.x + frame.width - 1e-8 &&
        y + length(attrs.height, font, bounds[3]) >= frame.y + frame.height - 1e-8
    }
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
    const rect = ({ x, y, width, height }: typeof frame) =>
      '<rect data-tuyan-document-background="true" x="' + x + '" y="' + y + '" width="' + width +
      '" height="' + height + '" fill="#ffffff" fill-opacity="1" stroke="none"/>'
    const offset = states.get(root)!.backgroundOffset
    if (!offset || offset[0] || offset[1]) {
      // A background inside a clipped/transformed root would inherit the same
      // restriction. Keep the original markup intact in its own viewport.
      const width = declaredWidth || declaredHeight * bounds[2] / bounds[3] || bounds[2]
      const height = declaredHeight || declaredWidth * bounds[3] / bounds[2] || bounds[3]
      const outer = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
        '" viewBox="0 0 ' + width + ' ' + height + '">' + rect({ x: 0, y: 0, width, height })
      edits.push({ start: root.start, end: root.start, value: outer }, { start: root.end, end: root.end, value: '</svg>' })
    } else if (svg[root.openEnd - 2] === '/')
      edits.push({ start: root.openEnd - 2, end: root.openEnd, value: '>' + rect(frame) + '</' + root.name + '>' })
    else edits.push({ start: root.openEnd, end: root.openEnd, value: rect(frame) })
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
  const { panelIndexes, ...panelLabels } = panelSummary(panels)
  const ordinarySizes = sizes.filter((_, index) => !panelIndexes.has(index))
  return {
    measuredText,
    textOverlapWarnings: applied.has('scale-min-font') ? textOverlaps(fixedText, measuredText) : [],
    ordinaryMaxFontPt: ordinarySizes.length ? Math.max(...ordinarySizes) : null,
    maxStrokePt: strokes.length ? maxStrokePt : null,
    primaryFamilies: [...primaryFamilies],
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
    panelLabels,
    hasWhiteBackground: hasCss ? null : white,
    colors: [...colors],
    images,
    heightMm: (heightPt * 25.4) / 72,
    uncertain,
    fixed: edits.length ? parts.join('') + svg.slice(cursor) : svg,
    applied: [...applied]
  }
}
