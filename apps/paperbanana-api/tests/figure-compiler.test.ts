import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FIGURE_TYPES, compileFigureSpec, compareLayoutScores, renderFigureSceneToSvg, validateFigureSpec,
  type FigureScene, type FigureSpec, type FigureSpecNode
} from '../src/figure-compiler.js'
import { auditVector } from '../src/preflight-vector.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'
import { applySvgPatchOperations, CONNECTOR_KINDS } from '../src/svg-patch-ops.js'
import { svgElements } from '../src/svg-semantic-layers.js'

function chain(length = 3): FigureSpec {
  const nodes = Array.from({ length }, (_, i) => ({ id: 'n' + i, label: 'Node ' + i }))
  return {
    schemaVersion: 1, figureTypeId: 'workflow', nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: 'r' + i, from: nodes[i].id, to: n.id }))
  }
}
function assertBest(scene: FigureScene, count: number) {
  const evidence = scene.layoutEvidence
  assert.equal(evidence.candidateCount, count)
  assert.equal(evidence.candidates.length, count)
  assert.equal(new Set(evidence.candidates.map(c => JSON.stringify(c.strategy))).size, count)
  for (const key of ['direction', 'layerSpacing', 'nodeSpacing', 'layering', 'preservePortOrder', 'wrapWidth'] as const)
    assert.ok(new Set(evidence.candidates.map(c => c.strategy[key])).size > 1)
  for (const c of evidence.candidates) assert.ok(compareLayoutScores(evidence.score, c.score) <= 0)
  assert.equal(evidence.passed, evidence.score.passed)
  assert.ok(evidence.candidates.some(c => c.score === evidence.score && c.strategy === evidence.winningStrategy))
}

for (const figureTypeId of FIGURE_TYPES) {
  test(figureTypeId + ' retains topology, measured labels and eight deterministic candidate strategies', async () => {
    const spec: FigureSpec = { ...chain(), figureTypeId }
    if (figureTypeId === 'state_transition') spec.edges = [
      ...spec.edges, { from: 'n2', to: 'n0', label: 'reset' }, { from: 'n1', to: 'n1', label: 'wait' }
    ]
    const before = structuredClone(spec)
    const scene = await compileFigureSpec(spec, { maxCandidates: 8 })
    assert.deepEqual(spec, before)
    assert.equal(scene.figureTypeId, figureTypeId)
    assert.equal(scene.schemaVersion, 1)
    assert.deepEqual(scene.nodes.map(n => [n.id, n.label]), spec.nodes.map(n => [n.id, n.label]))
    assert.deepEqual(scene.edges.map(e => [e.from, e.to, e.label]), spec.edges.map(e => [e.from, e.to, e.label ?? '']))
    assert.ok(scene.edges.every(e => e.points.length >= 2))
    assertBest(scene, 8)
    assert.equal(scene.layoutEvidence.measurement, 'fallback')
    assert.equal(scene.layoutEvidence.passed, true)
    assert.equal(scene.layoutEvidence.score.nodeOverlaps, 0)
    assert.equal(scene.layoutEvidence.score.textOverflow, 0)
    assert.ok(scene.layoutEvidence.score.fontPt >= 6)
    assert.ok(scene.layoutEvidence.score.strokePt >= 0.25)
  })
}

test('real Kahn rejection includes a disconnected cycle, a self-loop and implied reverse arcs, before measurement', async () => {
  const spec: FigureSpec = { ...chain(5), figureTypeId: 'causal_dag' }
  const [a, b, c, d] = spec.edges
  let called = false
  for (const edges of [
    [a, b, c, d, { from: 'n4', to: 'n1' }],
    [a, d, { from: 'n4', to: 'n3' }],
    [{ from: 'n0', to: 'n0' }],
    [{ ...a, arrowKind: 'bidirectional' as const }],
    [{ ...b, arrowKind: 'reversible' as const }]
  ]) await assert.rejects(compileFigureSpec({ ...spec, edges }, {
    measureText() { called = true; return 5 }
  }), { code: 'CAUSAL_DAG_CYCLE', businessCode: 'CAUSAL_DAG_CYCLE' })
  assert.equal(called, false)
  assert.doesNotThrow(() => validateFigureSpec({ ...spec, edges: [a, { ...a, id: 'parallel' }, b, d] }))
})

test('strict schema, endpoints, container depth, node/edge caps and safe labels', () => {
  const spec = chain()
  const leaf = { id: 'z', label: 'Leaf' }
  const wrap = (node: FigureSpecNode, id: string): FigureSpecNode => ({ id, label: id, children: [node] })
  const tree = wrap(wrap(wrap(leaf, 'c'), 'b'), 'a')
  const nested = { ...spec, nodes: [tree], edges: [] }
  assert.equal(validateFigureSpec(nested).nodes.at(-1)!.depth, 3)
  for (const invalid of [
    { schemaVersion: 2 }, { figureTypeId: 'arbitrary' }, { nodes: [] }, { nodes: [leaf, leaf], edges: [] },
    { nodes: [{ ...leaf, id: 'x" onload="X' }], edges: [] }, { nodes: [{ ...leaf, shape: 'xml' }], edges: [] },
    { nodes: [{ ...leaf, label: 'A\0B' }], edges: [] }, { nodes: [{ ...leaf, label: '' }], edges: [] },
    { nodes: [wrap(tree, 'd')], edges: [] }, { nodes: [tree], edges: [{ from: 'a', to: 'z' }] },
    { nodes: [{ ...leaf, parentId: 'missing' }], edges: [] }, { nodes: [tree, leaf], edges: [] },
    { nodes: [{ ...leaf, shape: 'container', parentId: 'z' }], edges: [] },
    { edges: [{ from: 'n1', to: 'missing' }] }, { edges: [spec.edges[0], spec.edges[0]] },
    { edges: [{ from: 'n1', to: 'n0', arrowKind: 'html' }] },
    { edges: [{ from: 'n1', to: 'n0', dashed: 'yes' }] },
    { nodes: chain(161).nodes }, { nodes: [wrap(leaf, 'group'), ...chain(159).nodes] },
    { edges: Array(241).fill({ from: 'n0', to: 'n1' }) }
  ]) assert.throws(() => validateFigureSpec({ ...spec, ...invalid } as FigureSpec), { code: 'FIGURE_SPEC_INVALID' })
  const frozen = validateFigureSpec(spec)
  for (const item of [frozen, frozen.nodes, frozen.edges, ...frozen.nodes, ...frozen.edges]) assert.ok(Object.isFrozen(item))
})

test('nested edges and their labels use absolute scene coordinates, including cross-container routes', async () => {
  const spec: FigureSpec = {
    ...chain(), figureTypeId: 'system_architecture',
    nodes: [
      { id: 'root', label: 'Main', children: [{ id: 'G', label: 'Group', children: [
        { id: 'h', label: 'Sub', shape: 'container' }
      ] }] },
      { id: 'i', label: 'Input', parentId: 'h' }, { id: 'j', label: 'Output', parentId: 'h' },
      { id: '__proto__', label: 'Other' }
    ],
    edges: [{ from: 'i', to: 'j', label: 'test' }, { from: 'j', to: '__proto__', label: 'out' }]
  }
  const scene = await compileFigureSpec(spec)
  assertBest(scene, 12)
  assert.equal(scene.layoutEvidence.score.nodeOverlaps, 0)
  const byId = new Map(scene.nodes.map(n => [n.id, n]))
  assert.equal(byId.get('i')?.depth, 3)
  const near = (a: number, b: number) => Math.abs(a - b) < 0.001
  for (const e of scene.edges) {
    for (const [id, p] of [[e.from, e.points[0]], [e.to, e.points.at(-1)!]] as const) {
      const n = byId.get(id)!
      assert.ok(near(p.x, n.x) || near(p.x, n.x + n.width) || near(p.y, n.y) || near(p.y, n.y + n.height))
      assert.ok(p.x >= n.x - 0.001 && p.x <= n.x + n.width + 0.001)
      assert.ok(p.y >= n.y - 0.001 && p.y <= n.y + n.height + 0.001)
    }
  }
  const l = scene.edges[0].lines[0], owner = byId.get('h')!
  assert.ok(l.x > owner.x && l.x + l.width < owner.x + owner.width)
  assert.ok(l.y > owner.y && l.y + l.height < owner.y + owner.height)
  const svg = renderFigureSceneToSvg(scene)
  assert.match(svg, /data-tuyan-edge="edge-1" data-tuyan-part="label"/)
  assert.doesNotMatch(svg, /data-tuyan-for-edge=/)
})

test('entering a container clears its title or invalidates that candidate', async () => {
  const spec: FigureSpec = {
    schemaVersion: 1, figureTypeId: 'dataflow', aspectRatio: 0.2,
    nodes: [{ id: 'i', label: 'Input' }, { id: 'g', label: 'Response', children: [
      { id: 'out', label: 'Long measured output with various parts' },
      { id: 'b', label: 'Next' }, { id: 'a', label: 'Other' }
    ] }],
    edges: [{ from: 'i', to: 'out' }, { from: 'out', to: 'a' }, { from: 'out', to: 'b' }]
  }
  const scene = await compileFigureSpec(spec)
  assert.equal(scene.layoutEvidence.winningStrategy.direction, 'DOWN')
  assert.ok(scene.layoutEvidence.passed)
  const title = scene.nodes.find(n => n.id === 'g')!.lines[0]
  const [start, end] = scene.edges[0].points
  assert.ok(start.y < title.y && end.y > title.y + title.height)
  assert.ok(start.x < title.x || start.x > title.x + title.width)

  const narrow = await compileFigureSpec({ ...spec, edges: spec.edges.slice(0, 1),
    nodes: [spec.nodes[0], { id: 'g', label: 'Response', children: [{ id: 'out', label: 'A' }] }] })
  assert.ok(narrow.layoutEvidence.candidates.some(c => c.score.textOverlaps > 0 && !c.score.passed))
  assert.equal(narrow.layoutEvidence.score.textOverlaps, 0)
})

test('a complete repeated search preserves the scene and SVG byte for byte, including style and metrics', async () => {
  const spec: FigureSpec = {
    ...chain(4), widthMm: 175, figureTypeId: 'neural_architecture',
    nodes: [
      { id: 'n0', label: '输入 <图像> & test "A"\n🧪', shape: 'database' },
      { id: 'n1', label: 'Wide encoder and a long sequence of layers', shape: 'stack' },
      { id: 'n2', label: 'Check', shape: 'diamond' },
      { id: 'n3', label: 'Output', shape: 'rect' }
    ]
  }
  let calls = 0
  const run = () => compileFigureSpec(spec, {
    maxCandidates: 16,
    styleToken: { fontFamily: 'Noto Sans', fontSizePx: 18, strokeWidth: 1.2, palette: 'okabe-ito', textColor: '#123456' },
    measureText(text, opts) {
      assert.equal(opts.fontSizePx, 18)
      assert.equal(opts.fontFamily, 'Noto Sans')
      calls++
      return { width: [...text].length * 12, ascent: 16, descent: 5, height: 24 }
    }
  })
  const scene = await run()
  assertBest(scene, 16)
  assert.ok(calls > 0)
  assert.equal(scene.layoutEvidence.measurement, 'injected')
  assert.equal(scene.style.nodeStroke, '#0072B2')
  assert.ok(scene.nodes[1].lines.length > 1)
  for (const n of scene.nodes) {
    assert.equal(n.lines.map(l => l.text).join(''), n.label.replaceAll('\n', ''))
    for (const l of n.lines) {
      assert.equal(l.height, 24)
      assert.ok(l.x >= n.x && l.x + l.width <= n.x + n.width)
    }
  }
  const again = await run()
  assert.deepEqual(again, scene)
  const svg = renderFigureSceneToSvg(scene)
  assert.equal(renderFigureSceneToSvg(again), svg)
  assert.match(svg, /&lt;图像&gt;/)
  assert.match(svg, /&amp;/)
  assert.match(svg, /#123456/)
  assert.doesNotMatch(svg, /<图像>/)
  const audit = auditVector(svg, 175 * 72 / 25.4, 6, 0.25)
  assert.ok(Math.abs(audit.typography.minFontPt! - scene.layoutEvidence.score.fontPt) < 1e-7)
  assert.ok(Math.abs(audit.strokes.minStrokePt! - scene.layoutEvidence.score.strokePt) < 1e-7)
  assert.throws(() => renderFigureSceneToSvg({ ...scene, style: { ...scene.style, textColor: 'url(//bad)' } }))
})

test('a resolved P1 token drives role paints, real font options and minimum printed sizes', async () => {
  const styleToken = {
    version: 1, stylePreset: 'architecture', widthMm: 120, minFontPt: 6, minStrokePt: 0.25,
    palette: 'tuyan', colors: ['#2F6F8F', '#E07A3F'], text: '#1a252d', background: 'white',
    roles: {
      frozen: { fill: '#EFEFEF', stroke: '#333333', dash: '4 3', lineWidth: 1.35, radius: 5, weight: 400 },
      output: { fill: '#EFEAFA', stroke: '#714588', dash: '', lineWidth: 2, radius: 4, weight: 700 }
    },
    typography: {
      family: 'Noto Sans', title: { fontSize: 21, pt: 9.33, weight: 700 },
      body: { fontSize: 18, pt: 8, weight: 400 }, caption: { fontSize: 16, pt: 7.11, weight: 400 }
    },
    strokes: { thin: 1.5, strong: 2, color: '#294051' }, arrow: { dash: '5 3' }
  } as const
  const measures = new Set<string>()
  function measureText(text: string, opts: { family?: string; fontSize: number; italic?: boolean; bold?: boolean }) {
    assert.equal(opts.family, 'Noto Sans')
    assert.equal(opts.italic, false)
    measures.add(opts.fontSize + '/' + opts.bold)
    return text.length * opts.fontSize * (opts.bold ? 0.7 : 0.6)
  }
  const scene = await compileFigureSpec({
    schemaVersion: 1, figureTypeId: 'neural_architecture',
    nodes: [{ id: 'g', label: 'Model', children: [
      { id: 'a', role: 'frozen', label: 'Layer' }, { id: 'b', role: 'output', label: 'Layer' }
    ] }],
    edges: [{ from: 'a', to: 'b', label: 'Layer', dashed: true }]
  }, { styleToken, measureText })
  assert.equal(scene.widthMm, 120)
  assert.deepEqual(measures, new Set(['21/true', '18/false', '18/true', '16/false']))
  const svg = renderFigureSceneToSvg(scene)
  const attrs = (id: string) => svgElements(svg).find(el => el.attributes['data-tuyan-id'] === id)!.attributes
  assert.equal(attrs('node-a')['stroke-dasharray'], '4 3')
  assert.equal(attrs('node-b').fill, '#EFEAFA')
  assert.equal(attrs('label-node-0-b')['font-weight'], '700')
  assert.equal(attrs('edge-edge-1')['stroke-dasharray'], '5 3')
  assert.equal(attrs('edge-edge-1').stroke, '#294051')
  const audit = auditVector(svg, 120 * 72 / 25.4, 6, 0.25)
  const score = scene.layoutEvidence.score
  assert.ok(Math.abs(audit.typography.minFontPt! - score.fontPt) < 1e-7)
  assert.ok(Math.abs(audit.strokes.minStrokePt! - score.strokePt) < 1e-7)
  assert.ok(Math.abs(score.fontPt / score.strokePt - 16/1.35) < 1e-7)
})

test('physical hard constraints win over aspect, and a failed target is reported honestly', async () => {
  const input = chain(6)
  const spec = { ...input, widthMm: 85, aspectRatio: 9, nodes: input.nodes.map(n => ({ ...n, label: 'Observation ' + n.id })) }
  const scene = await compileFigureSpec(spec)
  const evidence = scene.layoutEvidence
  assert.ok(evidence.candidates.some(c => !c.score.passed && c.score.aspectError < evidence.score.aspectError))
  assert.equal(evidence.winningStrategy.direction, 'DOWN')
  assert.equal(evidence.passed, true)
  const failed = await compileFigureSpec(spec, { widthMm: 10, styleToken: { strokeWidth: 0.1 } })
  assert.equal(failed.layoutEvidence.passed, false)
  assert.ok(failed.layoutEvidence.score.fontDeficitPt > 0)
  assert.ok(failed.layoutEvidence.score.strokeDeficitPt > 0)
  const good = { ...evidence.score, crossings: 99, bends: 500 }
  const cheaper = { ...good, crossings: 0, bends: 0, aspectError: 0, imbalance: 0 }
  for (const violation of ['textOverflow','nodeOverlaps','textOverlaps','edgeNodeOverlaps','fontDeficitPt','strokeDeficitPt'])
    assert.ok(compareLayoutScores(good, { ...cheaper, [violation]: 1 }) < 0)
  assert.ok(compareLayoutScores({ ...cheaper, bends: 10 }, { ...cheaper, crossings: 1 }) < 0)
  assert.ok(compareLayoutScores({ ...cheaper, aspectError: 10 }, { ...cheaper, bends: 1 }) < 0)
})

test('the SVG has four semantic markers, addressable parts, root layers and editable connectors', async () => {
  const base = chain(5)
  const scene = await compileFigureSpec({ ...base, figureTypeId: 'mechanism', widthMm: 85,
    edges: base.edges.map((e, i) => ({ ...e, arrowKind: CONNECTOR_KINDS[i], dashed: i === 2, label: 'Step ' + (i+1) })) })
  const svg = renderFigureSceneToSvg(scene)
  const items = svgElements(svg)
  assert.equal(items[0].attributes.width, '85mm')
  assert.deepEqual(items.filter(el => el.parent === items[0] && el.name === 'g').map(el => el.attributes['data-tuyan-layer']),
    ['background', 'shapes', 'connectors', 'labels'])
  const objects = items.map(el => el.attributes['data-tuyan-id']).filter(Boolean)
  assert.equal(new Set(objects).size, objects.length)
  const markers = items.filter(el => el.name === 'marker')
  assert.equal(markers.filter(el => !el.attributes.id.endsWith('-start')).length, 4)
  assert.equal(markers.filter(el => el.attributes.id.endsWith('-start')).length, 2)
  assert.equal(items.filter(el => el.attributes['data-tuyan-node'] && el.attributes['data-tuyan-part'] === 'shape').length, 5)
  const links = items.filter(el => el.attributes['data-tuyan-edge'] && el.attributes['data-tuyan-part'] === 'connector')
  assert.equal(links.length, 4)
  assert.equal(items.filter(el => el.attributes['data-tuyan-edge'] && el.attributes['data-tuyan-part'] === 'label').length, 4)
  for (const [i, link] of links.entries()) {
    const a = link.attributes, kind = CONNECTOR_KINDS[i]
    assert.equal(a['data-tuyan-arrow-kind'], kind)
    assert.equal(a['data-tuyan-from'], 'n' + i)
    assert.equal(a['data-tuyan-to'], 'n' + (i+1))
    assert.equal(a['marker-end'], 'url(#tuyan-' + kind + ')')
    assert.equal(Boolean(a['marker-start']), i === 1 || i === 3)
    assert.equal(Boolean(a['stroke-dasharray']), i === 2)
  }
  const patched = applySvgPatchOperations(svg, [
    { op: 'setConnectorKind', targetId: links[0].attributes['data-tuyan-id'], kind: 'inhibition' },
    { op: 'setText', targetId: 'label-node-0-n0', text: 'Edited' }
  ])
  assert.equal(svgElements(patched.svg).filter(el => el.name === 'marker').length, markers.length)
  assert.match(patched.svg, />Edited<\/text>/)
  assert.ok((await renderProgrammaticSvg(patched.svg)).png.length > 1000)
})

test('identifiers with label-like prefixes remain uniquely editable', async () => {
  const scene = await compileFigureSpec({
    schemaVersion: 1, figureTypeId: 'workflow',
    nodes: [{ id: 'x', label: 'First' }, { id: 'label-0-x', label: 'Second' }],
    edges: [{ id: 'x', from: 'x', to: 'label-0-x', label: 'Go' },
      { id: 'label-0-x', from: 'label-0-x', to: 'x', label: 'Again' }]
  })
  const result = applySvgPatchOperations(renderFigureSceneToSvg(scene), [
    { op: 'setText', targetId: 'label-node-0-x', text: 'Changed' },
    { op: 'setText', targetId: 'label-edge-0-x', text: 'Changed edge' }
  ])
  assert.equal(result.changedIds.length, 2)
  assert.match(result.svg, />Second<\/text>/)
  assert.match(result.svg, />Again<\/text>/)
})

test('the caller cannot mutate the frozen topology via the injected text measurer', async () => {
  const spec = chain(2)
  const scene = await compileFigureSpec(spec, { measureText(s) {
    spec.nodes[0].label = 'changed'
    spec.edges[0].to = 'unknown'
    return s === 'Node 0' ? NaN : 9 * s.length
  } })
  assert.equal(scene.nodes[0].label, 'Node 0')
  assert.equal(scene.edges[0].to, 'n1')
  assert.equal(scene.layoutEvidence.measurement, 'mixed')
})

test('enforces a single task deadline and a finite 8–16 search bound', async () => {
  for (const options of [
    { maxCandidates: 7 }, { maxCandidates: 17 }, { maxCandidates: 8.5 }, { budgetMs: Infinity },
    { budgetMs: 0 }, { widthMm: -1 }, { minFontPt: 2 }, { minStrokePt: 0.1 },
    { styleToken: { fontFamily: 'Arial" onload="x' } }, { styleToken: { background: 'url(http://bad)' } },
    { styleToken: { roles: { output: { dash: '8 1" onclick="x' } } } },
    { styleToken: { arrow: { dash: 'url(#evil)' } } }
  ]) await assert.rejects(compileFigureSpec(chain(), options), { code: 'FIGURE_SPEC_INVALID' })
  await assert.rejects(compileFigureSpec(chain(100), { budgetMs: 1 }), { code: 'FIGURE_LAYOUT_TIMEOUT' })
  const start = performance.now()
  await assert.rejects(compileFigureSpec(chain(160), { budgetMs: 40, maxCandidates: 16 }), { code: 'FIGURE_LAYOUT_TIMEOUT' })
  assert.ok(performance.now() - start < 2000)
})

test('inclusive 160-node / 240-edge limit is routable, without inventing physical compliance', async () => {
  const edges = Array.from({ length: 240 }, (_, i) => ({ from: 'n' + (i % 120), to: 'n' + (i % 120 + (i < 120 ? 5 : 10)) }))
  const scene = await compileFigureSpec({ ...chain(160), figureTypeId: 'causal_dag', edges }, { maxCandidates: 8 })
  assertBest(scene, 8)
  assert.equal(scene.nodes.length, 160)
  assert.equal(scene.edges.length, 240)
  assert.ok(scene.layoutEvidence.score.bends > 0)
  assert.ok(scene.layoutEvidence.score.crossings > 0)
  assert.equal(scene.layoutEvidence.passed, false)
  const svg = renderFigureSceneToSvg(scene)
  assert.equal(svgElements(svg).filter(el => el.attributes['data-tuyan-edge']).length, 240)
})
