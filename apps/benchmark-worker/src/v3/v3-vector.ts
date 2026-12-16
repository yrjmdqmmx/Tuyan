import {
  canonicalHash,
  type V3Graph,
  type V3Patch,
  type V3Case,
  type V3Finding,
} from '@paperbanana/benchmark-core'
import sharp from 'sharp'
import { compileTopologySource, checkCausalSource } from '../../../paperbanana-api/src/vector-dsl-engines.js'
import { applySvgPatchOperations } from '../../../paperbanana-api/src/svg-patch-ops.js'
import { svgElements } from '../../../paperbanana-api/src/svg-semantic-layers.js'
import { renderSvgForReview } from '../../../paperbanana-api/src/svg-review.js'
import { textOverlaps } from '../../../paperbanana-api/src/text-geometry.js'
import { auditVector } from '../../../paperbanana-api/src/preflight-vector.js'
import { journalVisualChecks } from '../../../paperbanana-api/src/journal-visual-checks.js'
import { JOURNAL_VERSION } from '../../../../packages/api/src/journal-catalog-v14.js'
import { journalSnapshot, resolveJournalSpecs } from '../../../../packages/api/src/journal-rules.js'
import type { PreflightCheckItem } from '../../../../packages/types/src/index.js'

// Unique labels fix the isomorphism. Arbitrary internal identifiers and object order are immaterial.
type Node = { id: string; labels: { text: string }[]; children?: Node[]; edges?: unknown[] }
function label(n: Node) {
  if (n.labels?.length !== 1 || typeof n.labels[0].text !== 'string') throw Error('V3_LABEL')
  return n.labels[0].text
}
function equalSet(a: unknown[], b: unknown[]) {
  return a.map(canonicalHash).sort().join() === b.map(canonicalHash).sort().join()
}
export class V3CycleError extends Error {
  constructor(readonly edge: string) {
    super('V3_CAUSAL_CYCLE')
  }
}
export function checkV3Graph(content: string, expected: V3Graph) {
  const input = JSON.parse(content)
  const names = new Map<string, string>(),
    idMap = new Map<string, string>(),
    seenIds = new Set<string>(),
    containers = new Set<string>(),
    nodes: V3Graph['nodes'] = []
  let nodeSeq = 0
  const checkRawId = (id: unknown) => {
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id.length > 128 ||
      seenIds.has(id) ||
      ['__root__', '__proto__', 'constructor', 'prototype'].includes(id)
    )
      throw Error('V3_GRAPH_ID')
    seenIds.add(id)
    return id
  }
  function visit(n: Node, container?: string): Record<string, unknown> {
    if (n.edges?.length) throw Error('V3_GRAPH_ID')
    const rawId = checkRawId(n.id)
    const safeId = 'n' + nodeSeq++
    idMap.set(rawId, safeId)
    const name = label(n)
    names.set(rawId, name)
    const clone: Record<string, unknown> = { ...n, id: safeId }
    if (n.children?.length) {
      if (container || containers.has(name)) throw Error('V3_GRAPH_CONTAINER')
      containers.add(name)
      clone.children = n.children.map((c) => visit(c, name))
    } else nodes.push({ label: name, container })
    return clone
  }
  const canonicalChildren = input.children.map((n: Node) => visit(n))
  const canonicalEdges: Record<string, unknown>[] = []
  const edges: V3Graph['edges'] = input.edges.map(
    (e: Node & { sources: string[]; targets: string[]; arrowKind: string; dashed: boolean }, idx: number) => {
      checkRawId(e.id)
      if (e.sources.length !== 1 || e.targets.length !== 1) throw Error('V3_EDGE_ARITY')
      const src = idMap.get(e.sources[0]),
        dst = idMap.get(e.targets[0])
      if (!src || !dst) throw Error('V3_EDGE_ENDPOINT')
      canonicalEdges.push({ ...e, id: 'e' + idx, sources: [src], targets: [dst] })
      return {
        from: names.get(e.sources[0]),
        to: names.get(e.targets[0]),
        label: label(e),
        kind: e.arrowKind,
        dashed: e.dashed,
      }
    }
  )
  const canonicalJson = JSON.stringify({ ...input, id: 'root', children: canonicalChildren, edges: canonicalEdges })
  if (expected.causal) {
    // Associate a cycle with a precise back edge before the publication compiler
    // rejects the graph, so it is counted as a scientific direction error.
    const active = new Set<string>(),
      done = new Set<string>()
    const next = Map.groupBy(edges, (e) => e.from)
    function walk(from: string) {
      if (done.has(from)) return
      active.add(from)
      for (const { to } of next.get(from) ?? []) {
        if (active.has(to)) throw new V3CycleError(from + ' → ' + to)
        walk(to)
      }
      active.delete(from)
      done.add(from)
    }
    if (new Set(names.values()).size === names.size) for (const name of names.values()) walk(name)
    checkCausalSource('elk', canonicalJson)
  }
  const node =
    expected.nodes.find((n) => !nodes.some((x) => x.label === n.label && x.container === n.container)) ??
    nodes.find((n) => !expected.nodes.some((x) => x.label === n.label && x.container === n.container))
  const edge =
    expected.edges.find((e) => !edges.some((x) => canonicalHash(e) === canonicalHash(x))) ??
    edges.find((e) => !expected.edges.some((x) => canonicalHash(e) === canonicalHash(x)))
  return {
    nodesMatch: equalSet(nodes, expected.nodes),
    edgesMatch: equalSet(edges, expected.edges),
    node,
    edge,
    canonicalJson,
  }
}

export function patchV3(content: string, patch: V3Patch) {
  const ops = JSON.parse(content)
  if (
    !Array.isArray(ops) ||
    !ops.length ||
    ops.length > 64 ||
    ops.some((o) => !['setText', 'setTypography', 'setStrokeWidth'].includes(o.op))
  )
    throw Error('V3_PATCH_OPS')
  const { svg, changedIds } = applySvgPatchOperations(patch.svg, ops, Object.keys(patch.targets))
  const before = svgElements(patch.svg, false, true),
    after = svgElements(svg, false, true)
  const failures: string[] = []
  if (before.length !== after.length) throw Error('V3_PATCH_STRUCTURE')
  before.forEach((prev, i) => {
    const next = after[i],
      id = prev.attributes['data-tuyan-id']
    const { text = prev.directText, ...attrs } = patch.targets[id] ?? {}
    if (
      next.name !== prev.name ||
      next.directText !== text ||
      canonicalHash(next.attributes) !== canonicalHash({ ...prev.attributes, ...attrs })
    )
      failures.push(id || 'root')
  })
  return { svg, changedIds, failures }
}
function journal(svg: string) {
  const snapshot = journalSnapshot({
    journalId: 'nature',
    version: JOURNAL_VERSION,
    stage: 'production',
    purpose: 'main',
    contentType: 'schematic',
    rasterKind: 'color',
    widthMm: 89,
  })
  const resolved = resolveJournalSpecs(snapshot, 'svg')
  const width = (89 * 72) / 25.4
  const audit = auditVector(svg, width, resolved.effective.font?.minPt ?? 0, resolved.effective.stroke?.minPt ?? 0)
  const checks: PreflightCheckItem[] = []
  journalVisualChecks(checks, resolved, 'production', 'stage', audit)
  const overlap = textOverlaps(audit.measuredText).length
  const clipped = audit.measuredText.filter(
    (b) => b.x < 0 || b.y < 0 || b.x + b.width > width || b.y + b.height > (audit.heightMm * 72) / 25.4
  ).length
  const ids = (requirement: string) =>
    checks.filter((x) => x.requirement === requirement && x.status === 'unmet').map((x) => x.id)
  return {
    overlap,
    clipped,
    version: JOURNAL_VERSION,
    suggestedWidthMm: 89,
    hard: ids('hard'),
    recommendations: ids('recommendation'),
    manual: [
      ...new Set([
        ...checks.filter((x) => x.status === 'uncheckable').map((x) => x.id),
        ...resolved.rules.filter((x) => x.requirement === 'manual').map((x) => x.id),
      ]),
    ],
  }
}
const pixels = (png: Buffer) => sharp(png).flatten({ background: '#fff' }).removeAlpha().raw().toBuffer()
async function visibleLabels(svg: string, png: Buffer, required: string[]) {
  const elements = svgElements(svg, false, true)
  const original = await pixels(png)
  const missing: string[] = []
  // Removing the glyphs must change actual rendered pixels. This also catches inherited
  // opacity, clipping, off-canvas transforms, white-on-white and occluding rectangles.
  for (const name of required) {
    const matching = elements.filter((e) => ['text', 'tspan'].includes(e.name) && e.directText?.trim() === name)
    if (!matching.length || matching.length > 8) {
      missing.push(name)
      continue
    }
    let stripped = svg
    for (const el of matching.reverse()) stripped = stripped.slice(0, el.start) + stripped.slice(el.end)
    const without = await pixels((await renderSvgForReview(stripped)).png)
    let changed = 0
    for (let i = 0; i < original.length; i += 3)
      if (Math.max(...[0, 1, 2].map((j) => Math.abs(original[i + j] - without[i + j]))) > 24) changed++
    if (changed < Math.max(8, name.length * 3)) missing.push(name)
  }
  return missing
}
export async function evaluateV3Vector(task: V3Case, source: string) {
  let svg = source
  const facts: Record<string, unknown> = {},
    findings: V3Finding[] = []
  if (task.graph) {
    const check = checkV3Graph(source, task.graph)
    Object.assign(facts, { nodesMatch: check.nodesMatch, edgesMatch: check.edgesMatch })
    if (!check.nodesMatch)
      findings.push({
        code: 'missing_critical_entity',
        anchor: 'nodes',
        evidence: `${task.id}: node/container ${JSON.stringify(check.node ?? { count: task.graph.nodes.length })} mismatch`,
      })
    if (!check.edgesMatch)
      findings.push({
        code: 'topology_direction_error',
        anchor: 'edges',
        evidence: `${task.id}: directed edge ${JSON.stringify(check.edge ?? { count: task.graph.edges.length })} mismatch`,
      })
    svg = (await compileTopologySource('elk', check.canonicalJson, task.graph.causal ? { figureTypeId: 'causal_dag' } : {})).svg
  } else if (task.patch) {
    const patched = patchV3(source, task.patch)
    svg = patched.svg
    facts.changedIds = patched.changedIds
    for (const id of patched.failures)
      findings.push({
        code: 'edit_target_or_preservation_failure',
        anchor: id,
        evidence: `${id} failed exact DOM delta`,
      })
  }
  const els = svgElements(svg)
  if (
    els.some((e) => /^(?:.*:)?(?:image|feImage|foreignObject|script)$/i.test(e.name)) ||
    /data\s*:\s*image\//i.test(svg)
  )
    throw Error('V3_UNSAFE_SVG')
  const native = task.kind === 'native_svg'
  const render = await renderSvgForReview(svg, { localQualityChecks: native })
  if (native) {
    const missing = await visibleLabels(svg, render.png, task.requiredText!)
    facts.missing = missing
    for (const name of missing)
      findings.push({
        code: 'missing_critical_entity',
        anchor: name,
        evidence: `No visible text pixels for ${name}`,
      })
    const q = render.localQuality!
    const requiredMarkers = ['s01', 's02'].includes(task.id) ? 3 : 1
    facts.markerCount = q.checked
    if (
      q.checked < requiredMarkers ||
      q.status === 'issues_found' ||
      !els.some((e) => e.attributes['marker-end']?.startsWith('url(#'))
    )
      findings.push({
        code: 'topology_direction_error',
        anchor: 'markers',
        evidence: `marker-end visible count ${q.checked}, status ${q.status}`,
      })
  }
  const paper = journal(svg)
  facts.journal = paper
  const score = findings.length
    ? 0
    : 10 - Number(!!paper.overlap) - Number(!!paper.clipped) - Number(!!paper.hard.length)
  return { png: render.png, svg, objective: { facts, findings, score } }
}
