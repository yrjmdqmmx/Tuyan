import type { LayoutStrategy, LayoutScore, LayoutEvidence } from '../../../packages/types/src/figure-p2.js'
export type { LayoutStrategy, LayoutScore } from '../../../packages/types/src/figure-p2.js'
import { createRequire } from 'node:module'
import { isMainThread, workerData, Worker } from 'node:worker_threads'
import ELK from 'elkjs/lib/elk.bundled.js'
import type { ElkNode, ElkPoint } from 'elkjs/lib/elk-api.js'
import { getFigureType, getPublicationPalette } from '../../../packages/figure-taxonomy/src/index.js'
import { resolveFigureStyle, type FigureStyle } from '../../../packages/figure-taxonomy/src/figure-style.js'
import { measureText } from './font-metrics.js'
import { CONNECTOR_KINDS, connectorMarker, hasStartMarker, type ConnectorKind } from './svg-patch-ops.js'
import { escapeXml as esc } from './svg-semantic-layers.js'
import { validSvgSize, SVG_SIZE_ERROR } from './svg-source-limit.cjs'

export const FIGURE_TYPES = [
  'workflow', 'state_transition', 'system_architecture', 'neural_architecture',
  'dataflow', 'causal_dag', 'mechanism'
] as const
const shapes = ['rect', 'rounded', 'diamond', 'database', 'stack', 'container', 'initial'] as const
const roles = ['input', 'module', 'frozen', 'trainable', 'output', 'decision', 'container', 'database', 'stack'] as const
type Role = (typeof roles)[number]
type Weight = 400 | 700
type Shape = (typeof shapes)[number]
type FigureType = (typeof FIGURE_TYPES)[number]
type Direction = 'RIGHT' | 'DOWN' | 'LEFT' | 'UP'
type Point = { x: number; y: number }
type Box = Point & { width: number; height: number }

export interface FigureSpecNode {
  id: string
  label: string
  shape?: Shape
  role?: Role
  /** Use either a flat parentId or children in a nested container. */
  parentId?: string
  children?: readonly FigureSpecNode[]
}
export interface FigureSpecEdge {
  id?: string
  from: string
  to: string
  label?: string
  arrowKind?: ConnectorKind
  dashed?: boolean
}
export interface FigureSpec {
  schemaVersion: 1
  figureTypeId: FigureType
  nodes: readonly FigureSpecNode[]
  edges: readonly FigureSpecEdge[]
  widthMm?: number
  aspectRatio?: number
}

type TextToken = { fontSize: number; weight: Weight; pt?: number }
type RoleToken = {
  fill: string; stroke: string; lineWidth: number; radius: number; dash: string; weight: Weight
}
/** Structural subset of P1 FigureStyleToken. Resolved nested paints and
 * metrics are copied, never imported or mutated. The flat overrides are
 * also usable without the style service. Pixel values are logical SVG
 * units, point minima refer to the final printed width. */
export interface FigureStyleToken {
  version?: 1
  stylePreset?: string
  colors?: readonly string[]
  primary?: string
  container?: string
  text?: string
  roles?: Partial<Record<Role, Partial<RoleToken>>>
  strokes?: { thin: number; strong?: number; color: string }
  typography?: { family: string; body: TextToken; title?: TextToken; caption?: TextToken }
  arrow?: { dash: string }
  fontFamily?: string
  fontSizePx?: number
  fontSizePt?: number
  strokeWidth?: number
  strokeWidthPt?: number
  widthMm?: number
  minFontPt?: number
  minStrokePt?: number
  background?: string
  nodeFill?: string
  nodeStroke?: string
  edgeColor?: string
  textColor?: string
  palette?: string | readonly string[]
}
export interface MeasureTextOptions {
  family: string
  bold: boolean
  italic: boolean
  fontSize: number
  fontSizePx: number
  fontFamily: string
  fontWeight: number
}
type Measurement = number | { width: number; height?: number; ascent?: number; descent?: number }
export interface FigureCompilerOptions {
  /** Trusted, synchronous local font metrics. No network or model calls. */
  measureText?: (text: string, opts: MeasureTextOptions) => Measurement
  styleToken?: FigureStyleToken
  widthMm?: number
  aspectRatio?: number
  minFontPt?: number
  minStrokePt?: number
  /** One deadline for validation, text measurement, all ELK layouts and ranking. */
  budgetMs?: number
  maxCandidates?: number
  /** A declared source orientation is a constraint, not a scoring preference. */
  direction?: Direction
}

type Node = { id: string; label: string; shape: Shape; role: Role; parentId?: string; depth: number }
type Edge = Required<FigureSpecEdge>
type Science = { nodes: Node[]; edges: Edge[]; figureTypeId: FigureType }
type TextLine = Box & { text: string; ascent: number; fontSize: number; weight: Weight }
type SceneNode = Node & Box & { lines: TextLine[] }
type SceneEdge = Edge & { points: Point[]; lines: TextLine[] }
type Geometry = { width: number; height: number; nodes: SceneNode[]; edges: SceneEdge[] }
type Style = ReturnType<typeof resolveStyle>
export type FigureScene = Geometry & {
  schemaVersion: 1
  figureTypeId: FigureType
  widthMm: number
  heightMm: number
  style: Style
  layoutEvidence: LayoutEvidence
}

function figureError(code: string, message: string) {
  return Object.assign(new Error(code + ': ' + message), { code, businessCode: code, requestState: 'not_sent' })
}
function fail(code: string, message: string): never {
  throw figureError(code, message)
}
function invalid(message: string): never {
  return fail('FIGURE_SPEC_INVALID', message)
}
function bounded(value: number, low: number, high: number) {
  if (!Number.isFinite(value) || value < low || value > high) invalid('Numeric option out of bounds')
  return value
}
function checkId(id: string) {
  if (typeof id !== 'string' || !/^[-\w.]{1,64}$/.test(id)) invalid('Invalid diagram ID')
  return id
}

function checkCausality(nodes: Node[], edges: Edge[]) {
  const incoming = new Map(nodes.map(n => [n.id, 0]))
  const outgoing = new Map(nodes.map(n => [n.id, [] as string[]]))
  function add(from: string, to: string) {
    outgoing.get(from)!.push(to)
    incoming.set(to, incoming.get(to)! + 1)
  }
  for (const e of edges) {
    add(e.from, e.to)
    if (hasStartMarker(e.arrowKind)) add(e.to, e.from)
  }
  const queue = nodes.filter(n => !incoming.get(n.id)).map(n => n.id)
  for (let i = 0; i < queue.length; i++) {
    for (const to of outgoing.get(queue[i])!) {
      const degree = incoming.get(to)! - 1
      incoming.set(to, degree)
      if (!degree) queue.push(to)
    }
  }
  if (queue.length !== nodes.length) fail('CAUSAL_DAG_CYCLE', 'Causal graphs must be acyclic')
}

/** Copy and freeze science before any injected callback or layout attempt.
 * Containers count toward the node cap and cannot be relation endpoints. */
export function validateFigureSpec(spec: FigureSpec): Science {
  if (!spec || spec.schemaVersion !== 1 || !FIGURE_TYPES.includes(spec.figureTypeId))
    invalid('Unsupported figure type or schema version')
  if (!Array.isArray(spec.nodes) || !spec.nodes.length || spec.nodes.length > 160 ||
      !Array.isArray(spec.edges) || spec.edges.length > 240) invalid('Expected 1–160 nodes and at most 240 edges')
  const indexed = new Map<string, Node>()
  let total = 0
  function label(s: string) {
    if (typeof s !== 'string' || s.length > 512 || (total += s.length) > 24000 ||
        /[\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(s)) invalid('Invalid or oversized label')
    return s.replace(/\r\n?/g, '\n')
  }
  function visit(item: FigureSpecNode, depth: number, parent?: string) {
    if (depth > 3) invalid('Container depth exceeds 3')
    if (!item || typeof item !== 'object' || indexed.size >= 160) invalid('Invalid node or node limit exceeded')
    const id = checkId(item.id)
    if (indexed.has(id)) invalid('Duplicate node ID')
    if (item.children !== undefined && !Array.isArray(item.children)) invalid('Invalid children')
    if (parent && item.parentId !== undefined && parent !== item.parentId) invalid('Conflicting parent IDs')
    const parentId = parent ?? item.parentId
    if (parentId !== undefined) checkId(parentId)
    const shape = item.shape ?? (item.children?.length || item.role === 'container' ? 'container' : 'rounded')
    if (!shapes.includes(shape)) invalid('Unsupported node shape')
    const role = item.role ?? (shape === 'diamond' ? 'decision' :
      shape === 'database' || shape === 'stack' || shape === 'container' ? shape : 'module')
    if (!roles.includes(role) || (shape === 'container') !== (role === 'container')) invalid('Invalid node role')
    const text = label(item.label)
    if (shape === 'initial' ? !!text : !text.trim()) invalid('Only an unnamed initial state has an empty label')
    indexed.set(id, { id, shape, role, label: text, depth, ...(parentId ? { parentId } : {}) })
    for (const child of item.children ?? []) visit(child, depth + 1, id)
  }
  for (const item of spec.nodes) visit(item, 0)
  const nodes = Array.from(indexed.values())
  const containers = new Set(nodes.map(n => n.parentId))
  for (const n of nodes) {
    if (n.shape === 'container' && !containers.has(n.id)) invalid('Empty container')
    let parent = n.parentId, depth = 0
    while (parent !== undefined) {
      if (++depth > 3) invalid('Container depth exceeds 3 or cyclic parent chain')
      const owner = indexed.get(parent)
      if (owner?.shape !== 'container') invalid('Missing or invalid parent container')
      parent = owner.parentId
    }
    if (depth === 3 && n.shape === 'container') invalid('Container depth exceeds 3')
    n.depth = depth
    Object.freeze(n)
  }
  const edges: Edge[] = []
  const seen = new Set<string>()
  for (const edge of spec.edges) {
    if (!edge || typeof edge !== 'object') invalid('Invalid edge')
    const id = edge.id === undefined ? 'edge-' + (edges.length + 1) : checkId(edge.id)
    if (seen.has(id)) invalid('Duplicate edge ID')
    seen.add(id)
    const from = checkId(edge.from), to = checkId(edge.to)
    if (!indexed.has(from) || !indexed.has(to) || containers.has(from) || containers.has(to))
      invalid('Unknown or non-leaf edge endpoint')
    const { arrowKind = 'arrow', dashed = false } = edge
    if (!CONNECTOR_KINDS.includes(arrowKind) || typeof dashed !== 'boolean') invalid('Invalid connector')
    edges.push(Object.freeze({ id, from, to, label: label(edge.label === undefined ? '' : edge.label), arrowKind, dashed }))
  }
  if (spec.figureTypeId === 'causal_dag') checkCausality(nodes, edges)
  Object.freeze(nodes)
  Object.freeze(edges)
  return Object.freeze({ nodes, edges, figureTypeId: spec.figureTypeId })
}

function paint(value: string) {
  if (value === 'white') return '#FFFFFF'
  if (value === 'black') return '#000000'
  if (typeof value !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) invalid('Expected a solid hex color')
  return value
}
function family(name: string) {
  if (typeof name !== 'string' || name.length > 160 ||
      !name.split(',').every(s => /^[-\p{L}\p{N} _]+$/u.test(s.trim()))) invalid('Invalid font family')
  return name
}
function fontWeight(value: Weight) {
  if (value !== 400 && value !== 700) invalid('Invalid font weight')
  return value
}
function dashPattern(value: string) {
  if (typeof value !== 'string' || value.length > 48 || (value && !/^\d+(\.\d+)?( \d+(\.\d+)?)+$/.test(value)))
    invalid('Invalid dash pattern')
  return value
}
function resolveStyle(token: FigureStyleToken = {}) {
  if (!token || typeof token !== 'object' || (token.version !== undefined && token.version !== 1)) invalid('Invalid style token')
  const palette = typeof token.palette === 'string' ? getPublicationPalette(token.palette)?.colors : token.palette
  if (token.palette !== undefined && !palette) invalid('Invalid publication palette')
  const colors = token.colors ?? palette
  if (colors !== undefined && (!Array.isArray(colors) || !colors.length || colors.length > 32))
    invalid('Invalid publication palette')
  const typography = token.typography
  const fontSize = bounded(token.fontSizePx ?? typography?.body.fontSize ?? bounded(token.fontSizePt ?? 12, 4.5, 72) * 4/3, 6, 96)
  const strokeWidth = bounded(token.strokeWidth ?? token.strokes?.thin ?? bounded(token.strokeWidthPt ?? 1, 0.075, 9) * 4/3, 0.1, 12)
  const background = paint(token.background ?? '#FFFFFF')
  const nodeFill = paint(token.nodeFill ?? token.primary ?? '#EDF4FA')
  const nodeStroke = paint(token.nodeStroke ?? token.roles?.module?.stroke ?? colors?.[0] ?? '#416883')
  const byRole = {} as Record<Role, RoleToken>
  for (const role of roles) {
    const input = token.roles?.[role]
    const container = role === 'container'
    byRole[role] = Object.freeze({
      fill: paint(input?.fill ?? (container ? token.container ?? background : nodeFill)),
      stroke: paint(input?.stroke ?? nodeStroke),
      lineWidth: bounded(input?.lineWidth ?? strokeWidth, 0.1, 12),
      radius: bounded(input?.radius ?? fontSize * (container ? 0.55 : 0.45), 0, 128),
      dash: dashPattern(input?.dash ?? (container ? '5 3' : '')),
      weight: fontWeight(input?.weight ?? (container ? typography?.title?.weight : typography?.body.weight) ?? 400)
    })
  }
  return Object.freeze({
    fontSize, strokeWidth, fontFamily: family(token.fontFamily ?? typography?.family ?? 'Noto Sans, Noto Sans CJK SC, sans-serif'),
    titleSize: bounded(typography?.title?.fontSize ?? fontSize, 6, 96),
    captionSize: bounded(typography?.caption?.fontSize ?? fontSize, 6, 96),
    captionWeight: fontWeight(typography?.caption?.weight ?? 400),
    background, textColor: paint(token.textColor ?? token.text ?? '#182535'),
    nodeFill, nodeStroke, roles: Object.freeze(byRole),
    edgeDash: dashPattern(token.arrow?.dash ?? '6 4'), edgeColor: paint(token.edgeColor ?? token.strokes?.color ?? '#34495E')
  })
}

type Metric = Omit<TextLine, 'x' | 'y'>
type Block = { lines: Metric[]; width: number; height: number }
function textMetrics(style: Style, measure: FigureCompilerOptions['measureText'], checkTime: () => void) {
  const cache = new Map<string, Metric>()
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
  let fallback = false, injected = false
  function measureLine(text: string, size: number, weight: Weight): Metric {
    const key = size + '/' + weight + '/' + text
    const old = cache.get(key)
    if (old) return old
    checkTime()
    const raw = measure?.(text, Object.freeze({
      fontSize: size, fontSizePx: size, fontFamily: style.fontFamily, fontWeight: weight,
      family: style.fontFamily, bold: weight === 700, italic: false
    }))
    const m = typeof raw === 'number' ? { width: raw } : raw
    let width: number
    if (m && Number.isFinite(m.width) && m.width > 0 && m.width <= 100_000) {
      width = m.width
      injected = true
    } else {
      fallback = true
      width = 0
      for (const ch of text)
        width += size * (/\s/u.test(ch) ? 0.38 : /[ilI.,:;!'|]/.test(ch) ? 0.4 :
          /[MW@%]|[^\x00-\x7F]/.test(ch) ? 1.05 : 0.72)
      if (weight === 700) width *= 1.08
    }
    const valid = (n?: number) => n !== undefined && Number.isFinite(n) && n >= 0 && n <= size * 10 ? n : 0
    const ascent = valid(m?.ascent) || size * 0.92
    const height = Math.max(valid(m?.height), ascent + (valid(m?.descent) || size * 0.3), size * 1.25)
    const result = { text, width, height, ascent, fontSize: size, weight }
    cache.set(key, result)
    return result
  }
  function wrap(label: string, limit: number, size: number, weight: Weight): Block {
    const metric = (text: string) => measureLine(text, size, weight)
    const lines: Metric[] = []
    if (label) for (const paragraph of label.split('\n')) {
      let line = ''
      for (const { segment } of segmenter.segment(paragraph)) {
        if (line && metric(line + segment).width > limit) {
          const space = line.lastIndexOf(' ')
          const split = space > 0 ? space + 1 : line.length
          lines.push(metric(line.slice(0, split)))
          line = line.slice(split)
        }
        line += segment
      }
      lines.push(metric(line))
    }
    return { lines, width: Math.max(0, ...lines.map(l => l.width)), height: lines.reduce((h, l) => h + l.height, 0) }
  }
  return {
    wrap,
    measurement: (): FigureScene['layoutEvidence']['measurement'] => injected ? fallback ? 'mixed' : 'injected' : 'fallback'
  }
}

function strategy(index: number, size: number, direction?: Direction): LayoutStrategy {
  const variant = direction ? index % 8 : Math.floor(index / 2)
  return {
    direction: direction ?? (index % 2 ? 'DOWN' : 'RIGHT'),
    layerSpacing: size * [1.8, 2.5, 3.2, 2, 1.5, 3.6, 2.8, 2.2][variant],
    nodeSpacing: size * [1.1, 1.5, 2, 1.35, 1, 2.2, 1.2, 1.7][variant],
    layering: variant % 2 ? 'LONGEST_PATH' : 'NETWORK_SIMPLEX',
    preservePortOrder: (variant % 4 < 2) !== Boolean(direction && index >= 8),
    wrapWidth: size * [10, 14, 8, 12, 7, 16, 11, 9][variant]
  }
}

function prepare(science: Science, style: Style, s: LayoutStrategy, wrap: ReturnType<typeof textMetrics>['wrap']) {
  const size = style.fontSize
  const nodeLabels = science.nodes.map(n => wrap(n.label, s.wrapWidth, n.shape === 'container' ? style.titleSize : size,
    style.roles[n.role].weight))
  const edgeLabels = science.edges.map(e => wrap(e.label, s.wrapWidth * 0.8, style.captionSize, style.captionWeight))
  // ELK sees only compiler-owned identifiers and fresh layout geometry.
  // User IDs such as "root" or "__proto__" never become ELK object keys.
  const ids = new Map(science.nodes.map((n, i) => [n.id, 'n' + i]))
  const byParent = Map.groupBy(science.nodes, n => n.parentId)
  function node(n: Node): ElkNode {
    const id = ids.get(n.id)!
    const block = nodeLabels[Number(id.slice(1))]
    const width = Math.ceil(Math.max(size * 4.5, block.width + size * 1.6))
    const height = Math.ceil(block.height + size * 1.2)
    switch (n.shape) {
      case 'initial': return { id, width: size, height: size }
      case 'diamond': return { id, width: width * 1.85, height: height * 2.1 }
      case 'database': return { id, width, height: height + size }
      case 'container': return {
        id, children: byParent.get(n.id)!.map(node),
        layoutOptions: {
          'elk.padding': `[top=${Math.ceil(block.height + size * 1.4)},left=${size},bottom=${size},right=${size}]`,
          'elk.nodeSize.constraints': '[MINIMUM_SIZE]', 'elk.nodeSize.minimum': `(${width},${height})`
        }
      }
      default: return { id, width, height }
    }
  }
  const graph: ElkNode = {
    id: 'root',
    children: byParent.get(undefined)!.map(node),
    edges: science.edges.map((e, i) => {
      const block = edgeLabels[i]
      return {
        id: 'e' + i, sources: [ids.get(e.from)!], targets: [ids.get(e.to)!],
        labels: e.label ? [{ text: e.label, width: block.width + size * 0.5, height: block.height + size * 0.2 }] : []
      }
    }),
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': s.direction, 'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL', 'elk.randomSeed': '1',
      'elk.padding': `[top=${size},left=${size},bottom=${size},right=${size}]`,
      'elk.layered.spacing.nodeNodeBetweenLayers': String(s.layerSpacing),
      'elk.spacing.nodeNode': String(s.nodeSpacing), 'elk.spacing.edgeLabel': String(size * 0.35),
      'elk.spacing.edgeNode': String(size * 0.75),
      'elk.layered.layering.strategy': s.layering,
      'elk.layered.considerModelOrder.strategy': s.preservePortOrder ? 'NODES_AND_EDGES' : 'NONE',
      'elk.layered.considerModelOrder.portModelOrder': String(s.preservePortOrder)
    }
  }
  return { graph, nodeLabels, edgeLabels }
}

// elk.bundled's default "worker" runs CPU-bound layout on the caller's
// thread. A real worker lets one wall deadline stop even the current layout.
// The program is constant. Graph data crosses only the structured clone API.
const workerProgram = `
const { parentPort, workerData } = require('node:worker_threads')
const ELK = require(workerData)
const elk = new ELK()
parentPort.on('message', async graph => {
  try {
    parentPort.postMessage(await elk.layout(graph))
  } catch {
    parentPort.postMessage(null)
  }
})
`
function elkWorker() {
  // CommonJS bundles may be evaluated in memory without a file URL. In
  // that case the host's require is already scoped to the service package.
  const resolveModule = typeof require === 'function' ? require : createRequire(import.meta.url)
  return new Worker(workerProgram, {
    eval: true, execArgv: [], workerData: resolveModule.resolve('elkjs/lib/elk.bundled.js'),
    resourceLimits: { maxOldGenerationSizeMb: 160, stackSizeMb: 4 }
  })
}
function timeoutError() {
  return figureError('FIGURE_LAYOUT_TIMEOUT', 'The shared figure layout deadline was exceeded')
}
function layout(worker: Worker, graph: ElkNode, deadline: number) {
  return new Promise<ElkNode>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(timeoutError())
    }, Math.max(1, Math.ceil(deadline - performance.now())))
    function cleanup() {
      clearTimeout(timer)
      worker.off('message', done)
      worker.off('error', failed)
      worker.off('exit', failed)
    }
    function failed() {
      cleanup()
      reject(new Error('ELK worker failed to lay out the figure'))
    }
    function done(result: ElkNode | null) {
      if (!result) return failed()
      cleanup()
      resolve(result)
    }
    worker.once('message', done)
    worker.once('error', failed)
    worker.once('exit', failed)
    worker.postMessage(graph)
  })
}

function placed(block: Block, cx: number, top: number): TextLine[] {
  let y = top
  return block.lines.map(line => {
    const result = { ...line, x: cx - line.width / 2, y }
    y += line.height
    return result
  })
}
function coordinate(n: number | undefined) {
  if (n === undefined || !Number.isFinite(n)) return fail('FIGURE_LAYOUT_INVALID', 'Missing ELK geometry')
  return n
}
// ELK ports lie on rectangles. Extend the first/last orthogonal segment
// to the actual boundary of a diamond, capsule corner or database rim.
function boundary(p: Point, n: SceneNode, style: Style) {
  const size = style.fontSize
  const { width: w, height: h, x, y } = n
  const dx = p.x - x - w / 2, dy = p.y - y - h / 2
  const side = Math.abs(Math.abs(dx) - w/2) < 1e-5
  let rx = 0, ry = 0
  if (n.shape === 'diamond') {
    return side ? { x: p.x - Math.sign(dx) * w * Math.abs(dy) / h, y: p.y }
      : { x: p.x, y: p.y - Math.sign(dy) * h * Math.abs(dx) / w }
  }
  if (n.shape === 'rounded') rx = ry = Math.min(w/2, h/2, style.roles[n.role].radius)
  if (n.shape === 'database') { rx = w / 2; ry = size * 0.4 }
  if (n.shape === 'initial') rx = ry = size / 2
  if (!rx) return p
  const offset = side ? Math.abs(dy) - h / 2 + ry : Math.abs(dx) - w / 2 + rx
  if (offset <= 0) return p
  const inset = 1 - Math.sqrt(Math.max(0, 1 - (offset / (side ? ry : rx)) ** 2))
  return side ? { x: p.x - Math.sign(dx) * rx * inset, y: p.y }
    : { x: p.x, y: p.y - Math.sign(dy) * ry * inset }
}

function sceneGeometry(
  science: Science, style: Style, input: ReturnType<typeof prepare>, graph: ElkNode
): Geometry {
  const origins = new Map<string, Point>([['root', { x: 0, y: 0 }]])
  const nodes: SceneNode[] = []
  function visit(item: ElkNode, base: Point) {
    const i = Number(item.id.slice(1)), block = input.nodeLabels[i], n = science.nodes[i]
    const x = base.x + coordinate(item.x), y = base.y + coordinate(item.y)
    const width = coordinate(item.width), height = coordinate(item.height)
    origins.set(item.id, { x, y })
    const top = n.shape === 'container' ? y + style.fontSize * 0.55 :
      y + (height - block.height) / 2 + (n.shape === 'database' ? style.fontSize * 0.3 : 0)
    nodes.push({ ...n, x, y, width, height, lines: placed(block, x + width/2, top) })
    for (const child of item.children ?? []) visit(child, { x, y })
  }
  for (const child of graph.children ?? []) visit(child, origins.get('root')!)
  const byId = new Map(nodes.map(n => [n.id, n]))
  const routed = new Map(graph.edges?.map(e => [e.id, e]))
  if (byId.size !== science.nodes.length || routed.size !== science.edges.length)
    fail('FIGURE_LAYOUT_INVALID', 'Layout changed the diagram topology')
  const edges = science.edges.map((e, i) => {
    const route = routed.get('e' + i)
    if (route?.sections?.length !== 1) return fail('FIGURE_LAYOUT_INVALID', 'Unrouted diagram edge')
    const origin = origins.get(route.container ?? 'root')
    if (!origin) return fail('FIGURE_LAYOUT_INVALID', 'Missing edge container')
    const translate = (p: ElkPoint) => ({ x: origin.x + coordinate(p.x), y: origin.y + coordinate(p.y) })
    const section = route.sections[0]
    const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(translate)
    points[0] = boundary(points[0], byId.get(e.from)!, style)
    points[points.length - 1] = boundary(points.at(-1)!, byId.get(e.to)!, style)
    const label = route.labels?.[0], block = input.edgeLabels[i]
    if (e.label && !label) return fail('FIGURE_LAYOUT_INVALID', 'Missing edge label')
    const lines = label ? placed(block, origin.x + coordinate(label.x) + coordinate(label.width)/2,
      origin.y + coordinate(label.y) + (coordinate(label.height) - block.height)/2) : []
    return { ...e, points, lines }
  })
  return { width: coordinate(graph.width), height: coordinate(graph.height), nodes, edges }
}

const epsilon = 1e-6
function contains(a: Box, b: Box) {
  return a.x <= b.x + epsilon && a.y <= b.y + epsilon &&
    a.x + a.width + epsilon >= b.x + b.width && a.y + a.height + epsilon >= b.y + b.height
}
function overlaps(a: Box, b: Box) {
  return a.x + a.width > b.x + epsilon && b.x + b.width > a.x + epsilon &&
    a.y + a.height > b.y + epsilon && b.y + b.height > a.y + epsilon
}

// Nested ELK edges can enter through the reserved header. Within that band
// keep the title as close to the center as possible, without crossing ink.
// A band with no free interval keeps its label and fails collision scoring.
function placeContainerTitles(g: Geometry, obstacles: Box[], size: number) {
  const gap = size * 0.4
  for (const node of g.nodes) {
    if (node.shape !== 'container') continue
    const lines = node.lines
    const top = lines[0].y, bottom = lines.at(-1)!.y + lines.at(-1)!.height
    const half = Math.max(...lines.map(l => l.width)) / 2 + gap
    const mid = node.x + node.width / 2
    const occupied = obstacles.filter(b => b.y < bottom && b.y + b.height > top)
      .sort((a, b) => a.x - b.x)
    let left = node.x, center: number | undefined
    function tryInterval(right: number) {
      if (right - left < half * 2) return
      const candidate = Math.max(left + half, Math.min(right - half, mid))
      if (center === undefined || Math.abs(candidate - mid) < Math.abs(center - mid)) center = candidate
    }
    for (const b of occupied) {
      if (b.x >= node.x + node.width) break
      tryInterval(b.x)
      left = Math.max(left, b.x + b.width)
    }
    tryInterval(node.x + node.width)
    if (center !== undefined) for (const line of lines) line.x = center - line.width / 2
  }
}

type Target = FigureScene['layoutEvidence']['target']
function scoreLayout(g: Geometry, style: Style, target: Target, checkTime: () => void): LayoutScore {
  const canvas = { x: 0, y: 0, width: g.width, height: g.height }
  const nodes = new Map(g.nodes.map(n => [n.id, n]))
  const leaves = g.nodes.filter(n => n.shape !== 'container')
  const stroke = style.strokeWidth
  const segments = g.edges.flatMap(e => e.points.slice(1).map((b, i) => {
    const a = e.points[i]
    return {
      x: Math.min(a.x, b.x) - stroke/2, y: Math.min(a.y, b.y) - stroke/2,
      width: Math.abs(a.x - b.x) + stroke, height: Math.abs(a.y - b.y) + stroke
    }
  }))
  placeContainerTitles(g, [...segments, ...g.edges.flatMap(e => e.lines), ...leaves], style.fontSize)
  let textOverflow = 0, textOverlaps = 0, nodeOverlaps = 0, edgeNodeOverlaps = 0
  let crossings = 0, bends = 0, cx = 0, cy = 0, mass = 0
  const labels: TextLine[] = []
  for (const [i, n] of g.nodes.entries()) {
    // A container encloses its children by design. Sibling overlap and
    // escaping the parent are both defects, containment is not.
    if (!contains(n.parentId ? nodes.get(n.parentId)! : canvas, n)) nodeOverlaps++
    for (let j = 0; j < i; j++)
      if (g.nodes[j].parentId === n.parentId && overlaps(g.nodes[j], n)) nodeOverlaps++
    for (const l of n.lines) {
      if (!contains(n, l) || !contains(canvas, l)) textOverflow++
      if (n.shape === 'container' && leaves.some(leaf => overlaps(l, leaf))) textOverlaps++
      if (l.text) labels.push(l)
    }
    if (n.shape !== 'container') {
      const area = n.width * n.height
      mass += area
      cx += area * (n.x + n.width / 2)
      cy += area * (n.y + n.height / 2)
    }
  }
  type Segment = { fixed: number; start: number; end: number; owner: string }
  const horizontal: Segment[] = [], vertical: Segment[] = []
  for (const edge of g.edges) {
    checkTime()
    for (const line of edge.lines) {
      if (!contains(canvas, line)) textOverflow++
      if (leaves.some(n => overlaps(line, n))) textOverlaps++
      if (line.text) labels.push(line)
    }
    bends += edge.points.length - 2
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1], b = edge.points[i]
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
      const width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y)
      if (width < epsilon) vertical.push({ fixed: x, start: y, end: y + height, owner: edge.id })
      else if (height < epsilon) horizontal.push({ fixed: y, start: x, end: x + width, owner: edge.id })
      else fail('FIGURE_LAYOUT_INVALID', 'Expected orthogonal edge routing')
      if (leaves.some(n => n.id !== edge.from && n.id !== edge.to && overlaps(n, { x, y, width, height })))
        edgeNodeOverlaps++
    }
  }
  // Strict interior intersections exclude shared ports and adjoining bends.
  for (const h of horizontal) {
    checkTime()
    for (const v of vertical) if (h.owner !== v.owner &&
      v.fixed > h.start + epsilon && v.fixed < h.end - epsilon &&
      h.fixed > v.start + epsilon && h.fixed < v.end - epsilon) crossings++
  }
  labels.sort((a, b) => a.y - b.y)
  for (const [i, a] of labels.entries()) {
    if (i % 16 === 0) checkTime()
    if (segments.some(b => overlaps(a, b))) textOverlaps++
    for (let j = i + 1; j < labels.length && labels[j].y < a.y + a.height; j++)
      if (overlaps(a, labels[j])) textOverlaps++
  }
  const pt = target.widthMm * 72 / 25.4 / g.width
  const fontPt = (labels.length ? Math.min(...labels.map(l => l.fontSize)) : style.fontSize) * pt
  const strokePt = Math.min(g.edges.length ? style.strokeWidth : Infinity,
    ...g.nodes.map(n => style.roles[n.role].lineWidth)) * pt
  const fontDeficitPt = Math.max(0, target.minFontPt - fontPt)
  const strokeDeficitPt = Math.max(0, target.minStrokePt - strokePt)
  const aspectError = Math.abs(Math.log(g.width / g.height / target.aspectRatio))
  const imbalance = Math.hypot(cx / mass / g.width - 0.5, cy / mass / g.height - 0.5)
  return {
    textOverflow, textOverlaps, nodeOverlaps, edgeNodeOverlaps, fontPt, strokePt, fontDeficitPt,
    strokeDeficitPt, crossings, bends, aspectError, imbalance,
    passed: textOverflow + textOverlaps + nodeOverlaps + edgeNodeOverlaps === 0 &&
      fontDeficitPt === 0 && strokeDeficitPt === 0
  }
}

// Lexicographic priorities: no number of soft gains buys a hard violation.
export function compareLayoutScores(a: LayoutScore, b: LayoutScore) {
  const conflicts = (s: LayoutScore) => s.textOverflow + s.textOverlaps + s.nodeOverlaps + s.edgeNodeOverlaps
  const shortfalls = (s: LayoutScore) => Number(s.fontDeficitPt > 0) + Number(s.strokeDeficitPt > 0)
  return conflicts(a) - conflicts(b) || shortfalls(a) - shortfalls(b) ||
    a.fontDeficitPt - b.fontDeficitPt || a.strokeDeficitPt - b.strokeDeficitPt ||
    a.crossings - b.crossings || a.bends - b.bends ||
    (a.aspectError + a.imbalance) - (b.aspectError + b.imbalance)
}

/** A deadline aborts the entire search instead of publishing a different
 * winner depending on machine speed. Ties use the first strategy. */
export async function compileFigureSpec(spec: FigureSpec, options: FigureCompilerOptions = {}): Promise<FigureScene> {
  const start = performance.now()
  const budgetMs = bounded(options.budgetMs ?? 10_000, 1, 30_000)
  const deadline = start + budgetMs
  const checkTime = () => { if (performance.now() >= deadline) throw timeoutError() }
  const count = bounded(options.maxCandidates ?? 12, 8, 16)
  if (!Number.isInteger(count)) invalid('Candidate count must be an integer')
  if (options.direction !== undefined && !['RIGHT', 'DOWN', 'LEFT', 'UP'].includes(options.direction))
    invalid('Invalid layout direction')
  const science = validateFigureSpec(spec)
  const token = options.styleToken
  const style = resolveStyle(token)
  const widthMm = bounded(options.widthMm ?? spec.widthMm ?? token?.widthMm ?? 120, 10, 1000)
  const target: Target = {
    widthMm, aspectRatio: bounded(options.aspectRatio ?? spec.aspectRatio ?? 1.5, 0.1, 10),
    minFontPt: bounded(options.minFontPt ?? Math.max(6, bounded(token?.minFontPt ?? 6, 1, 96)), 6, 96),
    minStrokePt: bounded(options.minStrokePt ?? Math.max(0.25, bounded(token?.minStrokePt ?? 0.25, 0.05, 12)), 0.25, 12)
  }
  const metrics = textMetrics(style, options.measureText, checkTime)
  const candidates: FigureScene['layoutEvidence']['candidates'] = []
  let best: { geometry: Geometry; score: LayoutScore; strategy: LayoutStrategy } | undefined
  checkTime()
  // The isolated Web DSL worker already has a hard deadline and a 160 MiB
  // heap. Keep all its candidates in that worker, with no nested allocation.
  const local = !isMainThread && workerData?.tuyanDslWorker === true ? new (ELK as any)() : undefined
  const worker = local ? undefined : elkWorker()
  try {
    for (let i = 0; i < count; i++) {
      checkTime()
      const s = strategy(i, style.fontSize, options.direction)
      const input = prepare(science, style, s, metrics.wrap)
      checkTime()
      const graph: ElkNode = worker ? await layout(worker, input.graph, deadline) : await local.layout(input.graph)
      checkTime()
      const geometry = sceneGeometry(science, style, input, graph)
      const score = scoreLayout(geometry, style, target, checkTime)
      candidates.push({ strategy: s, score })
      if (!best || compareLayoutScores(score, best.score) < 0) best = { geometry, score, strategy: s }
    }
  } finally {
    await worker?.terminate()
  }
  checkTime()
  if (!best) return fail('FIGURE_LAYOUT_INVALID', 'No completed layouts')
  return {
    schemaVersion: 1, figureTypeId: science.figureTypeId, ...best.geometry,
    widthMm, heightMm: widthMm * best.geometry.height / best.geometry.width, style,
    layoutEvidence: {
      candidateCount: candidates.length, winningStrategy: best.strategy, score: best.score, passed: best.score.passed,
      candidates, target, measurement: metrics.measurement(), budgetMs
    }
  }
}

/** Production adapter. The engine remains independently testable with custom
 * metrics, but smart layouts always use the same locked faces as export. */
export async function compilePublicationFigure(
  spec: FigureSpec, style: FigureStyle, direction?: Direction, aspectRatio?: number
) {
  const token = resolveFigureStyle(style)
  const scene = await compileFigureSpec(spec, {
    measureText, styleToken: token, widthMm: style.widthMm ?? spec.widthMm ?? token.widthMm,
    aspectRatio, direction, maxCandidates: direction ? 8 : 10, budgetMs: 6000
  })
  return { svg: renderFigureSceneToSvg(scene), layoutEvidence: scene.layoutEvidence }
}

function geometryOf(n: SceneNode, size: number, radius: number) {
  const { x, y, width: w, height: h } = n
  for (const v of [x, y, w, h]) coordinate(v)
  const cx = x + w / 2, cy = y + h / 2
  const rect = (rx: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`
  switch (n.shape) {
    case 'initial': return `<circle cx="${cx}" cy="${cy}" r="${w/2}"/>`
    case 'diamond': return `<polygon points="${cx},${y} ${x+w},${cy} ${cx},${y+h} ${x},${cy}"/>`
    case 'database': {
      const r = size * 0.4
      return `<path d="M${x} ${y+r}a${w/2} ${r} 0 0 1 ${w} 0v${h-2*r}a${w/2} ${r} 0 0 1 ${-w} 0Z"/>` +
        `<ellipse cx="${cx}" cy="${y+r}" rx="${w/2}" ry="${r}"/>`
    }
    case 'stack':
      return rect(0) + `<path fill="none" d="M${x} ${y+size*0.24}h${w}M${x} ${y+size*0.44}h${w}"/>`
    case 'container':
    case 'rounded': return rect(Math.min(bounded(radius, 0, 128), w/2, h/2))
    case 'rect': return rect(0)
    default: return invalid('Unsupported scene shape')
  }
}

/** Serialize the winning scene without rerouting, estimating text again or
 * changing the source's relationship directions. All labels stay editable. */
export function renderFigureSceneToSvg(scene: FigureScene) {
  if (scene?.schemaVersion !== 1 || !FIGURE_TYPES.includes(scene.figureTypeId)) invalid('Invalid figure scene')
  const { style, nodes, edges } = scene
  const size = bounded(style.fontSize, 6, 96)
  const stroke = bounded(style.strokeWidth, 0.1, 12)
  const ink = paint(style.edgeColor)
  const defs = CONNECTOR_KINDS.map(k => connectorMarker(k, 'tuyan-' + k, ink) +
    (hasStartMarker(k) && edges.some(e => e.arrowKind === k)
      ? connectorMarker(k, 'tuyan-' + k + '-start', ink, true) : '')).join('')
  const shapes: string[] = [], links: string[] = [], labels: string[] = []
  function text(lines: TextLine[], id: string, node: boolean) {
    const owner = node ? `data-tuyan-node="${id}" data-tuyan-part="label"`
      : `data-tuyan-for-edge="${id}" data-tuyan-part="edge-label"`
    for (const [i, line] of lines.entries()) {
      if (!line.text) continue
      const x = coordinate(line.x) + coordinate(line.width) / 2, y = coordinate(line.y) + coordinate(line.ascent)
      // Label and geometry namespaces must remain disjoint for arbitrary
      // valid science IDs, including a node literally named "label-0-x".
      const key = (node ? 'label-node-' : 'label-edge-') + i + '-' + id
      const typography = `font-size="${bounded(line.fontSize, 6, 96)}" font-weight="${fontWeight(line.weight)}"`
      labels.push(`<text data-tuyan-id="${key}" ${owner} x="${x}" y="${y}" ${typography} text-anchor="middle" xml:space="preserve" fill="${paint(style.textColor)}">${esc(line.text)}</text>`)
    }
  }
  for (const n of nodes) {
    const id = checkId(n.id)
    if (!roles.includes(n.role)) invalid('Invalid scene role')
    const role = style.roles[n.role]
    const fill = paint(n.shape === 'initial' ? role.stroke : role.fill)
    const outline = role.dash ? ` stroke-dasharray="${dashPattern(role.dash)}"` : ''
    const attrs = `fill="${fill}" stroke="${paint(role.stroke)}" stroke-width="${bounded(role.lineWidth, 0.1, 12)}"${outline}`
    shapes.push(`<g data-tuyan-id="node-${id}" data-tuyan-node="${id}" data-tuyan-role="${n.role}" data-tuyan-part="shape" ${attrs}>${geometryOf(n, size, role.radius)}</g>`)
    text(n.lines, id, true)
  }
  for (const e of edges) {
    const id = checkId(e.id), kind = e.arrowKind
    if (!CONNECTOR_KINDS.includes(kind) || e.points.length < 2) invalid('Invalid scene edge')
    const points = e.points.map(p => `${coordinate(p.x)},${coordinate(p.y)}`).join(' ')
    const marker = `url(#tuyan-${kind})`
    const start = hasStartMarker(kind) ? ` marker-start="url(#tuyan-${kind}-start)"` : ''
    const dash = e.dashed ? ` stroke-dasharray="${dashPattern(style.edgeDash)}"` : ''
    links.push(`<polyline data-tuyan-id="edge-${id}" data-tuyan-edge="${id}" data-tuyan-part="connector" data-tuyan-from="${checkId(e.from)}" data-tuyan-to="${checkId(e.to)}" data-tuyan-arrow-kind="${kind}" data-tuyan-dashed="${Boolean(e.dashed)}" points="${points}" fill="none" stroke="${ink}" stroke-width="${stroke}" stroke-linejoin="round"${dash}${start} marker-end="${marker}"/>`)
    text(e.lines, id, false)
  }
  const w = coordinate(scene.width), h = coordinate(scene.height)
  const title = getFigureType(scene.figureTypeId)?.en || scene.figureTypeId
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${coordinate(scene.widthMm)}mm" height="${coordinate(scene.heightMm)}mm" viewBox="0 0 ${w} ${h}" font-family="${esc(family(style.fontFamily))}">` +
    `<title>${esc(title)}</title><defs>${defs}</defs><g data-tuyan-layer="background"><rect width="${w}" height="${h}" fill="${paint(style.background)}"/></g>` +
    `<g data-tuyan-layer="shapes">${shapes.join('')}</g><g data-tuyan-layer="connectors">${links.join('')}</g>` +
    `<g data-tuyan-layer="labels">${labels.join('')}</g></svg>`
  if (!validSvgSize(svg)) fail('FIGURE_SCENE_TOO_LARGE', SVG_SIZE_ERROR)
  return svg
}
