import { getPublicationPalette } from '../../../packages/figure-taxonomy/src/index.js'
import { FigureExportError } from './figure-export.js'
import { namedColors } from './svg-named-colors.js'
import { escapeXml, svgElements, type SvgElement } from './svg-semantic-layers.js'
import { validSvgSize, SVG_SIZE_ERROR } from './svg-source-limit.cjs'

export const CONNECTOR_KINDS = ['arrow', 'bidirectional', 'inhibition', 'reversible'] as const
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number]
export type SvgBBox = { x: number; y: number; width: number; height: number }
type Alignment = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
type Typography = {
  fontFamily?: string
  fontSize?: number
  fontWeight?: number | 'normal' | 'bold'
  fontStyle?: 'normal' | 'italic' | 'oblique'
  textAnchor?: 'start' | 'middle' | 'end'
}
export type SvgPatchOperation =
  | { op: 'setFill' | 'setStroke'; targetId: string; value: string }
  | { op: 'setStrokeWidth' | 'setOpacity'; targetId: string; value: number }
  | ({ op: 'setTypography'; targetId: string } & Typography)
  | { op: 'setText'; targetId: string; text: string }
  | { op: 'moveElement' | 'moveLabel'; targetId: string; dx: number; dy: number }
  | { op: 'setConnectorKind'; targetId: string; kind: ConnectorKind; dashed?: boolean }
  | { op: 'applyPalette'; targetIds: readonly string[]; palette: string; property?: 'fill' | 'stroke' }
  | {
      op: 'alignElements'
      targetIds: readonly string[]
      align: Alignment
      /** Pre-batch boxes, including the element transform, in shared parent coordinates. */
      bboxes: Readonly<Record<string, SvgBBox>>
    }

function reject(message: string): never {
  throw new FigureExportError(message)
}
function keys(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).some(k => typeof k !== 'string' || !allowed.includes(k) ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(value, k)!, 'value')))
    reject('Invalid SVG operation fields')
}
function number(value: number, min = -100_000, max = 100_000) {
  if (!Number.isFinite(value) || value < min || value > max) reject('Invalid SVG operation number')
  return value
}
function color(value: string) {
  if (typeof value !== 'string' || value.length > 32 ||
      !(/^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|none|transparent|currentColor)$/i.test(value) ||
        Object.hasOwn(namedColors, value.toLowerCase()))) reject('Invalid SVG color')
  return value
}
function connectorInk(attrs: Record<string, string>) {
  const raw = attrs.style?.match(/(?:^|;)\s*stroke\s*:\s*([^;!]+)/i)?.[1].trim() ?? attrs.stroke ?? ''
  if (Object.hasOwn(namedColors, raw.toLowerCase())) return namedColors[raw.toLowerCase()]
  if (/^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|none|transparent|currentColor)$/i.test(raw)) return raw
  return '#34495E'
}
const typeAttrs = {
  fontFamily: 'font-family', fontSize: 'font-size', fontWeight: 'font-weight',
  fontStyle: 'font-style', textAnchor: 'text-anchor'
} as const
const textTags = new Set(['text', 'tspan', 'textPath'])
const editable = new Set(['g', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'use', ...textTags])
const definitions = new Set(['defs', 'marker', 'clipPath', 'symbol', 'mask', 'pattern', 'linearGradient', 'radialGradient'])
const staticTags = new Set([
  'svg', ...editable, ...definitions, 'stop', 'title', 'desc', 'metadata', 'style'
])
const cssProperties = new Set((
  'fill fill-rule fill-opacity stroke stroke-width stroke-opacity stroke-linejoin stroke-linecap ' +
  'stroke-dasharray stroke-dashoffset stroke-miterlimit opacity color font font-family font-size ' +
  'font-weight font-style font-variant text-anchor dominant-baseline alignment-baseline letter-spacing ' +
  'word-spacing baseline-shift text-decoration vector-effect paint-order marker marker-start marker-mid ' +
  'marker-end clip-path clip-rule visibility display stop-color stop-opacity mask filter'
).split(' '))

function validate(op: SvgPatchOperation) {
  if (!op || typeof op !== 'object') reject('Invalid SVG operation')
  const single = (...fields: string[]) => keys(op, ['op', 'targetId', ...fields])
  switch (op.op) {
    case 'setFill':
    case 'setStroke':
      single('value')
      color(op.value)
      break
    case 'setStrokeWidth':
    case 'setOpacity':
      single('value')
      number(op.value, 0, op.op === 'setOpacity' ? 1 : 128)
      break
    case 'setText':
      single('text')
      if (typeof op.text !== 'string' || op.text.length > 4096 ||
          /[\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(op.text)) reject('Invalid SVG text')
      break
    case 'setTypography': {
      single(...Object.keys(typeAttrs))
      const { fontFamily, fontSize, fontWeight, fontStyle, textAnchor } = op
      if (!Object.keys(typeAttrs).some(k => Object.hasOwn(op, k)) ||
          Object.values(op).some(value => value === undefined)) reject('Missing SVG typography')
      if (fontFamily !== undefined && (typeof fontFamily !== 'string' || fontFamily.length > 160 ||
          !fontFamily.split(',').every(s => /^[-\p{L}\p{N} _]+$/u.test(s.trim()))))
        reject('Invalid SVG font family')
      if (fontSize !== undefined) number(fontSize, 1, 512)
      if (fontWeight !== undefined && !['normal','bold',100,200,300,400,500,600,700,800,900].includes(fontWeight))
        reject('Invalid SVG weight')
      if (fontStyle !== undefined && !['normal','italic','oblique'].includes(fontStyle)) reject('Invalid SVG font style')
      if (textAnchor !== undefined && !['start','middle','end'].includes(textAnchor)) reject('Invalid SVG anchor')
      break
    }
    case 'moveElement':
    case 'moveLabel':
      single('dx', 'dy')
      number(op.dx)
      number(op.dy)
      break
    case 'setConnectorKind':
      single('kind', 'dashed')
      if (!CONNECTOR_KINDS.includes(op.kind) || (op.dashed !== undefined && typeof op.dashed !== 'boolean'))
        reject('Invalid SVG connector')
      break
    case 'applyPalette':
      keys(op, ['op', 'targetIds', 'palette', 'property'])
      if (!getPublicationPalette(op.palette) || (op.property !== undefined && !['fill','stroke'].includes(op.property)))
        reject('Invalid publication palette or property')
      break
    case 'alignElements':
      keys(op, ['op', 'targetIds', 'align', 'bboxes'])
      if (!['left','centerX','right','top','centerY','bottom'].includes(op.align))
        reject('Invalid SVG alignment')
      break
    default:
      reject('Unsupported SVG operation')
  }
  const ids = 'targetIds' in op ? op.targetIds : [op.targetId]
  if (!Array.isArray(ids) || ids.length < (op.op === 'alignElements' ? 2 : 1) || ids.length > 256 ||
      new Set(ids).size !== ids.length) reject('Invalid SVG target selection')
  for (const id of ids) if (typeof id !== 'string' || !id.trim() || id.length > 200) reject('Invalid SVG target ID')
  if (op.op === 'alignElements') {
    keys(op.bboxes, ids)
    for (const id of ids) {
      if (!Object.hasOwn(op.bboxes, id)) reject('Missing SVG bounding box')
      const box = op.bboxes[id]
      keys(box, ['x', 'y', 'width', 'height'])
      number(box.x)
      number(box.y)
      number(box.width, 0)
      number(box.height, 0)
    }
  }
  return ids
}

// The packaged rasterizer treats SVG2 auto-start-reverse as a fixed 0°
// angle. Mirrored geometry with SVG1.1 auto works in both that renderer
// and browsers, including for vertical, diagonal and leftward edges.
export function connectorMarker(kind: ConnectorKind, id: string, ink: string, start = false) {
  if (!CONNECTOR_KINDS.includes(kind) || typeof id !== 'string' || !/^[-\w.]{1,128}$/.test(id))
    reject('Invalid marker identity')
  if (start && !hasStartMarker(kind)) reject('Unexpected start marker')
  const path = kind === 'inhibition' ? 'M7 0H9V10H7Z' :
    kind === 'reversible' ? (start ? 'M10 9L1 5H10Z' : 'M0 1L9 5H0Z') :
    start ? 'M10 1L1 5L10 9Z' : 'M0 1L9 5L0 9Z'
  return `<marker id="${id}" markerWidth="7" markerHeight="7" viewBox="0 0 10 10" refX="${start ? 1 : 9}" refY="5" markerUnits="strokeWidth" orient="auto"><path d="${path}" fill="${color(ink)}"/></marker>`
}
export function hasStartMarker(kind: ConnectorKind) {
  return kind === 'bidirectional' || kind === 'reversible'
}

const localReference = /^url\(\s*(["']?)#([-\w.:]+)\1\s*\)$/i
function inspectSource(svg: string) {
  if (!validSvgSize(svg)) reject(SVG_SIZE_ERROR)
  let elements: SvgElement[]
  try {
    elements = svgElements(svg)
  } catch {
    return reject('Malformed or unsafe SVG')
  }
  const root = elements[0]
  if (root?.name !== 'svg') reject('SVG root required')
  const objects = new Map<string, SvgElement>(), xml = new Map<string, SvgElement>()
  const children = new Set<SvgElement>(), locked = new Set<SvgElement>(), blocked = new Set<SvgElement>()
  const references: [string, boolean][] = []
  function property(key: string, value: string) {
    const marker = /^marker(?:-start|-mid|-end)?$/.test(key)
    if ((marker && value !== 'none') || /url\s*\(/i.test(value)) {
      const match = localReference.exec(value)
      if (!match) reject('Only local SVG references are allowed')
      references.push([match[2], marker])
    }
    if (/[\\@{}]|\/\*|(?:javascript|data|https?|file):|\/\/|(?:expression|var|image-set)\s*\(/i.test(value))
      reject('Unsafe SVG presentation')
  }
  function declarations(source: string) {
    for (const item of source.split(';')) {
      if (!item.trim()) continue
      const index = item.indexOf(':'), key = item.slice(0, index).trim().toLowerCase()
      if (index < 1 || !cssProperties.has(key)) reject('Unsupported SVG style')
      property(key, item.slice(index + 1).replace(/!\s*important\s*$/i, '').trim())
    }
  }
  let stylesheet = false
  for (const el of elements) {
    const a = el.attributes
    if (!staticTags.has(el.name) || (el !== root && el.name === 'svg')) reject('Unsupported SVG element')
    if (el.parent) {
      children.add(el.parent)
      if (blocked.has(el.parent) || definitions.has(el.parent.name)) blocked.add(el)
    }
    if (a['data-tuyan-locked'] === 'true' || a['data-tuyan-hidden'] === 'true') {
      for (let p: SvgElement | undefined = el; p; p = p.parent) locked.add(p)
      blocked.add(el)
    }
    if (a.id !== undefined) {
      if (!a.id || xml.has(a.id)) reject('Empty or duplicate SVG ID')
      xml.set(a.id, el)
    }
    const id = a['data-tuyan-id']
    if (id !== undefined) {
      if (!id.trim() || objects.has(id)) reject('Empty or duplicate data-tuyan-id')
      objects.set(id, el)
    }
    for (const [name, value] of Object.entries(a)) {
      if (name === 'xmlns' && value === 'http://www.w3.org/2000/svg' ||
          name === 'xmlns:xlink' && value === 'http://www.w3.org/1999/xlink') continue
      if (/^(?:on|xmlns)|^(?:src|base)$/i.test(name) ||
          (name.includes(':') && !['xlink:href','xml:space','xml:lang'].includes(name))) reject('Unsafe SVG attribute')
      if (name === 'href' || name === 'xlink:href') {
        if (!/^#[-\w.:]+$/.test(value)) reject('External SVG reference')
        references.push([value.slice(1), false])
      } else if (name === 'style') declarations(value)
      else if (!name.startsWith('data-')) property(name, value)
    }
    if (el.name === 'style') {
      stylesheet = true
      // Reject escaped selectors, at-rules, nested markup and entities, so
      // the declarations inspected here are exactly what a viewer receives.
      const css = el.openEnd === el.end ? '' : svg.slice(el.openEnd, svg.lastIndexOf('</', el.end - 1))
      const rules = css.split('}')
      if (/[\\@<>&]|\/\*/.test(css) || rules.pop()!.trim()) reject('Invalid SVG stylesheet')
      for (const rule of rules) {
        const parts = rule.split('{')
        if (parts.length !== 2 || !parts[0].trim()) reject('Invalid SVG selector')
        declarations(parts[1])
      }
    }
  }
  for (const [ref, marker] of references)
    if (!xml.has(ref) || (marker && xml.get(ref)?.name !== 'marker')) reject('Missing or invalid local reference')
  return { root, xml, objects, children, locked, blocked, stylesheet }
}

function aligned(boxes: SvgBBox[], align: Alignment) {
  const horizontal = ['left','centerX','right'].includes(align)
  const start = boxes.map(b => horizontal ? b.x : b.y)
  const end = boxes.map((b, i) => start[i] + (horizontal ? b.width : b.height))
  const min = Math.min(...start), max = Math.max(...end)
  return boxes.map((_, i) => {
    const delta = align === 'left' || align === 'top' ? min - start[i]
      : align === 'right' || align === 'bottom' ? max - end[i]
      : (min + max - start[i] - end[i]) / 2
    return horizontal ? { dx: delta, dy: 0 } : { dx: 0, dy: delta }
  })
}

type Edit = { attrs: Record<string, string>; text?: string; dx: number; dy: number; connector?: ConnectorKind }
const escaped = (s: string) => escapeXml(s).replace(/\r/g, '&#13;')
function opening(el: SvgElement, edit: Edit) {
  const attrs = Object.entries(edit.attrs).map(([key, value]) =>
    ` ${key}="${escaped(value).replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')}"`).join('')
  const close = el.openEnd === el.end && edit.text === undefined ? '/>' : '>'
  return '<' + el.name + attrs + close
}

/** Atomic, model-free edit. No caller-supplied fragments or selectors. Only
 * edited opening tags, leaf text and newly required markers are serialized. */
export function applySvgPatchOperations(svg: string, operations: readonly SvgPatchOperation[]) {
  if (!Array.isArray(operations) || !operations.length || operations.length > 64)
    reject('Expected 1–64 SVG operations')
  const document = inspectSource(svg)
  const edits = new Map<SvgElement, Edit>()
  function target(id: string) {
    const el = document.objects.get(id)
    if (!el || !el.parent || !editable.has(el.name)) reject('Missing or non-editable SVG target')
    if (document.blocked.has(el) || document.locked.has(el)) reject('Locked or protected SVG target')
    return el
  }
  function edit(el: SvgElement) {
    let state = edits.get(el)
    if (!state) {
      state = { attrs: { ...el.attributes }, dx: 0, dy: 0 }
      edits.set(el, state)
    }
    return state
  }
  function present(state: Edit, key: string, value: string) {
    const a = state.attrs
    a[key] = value
    // Inline editor styles override presentation attributes. Retain every
    // unrelated declaration and also override a font or marker shorthand.
    const items = (a.style ?? '').split(';').filter(s => s.trim())
    const keep = items.filter(s => s.split(':')[0].trim().toLowerCase() !== key)
    if (document.stylesheet || items.length !== keep.length ||
        keep.some(s => key.startsWith(s.split(':')[0].trim().toLowerCase() + '-')))
      a.style = [...keep, key + ':' + value + ' !important'].join(';')
  }
  function move(state: Edit, dx: number, dy: number) {
    state.dx = number(state.dx + dx)
    state.dy = number(state.dy + dy)
  }
  for (const operation of operations) {
    const op: SvgPatchOperation = operation
    const targets = validate(op).map(target)
    if (op.op === 'applyPalette') {
      const colors = getPublicationPalette(op.palette)!.colors
      targets.forEach((el, i) => present(edit(el), op.property ?? 'fill', colors[i % colors.length]))
      continue
    }
    if (op.op === 'alignElements') {
      const selected = new Set(targets)
      const parentTransform = (el: SvgElement) => {
        for (let p = el.parent; p; p = p.parent) {
          if (selected.has(p)) reject('Cannot align nested targets')
          if (p.attributes.transform || edits.get(p)?.dx || edits.get(p)?.dy) return p
        }
      }
      if (targets.some(el => parentTransform(el) !== parentTransform(targets[0])))
        reject('Alignment requires a common parent coordinate system')
      const boxes = targets.map((el, i) => {
        const { x, y, width, height } = op.bboxes[op.targetIds[i]]
        const { dx, dy } = edit(el)
        return { x: x + dx, y: y + dy, width, height }
      })
      aligned(boxes, op.align).forEach(({ dx, dy }, i) => move(edit(targets[i]), dx, dy))
      continue
    }
    const el = targets[0], state = edit(el)
    if (['setText','setTypography','moveLabel'].includes(op.op) && !textTags.has(el.name))
      reject('Expected an SVG text target')
    switch (op.op) {
      case 'setFill':
      case 'setStroke':
        present(state, op.op === 'setFill' ? 'fill' : 'stroke', op.value)
        break
      case 'setStrokeWidth':
      case 'setOpacity':
        present(state, op.op === 'setStrokeWidth' ? 'stroke-width' : 'opacity', String(op.value))
        break
      case 'setTypography':
        for (const k of Object.keys(typeAttrs) as (keyof Typography)[])
          if (op[k] !== undefined) present(state, typeAttrs[k], String(op[k]))
        break
      case 'setText':
        if (document.children.has(el)) reject('Cannot replace unselected text descendants')
        state.text = op.text
        break
      case 'moveLabel':
      case 'moveElement':
        move(state, op.dx, op.dy)
        break
      case 'setConnectorKind':
        if (!['path','polyline','line'].includes(el.name)) reject('Expected an SVG connector')
        state.connector = op.kind
        state.attrs['data-tuyan-arrow-kind'] = op.kind
        if (op.dashed !== undefined) {
          present(state, 'stroke-dasharray', op.dashed ? '6 4' : 'none')
          state.attrs['data-tuyan-dashed'] = String(op.dashed)
        }
        break
    }
  }

  const additions = new Map<string, string>(), markerCache = new Map<string, string>()
  function markerId(kind: ConnectorKind, ink: string, start = false) {
    const prefix = 'tuyan-' + kind + (start ? '-start' : '')
    const key = prefix + ':' + ink
    const cached = markerCache.get(key)
    if (cached) return cached
    for (let i = 0; ; i++) {
      const id = prefix + (i ? '-' + i : '')
      const current = document.xml.get(id)
      if (current && current.name !== 'marker') continue
      const marker = connectorMarker(kind, id, ink, start)
      const existing = current ? svg.slice(current.start, current.end) : additions.get(id)
      if (existing && existing !== marker) continue
      if (!existing) additions.set(id, marker)
      markerCache.set(key, id)
      return id
    }
  }
  // Recolor only our own generated heads. Never mutate a shared marker or
  // substitute an author's custom geometry on another selected path.
  function generatedConnector(a: Record<string, string>) {
    const kind = a['data-tuyan-arrow-kind'] as ConnectorKind
    if (!CONNECTOR_KINDS.includes(kind)) return
    function generated(start: boolean) {
      const ref = a[start ? 'marker-start' : 'marker-end']
      const id = localReference.exec(ref)?.[2]
      if (!id || !id.startsWith('tuyan-') || id.length > 128 || !/^[-\w.]+$/.test(id)) return false
      const el = document.xml.get(id)
      return el && svg.slice(el.start, el.end) === connectorMarker(kind, id, connectorInk(a), start)
    }
    if (generated(false) && (hasStartMarker(kind) ? generated(true) :
        !a['marker-start'] || a['marker-start'] === 'none')) return kind
  }
  const replacements: { start: number; end: number; value: string }[] = []
  const changedIds: string[] = []
  for (const [el, state] of edits) {
    const { attrs, dx, dy } = state
    if (dx || dy) attrs.transform = `translate(${dx} ${dy})` + (attrs.transform ? ' ' + attrs.transform : '')
    const stroke = connectorInk(attrs)
    const connector = state.connector ?? (stroke !== connectorInk(el.attributes) ? generatedConnector(el.attributes) : undefined)
    if (connector) {
      const url = 'url(#' + markerId(connector, stroke) + ')'
      const start = hasStartMarker(connector) ? 'url(#' + markerId(connector, stroke, true) + ')' : 'none'
      present(state, 'marker-start', start)
      present(state, 'marker-mid', 'none')
      present(state, 'marker-end', url)
    }
    if (state.text === undefined && Object.keys(attrs).every(k => attrs[k] === el.attributes[k])) continue
    const value = opening(el, state) + (state.text === undefined ? '' : escaped(state.text) + '</' + el.name + '>')
    const end = state.text === undefined ? el.openEnd : el.end
    if (svg.slice(el.start, end) !== value) {
      replacements.push({ start: el.start, end, value })
      changedIds.push(attrs['data-tuyan-id'])
    }
  }
  const at = document.root.openEnd
  if (additions.size) replacements.unshift({ start: at, end: at, value: '<defs>' + [...additions.values()].join('') + '</defs>' })
  const output: string[] = []
  let offset = 0
  for (const r of replacements.sort((a, b) => a.start - b.start)) {
    if (r.start < offset) reject('Overlapping SVG replacements')
    output.push(svg.slice(offset, r.start), r.value)
    offset = r.end
  }
  output.push(svg.slice(offset))
  const patched = output.join('')
  inspectSource(patched)
  return {
    svg: patched, appliedOps: operations.length, changedIds,
    summary: `已执行 ${operations.length} 步，修改 ${changedIds.length} 个对象。`
  }
}
