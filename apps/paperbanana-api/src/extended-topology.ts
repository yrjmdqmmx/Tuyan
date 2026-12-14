import ELK from 'elkjs/lib/elk.bundled.js'
import {
  FIGURE_NODE_ROLES,
  figureStyleForRequest,
  resolveFigureStyle,
  type FigureStyleToken
} from '../../../packages/figure-taxonomy/src/figure-style.js'
import { measureText, wrapText } from './font-metrics.js'
import {
  compilePublicationFigure, FIGURE_TYPES, validateFigureSpec,
  type FigureScene, type FigureSpec, type FigureSpecNode
} from './figure-compiler.js'
import { publicationLayout, readabilityError, type LayoutStyle } from './publication-layout.js'
import { escapeXml as esc } from './svg-semantic-layers.js'
import {
  attrs,
  connect,
  labelIdentity,
  layerMarkup,
  markerDefs,
  nodePaint,
  portFloor,
  roleOf,
  routeSpacing,
  round,
  validEdgeStyle,
  type Box,
  type Point,
  type SemanticEdge
} from './topology-paint.js'

export const extendedGraphPrompt =
  'Return strict ELK JSON {id:"root",children:[{id,labels:[{text}],shape:"rect|rounded|diamond|database|stack|container",role:"input|module|frozen|trainable|output|decision|container|database|stack",children?:[...]}],edges:[{id,sources:[nodeId],targets:[nodeId],labels:[{text}],arrowKind:"arrow|bidirectional|inhibition|reversible",dashed:boolean}]}. Use containers for swimlanes. Preserve names, direction, edge meanings and relationships; do not invent entities or infer inhibition from color.'

const fontSize = 16
const pitch = 22
type Node = Box & {
  id: string
  shape: string
  role?: string
  semanticRole?: string
  labels: { text: string }[]
  children?: Node[]
  layoutOptions?: Record<string, string>
}
type Edge = SemanticEdge & { text: string }
function label(v: unknown) {
  if (
    typeof v !== 'string' ||
    v.length > 2400 ||
    v.split('\n').some((line) => line.length > 180) ||
    v.split('\n').length > 25
  )
    throw Error('Invalid graph label')
  return v
}

// Natural ELK canvases can have the opposite problem from dense figures:
// two short names printed across two columns could become 24 pt or larger.
// Hold the node padding and glyph advances fixed and give the outer canvas
// the extra room. All endpoints use the same translation as their nodes.
function publicationFrame(style: LayoutStyle, naturalWidth: number) {
  const { token } = publicationLayout(style, naturalWidth)
  const maxPt = token.typography.body.pt * 1.4
  const width = style.widthMm
    ? Math.max(naturalWidth, Math.ceil((fontSize * style.widthMm * 72) / (25.4 * maxPt)))
    : naturalWidth
  const physical = publicationLayout(style, width)
  if (physical.minFontPx > fontSize || physical.minStrokePx > token.strokes.thin)
    throw Error('DIAGRAM_LAYOUT_UNSUPPORTED: ' + readabilityError(fontSize, physical))
  return { width, offset: (width - naturalWidth) / 2 }
}

function surface(
  width: number,
  height: number,
  edges: SemanticEdge[],
  token: FigureStyleToken,
  shapes: string[],
  links: string[],
  labels: string[]
) {
  if (Math.max(width, height) > 4096 || width * height > 8_000_000)
    throw Error('DIAGRAM_LAYOUT_UNSUPPORTED: 画布超过 4096 px 或 8 MP，请拆分图件。')
  const background = '<rect width="' + width + '" height="' + height + '" fill="white"/>'
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" font-family="Noto Sans">' +
    markerDefs(edges, token) +
    layerMarkup(background, shapes, links, labels) +
    '</svg>'
  )
}
function textTag(
  kind: 'edge' | 'node',
  id: string,
  line: string,
  x: number,
  y: number,
  weight: number,
  token: FigureStyleToken,
  i = 0
) {
  return (
    '<text ' +
    attrs({
      'data-tuyan-id': 'label-' + id + (i ? '-line-' + i : ''),
      ...labelIdentity(kind, id),
      x: round(x),
      y: round(y),
      'text-anchor': 'middle',
      'font-size': fontSize,
      'font-weight': weight,
      fill: token.text
    }) +
    '>' +
    esc(line) +
    '</text>'
  )
}

export type TopologyOptions = LayoutStyle & {
  generationPath?: string
  figureTypeId?: string
  aspectRatio?: string
  onLayoutEvidence?: (evidence: FigureScene['layoutEvidence']) => void
}

// Read the same bounded, typed subset of ELK for the legacy and multi-layout
// paths. Never forward client-supplied ELK options or geometry to the solver.
function readGraph(input: any, options: LayoutStyle) {
  if (
    !Array.isArray(input?.children) ||
    !input.children.length ||
    !Array.isArray(input.edges) ||
    input.edges.length > 200
  )
    throw Error('Invalid ELK graph')
  const style = { ...figureStyleForRequest(input), ...figureStyleForRequest(options) }
  const token = resolveFigureStyle(style)
  const ids = new Set<string>(),
    leaves = new Set<string>()
  const add = (id: unknown) => {
    if (
      typeof id !== 'string' ||
      !/^[-\w]{1,64}$/.test(id) ||
      ids.has(id) ||
      ids.size >= 160 ||
      ['__root__', '__proto__', 'constructor', 'prototype'].includes(id)
    )
      throw Error('Invalid or duplicate graph ID')
    ids.add(id)
    return id
  }
  const names = new Map<string, string[]>()
  const endpoints = input.edges.map((e: any) => ({
    source: e?.sources?.[0],
    target: e?.targets?.[0],
    arrowKind: e?.arrowKind
  }))
  const node = (n: any, depth: number, wrapWidth: number): Partial<Node> => {
    if (depth > 3) throw Error('Group nesting limit')
    const id = add(n.id),
      text = label(n.labels?.[0]?.text ?? id)
    if (
      (n.role !== undefined && !['normal', 'initial', 'terminal', ...FIGURE_NODE_ROLES].includes(n.role)) ||
      (n.semanticRole !== undefined && !FIGURE_NODE_ROLES.includes(n.semanticRole))
    )
      throw Error('Invalid graph role')
    const role = roleOf(n)
    const defaultShape =
      role === 'decision' ? 'diamond' : ['stack', 'database', 'container'].includes(role) ? role : 'rect'
    const shape =
      n.shape === 'process'
        ? 'rect'
        : n.shape === 'decision'
          ? 'diamond'
          : n.shape === 'terminal'
            ? 'rounded'
            : (n.shape ?? defaultShape)
    if (!['rect', 'rounded', 'diamond', 'database', 'stack', 'container', 'initial'].includes(shape))
      throw Error('Unknown node shape')
    const group = Boolean(n.children?.length)
    const item = {
      id,
      shape: group ? 'container' : shape,
      role: group ? 'container' : role,
      labels: [{ text }]
    }
    const weight = token.roles[roleOf(item)].weight
    const metrics = { fontSize, bold: weight === 700 }
    const lines = text ? wrapText(text, wrapWidth, metrics) : []
    names.set(id, lines)
    const ink = Math.max(0, ...lines.map((t) => measureText(t, metrics)))
    const width = Math.ceil(Math.max(34, ink) + 28 + (shape === 'stack' ? 10 : 0))
    const height =
      Math.max(1, lines.length) * pitch + (shape === 'database' ? 36 : shape === 'stack' ? 32 : 20)
    const diamond = shape === 'diamond' ? 1.85 : 1
    const minimum = ['rect', 'rounded', 'container'].includes(shape)
      ? portFloor(id, shape === 'rounded' ? 14 : token.radius, endpoints, token)
      : 0
    const out: Partial<Node> = {
      ...item,
      width: shape === 'initial' ? 16 : Math.max(minimum, width * diamond),
      height: shape === 'initial' ? 16 : Math.max(minimum, height * diamond)
    }
    if (group) {
      out.children = n.children.map((c: any) => node(c, depth + 1, wrapWidth))
      out.layoutOptions = {
        'elk.padding': '[top=' + (lines.length * pitch + 20) + ',left=18,bottom=18,right=18]',
        'elk.nodeSize.constraints': '[MINIMUM_SIZE]',
        'elk.nodeSize.minimum': '(' + width + ',40)'
      }
    } else leaves.add(id)
    return out
  }
  const direction = input.layoutOptions?.['elk.direction']
  const explicit = ['DOWN', 'UP', 'LEFT', 'RIGHT'].includes(direction)
  function prepare(wrapWidth: number) {
    ids.clear()
    leaves.clear()
    names.clear()
    const children = input.children.map((n: any) => node(n, 0, wrapWidth))
    const edges: Edge[] = input.edges.map((e: any) => {
      const id = add(e.id),
        text = label(e.labels?.[0]?.text ?? '')
      if (
        text.includes('\n') ||
        !Array.isArray(e.sources) ||
        !Array.isArray(e.targets) ||
        e.sources.length !== 1 ||
        e.targets.length !== 1 ||
        !leaves.has(e.sources[0]) ||
        !leaves.has(e.targets[0]) ||
        !validEdgeStyle(e)
      )
        throw Error('Invalid edge label or endpoint or semantic style')
      return {
        id,
        source: e.sources[0],
        target: e.targets[0],
        text,
        arrowKind: e.arrowKind,
        dashed: e.dashed
      }
    })
    return { children, edges, names: new Map(names) }
  }
  return { prepare, token, style, explicit, direction }
}

function figureSpec(figureTypeId: FigureSpec['figureTypeId'], prepared: ReturnType<ReturnType<typeof readGraph>['prepare']>): FigureSpec {
  const node = (n: Partial<Node>): FigureSpecNode => ({
    id: n.id!, label: n.labels![0].text, shape: n.shape as FigureSpecNode['shape'],
    role: roleOf(n), ...(n.children ? {children: n.children.map(node)} : {})
  })
  return {
    schemaVersion: 1, figureTypeId, nodes: prepared.children.map(node),
    edges: prepared.edges.map(e => ({
      id: e.id, from: e.source, to: e.target, label: e.text, arrowKind: e.arrowKind, dashed: e.dashed
    }))
  }
}

/** Direct DAG sources can be rejected before creating a job or calling a model. */
export function validateCausalGraph(input: any) {
  validateFigureSpec(figureSpec('causal_dag', readGraph(input, {}).prepare(216)))
}

export async function renderExtendedTopology(input: any, options: TopologyOptions = {}) {
  const { prepare, token, style, explicit, direction } = readGraph(input, options)
  const type = options.figureTypeId as FigureSpec['figureTypeId']
  if (options.generationPath === 'smart-v2' && FIGURE_TYPES.includes(type)) {
    const [w, h] = String(options.aspectRatio ?? '').split(':').map(Number)
    const result = await compilePublicationFigure(
      figureSpec(type, prepare(216)), style, explicit ? direction : undefined,
      w > 0 && h > 0 ? w / h : undefined
    )
    options.onLayoutEvidence?.(result.layoutEvidence)
    return result.svg
  }
  const elk = new (ELK as any)()
  async function layout(wrapWidth: number, dir: string) {
    const {children, edges, names} = prepare(wrapWidth)
    const graph = await elk.layout({
      id: '__root__',
      children,
      edges: edges.map((e) => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target],
        labels: e.text
          ? [{ text: e.text, width: Math.ceil(measureText(e.text, { fontSize })) + 12, height: pitch + 8 }]
          : []
      })),
      layoutOptions: {
        'elk.algorithm': 'layered',
        ...routeSpacing(token, edges),
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.direction': dir,
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.spacing.nodeNode': '30',
        'elk.layered.spacing.nodeNodeBetweenLayers': '56',
        'elk.padding': '[top=24,left=24,bottom=24,right=24]',
        'elk.randomSeed': '1'
      }
    })
    const w = Math.ceil(graph.width),
      h = Math.ceil(graph.height)
    const physical = publicationLayout(style, w)
    return { graph, edges, w, h, physical, names }
  }
  let best = await layout(216, explicit ? direction : 'RIGHT')
  if (best.physical.minFontPx > fontSize) {
    // Honor a declared direction. Compact labels before trying a vertical layout.
    for (const dir of explicit ? [direction] : ['RIGHT', 'DOWN']) {
      const candidate = await layout(132, dir)
      if (candidate.w < best.w && candidate.h <= 4096 && candidate.w * candidate.h <= 8_000_000)
        best = candidate
      if (best.physical.minFontPx <= fontSize) break
    }
  }
  const { graph, edges, w, h } = best
  const frame = publicationFrame(style, w)
  const shapes: string[] = [],
    links: string[] = [],
    texts: string[] = []
  const boxes = new Map<string, Box & { shape: string }>(),
    origins = new Map<string, Point>([[graph.id, { x: frame.offset, y: 0 }]])
  const paint = (n: Node, ox: number, oy: number) => {
    const x = ox + n.x,
      y = oy + n.y,
      w = n.width,
      h = n.height,
      cx = x + w / 2,
      cy = y + h / 2
    origins.set(n.id, { x, y })
    boxes.set(n.id, { x, y, width: w, height: h, shape: n.shape })
    const role = roleOf(n),
      theme = token.roles[role],
      lines = best.names.get(n.id)!
    const rect = (rx: number, dx = 0, dy = 0, inset = 0) =>
      '<rect ' + attrs({ x: x + dx, y: y + dy, width: w - inset, height: h - inset, rx }) + '/>'
    let geometry = rect(n.shape === 'rounded' ? 14 : theme.radius)
    if (n.shape === 'initial') geometry = '<circle ' + attrs({ cx, cy, r: 8 }) + '/>'
    if (n.shape === 'diamond')
      geometry =
        '<polygon points="' +
        [cx + ',' + y, x + w + ',' + cy, cx + ',' + (y + h), x + ',' + cy].join(' ') +
        '"/>'
    if (n.shape === 'database')
      geometry =
        '<path d="M' +
        x +
        ' ' +
        (y + 7) +
        ' a' +
        w / 2 +
        ' 7 0 0 1 ' +
        w +
        ' 0 v' +
        (h - 14) +
        ' a' +
        w / 2 +
        ' 7 0 0 1 -' +
        w +
        ' 0 Z"/><ellipse ' +
        attrs({ cx, cy: y + 7, rx: w / 2, ry: 7 }) +
        '/>'
    if (n.shape === 'stack') geometry = rect(3, 8, 0, 8) + rect(3, 4, 4, 8) + rect(3, 0, 8, 8)
    if (
      token.headerBar &&
      ['container', 'module', 'trainable', 'frozen'].includes(role) &&
      ['rect', 'container'].includes(n.shape)
    ) {
      const header = n.children?.length ? lines.length * pitch + 10 : 5
      geometry +=
        '<rect ' +
        attrs({
          x: x + 2,
          y: y + 2,
          width: w - 4,
          height: header,
          rx: 2,
          fill: n.children?.length ? token.primary : theme.stroke,
          stroke: 'none'
        }) +
        '/>'
    }
    shapes.push(
      '<g ' + attrs({ 'data-tuyan-id': 'shape-' + n.id, ...nodePaint(n, token) }) + '>' + geometry + '</g>'
    )
    lines.forEach((line, i) =>
      texts.push(
        textTag(
          'node',
          n.id,
          line,
          cx - (n.shape === 'stack' ? 4 : 0),
          n.children?.length
            ? y + 23 + i * pitch
            : cy + 5 + (i - (lines.length - 1) / 2) * pitch + (n.shape === 'stack' ? 4 : 0),
          theme.weight,
          token,
          i
        )
      )
    )
    for (const child of n.children || []) paint(child, x, y)
  }
  for (const n of graph.children) paint(n, frame.offset, 0)
  for (const e of edges) {
    const routed = graph.edges.find((r: any) => r.id === e.id)
    if (routed?.sections?.length !== 1) throw Error('Unrouted graph edge')
    const base = origins.get(routed.container || graph.id)
    if (!base) throw Error('Invalid edge container')
    const section = routed.sections[0]
    const points = [section.startPoint, ...(section.bendPoints || []), section.endPoint].map((p) => ({
      x: round(base.x + p.x),
      y: round(base.y + p.y)
    }))
    links.push(connect(e, points, token, 1, boxes.get(e.source), boxes.get(e.target)))
    for (const l of routed.labels || [])
      texts.push(textTag('edge', e.id, l.text, base.x + l.x + l.width / 2, base.y + l.y + 18, 400, token))
  }
  return surface(frame.width, h, edges, token, shapes, links, texts)
}

// A layout-only chain fixes the participant order. Messages use source order.
export async function renderSequenceTopology(
  actors: Map<string, string>,
  messages: [string, string, string, boolean][],
  options: LayoutStyle = {}
) {
  const style = figureStyleForRequest(options),
    token = resolveFigureStyle(style),
    ids = [...actors.keys()]
  const widths = new Map(
    ids.map((id) => [
      id,
      Math.max(110, Math.ceil(measureText(label(actors.get(id)), { fontSize, bold: true })) + 28)
    ])
  )
  const edges = messages.map(([source, target, text, dashed], i) => {
    const width = Math.ceil(measureText(label(text), { fontSize })) + 22
    for (const id of [source, target]) widths.set(id, Math.max(widths.get(id)!, width))
    return { id: 'msg' + i, source, target, dashed, text }
  })
  const graph: any = await new (ELK as any)().layout({
    id: '__sequence__',
    children: ids.map((id) => ({ id, width: widths.get(id), height: 36 })),
    edges: ids.slice(1).map((id, i) => ({ id: 'order-' + i, sources: [ids[i]], targets: [id] })),
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.layered.spacing.nodeNodeBetweenLayers': '32'
    }
  })
  const { width, offset } = publicationFrame(style, Math.ceil(graph.width))
  const height = 104 + messages.length * 48
  const xs = new Map<string, number>(),
    shapes: string[] = [],
    links: string[] = [],
    texts: string[] = []
  for (const n of graph.children) {
    const x = offset + n.x + n.width / 2
    xs.set(n.id, x)
    shapes.push(
      '<rect ' + attrs({ x: offset + n.x, y: 8, width: n.width, height: 36, ...nodePaint(n, token) }) + '/>'
    )
    links.push(
      '<line ' +
        attrs({
          x1: x,
          x2: x,
          y1: 44,
          y2: height - 8,
          stroke: token.strokes.color,
          'stroke-width': token.strokes.thin,
          'stroke-dasharray': '4 4'
        }) +
        '/>'
    )
    texts.push(textTag('node', n.id, actors.get(n.id)!, x, 32, 700, token))
  }
  edges.forEach((e, i) => {
    const y = 92 + i * 48,
      x = xs.get(e.source)!,
      end = xs.get(e.target)!
    const points =
      x === end
        ? [
            { x, y: y - 16 },
            { x: x + 45, y: y - 16 },
            { x: x + 45, y },
            { x, y }
          ]
        : [
            { x, y },
            { x: end, y }
          ]
    links.push(connect(e, points, token))
    texts.push(textTag('edge', e.id, e.text, (x + end) / 2, y - (x === end ? 22 : 8), 400, token))
  })
  return surface(width, height, edges, token, shapes, links, texts)
}
