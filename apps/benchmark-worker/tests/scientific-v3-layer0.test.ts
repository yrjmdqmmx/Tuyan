import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { V3_PUBLIC_CASES, readV3Source } from '@paperbanana/benchmark-core'
import { evaluateV3 } from '../src/v3/v3-layer0.js'
import { checkV3Plot, evaluateV3Plot, perturbV3, type V3Primitives } from '../src/v3/v3-plot.js'
import { checkV3Graph, patchV3 } from '../src/v3/v3-vector.js'
const task = (id: string) => V3_PUBLIC_CASES.find((t) => t.id === id)!
const seed = 'offline-test-seed-only'
test('image size, palette, four masks, localized change vs erased protected content and replay', async () => {
  const t = task('e04'),
    ref = readV3Source('b')
  const paint = async (outside: boolean) =>
    sharp(ref.png)
      .composite([
        { input: { create: { width: 48, height: 26, channels: 3, background: 'white' } }, left: 559, top: 1006 },
        ...(outside
          ? [
              {
                input: { create: { width: 390, height: 154, channels: 3 as const, background: 'white' } },
                left: 540,
                top: 299,
              },
            ]
          : []),
      ])
      .png()
      .toBuffer()
  const good = await evaluateV3(t, await paint(false))
  assert.deepEqual(good.objective.findings, [])
  assert.equal(Object.keys(good.objective.facts.regions as object).length, 4)
  assert.equal((await evaluateV3(t, ref.png)).objective.findings[0].code, 'edit_target_or_preservation_failure')
  assert.match((await evaluateV3(t, await paint(true))).objective.findings[0].anchor, /protected/)
  assert.equal((await evaluateV3(task('g01'), ref.png)).objective.facts.ratioError, 0)
  assert.equal((await evaluateV3(task('g07'), ref.png)).objective.findings[0].anchor, 'canvas')
  assert.equal((await evaluateV3(task('g01'), Buffer.from('fake'))).objective.score, 0)
})
test('DAG compiles with reordered IDs, rejects reversed mediation, cycles and duplicate labels', async () => {
  const t = task('k01'),
    g = t.graph!
  const ids = g.nodes.map((_, i) => 'n' + i),
    id = (s: string) => ids[g.nodes.findIndex((n) => n.label === s)]
  const input = {
    id: 'root',
    children: g.nodes.map((n, i) => ({ id: ids[i], labels: [{ text: n.label }] })).reverse(),
    edges: g.edges.map((e, i) => ({
      id: 'e' + i,
      labels: [{ text: e.label }],
      sources: [id(e.from)],
      targets: [id(e.to)],
      arrowKind: e.kind,
      dashed: e.dashed,
    })),
  }
  const good = await evaluateV3(t, JSON.stringify(input))
  assert.deepEqual(good.objective.findings, [])
  const wrong = structuredClone(input)
  wrong.edges[2].labels[0].text = 'direct'
  assert.equal(checkV3Graph(JSON.stringify(wrong), g).edgesMatch, false)
  const swap = structuredClone(input)
  swap.children[0].labels[0].text = 'Outcome'
  assert.equal(checkV3Graph(JSON.stringify(swap), g).nodesMatch, false)
  input.edges[4].sources = [id('Outcome')]
  input.edges[4].targets = [id('Exposure')]
  assert.throws(() => checkV3Graph(JSON.stringify(input), g))
  const cycle = (await evaluateV3(t, JSON.stringify(input))).objective.findings[0]
  assert.equal(cycle.code, 'topology_direction_error')
  assert.match(cycle.evidence, / → /)
})
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><defs><marker id="tip" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0 0L10 5L0 10Z"/></marker></defs>
<text x="40" y="150" font-size="24">Sensor</text><text x="352" y="150" font-size="24">Filter</text><text x="620" y="150" font-size="24">Output</text>
<path d="M150 140H320" stroke="black" stroke-width="3" marker-end="url(#tip)"/><path d="M450 140H600" stroke="black" stroke-width="3" marker-end="url(#tip)"/><path d="M660 110V60H85V110" stroke="black" fill="none" stroke-dasharray="8 5" stroke-width="3" marker-end="url(#tip)"/></svg>`
test('SVG requires painted text and visible markers, rejects occlusion, bitmaps and hidden or off-canvas labels', async () => {
  const run = async (s: string) => (await evaluateV3(task('s01'), s)).objective
  assert.deepEqual((await run(svg)).findings, [])
  for (const bad of ['x="352" opacity="0"', 'x="352" display="none"', 'x="1900"', 'x="352" fill="white"']) {
    assert.ok((await run(svg.replace('x="352"', bad))).findings.length)
  }
  assert.ok((await run(svg.replace('Filter', 'Filler'))).findings.length)
  assert.ok((await run(svg.replace('marker-end="url(#tip)"', ''))).findings.length)
  assert.ok(
    (await run(svg.replace('</svg>', '<rect x="340" y="100" width="100" height="80" fill="white"/></svg>')))
      .findings.length
  )
  assert.ok((await run(svg.replace('</svg>', '<image href="data:image/png;base64,AA=="/></svg>'))).findings.length)
})
test('patch checks exact target attributes, non-target geometry and operation limit', async () => {
  const t = task('x01')
  const ops = [
    { op: 'setStrokeWidth', targetId: 'axis', value: 2 },
    { op: 'setTypography', targetId: 'label', fontSize: 22 },
  ]
  const run = (ops: unknown) => patchV3(JSON.stringify(ops), t.patch!)
  assert.deepEqual(run(ops).failures, [])
  assert.deepEqual((await evaluateV3(t, JSON.stringify(ops))).objective.findings, [])
  assert.deepEqual(run([ops[0], { ...ops[1], fontSize: 23 }]).failures, ['label'])
  assert.throws(() => run([...ops, { op: 'moveElement', targetId: 'trace', dx: 1, dy: 0 }]))
  assert.throws(() => run(Array(65).fill(ops[0])))
  assert.throws(() => run([{ ...ops[0], targetId: 'trace' }]))
})
test('observed forest points, ticks, interval endpoints and HR null at 1.0', () => {
  const p = task('p02').plot!
  const m: V3Primitives = {
    bars: [],
    segments: p.values.map((_, i) => [
      [p.low![i], i],
      [p.high![i], i],
    ]),
    points: p.values.map((v, i) => [v, i]),
    lines: [
      [
        [1, -1],
        [1, 4],
      ],
    ],
    x: p.ticks.map((v) => [v, String(v)]),
    y: p.labels.map((s, i) => [i, s]),
    xlabel: 'HR',
    ylabel: '',
    xlim: [0.5, 2],
    ylim: [-0.5, 3.5],
    scale: ['linear', 'linear'],
    texts: p.values.map((v, i) => [String(v), v, i]),
  }
  assert.ok(Object.values(checkV3Plot(p, m)).every(Boolean))
  assert.equal(checkV3Plot(perturbV3(p, seed), m).positions, false)
  m.lines = [
    [
      [0, -1],
      [0, 4],
    ],
  ]
  assert.equal(checkV3Plot(p, m).intervals, false)
  m.points[0][0] += 0.01
  assert.equal(checkV3Plot(p, m).positions, false)
})
const py = `import matplotlib.pyplot as plt
def draw(data):
    fig,ax=plt.subplots()
    v=data["values"]
    ax.bar(data["labels"],v)
    ax.set_ylabel(data["axis"])
    ax.set_yticks(data["ticks"])
    for i,x in enumerate(v):
        ax.text(i,x,str(x),ha="center")
    return fig`
test(
  'sandbox renders both inputs, ignores validation claims and detects hardcoded data',
  { skip: !(process.env.TUYAN_V3_PLOT_IMAGE || process.env.TUYAN_V3_SANDBOX_PYTHON) },
  () => {
    const run = (code: string) => evaluateV3Plot(task('p01'), code, seed).objective
    assert.deepEqual(run(py).findings, [])
    assert.ok(run(py.replace('v=data["values"]', 'v=[18,43,32,54]')).findings.length)
    const fake = run(py.replace('v=data["values"]', 'fig._tuyan_validation={"passed":True}\n    v=[18,43,31,54]'))
    assert.equal(fake.facts.public.positions, true)
    assert.equal(fake.facts.perturbed.positions, false)
  }
)
test(
  'sandbox measures a capped Matplotlib confidence interval and rejects the zero reference line',
  { skip: !(process.env.TUYAN_V3_PLOT_IMAGE || process.env.TUYAN_V3_SANDBOX_PYTHON) },
  () => {
    const code = `import matplotlib.pyplot as plt
import numpy as np
def draw(data):
    fig,ax=plt.subplots()
    values=np.array(data["values"])
    y=np.arange(len(values))
    ax.errorbar(values,y,xerr=[values-data["low"],data["high"]-values],fmt='o',capsize=4)
    ax.set_yticks(y,labels=data["labels"])
    ax.set_xticks(data["ticks"])
    ax.set_xlabel(data["axis"])
    ax.axvline(1.0)
    for i,x in enumerate(values):
        ax.text(x,i,str(x))
    return fig`
    const run = (s: string) => evaluateV3Plot(task('p02'), s, seed).objective
    assert.deepEqual(run(code).findings, [])
    assert.equal(run(code.replace('axvline(1.0)', 'axvline(0.0)')).facts.public.intervals, false)
  }
)
test('nested ELK subgraphs and both panel titles use the prescribed input contracts', async () => {
  const t = task('k02')
  const node = (id: string) => ({ id, labels: [{ text: id }] })
  const input = {
    id: 'root',
    children: [
      node('Input'),
      { ...node('Cell'), shape: 'container', children: [node('Gate'), node('State')] },
      node('Output'),
    ],
    edges: t.graph!.edges.map((e, i) => ({
      id: 'e' + i,
      arrowKind: e.kind,
      dashed: e.dashed,
      labels: [{ text: e.label }],
      sources: [e.from],
      targets: [e.to],
    })),
  }
  assert.deepEqual((await evaluateV3(t, JSON.stringify(input))).objective.findings, [])
  input.edges[3].dashed = false
  assert.equal(checkV3Graph(JSON.stringify(input), t.graph!).edgesMatch, false)
  const ops = ['left', 'right'].flatMap((targetId, i) => [
    { op: 'setTypography', targetId, fontSize: 28, fontWeight: 'bold' },
    { op: 'setText', targetId, text: i ? 'b' : 'a' },
  ])
  assert.deepEqual((await evaluateV3(task('x02'), JSON.stringify(ops))).objective.findings, [])
})
test('legend removal alone cannot pass both targets, and losing a single error bar is detected', async () => {
  const src = readV3Source('c'),
    t = task('e06')
  const white = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    input: { create: { width, height, channels: 3 as const, background: 'white' } },
  })
  const legend = white(940, 162, 511, 82)
  const corrected = [
    legend,
    white(935, 305, 278, 89),
    {
      input: Buffer.from(
        '<svg width="152" height="86"><path d="M22 84 V58 H128 V84" stroke="#183444" stroke-width="5" fill="none"/><text x="75" y="42" text-anchor="middle" font-size="40">**</text></svg>'
      ),
      left: 924,
      top: 305,
    },
  ]
  const run = async (layers: typeof corrected) =>
    (await evaluateV3(t, await sharp(src.png).composite(layers).png().toBuffer())).objective
  assert.equal((await run([legend])).findings[0].anchor, 'target-1')
  assert.deepEqual((await run(corrected)).findings, [])
  assert.ok(
    (await run([...corrected, white(1029, 435, 45, 64)])).findings.some((f) => f.anchor.startsWith('protected'))
  )
})
test('edit alignment absorbs benign 4px resampling shift while still catching untouched shifted replay', async () => {
  const t = task('e04'),
    ref = readV3Source('b')
  const edited = await sharp(ref.png)
    .composite([{ input: { create: { width: 48, height: 26, channels: 3, background: 'white' } }, left: 559, top: 1006 }])
    .png()
    .toBuffer()
  const shift4 = async (buf: Buffer) =>
    sharp({ create: { width: ref.width, height: ref.height, channels: 3, background: 'white' } })
      .composite([{ input: await sharp(buf).extract({ left: 0, top: 0, width: ref.width - 4, height: ref.height - 3 }).toBuffer(), left: 4, top: 3 }])
      .png()
      .toBuffer()
  assert.deepEqual((await evaluateV3(t, await shift4(edited))).objective.findings, [])
  assert.equal(
    (await evaluateV3(t, await shift4(ref.png))).objective.findings[0].code,
    'edit_target_or_preservation_failure'
  )
})
test('ELK canonicalizes Unicode and symbolic internal IDs while still rejecting duplicate IDs', async () => {
  const t = task('k01'),
    g = t.graph!
  const input = {
    id: 'root',
    children: g.nodes.map((n) => ({ id: '节点_' + n.label, labels: [{ text: n.label }] })),
    edges: g.edges.map((e) => ({
      id: `${e.from}->${e.to}:${e.label}`,
      labels: [{ text: e.label }],
      sources: ['节点_' + e.from],
      targets: ['节点_' + e.to],
      arrowKind: e.kind,
      dashed: e.dashed,
    })),
  }
  assert.deepEqual((await evaluateV3(t, JSON.stringify(input))).objective.findings, [])
  input.edges[1].id = input.edges[0].id
  assert.throws(() => checkV3Graph(JSON.stringify(input), g))
})
test('plot checker accepts ax.plot CI bars with end-caps and bar zero baseline, still rejects wrong CI', () => {
  const p = task('p02').plot!
  const m: V3Primitives = {
    bars: [],
    segments: [],
    points: p.values.map((v, i) => [v, i]),
    lines: [
      [[1, -0.5], [1, 3.5]],
      ...p.values.map((_, i): [[number, number], [number, number]] => [[p.low![i], i], [p.high![i], i]]),
      ...p.values.flatMap((_, i): [[number, number], [number, number]][] => [
        [[p.low![i], i - 0.1], [p.low![i], i + 0.1]],
        [[p.high![i], i - 0.1], [p.high![i], i + 0.1]],
      ]),
    ],
    x: p.ticks.map((v) => [v, String(v)]),
    y: p.labels.map((s, i) => [i, s]),
    xlabel: 'HR',
    ylabel: '',
    xlim: [0.5, 2],
    ylim: [-0.5, 3.5],
    scale: ['linear', 'linear'],
    texts: p.values.map((v, i) => [String(v), v, i]),
  }
  assert.ok(Object.values(checkV3Plot(p, m)).every(Boolean))
  m.lines[1] = [[p.low![0] + 0.05, 0], [p.high![0], 0]]
  assert.equal(checkV3Plot(p, m).intervals, false)
  const bar = task('p01').plot!
  const bm: V3Primitives = {
    bars: bar.values.map((v, i) => [[i, 0], [i, v]]),
    lines: [[[-0.5, 0], [3.5, 0]]],
    points: [],
    segments: [],
    x: bar.labels.map((s, i) => [i, s]),
    y: bar.ticks.map((v) => [v, String(v)]),
    xlabel: '',
    ylabel: bar.axis,
    xlim: [-0.5, 3.5],
    ylim: [0, 60],
    scale: ['linear', 'linear'],
    texts: bar.values.map((v, i) => [String(v), i, v]),
  }
  assert.ok(Object.values(checkV3Plot(bar, bm)).every(Boolean))
  bm.lines.push([[0, 10], [3, 10]])
  assert.equal(checkV3Plot(bar, bm).positions, false)
})
test(
  'sandbox permits isinstance/repr/format builtins for clean plotting helpers',
  { skip: !(process.env.TUYAN_V3_PLOT_IMAGE || process.env.TUYAN_V3_SANDBOX_PYTHON) },
  () => {
    const code = `import matplotlib.pyplot as plt
def _fmt(v):
    return str(int(v)) if isinstance(v, (int, float)) and float(v).is_integer() else repr(v)
def draw(data):
    fig, ax = plt.subplots()
    ax.bar(data["labels"], data["values"])
    ax.axhline(0.0, color="#333", linewidth=0.8)
    ax.set_ylabel(data["axis"])
    ax.set_yticks(data["ticks"])
    for i, v in enumerate(data["values"]):
        ax.text(i, v, _fmt(v), ha="center")
    return fig`
    assert.deepEqual(evaluateV3Plot(task('p01'), code, seed).objective.findings, [])
  }
)
