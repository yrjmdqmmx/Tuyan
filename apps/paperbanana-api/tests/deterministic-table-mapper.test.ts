import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import { mapTableToPlot, TABLE_LIMITS, type TableMapping, type ParsedTable } from '../src/deterministic-table-mapper.js'
import { svgElements } from '../src/svg-semantic-layers.js'
import { renderPlot } from './helpers/plot-worker.js'

const mapping = {
  figureTypeId: 'bar', xColumn: 'Time', yColumn: 'Signal', groupColumn: 'Condition',
  widthMm: 120, dpi: 150, showGrid: true, palette: 'okabe-ito', transparent: true,
  title: '响应 & control', subtitle: 'Three replicates', xLabel: 'Time (s)', yLabel: 'Signal (mV)'
} satisfies TableMapping
const rows = ['Control', 'Treatment'].flatMap((Condition, i) =>
  [3, 1, 2].flatMap(Time => [-1, 0, 1].map(delta => ({ Time, Signal: 2 * Time + delta + 4 * i, Condition })))
)

test('object and matrix forms agree, retaining actual source rows and sample (not population) deviation', () => {
  const records = [
    { Time: 'T1', Signal: ' 1.0 ', Condition: 'A' },
    { Time: 'T1', Signal: null, Condition: 'A' },
    { Time: 'T1', Signal: '3e0', Condition: 'A' },
    { Time: 'T2', Signal: 0, Condition: 'B' },
    { Time: '  ', Signal: 12, Condition: '' }
  ]
  const matrix = { headers: Object.keys(records[0]), rows: records.map(row => Object.values(row)) }
  const result = mapTableToPlot(records, mapping)
  assert.deepEqual(result, mapTableToPlot(matrix, mapping))
  const s = result.summary
  assert.deepEqual([s.usedRows, s.inputRows, s.droppedRows], [3, 5, 2])
  assert.deepEqual(s.missingByColumn, { Time: 1, Signal: 1, Condition: 1 })
  assert.deepEqual(s.cells[0], { x: 'T1', group: 'A', n: 2, mean: 2, sampleStdDev: Math.SQRT2, sourceRows: [1, 3] })
  assert.deepEqual(s.groups[1], { group: 'B', n: 1, mean: 0, sampleStdDev: null })
  assert.equal(s.palette, 'okabe_ito')
  assert.equal(result.workerRequest.code, result.code)
  assert.equal(mapTableToPlot(rows, mapping).summary.groups[1].n, 9)
})

test('refuses invalid names, malformed or ambiguous input, non-numbers and undefined estimates', () => {
  const invalid = (data: unknown) => mapTableToPlot(data as ParsedTable, mapping)
  assert.throws(() => invalid([{ Time: 1, Condition: 'a' }]), { code: 'TABLE_COLUMN_MISSING' })
  assert.throws(() => invalid([{ ...rows[0], Signal: '  ' }]), { code: 'TABLE_EMPTY' })
  for (const Signal of ['1kg', '1e999', '1e-999', '0x10', '1,000', 'NaN', '3+2', Infinity, NaN, {}, true])
    assert.throws(() => invalid([{ ...rows[0], Signal }]))
  assert.throws(() => invalid([rows[0], { ...rows[1], Time: null, Signal: 'N/A' }]), { code: 'TABLE_NON_NUMERIC' })
  assert.throws(() => mapTableToPlot([{ ...rows[0], Time: 'abc' }], { ...mapping, figureTypeId: 'scatter' }), {
    code: 'TABLE_NON_NUMERIC'
  })
  for (const input of [
    null, {}, [], [null], [{ ...rows[0], extra: ['bad'] }],
    { headers: ['Time', 'Time', 'Signal', 'Condition'], rows: [[1, 1, 2, 'a']] },
    { headers: ['Time', 'Signal', 'Condition'], rows: [[1, 1]] },
    { headers: ['Time', 'Signal', 'Condition'], rows: [[1, 1, 'A', 2]] },
    { headers: ['Time', 'Signal', 'Condition'], rows: [rows[0]] },
    { headers: ['Time', 'Signal', 'Condition'], rows: [[1, 1, 'a']], code: 'unsupported' },
    new Array(TABLE_LIMITS.rows + 1).fill(rows[0]),
    [Object.fromEntries(Array.from({ length: TABLE_LIMITS.columns + 1 }, (_, i) => [String(i), 0]))]
  ]) assert.throws(() => invalid(input))
  assert.throws(() => mapTableToPlot([rows[0]], { ...mapping, errorBars: 'sd' }), /重复观测/)
  assert.throws(() => mapTableToPlot([rows[0]], { ...mapping, figureTypeId: 'scatter', trendline: 'linear' }), /不同/)
  assert.throws(() => mapTableToPlot(rows, { ...mapping, yColumn: 'Time' }), /重复/)
})

test('plot fields are a strict allowlist and render work is bounded', () => {
  for (const override of [
    { customCode: 'pass' }, { figureTypeId: 'toString' }, { figureTypeId: 'pie' }, { xColumn: null },
    { groupColumn: ['Condition'] }, { errorBars: 'SEM' }, { errorBars: 'sd', figureTypeId: 'heatmap' },
    { orientation: 'left' }, { orientation: 'horizontal', figureTypeId: 'line' }, { trendline: 'linear' },
    { showR2: true }, { showGrid: 'True' }, { transparent: 1 }, { showValues: null },
    { widthMm: 500, dpi: 600 }, { dpi: 72 }, { widthMm: NaN }, { palette: 'evil' },
    { title: '<\0>' }, { xLabel: 'x'.repeat(257) }, { subtitle: '\ud800' }
  ]) assert.throws(() => mapTableToPlot(rows, { ...mapping, ...override } as TableMapping))
  const huge = Array.from({ length: 2000 }, (_, Time) => ({ Time, Signal: 1, Condition: 'X'.repeat(180) }))
  assert.throws(() => mapTableToPlot(huge, { ...mapping, figureTypeId: 'scatter' }), /程序超过/)
  assert.throws(() => mapTableToPlot(huge, { ...mapping, figureTypeId: 'scatter', showValues: true }), /标注过多/)
  assert.throws(() => mapTableToPlot(huge, mapping), /类别/)
})

// This bridge invokes apps/plot-worker/render_worker.py::run_render in a
// spawned interpreter. Check the real artifacts, not only Python syntax.
async function render(result: ReturnType<typeof mapTableToPlot>) {
  const { workerRequest, code } = result
  const output = await renderPlot(workerRequest)
  assert.equal(output.ok, true, output.error)
  const svg = Buffer.from(output.svg_base64, 'base64').toString('utf8')
  const png = Buffer.from(output.image_base64, 'base64')
  const image = await sharp(png).metadata()
  assert.equal(image.format, 'png')
  assert.ok(Math.abs(image.width - workerRequest.width_mm * workerRequest.dpi / 25.4) <= 1)
  const stats = await sharp(png).stats()
  assert.ok(stats.channels.some(c => c.stdev > 1))
  if (workerRequest.transparent) assert.equal(stats.isOpaque, false)
  const elements = svgElements(svg, false, true)
  assert.equal(elements[0].name, 'svg')
  assert.ok(elements.some(el => el.name === 'text'))
  assert.ok(elements.some(el => el.name === 'path'))
  assert.ok(elements.some(el => el.attributes['data-tuyan-layer'] === 'data'))
  assert.ok(!elements.some(el => ['image', 'script', 'foreignObject'].includes(el.name)))
  const validation = output.render_validation
  assert.equal(validation.figureCount, 1)
  for (const key of ['vector', 'editableText', 'sameScene']) assert.equal(validation[key], true)
  for (const [name, content] of Object.entries({ code, png, svg }))
    assert.equal(validation[name + 'Hash'], createHash('sha256').update(content).digest('hex'))
  return { svg, text: elements.map(el => el.directText).filter(s => s !== undefined), validation }
}

const charts = [
  { figureTypeId: 'bar', orientation: 'horizontal', errorBars: 'ci95', showValues: true },
  { figureTypeId: 'line', errorBars: 'se' },
  { figureTypeId: 'scatter', trendline: 'linear' },
  { figureTypeId: 'boxplot', errorBars: 'sd' },
  { figureTypeId: 'violin' },
  { figureTypeId: 'heatmap', showValues: true, palette: 'viridis' }
] as const
for (const chart of charts) {
  test('real plot-worker renders editable SVG and PNG for ' + chart.figureTypeId, async () => {
    const compiled = mapTableToPlot(rows, { ...mapping, ...chart })
    const { svg, text, validation } = await render(compiled)
    assert.ok(text.includes(mapping.title))
    assert.ok(text.includes(mapping.subtitle))
    assert.ok(text.includes(mapping.xLabel))
    assert.ok(text.includes(mapping.yLabel))
    assert.ok(text.some(label => label.startsWith('Control')))
    assert.ok(text.some(label => label.startsWith('Treatment')))
    assert.equal(validation.numeric.observations, 18)
    assert.equal(validation.numeric.groups, 2)
    if (chart.figureTypeId !== 'heatmap') assert.match(svg, /#0072b2/i)
    switch (chart.figureTypeId) {
      case 'bar':
        assert.equal(validation.numeric.errors.length, 6)
        // t(0.975, df=2) * sample SD / sqrt(3)
        assert.ok(Math.abs(validation.numeric.errors[0] - 4.30265273 / Math.sqrt(3)) < 1e-7)
        assert.ok(text.includes('10'))
        break
      case 'line':
        assert.ok(Math.abs(validation.numeric.errors[0] - 1 / Math.sqrt(3)) < 1e-10)
        assert.match(svg, /fill-opacity: 0.18|opacity: 0.18/)
        break
      case 'scatter':
        assert.ok(text.some(label => label.includes('R² = 0.800')))
        for (const r2 of validation.numeric.r2) assert.ok(Math.abs(r2 - 0.8) < 1e-12)
        break
      case 'boxplot':
        assert.deepEqual(validation.numeric.errors, Array(6).fill(1))
        assert.match(svg, /PathCollection/)
        assert.deepEqual((await render(compiled)).validation, validation)
        break
      case 'violin':
        assert.match(svg, /PolyCollection/)
        assert.match(svg, /LineCollection/)
        break
      case 'heatmap':
        assert.match(svg, /QuadMesh/)
        assert.equal(validation.numeric.populatedCells, 6)
        assert.ok(text.includes('10'))
    }
  })
}

test('a hostile header, label or Markdown fence is literal text in a vertical single series', async () => {
  const fence = '\x60'.repeat(3)
  const title = fence + 'python\nraise ValueError("unsafe")\n' + fence
  const name = 'Dose "A" \\ β'
  const category = 'A < B & $2^4$'
  const result = mapTableToPlot([{ [name]: category, value: -1 }], {
    figureTypeId: 'bar', xColumn: name, yColumn: 'value', title, widthMm: 85, showValues: true
  })
  assert.ok(!result.code.includes(fence))
  const { text, svg } = await render(result)
  assert.ok(text.includes(category))
  assert.ok(text.includes(name))
  assert.ok(text.includes('raise ValueError("unsafe")'))
  assert.doesNotMatch(svg, /<script/)
})

test('high-offset observations retain sample variance in both worker and cell evidence', async () => {
  const chart = mapTableToPlot([1e16, 1e16 + 2].map(Signal => ({ ...rows[0], Signal })), { ...mapping, errorBars: 'sd' })
  assert.equal(chart.summary.cells[0].sampleStdDev, Math.SQRT2)
  assert.deepEqual((await render(chart)).validation.numeric.errors, [Math.SQRT2])
  const cancellation = mapTableToPlot([1e16, 1, -1e16].map(Signal => ({ ...rows[0], Signal })), mapping)
  assert.equal(cancellation.summary.groups[0].mean, 1/3)
})

test('constant response does not invent an R²', async () => {
  const chart = mapTableToPlot(rows.map(r => ({ ...r, Signal: 4 })), {
    ...mapping, figureTypeId: 'scatter', trendline: 'linear'
  })
  const { text, validation } = await render(chart)
  assert.deepEqual(validation.numeric.r2, [null, null])
  assert.ok(text.some(label => label.includes('R² = N/A')))
})

test('heatmap averages repeated cells and leaves missing matrix values blank', async () => {
  const result = mapTableToPlot([
    { Time: 'a', Condition: 'h1', Signal: 1 }, { Time: 'a', Condition: 'h1', Signal: 4 },
    { Time: 'b', Condition: 'h2', Signal: 3 }
  ], { ...mapping, figureTypeId: 'heatmap', showValues: true })
  const { text, validation } = await render(result)
  assert.equal(validation.numeric.populatedCells, 2)
  assert.ok(text.includes('2.5'))
  assert.ok(!text.includes('nan'))
})
