import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { unzipSync, strFromU8 } from 'fflate'
import {
  FIGURE_ARROW_KINDS,
  FIGURE_NODE_ROLES,
  FIGURE_STYLE_PRESETS,
  SCIENTIFIC_ICON_IDS
} from '../../../packages/figure-taxonomy/src/index.js'
import { createFigureStyleToken, type FigureStyleToken } from '../../../packages/types/src/index.js'
import { workflowContext } from '../../../packages/api/src/workflow-prompts.js'
import {
  compileDiagramTopology,
  inspectTopologySvg,
  resolveTopologySourceRefs,
  parseDiagramTopology,
  validateTopologyAudit
} from '../src/diagram-topology.js'
import { allocateVectorPanels, figureOutputViewport, composeVectorPanels } from '../src/figure-composition.js'
import { compileVectorDsl } from '../src/vector-dsl-engines.js'
import { renderExtendedTopology } from '../src/extended-topology.js'
import { preflightInlineFigure } from '../src/figure-preflight.js'
import { exportInlineFigure } from '../src/figure-export.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'
import { renderSvgForReview } from '../src/svg-review.js'
import { svgElements, layeredDocumentFromSvg } from '../src/svg-semantic-layers.js'
import { expandScientificIcons } from '../src/scientific-icons.js'
import { measureText, wrapText } from '../src/font-metrics.js'
import { buildSourceCatalog } from '../src/source-provenance.js'
import { mockTopology, mockTopologyAudit, semanticFixture } from './helpers/topology-fixtures.js'

const labels = [
  'i'.repeat(20),
  'W'.repeat(20),
  '中'.repeat(20),
  '神经网络 Network architecture 与中文神经元 activation 路径及调控信号'
]
const root = (body: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="320" viewBox="0 0 800 320" font-family="Noto Sans">' +
  body +
  '</svg>'
const allLayers = ['background', 'shapes', 'connectors', 'labels', 'annotations']
const layers = (svg: string) =>
  svgElements(svg)
    .filter((e) => e.parent?.name === 'svg' && e.attributes['data-tuyan-layer'])
    .map((e) => e.attributes['data-tuyan-layer'])
const exportBytes = async (svg: string, format: 'pdf' | 'pptx' | 'png' | 'svg') => {
  const out = await exportInlineFigure({ svg }, { format, widthMm: 85 })
  return { bytes: Buffer.from(out.file.base64, 'base64'), degradations: out.degradations }
}

test('the seven OFL faces have real checksums, advances, font styles and embeddable outlines', async () => {
  const dir = new URL('../assets/svg-review/fonts/', import.meta.url)
  const { fonts } = JSON.parse(await readFile(new URL('manifest.json', dir), 'utf8'))
  assert.equal(fonts.length, 7)
  assert.equal(new Set(fonts.map((f: any) => f.family + f.weight + f.style)).size, 7)
  for (const face of fonts) {
    const data = await readFile(new URL(face.file, dir))
    assert.equal(createHash('sha256').update(data).digest('hex'), face.sha256)
    assert.match(
      face.source,
      /^https:\/\/raw\.githubusercontent\.com\/(notofonts\/noto-(cjk|fonts)|google\/fonts)\/[a-f0-9]{40}\//
    )
    assert.match(await readFile(new URL(face.license, dir), 'utf8'), /SIL OPEN FONT LICENSE/i)
    let sum = 0
    for (let offset = 0; offset < data.length; offset += 4) sum = (sum + data.readUInt32BE(offset)) >>> 0
    assert.equal(sum, 0xb1b0afba)
  }
  const sizes = labels.slice(0, 3).map((v) => measureText(v, { fontSize: 18 }))
  for (const [i, expected] of [92.88, 334.8, 360].entries()) assert.ok(Math.abs(sizes[i] - expected) < 0.001)
  assert.notEqual(measureText('Input', { fontSize: 18 }), measureText('Input', { fontSize: 18, bold: true }))
  const broken = wrapText(labels[3], 126, { fontSize: 18, bold: true })
  assert.equal(broken.join('').replace(/\s/g, ''), labels[3].replace(/\s/g, ''))
  assert.ok(broken.every((line) => measureText(line, { fontSize: 18, bold: true }) <= 126.001))
  const svg = root(
    [
      ['', 'Regular 中文'],
      ['font-weight="600"', 'SemiBold'],
      ['font-weight="bold"', '中文粗体'],
      ['style="font-style:italic"', 'C. elegans'],
      ['font-weight="700" font-style="italic"', 'E. coli'],
      ['font-weight="400" font-family="Noto Sans Math"', '∑']
    ]
      .map(
        ([style, label], i) =>
          '<text x="12" y="' + (30 + i * 40) + '" font-size="21" ' + style + '>' + label + '</text>'
      )
      .join('')
  )
  const review = await renderSvgForReview(svg)
  assert.deepEqual(
    review.codeIssues.filter((s) => /font-weight|font-style|bold\/italic/.test(s)),
    []
  )
  const pdf = await exportBytes(svg, 'pdf')
  assert.deepEqual(pdf.degradations, [])
  for (const face of fonts)
    assert.ok(pdf.bytes.toString('latin1').includes(face.file.split('.')[0]), face.file)
  const latinInCjk = await exportBytes(
    root(
      '<text x="20" y="50" font-family="Noto Sans CJK SC">基因 <tspan font-weight="700" font-style="italic">BRCA1</tspan></text>'
    ),
    'pdf'
  )
  assert.deepEqual(latinInCjk.degradations, [])
  assert.match(latinInCjk.bytes.toString('latin1'), /NotoSans-BoldItalic/)
  const fallback = await exportBytes(
    root(
      '<text x="40" y="50" font-weight="700" font-style="italic">中文<tspan font-family="Noto Sans Math">∑</tspan></text>'
    ),
    'pdf'
  )
  assert.equal(fallback.degradations.length, 2)
  assert.match(fallback.degradations.join('\n'), /Noto Sans CJK SC 缺少真斜体/)
  assert.match(fallback.degradations.join('\n'), /Noto Sans Math 缺少真粗体和斜体/)
  assert.match(fallback.bytes.toString('latin1'), /NotoSansCJKsc-Bold/)
})

test('review, programmatic and exported rasters match explicit CJK Bold, including mixed inherited runs', async () => {
  const text = (weight: string, content: string, font = 'Noto Sans') =>
    root(
      '<g style="font-weight:' +
        weight +
        '"><text x="40" y="190" font-family="' +
        font +
        '" font-size="96">' +
        content +
        '</text></g>'
    )
  const regular = text('400', '代谢产物')
  const explicit = text('700', '代谢产物', 'Noto Sans CJK SC')
  const mixed = text('700', 'A &amp; 中&#x6587;B')
  const manual = text('700', 'A &amp; <tspan font-family="Noto Sans CJK SC">中文</tspan>B')
  for (const rasterize of [
    async (svg: string) => {
      const rendered = await renderSvgForReview(svg)
      assert.equal(rendered.svg, svg)
      assert.equal(rendered.svgHash, createHash('sha256').update(svg).digest('hex'))
      return rendered.png
    },
    async (svg: string) => (await renderProgrammaticSvg(svg)).png,
    async (svg: string) => (await exportBytes(svg, 'png')).bytes
  ]) {
    const pixels = async (svg: string) =>
      sharp(await rasterize(svg))
        .ensureAlpha()
        .raw()
        .toBuffer()
    const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')
    const reference = digest(await pixels(explicit))
    assert.notEqual(digest(await pixels(regular)), reference)
    for (const weight of ['600', '700', 'bold'])
      assert.equal(digest(await pixels(text(weight, '代谢产物'))), reference)
    assert.equal(digest(await pixels(mixed)), digest(await pixels(manual)))
    assert.equal(digest(await pixels(text('700', '代<!-- a -->谢<![CDATA[产物]]>'))), reference)
    assert.equal(
      digest(await pixels(text('700', '<tspan font-style="italic">BRCA1</tspan>', 'Noto Sans CJK SC'))),
      digest(await pixels(text('700', '<tspan font-style="italic">BRCA1</tspan>')))
    )
  }
})

// Render labels by themselves in the original coordinate system, with the
// actual resvg fonts. Inspect the whole image, including ink outside its box.
async function checkInk(svg: string, id: string, original: string) {
  const all = svgElements(svg, false, true)
  const node = all.find(
    (e) => e.attributes['data-tuyan-node'] === id && e.attributes['data-tuyan-part'] === 'shape'
  )!
  const rect = node.name === 'rect' ? node : all.find((e) => e.name === 'rect' && e.parent === node)!
  const { x, y, width, height } = rect.attributes
  const text = all.filter((e) => e.name === 'text' && e.attributes['data-tuyan-node'] === id)
  assert.equal(
    text
      .map((t) => t.directText)
      .join('')
      .replace(/\s/g, ''),
    original.replace(/\s/g, '')
  )
  const only = svg.slice(0, all[0].openEnd) + text.map((e) => svg.slice(e.start, e.end)).join('') + '</svg>'
  const { png } = await renderProgrammaticSvg(only)
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let left = Infinity,
    top = Infinity,
    right = -1,
    bottom = -1
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 30 || data[i] + data[i + 1] + data[i + 2] > 700) continue
    const px = (i / 4) % info.width,
      py = Math.floor(i / 4 / info.width)
    left = Math.min(left, px)
    top = Math.min(top, py)
    right = Math.max(right, px)
    bottom = Math.max(bottom, py)
  }
  const font = +text[0].attributes['font-size']
  const gaps = [
    left - Number(x),
    Number(x) + Number(width) - right - 1,
    top - Number(y),
    Number(y) + Number(height) - bottom - 1
  ]
  assert.ok(
    gaps.every((v) => v > font * 0.18),
    id + ' ink crosses the safe margin ' + gaps
  )
  assert.ok(gaps[0] + gaps[1] < font * 2.3, id + ' excess horizontal whitespace ' + gaps)
  assert.ok(gaps[2] + gaps[3] < font * 2.4, id + ' excess vertical whitespace ' + gaps)
}
test('pixel regression for narrow, wide, CJK and mixed labels in both ELK compilers', async () => {
  const extended = await renderExtendedTopology({
    children: labels.map((text, i) => ({ id: 'node' + i, labels: [{ text }] })),
    edges: []
  })
  for (let i = 0; i < labels.length; i++) await checkInk(extended, 'node' + i, labels[i])
  for (let i = 0; i < labels.length; i += 2) {
    const t = mockTopology('two synthetic nodes')
    t.nodes[0].label = labels[i]
    t.nodes[1].label = labels[i + 1]
    const result = await compileDiagramTopology(t, figureOutputViewport({ widthMm: 85, imageSize: '1K' }))
    await checkInk(result.svg, 'input', labels[i])
    await checkInk(result.svg, 'output', labels[i + 1])
  }
})
test('extended and strict ELK respect raised physical floors and the wide-column enlargement limit', async () => {
  const source = {
    children: [
      { id: 'input', labels: [{ text: '原始输入 Input' }], role: 'input' },
      { id: 'output', labels: [{ text: '转化产物' }], role: 'output' }
    ],
    edges: [{ id: 'step', sources: ['input'], targets: ['output'], arrowKind: 'inhibition' }]
  }
  for (const style of [
    { widthMm: 85, minFontPt: 9, minStrokePt: 1.25 },
    { widthMm: 120, minFontPt: 8.5, minStrokePt: 0.75 },
    { widthMm: 175, minFontPt: 7, minStrokePt: 0.35 }
  ]) {
    const viewport = figureOutputViewport({ imageSize: '2K', figureStyle: style })
    const strict = await compileDiagramTopology(
      mockTopology('Input then Output'),
      viewport,
      undefined,
      true,
      style
    )
    const extra = await renderExtendedTopology(source, { figureStyle: style })
    for (const svg of [strict.svg, extra]) {
      const report = await preflightInlineFigure({ svg }, { svg, widthMm: style.widthMm })
      assert.ok(report.typography.minFontPt! >= style.minFontPt)
      assert.ok(report.typography.minFontPt! <= 12.61)
      assert.ok(report.strokes.minStrokePt! >= style.minStrokePt)
    }
    const elements = svgElements(extra, false, true)
    const shaft = elements.find((e) => e.attributes['data-tuyan-part'] === 'shaft')!
    const boxes = elements.filter(
      (e) => e.name === 'rect' && e.parent?.attributes['data-tuyan-part'] === 'shape'
    )
    const coords = shaft.attributes.d.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
    assert.equal(coords[0], +boxes[0].attributes.x + +boxes[0].attributes.width)
    assert.equal(coords.at(-2), +boxes[1].attributes.x)
    assert.equal(
      +boxes[0].attributes.x,
      +elements[0].attributes.width - Number(boxes[1].attributes.x) - Number(boxes[1].attributes.width)
    )
  }
})

test('state transition feedback reserves straight ports and a full marker on both sides of a bend', async () => {
  for (const stylePreset of FIGURE_STYLE_PRESETS) {
    for (const widthMm of [120, 175]) {
      const style = { stylePreset, widthMm, imageSize: '2K' }
      const v = figureOutputViewport(style)
      const t = semanticFixture('state_transition', 'Initial dot enters Idle')
      t.edges[5].arrowKind = widthMm === 120 ? 'arrow' : 'reversible'
      t.edges[5].dashed = true
      const { svg, geometry } = await compileDiagramTopology(t, v, undefined, true, style)
      assert.ok(geometry.passed)
      const edge = geometry.observedRelations.find((e) => e.edgeId === 'e5')!
      assert.equal(edge.returnPoints.length, widthMm === 120 ? 0 : edge.points.length)
      const bad = svg.replace(/(<path id="edge_e5" d=")[^"]+/, (_, prefix) => prefix + 'M0 0 L1 0')
      const check = inspectTopologySvg(bad, t, v.minFontPx, true, style)
      assert.equal(check.passed, false)
      assert.ok(check.issues.includes('wrong_endpoint:e5'))
      assert.ok(check.issues.includes('short_arrow_segment:e5'))
    }
  }
})

test('85 mm single-column first layout meets print thresholds at every tier, including the 8 MP clamp', async () => {
  for (const imageSize of ['1K', '2K', '4K']) {
    const viewport = figureOutputViewport({ imageSize, widthMm: 85 })
    const { svg } = await compileDiagramTopology(mockTopology('Input then Output'), viewport)
    const report = await preflightInlineFigure({ svg }, { svg, widthMm: 85 })
    assert.ok(report.typography.minFontPt! >= 6)
    assert.ok(report.strokes.minStrokePt! >= 0.25)
    for (const id of ['publication-font', 'publication-stroke'])
      assert.equal(report.checks.find((c) => c.id === id)?.status, 'checked')
    assert.equal(report.fixedSvg, undefined)
    const { panels } = allocateVectorPanels(2, { imageSize, widthMm: 85 })
    for (const cell of panels) assert.ok(cell.widthMm! < 42.5 && cell.minFontPx >= viewport.minFontPx)
  }
  const t = mockTopology('dense figure')
  t.nodes = Array.from({ length: 30 }, (_, i) => ({ ...t.nodes[0], id: 'n' + i, label: 'Long node ' + i }))
  t.edges = t.nodes.slice(1).map((n, i) => ({ ...t.edges[0], id: 'e' + i, source: 'n' + i, target: n.id }))
  await assert.rejects(
    compileDiagramTopology(t, figureOutputViewport({ imageSize: '4K', widthMm: 85 })),
    /85 mm.*6 pt.*拆分/
  )
  const dense = {
    children: t.nodes.map((n) => ({ id: n.id })),
    edges: t.edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
    layoutOptions: { 'elk.direction': 'RIGHT' }
  }
  await assert.rejects(renderExtendedTopology(dense, { widthMm: 85 }), /85 mm.*6 pt.*拆分/)
})
test('new collisions caused by auto enlargement are distinct from existing overlaps', async () => {
  for (const x of [14, 39, 100]) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><g transform="translate(2 8)" font-size="4"><text x="12" y="35">WWWW</text><text x="' +
      x +
      '" y="35">AAAA</text></g></svg>'
    const result = await preflightInlineFigure({ svg }, { svg, widthMm: 85, autoFix: { scaleMinFontPt: 10 } })
    assert.equal(result.afterSummary?.textOverlapWarnings?.length || 0, x === 39 ? 1 : 0)
    assert.equal(
      result.afterSummary?.checks.find((c) => c.id === 'publication-text-overlap')?.status,
      x === 39 ? 'unmet' : undefined
    )
  }
})

test('strict compiler and independent inspector enforce four themes, four arrow types and immutable object identities', async () => {
  for (const stylePreset of FIGURE_STYLE_PRESETS)
    for (const arrowKind of FIGURE_ARROW_KINDS) {
      const t = mockTopology('Input then Output')
      Object.assign(t.nodes[0], { semanticRole: 'frozen' })
      Object.assign(t.nodes[1], { semanticRole: 'trainable' })
      Object.assign(t.edges[0], { arrowKind, dashed: true, label: 'data' })
      const style = { stylePreset, palette: 'nature', widthMm: 85 }
      const viewport = figureOutputViewport({ figureStyle: style, imageSize: '1K' })
      const { svg, geometry } = await compileDiagramTopology(t, viewport, 'RIGHT', true)
      assert.equal(geometry.passed, true)
      assert.deepEqual(layers(svg), allLayers)
      const elements = svgElements(svg)
      for (const n of t.nodes) {
        for (const part of ['shape', 'label'])
          assert.ok(
            elements.some(
              (e) => e.attributes['data-tuyan-node'] === n.id && e.attributes['data-tuyan-part'] === part
            )
          )
      }
      const shafts = elements.filter((e) => e.attributes['data-tuyan-edge'] === 'e1' && e.name === 'path')
      assert.equal(shafts.length, arrowKind === 'reversible' ? 2 : 1)
      for (const { attributes: a } of shafts) {
        assert.equal(a['data-tuyan-from'], 'input')
        assert.equal(a['data-tuyan-to'], 'output')
        assert.equal(a['data-tuyan-arrow-kind'], arrowKind)
        assert.equal(a['data-tuyan-part'] === 'return' ? 'marker-start' in a : 'marker-end' in a, true)
        assert.ok(a['stroke-dasharray'])
      }
      assert.ok(
        elements.some(
          (e) =>
            e.name === 'text' &&
            e.attributes['data-tuyan-edge'] === 'e1' &&
            e.attributes['data-tuyan-part'] === 'label'
        )
      )
      const inspect = (value: string) => inspectTopologySvg(value, t, viewport.minFontPx, true, style)
      assert.equal(inspect(svg).passed, true)
      for (const bad of [
        svg.replace('data-tuyan-from="input"', 'data-tuyan-from="output"'),
        svg.replace('data-tuyan-node="input"', 'data-tuyan-node="output"'),
        svg.replace('data-tuyan-part="label"', 'data-tuyan-part="shape"'),
        svg.replace('refY="4"', 'refY="5"'),
        svg.replace('marker-end="url(#marker_e1)"', 'marker-end="url(#unknown)"'),
        svg.replace('data-tuyan-role="frozen"', 'data-tuyan-role="module"'),
        svg.replace('data-tuyan-layer="connectors"', 'data-tuyan-layer="shapes"'),
        svg.replace('<defs>', '<defs><rect width="10" height="20" fill="blue"/>')
      ]) {
        assert.notEqual(bad, svg)
        assert.equal(inspect(bad).passed, false, 'tamper was accepted for ' + stylePreset + ' ' + arrowKind)
      }
      assert.equal(
        inspectTopologySvg(svg, t, viewport.minFontPx, true, { ...style, palette: 'science' }).passed,
        false
      )
      const layered = layeredDocumentFromSvg(svg)
      assert.ok(layered)
      assert.match(JSON.stringify(layered), /marker_e1/)
    }
})
test('nine node roles, nested compartments, theme-specific geometry and edge styles survive ELK', async () => {
  const children = FIGURE_NODE_ROLES.map((role) => ({
    id: 'n_' + role,
    role,
    labels: [{ text: role === 'container' ? '模块组 Container' : role }],
    ...(role === 'container'
      ? { children: [{ id: 'inside', role: 'module', labels: [{ text: '内部' }] }] }
      : {})
  }))
  const edges = FIGURE_ARROW_KINDS.map((arrowKind, i) => ({
    id: 'e' + i,
    arrowKind,
    dashed: i % 2 === 0,
    sources: [children[i].id],
    targets: [children[i + 1].id],
    labels: [{ text: 'flow ' + i }]
  }))
  for (const stylePreset of FIGURE_STYLE_PRESETS) {
    const svg = await renderExtendedTopology({ children, edges }, { stylePreset, palette: 'science' })
    assert.deepEqual(layers(svg), allLayers)
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/)
    const nodes = svgElements(svg)
    for (const role of FIGURE_NODE_ROLES)
      assert.ok(nodes.some((e) => e.attributes['data-tuyan-role'] === role))
    assert.ok(
      nodes.some(
        (e) => e.attributes['data-tuyan-node'] === 'n_container' && e.attributes['font-weight'] === '700'
      )
    )
    for (const arrowKind of FIGURE_ARROW_KINDS)
      assert.ok(nodes.some((e) => e.attributes['data-tuyan-arrow-kind'] === arrowKind))
    assert.equal(
      nodes.filter((e) => e.name === 'rect' && e.parent?.attributes['data-tuyan-node'] === 'n_stack').length,
      3
    )
    assert.ok(
      nodes.some((e) => e.name === 'ellipse' && e.parent?.attributes['data-tuyan-node'] === 'n_database')
    )
    assert.equal(
      nodes.filter((e) => e.name === 'rect' && e.parent?.attributes['data-tuyan-node'] === 'n_module').length,
      stylePreset === 'architecture' ? 2 : 1
    )
    await renderProgrammaticSvg(svg)
  }
  await assert.rejects(
    renderExtendedTopology({ children, edges: [{ ...edges[0], arrowKind: 'custom' }] }),
    /Invalid/
  )
  await assert.rejects(
    renderExtendedTopology({ children, edges: [{ ...edges[0], dashed: 'yes' }] }),
    /Invalid/
  )
  await assert.rejects(
    renderExtendedTopology({ children, edges: [{ ...edges[0], targets: ['missing'] }] }),
    /Invalid/
  )
})

// A raster of an exported PDF also confirms whether its marker really paints.
// Measure endpoint ink independently from the shaft and from the node borders.
async function markerProfile(png: Buffer, svg: string) {
  const { data, info } = await sharp(png)
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const elements = svgElements(svg)
  const scale = info.width / Number(elements[0].attributes.width)
  const line = elements.find((e) => e.attributes['data-tuyan-part'] === 'shaft')!.attributes
  const [x0, y, x1] = line.d.match(/-?[\d.]+/g)!.map((n) => Number(n) * scale)
  const sw = Number(line['stroke-width']) * scale
  function span(x: number, dir: number, start: number, end: number) {
    let max = 0
    for (let i = Math.ceil(start * sw); i < end * sw; i++) {
      const col = Math.round(x + dir * i)
      let count = 0
      for (let row = Math.round(y - sw * 6); row <= Math.round(y + sw * 6); row++)
        if (data[row * info.width + col] < 160) count++
      max = Math.max(max, count)
    }
    return max / sw
  }
  return {
    head: span(x0, 1, 0.66, 6),
    tail: span(x1, -1, 0.66, 6),
    barDepth: span(x1, -1, 1.6, 2.05),
    shaft: span((x0 + x1) / 2, 1, 0, 2)
  }
}
test('real PDFium and PNG rasters, SVG markers and editable PPTX preserve arrow semantics without phantom triangles', async () => {
  const pdfium = await PDFiumLibrary.init()
  try {
    for (const arrowKind of FIGURE_ARROW_KINDS) {
      const svg = await renderExtendedTopology({
        children: [{ id: 'A' }, { id: 'B' }],
        edges: [{ id: 'e', sources: ['A'], targets: ['B'], arrowKind }]
      })
      const exportedSvg = (await exportBytes(svg, 'svg')).bytes.toString()
      const hasStart = arrowKind === 'bidirectional' || arrowKind === 'reversible'
      assert.equal(svgElements(exportedSvg).filter((e) => e.name === 'marker').length, hasStart ? 2 : 1)
      assert.match(exportedSvg, /marker-end="url\(#marker_e\)"/)
      assert.equal(exportedSvg.includes('marker-start="url(#markerBack_e)"'), hasStart)
      const ppt = await exportBytes(svg, 'pptx')
      const slide = strFromU8(unzipSync(ppt.bytes)['ppt/slides/slide1.xml'])
      assert.doesNotMatch(slide, /<p:pic>/)
      assert.equal(
        (slide.match(/type="triangle"/g) || []).length,
        arrowKind === 'arrow' ? 1 : arrowKind === 'bidirectional' ? 2 : 0
      )
      assert.equal(
        (slide.match(/<a:custGeom>/g) || []).length,
        arrowKind === 'reversible' ? 7 : arrowKind === 'inhibition' ? 5 : 4
      )
      const pdf = await exportBytes(svg, 'pdf')
      assert.deepEqual(pdf.degradations, [])
      const doc = await pdfium.loadDocument(pdf.bytes)
      try {
        const page = doc.getPage(0)
        const image = await page.render({
          scale: 300 / 72,
          render: async ({ data, width, height }) =>
            sharp(data, { raw: { width, height, channels: 4 } })
              .png()
              .toBuffer()
        })
        const pixels = [(await exportBytes(svg, 'png')).bytes, Buffer.from(image.data)]
        for (const [index, raster] of pixels.entries()) {
          const shape = await markerProfile(raster, svg)
          const context = [arrowKind, index ? 'PDF' : 'PNG', JSON.stringify(shape)].join(' ')
          assert.ok(Math.abs(shape.shaft - (arrowKind === 'reversible' ? 2 : 1)) < 0.4, context)
          assert.ok(shape.tail > shape.shaft + 0.55, context)
          assert.equal(shape.head > shape.shaft + 0.55, hasStart, context)
          assert.equal(shape.tail > 5, arrowKind === 'inhibition', context)
          // At publication size the inhibition bar must extend past the
          // node outline, so it cannot be mistaken for a heavier border.
          if (arrowKind === 'inhibition') {
            assert.ok(shape.tail >= 7, context)
            assert.ok(shape.barDepth >= 6.8, context)
          }
        }
      } finally {
        doc.destroy()
      }
    }
  } finally {
    pdfium.destroy()
  }
})

test('publication workflow advertises only an expandable, closed set of static scientific symbols', async () => {
  const body = {
    outputFormat: 'svg',
    generationPath: 'smart-v2',
    vectorEngine: 'llm-svg',
    taskName: 'diagram',
    figureStyle: { stylePreset: 'mechanism', palette: 'cell', widthMm: 120 }
  }
  const context = JSON.parse(workflowContext(body))
  const sharedToken: FigureStyleToken = createFigureStyleToken({
    stylePreset: 'mechanism',
    palette: 'cell',
    widthMm: 120
  })
  assert.deepEqual(context.figureStyleToken, sharedToken)
  assert.equal(context.figureStyleToken.stylePreset, 'mechanism')
  assert.equal(context.figureStyleToken.palette, 'cell')
  assert.equal(context.figureStyleToken.widthMm, 120)
  assert.match(context.svgRenderingConstraints, /italic/)
  assert.match(JSON.stringify(context.logicalIdentity), /data-tuyan-node/)
  assert.match(JSON.stringify(context.scientificIcons), /data-tuyan-icon-ref/)
  const original = root(
    SCIENTIFIC_ICON_IDS.map(
      (id, i) =>
        '<g data-tuyan-icon-ref="' +
        id +
        '" transform="translate(' +
        (10 + i * 34) +
        ' 24)" color="#263746"/>'
    ).join('')
  )
  const expanded = expandScientificIcons(original)
  assert.doesNotMatch(expanded, /icon-ref|href=|url\(|<image|script|currentColor/i)
  assert.equal(expandScientificIcons(original), expanded)
  assert.equal(expandScientificIcons(expanded), expanded)
  assert.equal(
    svgElements(expanded).filter((e) => e.attributes['data-tuyan-icon']).length,
    SCIENTIFIC_ICON_IDS.length
  )
  await renderProgrammaticSvg(expanded)
  const art = '<path d="M0 0L100 100" stroke="#222"/>'
  const recovered = expandScientificIcons(root(
    '<g data-tuyan-icon-ref="dna" id="custom">' + art +
    '<g data-tuyan-icon-ref="unknown"><text x="12" y="60">Input</text></g></g>' +
    '<g data-tuyan-icon-ref="unknown"/><g data-tuyan-icon-ref="dna" transform="scale(900)"/>' +
    '<g data-tuyan-icon-ref="dna" transform="translate(x 1)"/>' +
    '<g data-tuyan-icon-ref="dna" stroke="url(#bad)" style="stroke:red" opacity="0.9" transform="translate(20 30)"/>'
  ))
  assert.ok(recovered.includes(art))
  assert.match(recovered, /id="custom"/)
  assert.match(recovered, />Input</)
  assert.doesNotMatch(recovered, /icon-ref|url\(|scale\(900\)|translate\(x|style=|opacity=/)
  assert.equal(svgElements(recovered).filter(el => el.attributes['data-tuyan-icon']).length, 1)
  await renderProgrammaticSvg(recovered)
  for (const invalid of [
    '<g data-tuyan-icon-ref="constructor"/>',
    '<g data-tuyan-icon-ref="unknown"/>',
    '<g data-tuyan-icon-ref="dna" onclick="bad()"/>',
    '<g data-tuyan-icon-ref="dna" transform="scale(900)"/>',
    '<use data-tuyan-icon-ref="dna" href="https://example.invalid/icon"/>',
    '<g data-tuyan-icon-ref="dna"/>'.repeat(129)
  ])
    assert.throws(() => expandScientificIcons(root(invalid)))
})
test('SMILES accepts old inputs, chained products and safe two-line conditions', async () => {
  for (const [content, width, height, steps] of [
    ['CCO', 340, 210, 0],
    ['CCO>O>CC=O', 960, 240, 1],
    ['CCO>>CC=O', 960, 240, 1],
    ['A > cond1 > B > cond2 > C', 1570, 240, 2],
    ['CCO > cat. Pd, 80 °C | 92% > CC=O > NaOH | 88% > CC(=O)O', 1570, 240, 2],
    ['CCO > cat. Pd, 80 °C | 92% > CC=O\nCC=O > NaOH | 88% > CC(=O)O', 960, 480, 2]
  ] as const) {
    const { svg, sourceCode } = await compileVectorDsl('smiles', content)
    const elements = svgElements(svg, false, true)
    assert.equal(sourceCode.content, content)
    assert.equal(+elements[0].attributes.width, width)
    assert.equal(+elements[0].attributes.height, height)
    if (steps) {
      assert.deepEqual(layers(svg), allLayers)
      assert.equal(elements.filter((e) => e.attributes['marker-end']).length, steps)
      assert.equal(
        new Set(
          elements.filter((e) => e.attributes['marker-end']).map((e) => e.attributes['data-tuyan-edge'])
        ).size,
        steps
      )
    }
    if (content.includes('92%')) {
      assert.ok(
        elements.some(
          (e) => e.attributes['data-tuyan-condition'] === 'above' && e.directText === 'cat. Pd, 80 °C'
        )
      )
      assert.ok(
        elements.some((e) => e.attributes['data-tuyan-condition'] === 'below' && e.directText === '92%')
      )
    }
    assert.doesNotMatch(svg, /<image|<script|onload=|<style|xlink:href=/)
    await renderProgrammaticSvg(svg)
  }
  for (const invalid of ['CCO > x', 'CCO > x > ', 'CCO' + ' >> CCO'.repeat(13)])
    await assert.rejects(compileVectorDsl('smiles', invalid))
})

test('strict architecture role symbols preserve the original ports and use a closed geometry vocabulary', async () => {
  const style = { stylePreset: 'architecture' as const, palette: 'okabe_ito', widthMm: 120 }
  for (const role of ['module', 'container', 'database', 'stack'] as const) {
    const t = mockTopology('one source and one destination')
    t.nodes[0].semanticRole = role
    const v = figureOutputViewport({ imageSize: '2K', ...style })
    const { svg, geometry } = await compileDiagramTopology(t, v, 'RIGHT', true)
    assert.ok(geometry.passed)
    const detail = svgElements(svg).find((e) => e.attributes.id === 'detail_input')!
    assert.equal(detail.attributes['data-tuyan-node'], 'input')
    assert.equal(
      detail.attributes['data-tuyan-decoration'],
      role === 'database' || role === 'stack' ? role : 'header'
    )
    const fake =
      svg.slice(0, detail.start) +
      svg.slice(detail.start, detail.end).replace(/ (d|width)="[^"]*"/, ' $1="0"') +
      svg.slice(detail.end)
    assert.notEqual(fake, svg)
    assert.equal(inspectTopologySvg(fake, t, v.minFontPx, true, style).passed, false)
  }
})

test('v2 sources and semantic arrow evidence remain mandatory while IDs survive a presentation change', async () => {
  const body = { methodContent: 'Input inhibits Output.', caption: 'Display only.' }
  const catalog = buildSourceCatalog(body, 'job:roles')
  const sourceRef = catalog.entries.find((e) => e.sourceField === 'methodology')!.id
  const node = (semanticRole: string) => ({ shape: 'process', role: 'normal', semanticRole, sourceRef })
  const payload = {
    schemaVersion: 2,
    sourceProtocolVersion: 2,
    sourceCatalogHash: catalog.catalogHash,
    namedNodes: { Input: node('input'), Output: node('output') },
    anonymousInitials: {},
    edges: [
      {
        source: { name: 'Input' },
        target: { name: 'Output' },
        label: '',
        sourceRef,
        arrowKind: 'inhibition',
        dashed: true
      }
    ],
    uncertainties: [],
    layout: { direction: 'RIGHT' }
  }
  const parse = (v: any) =>
    parseDiagramTopology(
      resolveTopologySourceRefs(JSON.stringify(v), catalog).resolvedRaw,
      body.methodContent
    )
  const t = parse(payload)
  const swapped = parse({
    ...payload,
    namedNodes: { Output: node('output'), Input: node('frozen') },
    layout: { direction: 'DOWN' }
  })
  assert.equal(t.edges[0].id, swapped.edges[0].id)
  assert.equal(t.nodes[0].id, swapped.nodes[1].id)
  assert.throws(() => parse({ ...payload, sourceCatalogHash: 'a'.repeat(64) }), /SOURCE_PROTOCOL_INVALID/)
  assert.throws(
    () =>
      parse({
        ...payload,
        namedNodes: { ...payload.namedNodes, Input: { ...node('input'), sourceRef: 'nonexistent' } }
      }),
    /SOURCE_PROTOCOL_INVALID/
  )
  assert.throws(
    () => parse({ ...payload, edges: [{ ...payload.edges[0], sourceRef: 'nonexistent' }] }),
    /SOURCE_PROTOCOL_INVALID/
  )
  const audit = mockTopologyAudit(t)
  for (const r of [...audit.originalRequiredRelations, ...audit.observedRelations])
    Object.assign(r, { arrowKind: 'inhibition', dashed: true })
  const check = () => validateTopologyAudit(JSON.stringify({ topologyAudit: audit }), t, body.methodContent)
  assert.equal(check().passed, true)
  Object.assign(audit.observedRelations[0], { arrowKind: 'arrow' })
  assert.throws(check, /DIAGRAM_REVIEW_INVALID/)
})

test('physical panel widths and prefixed logical references survive repeated diagrams and markers', async () => {
  const options = { imageSize: '2K', widthMm: 85, semanticLayers: true, stylePreset: 'mechanism' as const }
  const { panels } = allocateVectorPanels(2, options)
  const t = mockTopology('Input then Output')
  t.edges[0].arrowKind = 'bidirectional'
  const { svg } = await compileDiagramTopology(t, panels[0], undefined, true)
  const pair = ['A', 'B'].map((label) => ({ label, typeId: 'workflow', svg }))
  const result = await composeVectorPanels(pair, options)
  assert.equal(
    result.composition.layout.passed,
    true,
    JSON.stringify(result.composition.layout.panels.map((p) => p.issues))
  )
  const preflight = await preflightInlineFigure({ svg: result.svg }, { svg: result.svg, widthMm: 85 })
  assert.ok(preflight.typography.minFontPt! >= 6)
  assert.ok(preflight.strokes.minStrokePt! >= 0.25)
  const elements = svgElements(result.svg)
  for (const prefix of ['panel0_', 'panel1_']) {
    const e = elements.find((e) => e.attributes['data-tuyan-edge'] === prefix + 'e1')!.attributes
    assert.equal(e['data-tuyan-from'], prefix + 'input')
    assert.equal(e['data-tuyan-to'], prefix + 'output')
    assert.equal(e['marker-start'], 'url(#' + prefix + 'markerBack_e1)')
    assert.ok(elements.some((el) => el.attributes.id === prefix + 'markerBack_e1'))
    assert.ok(
      elements.some(
        (el) =>
          el.attributes['data-tuyan-node'] === prefix + 'input' &&
          el.attributes['data-tuyan-part'] === 'label'
      )
    )
  }
  const thin = await composeVectorPanels(
    [{ ...pair[0], svg: svg.replace(/stroke-width="[\d.]+"/, 'stroke-width="0.01"') }, pair[1]],
    options
  )
  assert.equal(thin.composition.layout.passed, false)
  assert.ok(thin.composition.layout.panels[0].issues.some((i) => i.startsWith('stroke_below_minimum:')))
})
