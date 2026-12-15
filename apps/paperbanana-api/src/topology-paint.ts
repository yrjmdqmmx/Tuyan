import {
  FIGURE_ARROW_KINDS,
  FIGURE_NODE_ROLES,
  type FigureArrowKind,
  type FigureNodeRole,
  type FigureStyleToken
} from '../../../packages/figure-taxonomy/src/figure-style.js'
import { escapeXml } from './svg-semantic-layers.js'

export type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }
export type SemanticEdge = {
  id: string
  source: string
  target: string
  arrowKind?: FigureArrowKind
  dashed?: boolean
}
export const round = (n: number) => Math.round(n * 1000) / 1000
export function roleOf(node: { role?: string; semanticRole?: string; shape?: string }): FigureNodeRole {
  const role = node.semanticRole ?? node.role
  if (role && FIGURE_NODE_ROLES.includes(role as FigureNodeRole)) return role as FigureNodeRole
  if (node.shape === 'diamond' || node.shape === 'decision') return 'decision'
  if (['database', 'stack', 'container'].includes(node.shape || '')) return node.shape as FigureNodeRole
  if (role === 'initial') return 'input'
  if (role === 'terminal') return 'output'
  return 'module'
}
export function validEdgeStyle(edge: SemanticEdge) {
  return (
    (edge.arrowKind === undefined || FIGURE_ARROW_KINDS.includes(edge.arrowKind)) &&
    (edge.dashed === undefined || typeof edge.dashed === 'boolean')
  )
}
export const REVERSIBLE_OFFSET = 1.25
// ELK distributes unconstrained ports along the full side of the box. Size
// the straight part for even the busiest side, including both shifted shafts
// of a reversible edge. The inspector still checks the actual drawn boundary.
export function portFloor(
  id: string,
  radius: number,
  edges: Pick<SemanticEdge, 'source' | 'target' | 'arrowKind'>[],
  token: FigureStyleToken
) {
  let degree = 0
  let inset = radius
  for (const edge of edges) {
    const ports = Number(edge.source === id) + Number(edge.target === id)
    degree += ports // A self loop needs a port at each end.
    if (ports && edge.arrowKind === 'reversible') inset = radius + REVERSIBLE_OFFSET * token.strokes.strong
  }
  return Math.ceil((degree + 1) * inset)
}
export function routeSpacing(token: FigureStyleToken, edges: Pick<SemanticEdge, 'arrowKind'>[]) {
  // Shifting both legs of a bend shortens one of the two end segments.
  const shift = edges.some((e) => e.arrowKind === 'reversible') ? REVERSIBLE_OFFSET : 0
  const min = Math.max(10, Math.ceil((token.arrow.length + shift) * token.strokes.strong + 0.01))
  return {
    'elk.layered.spacing.edgeNodeBetweenLayers': String(min),
    'elk.layered.spacing.edgeEdgeBetweenLayers': String(min)
  }
}

export function attrs(values: Record<string, string | number>) {
  return Object.entries(values)
    .map(([name, value]) => name + '="' + escapeXml(String(value)) + '"')
    .join(' ')
}
export const labelIdentity = (kind: 'node' | 'edge', id: string) => ({
  ['data-tuyan-' + kind]: id,
  'data-tuyan-part': 'label'
})
export function nodePaint(
  node: { id: string; role?: string; semanticRole?: string; shape?: string },
  token: FigureStyleToken,
  scale = 1
) {
  const role = roleOf(node)
  const style = token.roles[role]
  return {
    'data-tuyan-node': node.id,
    'data-tuyan-part': 'shape',
    'data-tuyan-role': role,
    ...(node.shape === 'initial'
      ? { fill: token.strokes.color }
      : {
          fill: style.fill,
          stroke: style.stroke,
          'stroke-width': round(style.lineWidth * scale),
          ...(style.dash ? { 'stroke-dasharray': scaledDash(style.dash, scale) } : {})
        })
  }
}
// Strict diagrams retain the source shape and its exact port boundary.
// The title bar and role symbols fit inside that shape. The inspector
// reconstructs the entire primitive, so arbitrary paths cannot be injected.
type ModuleNode = { id: string; shape: string; role?: string; semanticRole?: string }
export function nodeDetailLayout(node: ModuleNode, token: FigureStyleToken) {
  const role = roleOf(node)
  if (node.shape === 'process') {
    if (role === 'database' || role === 'stack') return { kind: role, extraWidth: 26, extraHeight: 0 }
    if (token.headerBar && ['container', 'module', 'trainable', 'frozen'].includes(role))
      return { kind: 'header', extraWidth: 0, extraHeight: 6 }
  }
  return { kind: '', extraWidth: 0, extraHeight: 0 }
}
export function nodeDetail(node: ModuleNode, token: FigureStyleToken, box: Box, scale: number) {
  const { kind } = nodeDetailLayout(node, token)
  if (!kind) return
  const theme = token.roles[roleOf(node)]
  const identity = { 'data-tuyan-node': node.id, 'data-tuyan-part': 'shape', 'data-tuyan-decoration': kind }
  if (kind === 'header')
    return {
      tag: 'rect',
      paint: {
        ...identity,
        x: round(box.x + 3 * scale),
        y: round(box.y + 2.5 * scale),
        width: round(box.width - 6 * scale),
        height: round(4 * scale),
        rx: round(1.5 * scale),
        fill: theme.stroke
      }
    }
  const x = (d: number) => round(box.x + (12 + d) * scale)
  const y = (d: number) => round(box.y + box.height / 2 + d * scale)
  const point = (a: number, b: number) => x(a) + ' ' + y(b)
  const d =
    kind === 'stack'
      ? 'M' +
        point(0, -4) +
        ' L' +
        point(9, -9) +
        ' L' +
        point(18, -4) +
        ' L' +
        point(9, 1) +
        ' Z ' +
        'M' +
        point(0, 0) +
        ' L' +
        point(9, 5) +
        ' L' +
        point(18, 0) +
        ' M' +
        point(0, 4) +
        ' L' +
        point(9, 9) +
        ' L' +
        point(18, 4)
      : 'M' +
        point(0, -6) +
        ' C' +
        point(0, -11) +
        ' ' +
        point(18, -11) +
        ' ' +
        point(18, -6) +
        ' L' +
        point(18, 6) +
        ' C' +
        point(18, 11) +
        ' ' +
        point(0, 11) +
        ' ' +
        point(0, 6) +
        ' Z M' +
        point(0, -6) +
        ' C' +
        point(0, -1) +
        ' ' +
        point(18, -1) +
        ' ' +
        point(18, -6)
  return {
    tag: 'path',
    paint: {
      ...identity,
      d,
      fill: 'none',
      stroke: theme.stroke,
      'stroke-width': round(token.strokes.thin * scale)
    }
  }
}
function scaledDash(dash: string, scale: number) {
  return dash
    .split(' ')
    .map((n) => round(+n * scale))
    .join(' ')
}
const hasStart = (edge: SemanticEdge) => edge.arrowKind === 'bidirectional' || edge.arrowKind === 'reversible'
// Explicit backwards markers (orient=auto) work in SVG 1.1, resvg and svg-to-pdfkit.
// A reversible pair has two asymmetric harpoons; inhibition is a rectangular bar.
// Non-triangles remain editable vector silhouettes in the PPTX writer.
export function markerDefs(edges: SemanticEdge[], token: FigureStyleToken) {
  if (!edges.length) return ''
  if (edges.some((e) => !/^[-\w]{1,128}$/.test(e.id) || !validEdgeStyle(e)))
    throw Error('Invalid marker identity or style')
  function marker(e: SemanticEdge, start: boolean) {
    const x = start ? 1 : 7,
      y = 4,
      sign = start ? -1 : 1
    const back = round(x - sign * token.arrow.length),
      {
        halfWidth: half,
        inhibitionDepth: bar,
        inhibitionHalfWidth: reach,
        reversibleHalfWidth: harpoon
      } = token.arrow
    const points =
      e.arrowKind === 'inhibition'
        ? [
            [x - bar, y - reach],
            [x, y - reach],
            [x, y + reach],
            [x - bar, y + reach]
          ]
        : e.arrowKind === 'reversible'
          ? [
              [x, y],
              [back, y - sign * harpoon],
              [back, y - sign * 1.3],
              [x - sign * 1.6, y]
            ]
          : [
              [x, y],
              [back, y - half],
              [back, y + half]
            ]
    const coords = points.map(([a, b]) => round(a) + ',' + round(b)).join(' ')
    const suffix = (start ? 'Back_' : '_') + e.id
    return (
      '<marker id="marker' +
      suffix +
      '" markerUnits="strokeWidth" markerWidth="8" markerHeight="8" viewBox="0 0 8 8" refX="' +
      x +
      '" refY="4" orient="auto" overflow="visible"><polygon id="arrow' +
      suffix +
      '" points="' +
      coords +
      '" fill="' +
      token.strokes.color +
      '"/></marker>'
    )
  }
  return (
    '<defs>' + edges.map((e) => marker(e, false) + (hasStart(e) ? marker(e, true) : '')).join('') + '</defs>'
  )
}
export function edgePaint(e: SemanticEdge, token: FigureStyleToken, scale = 1, reverse = false) {
  return {
    fill: 'none',
    stroke: token.strokes.color,
    'stroke-width': round(token.strokes.strong * scale),
    'data-tuyan-edge': e.id,
    'data-tuyan-from': e.source,
    'data-tuyan-to': e.target,
    'data-tuyan-arrow-kind': e.arrowKind || 'arrow',
    'data-tuyan-part': reverse ? 'return' : 'shaft',
    ...(e.dashed ? { 'stroke-dasharray': scaledDash(token.arrow.dash, scale) } : {}),
    ...(e.arrowKind === 'bidirectional' || reverse
      ? { 'marker-start': 'url(#markerBack_' + e.id + ')' }
      : {}),
    ...(!reverse ? { 'marker-end': 'url(#marker_' + e.id + ')' } : {})
  }
}
export function pathData(points: Point[]) {
  return points.map((p, i) => (i ? 'L' : 'M') + round(p.x) + ' ' + round(p.y)).join(' ')
}
// Each orthogonal bend is the intersection of its two shifted segments.
export function offsetRoute(points: Point[], shift: number) {
  return points.map((point, i) => {
    const a = points[i - 1] || point,
      b = points[i + 1] || point
    return {
      x: round(point.x + Math.sign(b.y - a.y) * shift),
      y: round(point.y - Math.sign(b.x - a.x) * shift)
    }
  })
}
export function portBoundary(node: Box & { shape: string }, port: Point, neighbor: Point): Point {
  if (!['diamond', 'decision', 'initial'].includes(node.shape)) return port
  const cx = node.x + node.width / 2,
    cy = node.y + node.height / 2,
    rx = node.width / 2,
    ry = node.height / 2
  const extent = (r: number) => (node.shape === 'initial' ? Math.sqrt(1 - r * r) : 1 - r)
  if (Math.abs(port.x - neighbor.x) < 0.1) {
    const dy = ry * extent(Math.min(1, Math.abs(port.x - cx) / rx))
    return { x: port.x, y: cy + (port.y < cy ? -dy : dy) }
  }
  const dx = rx * extent(Math.min(1, Math.abs(port.y - cy) / ry))
  return { x: cx + (port.x < cx ? -dx : dx), y: port.y }
}
type Endpoint = Box & { shape: string }
export function connect(
  e: SemanticEdge,
  points: Point[],
  token: FigureStyleToken,
  scale = 1,
  from?: Endpoint,
  to?: Endpoint
) {
  if (
    !/^[-\w]{1,128}$/.test(e.id) ||
    !validEdgeStyle(e) ||
    points.length < 2 ||
    !points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  )
    throw Error('Invalid edge style or route')
  const path = (reverse: boolean) => {
    const paint = edgePaint(e, token, scale, reverse)
    const route =
      e.arrowKind === 'reversible'
        ? offsetRoute(points, (reverse ? -1 : 1) * paint['stroke-width'] * REVERSIBLE_OFFSET)
        : points.slice()
    if (from) route[0] = portBoundary(from, route[0], route[1])
    if (to) route[route.length - 1] = portBoundary(to, route.at(-1)!, route.at(-2)!)
    return (
      '<path id="' +
      (reverse ? 'return_' : 'edge_') +
      e.id +
      '" d="' +
      pathData(route) +
      '" ' +
      attrs(paint) +
      '/>'
    )
  }
  return path(false) + (e.arrowKind === 'reversible' ? path(true) : '')
}
export function layerMarkup(
  background: string,
  shapes: string[],
  connectors: string[],
  labels: string[],
  annotations: string[] = []
) {
  const layers = {
    background: [background],
    shapes,
    connectors,
    labels,
    ...(annotations.length || connectors.length ? { annotations } : {})
  }
  return Object.entries(layers)
    .map(([name, contents]) => '<g data-tuyan-layer="' + name + '">' + contents.join('') + '</g>')
    .join('')
}
