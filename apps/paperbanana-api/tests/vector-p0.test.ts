import test from 'node:test'
import assert from 'node:assert/strict'
import { FIGURE_TYPES } from '../../../packages/figure-taxonomy/src/index.js'
import { smartPlot, vectorRoleInput } from '../../../packages/api/src/smart-vector.js'
import {
  compileDiagramTopology,
  inspectTopologySvg,
  isExtendedTopologyDiagram
} from '../src/diagram-topology.js'
import { semanticFixture } from './helpers/topology-fixtures.js'
import { renderExtendedTopology } from '../src/extended-topology.js'
import {
  smartAdmission,
  smartVectorEngine,
  smartVectorCompiler,
  vectorResultMeta,
  vectorEngineMeta
} from '../src/smart-vector-route.js'
import { compileVectorDsl, generateVectorDsl, isDsl } from '../src/vector-dsl-engines.js'
import { layeredDocumentFromSvg, normalizeSvgLayers, svgElements } from '../src/svg-semantic-layers.js'
import { patchSvgElements } from '../src/svg-patch.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'

const smart = { generationPath: 'smart-v2' }
test('all topology families in the live taxonomy route to ELK without expanding the strict compiler', () => {
  const matches = []
  for (const t of FIGURE_TYPES) {
    const topology = t.kind === 'schematic' && ['process', 'architecture', 'relation'].includes(t.group)
    assert.equal(isExtendedTopologyDiagram(t.id), topology, t.id)
    if (!topology) continue
    matches.push(t.id)
    assert.equal(smartVectorEngine({ ...smart, figureTypeId: t.id }, false), 'elk', t.id)
  }
  for (const id of ['dataflow', 'entity_relationship', 'hierarchy', 'sequence_diagram'])
    assert.ok(matches.includes(id), id)
  for (const stale of ['data_flow', 'er_diagram', 'hierarchy_tree'])
    assert.equal(isExtendedTopologyDiagram(stale), false)
})

test('Gateway and Core agree on explicit engines, direct sources and conflicting plot requests', () => {
  for (const format of ['csv', 'tsv', 'xlsx']) {
    const data = { ...smart, materialFiles: [{ filename: 'data.' + format }] }
    assert.equal(smartPlot(data), true)
    assert.equal(smartPlot({ ...data, figureTypeId: 'workflow' }), false)
    for (const vectorEngine of ['elk', 'graphviz', 'llm-svg', 'smiles', 'recraft', 'mermaid']) {
      const b = { ...data, vectorEngine, taskName: 'plot' }
      assert.equal(smartPlot(b), false)
      assert.equal(vectorRoleInput(b).taskName, 'diagram')
      smartAdmission(b)
      assert.equal(b.taskName, 'diagram')
    }
    for (const [methodContent, compiler] of [
      ['digraph G { a -> b }', 'graphviz'],
      ['strict graph 图 { a -- b }', 'graphviz'],
      ['flowchart TD\nA --> B', 'mermaid'],
      ['%% comment\nflowchart BT\nA --> B', 'mermaid'],
      ['SMILES: CCO', 'smiles'],
      ['~~~smiles\nCCO\n~~~'.replaceAll('~', '\x60'), 'smiles'],
      [JSON.stringify({ children: [{ id: 'x' }], edges: [] }), 'elk']
    ]) {
      const body = { ...data, methodContent, vectorEngine: 'auto', taskName: 'plot' }
      smartAdmission(body)
      assert.equal(body.taskName, 'diagram')
      assert.equal(vectorRoleInput(body).taskName, 'diagram')
      assert.equal(smartVectorCompiler(body, true), compiler)
      assert.equal(smartVectorEngine(body, true), compiler === 'mermaid' ? 'elk' : compiler)
      for (const vectorEngine of ['plot', 'llm-svg'])
        assert.throws(() => smartAdmission({ ...body, vectorEngine }), {
          businessCode: 'VECTOR_ENGINE_CONFLICT',
          requestState: 'not_sent'
        })
    }
    assert.throws(() => smartAdmission({ ...data, vectorEngine: 'elk', figureTypeId: 'bar' }), /plot/)
  }
})

test('retired TikZ fails before any DSL request, compatible Mermaid keeps its source language', async () => {
  const tikz = '\\begin{tikzpicture}\\end{tikzpicture}'
  assert.equal(isDsl('tikz'), false)
  for (const fields of [{ vectorEngine: 'tikz' }, { methodContent: tikz }, { requirements: tikz }])
    assert.throws(() => smartAdmission({ ...smart, ...fields }), {
      businessCode: 'TIKZ_UNAVAILABLE',
      requestState: 'not_sent'
    })
  await assert.rejects(compileVectorDsl('tikz', tikz), /TikZ.*ELK/)
  await assert.rejects(
    generateVectorDsl('tikz', 'example', async () => assert.fail('model call')),
    /TikZ.*ELK/
  )
  const source = 'sequenceDiagram\nparticipant P as Parent\nP->>P: step\nP->>C: send\nC-->>P: return'
  const compiler = smartVectorCompiler({ ...smart, vectorEngine: 'elk', methodContent: source }, false)
  assert.equal(compiler, 'mermaid')
  const result = await generateVectorDsl('mermaid', source, async () => assert.fail('model call'))
  assert.equal(result.vectorEngineUsed, 'elk')
  assert.equal(result.sourceCode.language, 'mermaid')
  assert.deepEqual(vectorResultMeta(vectorEngineMeta(compiler)), {
    vectorEngineUsed: 'elk',
    vectorInputSyntax: 'mermaid'
  })
  assert.match(result.svg, /step.*send.*return/)
  assert.match(result.svg, /stroke-dasharray="5 3"/)
  for (const [direction, axis] of [
    ['RL', 'x'],
    ['BT', 'y']
  ]) {
    const reversed = await compileVectorDsl('mermaid', 'flowchart ' + direction + '\nA --> B')
    const nodes = svgElements(reversed.svg)
    const position = (id: string) =>
      Number(nodes.find((n) => n.attributes['data-tuyan-id'] === 'label-' + id)?.attributes[axis])
    assert.ok(position('A') > position('B'))
  }
  await assert.rejects(compileVectorDsl('mermaid', 'gantt\n title Unsupported'), /ELK/)
})

for (const kind of ['workflow', 'state_transition'] as const)
  test(
    kind + ' strict source recompiles, while transformed wrappers still fail geometry validation',
    async () => {
      const topology = semanticFixture(kind, 'Task')
      const r = await compileDiagramTopology(
        topology,
        { width: 2048, height: 1536, minFontPx: 14 },
        undefined,
        true
      )
      assert.equal(r.geometry.passed, true)
      assert.match(r.svg, /<g data-tuyan-layer="background">/)
      assert.equal(
        inspectTopologySvg(r.svg.replace('<g ', '<g transform="scale(0)" '), topology, 14, true).passed,
        false
      )
      const recompiled = await compileVectorDsl('elk', JSON.stringify(r.elkGraph))
      assert.ok((await renderProgrammaticSvg(recompiled.svg)).png.length > 100)
      if (kind === 'workflow') {
        assert.match(recompiled.svg, /<polygon /)
        assert.match(recompiled.svg, /rx="14"/)
      } else assert.match(recompiled.svg, /<circle /)
      assert.equal(
        svgElements(recompiled.svg).filter((el) => el.attributes['data-tuyan-id']?.startsWith('shape-'))
          .length,
        topology.nodes.length
      )
      await assert.rejects(
        compileVectorDsl('elk', '{"children":[{"id":"a","shape":"unknown"}],"edges":[]}'),
        /Unknown node shape/
      )
    }
  )

test('ELK multiline containers reserve distinct baselines and expose only top-level semantic groups', async () => {
  const svg = await renderExtendedTopology({
    children: [{ id: 'group', labels: [{ text: 'Study\nGroup\nThree' }], children: [{ id: 'n' }] }],
    edges: []
  })
  const elements = svgElements(svg, false, true)
  const titles = elements.filter((e) => ['Study', 'Group', 'Three'].includes(e.directText || ''))
  assert.equal(titles.length, 3)
  const ys = titles.map((e) => Number(e.attributes.y))
  assert.equal(ys[1] - ys[0], 22)
  assert.equal(ys[2] - ys[1], 22)
  assert.ok(
    Number(elements.find((e) => e.parent?.attributes['data-tuyan-id'] === 'shape-n')?.attributes.y) > ys[2]
  )
  assert.deepEqual(
    elements.filter((e) => e.parent === elements[0]).map((e) => [e.name, e.attributes['data-tuyan-layer']]),
    ['background', 'shapes', 'connectors', 'labels'].map((r) => ['g', r])
  )
  assert.ok(layeredDocumentFromSvg(svg)?.layers.every((l) => !l.svgContent?.includes('data-tuyan-layer=')))
})

test('legacy primitive and legend roles migrate to ordered editable runs without nested semantic wrappers', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" data-tuyan-layer="panel" viewBox="0 0 200 120"><rect width="200" height="120" fill="white"/><g transform="translate(12 2)" opacity="0.5" data-tuyan-layer="legend"><text y="50">Key</text></g><circle cx="30" cy="40" r="8" data-tuyan-layer="data"/><circle cx="50" cy="40" r="8" data-tuyan-layer="data"/><text y="90">Caption</text></svg>'
  const normalized = normalizeSvgLayers(svg)
  assert.equal(normalizeSvgLayers(normalized), normalized)
  assert.deepEqual((await renderProgrammaticSvg(normalized)).png, (await renderProgrammaticSvg(svg)).png)
  const doc = layeredDocumentFromSvg(svg)!
  assert.deepEqual(
    doc.layers.map((l) => l.semanticRole),
    ['background', 'annotations', 'data', 'labels']
  )
  for (const layer of doc.layers) assert.doesNotMatch(layer.svgContent!, /data-tuyan-layer=/)
  assert.match(
    doc.layers[1].svgContent!,
    /data-tuyan-layer-content="true".*transform="translate\(12 2\)".*opacity="0.5"/
  )
  assert.equal(doc.layers[2].svgContent!.match(/<circle/g)?.length, 2)
  assert.equal(layeredDocumentFromSvg(svg.replace('<rect', '<defs/><rect')), undefined)
})

test('layer normalization keeps the document background and CSS ancestry intact', async () => {
  const simple =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 80"><style>.mark{fill:red}</style><rect data-tuyan-document-background="true" fill="white" width="96" height="80"/><circle class="mark" cx="20" cy="20" r="15" aria-label=" data-tuyan-layer=\'legend\' " data-tuyan-layer="legend"/></svg>'
  const grouped = normalizeSvgLayers(simple)
  assert.match(grouped, /<g data-tuyan-layer="annotations"><circle/)
  assert.match(grouped, /aria-label=" data-tuyan-layer='legend' "/)
  assert.equal(normalizeSvgLayers(grouped), grouped)
  assert.equal((await renderProgrammaticSvg(grouped)).pngHash, (await renderProgrammaticSvg(simple)).pngHash)
  const structural = simple.replace('.mark{', 'g .mark{')
  const preserved = normalizeSvgLayers(structural)
  assert.doesNotMatch(preserved, /<g\b/)
  assert.equal(
    (await renderProgrammaticSvg(preserved)).pngHash,
    (await renderProgrammaticSvg(structural)).pngHash
  )
})

test('legacy nested semantic tags are removed without moving data or losing text runs', async () => {
  const input =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 80"><g data-tuyan-layer="legend"><g transform="translate(1 2)" data-tuyan-layer="labels"><rect width="20" height="20" data-tuyan-layer="data"/></g></g><text x="5" y="46">A<tspan data-tuyan-layer="labels">B</tspan></text></svg>'
  const svg = normalizeSvgLayers(input)
  assert.equal(normalizeSvgLayers(svg), svg)
  assert.match(svg, /<g data-tuyan-layer="annotations"><g transform="translate\(1 2\)">/)
  assert.match(svg, /<g data-tuyan-layer="labels"><text x="5" y="46">A<tspan>B<\/tspan><\/text><\/g>/)
  assert.equal(svg.match(/data-tuyan-layer=/g)?.length, 2)
  assert.equal((await renderProgrammaticSvg(svg)).pngHash, (await renderProgrammaticSvg(input)).pngHash)
  assert.ok(layeredDocumentFromSvg(svg)?.layers.every((l) => !l.svgContent?.includes('data-tuyan-layer=')))
})

test('patch preserves local arrows and editor presentation but rejects active CSS, external or malformed markers', async () => {
  const line =
    '<line data-tuyan-id="line" marker-start="none" marker-mid="url(#a.b)" marker-end="url(#a.b)" mask="none" style="clip-path:none; opacity:1 !important; stroke:#222; marker-end:url(#a.b) !important"/>'
  const svg = '<svg><defs><marker id="a.b"><path d="M0 0L1 1"/></marker></defs>' + line + '</svg>'
  const patch = (fragment: string) =>
    patchSvgElements({ svg, targetIds: ['line'], instruction: 'Recolor' }, async () =>
      JSON.stringify({ replacements: { line: fragment }, summary: 'updated' })
    )
  const result = await patch(line.replace('#222', '#411'))
  assert.equal(result.svg, svg.replace('#222', '#411'))
  const cssom = line.replace('marker-end:url(#a.b)', 'marker-end: url(&quot;#a.b&quot;)')
  assert.ok((await patch(cssom)).svg.includes(cssom))
  for (const url of ['https://invalid.example/x', '#missing', '#a.b/other', '#a.b) red', ' #a.b', '#a.b #x'])
    await assert.rejects(patch(cssom.replace('&quot;#a.b&quot;', '&quot;' + url + '&quot;')))
  for (const field of ['marker-start', 'marker-mid', 'marker-end']) {
    for (const value of [
      'url(https://example.org/x)',
      'url(#missing)',
      'url( #a.b )',
      'url(#a.b) red',
      'inherit',
      'url(#../x)',
      'javascript:x'
    ])
      await assert.rejects(patch('<line data-tuyan-id="line" ' + field + '="' + value + '"/>'))
  }
  for (const css of [
    'marker-end:url(//evil)',
    'fill:u\\72l(#a.b)',
    'stroke:url(#ok) red',
    'opacity:expression(x)',
    'background:url(#a.b)',
    'fill:var(--paint)',
    'fill:red;@import css',
    'mask:url(#a.b)',
    'filter:blur(2px)',
    'stroke:/**/red',
    'marker-end:url(#a.b);behavior:x'
  ])
    await assert.rejects(patch('<line data-tuyan-id="line" style="' + css + '"/>'))
})
