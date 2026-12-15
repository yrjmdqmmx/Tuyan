import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { compileVectorDsl } from '../src/vector-dsl-engines.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'
import { normalizeSvgLayers } from '../src/svg-semantic-layers.js'
import { patchSvgElements } from '../src/svg-patch.js'
import { decomposeImageLayers } from '../src/image-layering.js'
import { tabularPlotContext } from '../src/tabular-plot-bridge.js'
import { smartAdmission, smartVectorEngine } from '../src/smart-vector-route.js'
import { createTokenDanceCatalogCache } from '../../../packages/api/src/tokendance-catalog.js'

for (const [engine, code] of [
  ['graphviz', 'digraph G { a -> b [label="flows"]; }'],
  ['mermaid', 'flowchart LR\nsubgraph P\nA[Source] --> B{Ready}\nend\nB -->|yes| C[Target]'],
  ['mermaid', 'sequenceDiagram\nparticipant A as Alice\nA->>B: signal\nB-->>A: return'],
  ['mermaid', 'stateDiagram-v2\n[*] --> Ready\nReady --> Done: signal\nDone --> [*]'],
  ['mermaid', 'erDiagram\nCUSTOMER {\nstring id PK\nstring name\n}\nCUSTOMER ||--o{ ORDER : places'],
  ['smiles', 'CC(=O)Oc1ccccc1C(=O)O'],
  ['smiles', 'CCO>>CC=O'],
  [
    'elk',
    JSON.stringify({
      children: [
        { id: 'a', shape: 'database' },
        { id: 'b', shape: 'stack' }
      ],
      edges: [{ id: 'ab', sources: ['a'], targets: ['b'] }]
    })
  ]
] as const)
  test('offline ' + engine + ' ' + code.slice(0, 32), async () => {
    const result = await compileVectorDsl(engine, code)
    assert.equal(result.sourceCode.content, code)
    assert.match(result.svg, /data-tuyan-layer=/)
    if (code.startsWith('erDiagram')) assert.match(result.svg, />string id PK<\/text>/)
    if (code.startsWith('stateDiagram')) {
      assert.match(result.svg, />Start<\/text>/)
      assert.match(result.svg, />End<\/text>/)
    }
    const check = await renderProgrammaticSvg(result.svg)
    assert.ok(check.width > 0 && check.png.length > 100)
  })
test('route admission and tabular summaries preserve numeric evidence', () => {
  const body = {
    generationPath: 'smart-v2',
    figureTypeId: 'bar',
    taskName: 'diagram',
    sourceMaterials: [{ filename: 'data.csv', format: 'csv', text: '"name, group",n\na,1\nb,3' }]
  }
  smartAdmission(body)
  assert.equal(body.taskName, 'plot')
  assert.match(tabularPlotContext(body), /"mean":2,"sampleStdDev":1.414/)
  assert.equal(smartVectorEngine({ generationPath: 'smart-v2', figureTypeId: 'swimlane' }, false), 'elk')
  const ctx = tabularPlotContext({
    materialReadContext: {
      records: [
        {
          filename: 'data.xlsx',
          operation: { op: 'read' },
          chunks: [
            {
              sheet: 'Sheet A',
              cells: [
                { address: 'A1', value: 'mass' },
                { address: 'A2', value: '7' }
              ]
            }
          ]
        }
      ]
    }
  })
  assert.match(ctx, /"mean":7/)
  const overlapping = ['first', 'second', 'second'].map((materialId) => ({
    materialId, filename: 'measurements.csv', format: 'csv', operation: { op: 'read' },
    chunks: [{lines: [1, 2], text: 'mass\n' + (materialId === 'first' ? '7' : '19')}]
  }))
  const tables = JSON.parse(tabularPlotContext({ materialReadContext: { records: overlapping } }).trim().split('\n').at(-1)!)
  assert.deepEqual(tables.map((t: any) => [t.materialId, t.readRows, t.numeric[0].mean]), [
    ['first', 1, 7], ['second', 1, 19]
  ])
})
test('SVG annotations preserve paint order and patch edits only the selected range', async () => {
  const before =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><!-- 原样 -->\r\n<text x="3">🖊 A &amp; B</text>  '
  const old = '<rect data-tuyan-id="box" x="1" width="8"/>',
    after = '\n</svg>',
    svg = before + old + after
  assert.equal(normalizeSvgLayers(normalizeSvgLayers(svg)), normalizeSvgLayers(svg))
  const replacement = old.replace('width="8"', 'width="9"')
  const args = { svg, targetIds: ['box'], instruction: 'Widen' }
  const result = await patchSvgElements(args, async (_, input) => {
    assert.ok(!input.includes('🖊'))
    return JSON.stringify({ replacements: { box: replacement }, summary: 'Widened' })
  })
  assert.equal(result.svg, before + replacement + after)
  for (const fragment of [
    '<script/>',
    '<foreignObject/>',
    '<rect onclick="x"/>',
    '<image href="https://invalid.example/"/>'
  ]) {
    await assert.rejects(
      patchSvgElements(args, async () =>
        JSON.stringify({ replacements: { box: '<g data-tuyan-id="box">' + fragment + '</g>' }, summary: '' })
      )
    )
  }
})
const store = {
  job: async () => ({ userId: 'other' }),
  deleted: async () => false,
  readObject: async () => {
    throw Error('Unexpected read')
  }
}
test('PNG service validates ownership and BYOK, reconstructs layered documents offline', async () => {
  const png = await sharp({ create: { width: 50, height: 30, channels: 4, background: '#ffffff' } })
      .png()
      .toBuffer(),
    pngBase64 = png.toString('base64'),
    owner = { userId: 'one' }
  const call = (body: any, raw: string) =>
    decomposeImageLayers(
      body,
      owner,
      store,
      async () => raw,
      async () => {
        throw Error('Network unavailable')
      }
    )
  await assert.rejects(call({ mode: 'text-extract', jobId: 'a', candidateId: 0 }, ''), /denied/)
  await assert.rejects(call({ mode: 'ai-rgba-layers', pngBase64 }, ''), {
    businessCode: 'FAL_CREDENTIAL_REQUIRED'
  })
  const text = await call(
    { mode: 'text-extract', pngBase64 },
    JSON.stringify({
      labels: [
        { text: 'y = 2x', box: [0.1, 0.2, 0.5, 0.2], align: 'start', fontSize: 0.18, color: '#333333' }
      ]
    })
  )
  assert.deepEqual(
    text.layeredDocument.layers.map((l) => l.kind),
    ['raster', 'text']
  )
  const diagram = await call(
    { mode: 'diagram-vectorize', pngBase64 },
    JSON.stringify({
      children: [{ id: 'A' }, { id: 'B' }],
      edges: [{ id: 'AB', sources: ['A'], targets: ['B'] }]
    })
  )
  assert.deepEqual(
    diagram.layeredDocument.layers.map((l) => l.semanticRole),
    ['background', 'shapes', 'connectors', 'labels']
  )
  for (const doc of [diagram.layeredDocument, text.layeredDocument])
    for (const l of doc.layers) if (l.svgContent) assert.doesNotMatch(l.svgContent, /data-tuyan-layer=/)
  let posts = 0,
    downloads = 0
  const fal = await decomposeImageLayers(
    { mode: 'ai-rgba-layers', pngBase64, apiKeys: { fal: 'fixture' }, num_layers: 2 },
    owner,
    store,
    async () => {
      throw Error('Unexpected model')
    },
    async (url, init) => {
      if (init?.method === 'POST') {
        posts++
        assert.equal(JSON.parse(String(init.body)).num_layers, 2)
        return Response.json({ request_id: 'fixture', status: 'IN_QUEUE' })
      }
      if (String(url).endsWith('/status')) return Response.json({ status: 'COMPLETED' })
      if (String(url).includes('/requests/'))
        return Response.json({
          images: [{ url: 'https://v3.fal.media/a' }, { url: 'https://v3.fal.media/b' }]
        })
      assert.ok(!init?.headers)
      downloads++
      return new Response(new Uint8Array(png))
    }
  )
  assert.equal(posts, 1)
  assert.equal(downloads, 2)
  assert.equal(fal.layeredDocument.layers.length, 2)
})
test('only a fresh healthy catalog supports short invocation reuse; force refresh invalidates immediately', async () => {
  let calls = 0,
    now = 100,
    result: any = { data: [{ id: 'm', supported_protocols: ['chat:one'] }] }
  const cache = createTokenDanceCatalogCache({
    appUrl: 'test',
    now: () => now,
    fetcher: async () => {
      calls++
      return Response.json(result)
    }
  })
  for (let i = 0; i < 6; i++) assert.equal((await cache.get(true, { reuseHealthy: true })).state, 'ready')
  assert.equal(calls, 1)
  now += 15000
  await cache.get(true, { reuseHealthy: true })
  assert.equal(calls, 2)
  result = { data: [] }
  assert.equal((await cache.get(true, { forceRefresh: true })).state, 'unavailable')
  assert.equal((await cache.get(true, { reuseHealthy: true })).state, 'unavailable')
  assert.equal(calls, 4)
})
