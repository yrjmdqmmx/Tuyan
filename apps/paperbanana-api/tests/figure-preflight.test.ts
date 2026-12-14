import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { preflightFigure, preflightInlineFigure } from '../src/figure-preflight.js'
import { inspectJournalFile } from '../src/journal-export.js'
import { defaultJournalSelection, journalPolicyIssues, journalSnapshot } from '../../../packages/api/src/journal-rules.js'
import type { PreflightFigureRequest, LayeredFigureDocument } from '../../../packages/types/src/index.js'
import { preflightFigureRequest } from '../../../packages/api/src/figure-preflight.js'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 36"><g transform="scale(0.5)" style="font-family:Arial;font-size:8px;stroke-width:0.2"><text x="2" y="12">a</text><text y="24">B</text><path d="M1 2L3 4" data-value="3.14159" stroke="rgb(204,51,17)" fill="none"/><rect width="3" height="5" fill="#669900"/></g></svg>'
const storage = {
  job: async () => null,
  deleted: async () => false,
  readObject: async () => {
    throw Error('unexpected read')
  }
}
const run = (input: PreflightFigureRequest) => preflightFigure(input, { userId: 'owner' }, storage)
async function png() {
  const data = Buffer.alloc(60 * 30 * 3)
  for (let p = 0; p < data.length; p += 3) data.set(p % 180 < 90 ? [204, 51, 17] : [102, 153, 0], p)
  return (
    await sharp(data, { raw: { width: 60, height: 30, channels: 3 } })
      .png()
      .toBuffer()
  ).toString('base64')
}
test('physical typography, inherited strokes, mixed panels and deterministic source edits', async () => {
  const r = await run({
    svg,
    widthMm: 25.4,
    autoFix: { scaleMinFontPt: 7, minStrokePt: 0.5, whiteBackground: true }
  })
  assert.deepEqual(r.typography, {
    textCount: 2,
    minFontPt: 4,
    maxFontPt: 4,
    fontFamilies: ['Arial'],
    smallTextCount: 2,
    minRequiredPt: 6
  })
  assert.equal(r.strokes.minStrokePt, 0.1)
  assert.deepEqual(r.panelLabels, { labels: ['a', 'B'], consistent: false })
  assert.equal(r.colorblind.status, 'fail')
  assert.equal(r.afterSummary!.typography.minFontPt, 7)
  assert.equal(r.afterSummary!.strokes.minStrokePt, 0.5)
  assert.equal(r.afterSummary!.hasWhiteBackground, true)
  assert.match(r.fixedSvg!, /data-value="3.14159"/)
  assert.match(r.fixedSvg!, /d="M1 2L3 4"/)
  assert.deepEqual(
    [...r.fixedSvg!.matchAll(/>([aB])</g)].map((m) => m[1]),
    ['a', 'B']
  )
  assert.deepEqual(
    new Set(r.appliedFixes),
    new Set(['scale-min-font', 'widen-thin-strokes', 'flatten-white-background'])
  )
  const again = await run({
    svg: r.fixedSvg!,
    widthMm: 25.4,
    autoFix: { scaleMinFontPt: 7, minStrokePt: 0.5, whiteBackground: true }
  })
  assert.equal(again.fixedSvg, r.fixedSvg)
  assert.deepEqual(again.appliedFixes, [])
})
test('relative span sizes and entity-encoded attributes survive a parent font edit', async () => {
  const text =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 36"><text style="font-size:4px" data-note="a&#9;b">small<tspan font-size="200%">large</tspan></text></svg>'
  const r = await run({ svg: text, widthMm: 25.4, autoFix: { scaleMinFontPt: 6 } })
  assert.equal(r.afterSummary!.typography.maxFontPt, 8)
  assert.equal(r.afterSummary!.typography.minFontPt, 6)
  assert.ok(r.fixedSvg!.includes('data-note="a&#9;b"'))
})
test('percentage stroke widths resolve against viewport diagonal and CSS SVGs do not claim white background fixes', async () => {
  const pctSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><line x1="0" y1="0" x2="100" y2="100" stroke="#000000" stroke-width="1%"/></svg>'
  const pct = await run({ svg: pctSvg, widthMm: 25.4, autoFix: { minStrokePt: 0.25 } })
  assert.ok(Math.abs(pct.strokes.minStrokePt! - 0.72) < 1e-6)
  assert.equal(pct.strokes.thinStrokeCount, 0)
  assert.deepEqual(pct.appliedFixes, [])
  assert.equal(pct.fixedSvg, pctSvg)
  const thinPctSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><line x1="0" y1="0" x2="100" y2="100" stroke="#000000" stroke-width="0.1%"/></svg>'
  const thinPct = await run({ svg: thinPctSvg, widthMm: 25.4, autoFix: { minStrokePt: 0.25 } })
  assert.ok(Math.abs(thinPct.strokes.minStrokePt! - 0.072) < 1e-6)
  assert.equal(thinPct.strokes.thinStrokeCount, 1)
  assert.deepEqual(thinPct.appliedFixes, ['widen-thin-strokes'])
  assert.ok(thinPct.afterSummary!.strokes.minStrokePt! >= 0.25)

  const cssSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style>rect { fill: red; }</style><circle cx="50" cy="50" r="20" fill="#0072b2"/></svg>'
  const css = await run({ svg: cssSvg, widthMm: 25.4, autoFix: { whiteBackground: true } })
  assert.equal(css.hasWhiteBackground, null)
  assert.equal(css.afterSummary!.hasWhiteBackground, null)
  assert.deepEqual(css.appliedFixes, [])
  assert.equal(css.fixedSvg, cssSvg)
  assert.ok(!css.fixes.some((f) => f.kind === 'flatten-white-background' && f.autoApplicable))
})
test('quantized raster colors, embedded DPI and layered placement use source pixels', async () => {
  const image = await png(),
    raster = await run({ pngBase64: image })
  assert.equal(raster.colorblind.status, 'fail')
  assert.equal(raster.typography.minFontPt, null)
  const embedded = svg.replace(
    '</svg>',
    '<image width="12" height="6" href="data:image/png;base64,' + image + '"/></svg>'
  )
  assert.equal((await run({ svg: embedded, widthMm: 25.4 })).embeddedRasterMinDpi, 360)
  const layer = { visible: true, locked: false, opacity: 1, x: 0, y: 0, width: 36, height: 18, zIndex: 1 }
  const doc: LayeredFigureDocument = {
    schemaVersion: 1,
    width: 72,
    height: 36,
    layers: [
      { ...layer, kind: 'svg', name: 'labels', id: 'l', svgContent: svg },
      { ...layer, kind: 'raster', name: 'scan', id: 'r', x: 36, imageBase64: image }
    ]
  }
  const r = await run({
    layeredDocument: doc,
    widthMm: 25.4,
    autoFix: { scaleMinFontPt: 6, whiteBackground: true }
  })
  assert.equal(r.typography.minFontPt, 2)
  assert.equal(r.embeddedRasterMinDpi, 120)
  assert.equal(r.afterSummary!.typography.minFontPt, 6)
  assert.equal(r.fixedLayeredDocument!.layers[1].imageBase64, image)
  assert.equal(r.fixedLayeredDocument!.background, '#ffffff')
  await assert.rejects(run({ pngBase64: image, autoFix: { whiteBackground: true } }))
})
test('journal selection reports manual/pending checks and rejects unknown versions', async () => {
  const r = await run({ svg, journalId: 'nature', stage: 'production', widthMm: 85 })
  assert.equal(r.journalSelection?.stage, 'production')
  assert.ok(r.checks.some((c) => c.field === 'format' && c.sourceIds.length))
  assert.ok(r.checks.some((c) => c.status === 'uncheckable'))
  assert.match(r.notice, /证明/)
  await assert.rejects(run({ svg, journalSelection: { ...r.journalSelection!, version: 'missing' } }))
})
test('auto-fix never rewrites or claims to fix locked SVG layers, even in a mixed document', async () => {
  const locked = {
    kind: 'svg' as const, visible: true, locked: true, opacity: 1, x: 0, y: 0,
    width: 72, height: 72, zIndex: 1, name: 'protected', id: 'locked', svgContent: svg
  }
  const doc: LayeredFigureDocument = { schemaVersion: 1, width: 72, height: 72, layers: [locked] }
  const input = { layeredDocument: doc, widthMm: 25.4, autoFix: { scaleMinFontPt: 7, minStrokePt: 0.5 } }
  const protectedResult = await run(input)
  assert.equal(protectedResult.typography.minFontPt, 4)
  assert.equal(protectedResult.afterSummary!.typography.minFontPt, 4)
  assert.deepEqual(protectedResult.fixedLayeredDocument, doc)
  assert.deepEqual(protectedResult.appliedFixes, [])
  doc.layers.push({ ...locked, locked: false, id: 'editable', zIndex: 2 })
  const mixed = await run(input)
  assert.deepEqual(mixed.fixedLayeredDocument!.layers[0], locked)
  assert.notEqual(mixed.fixedLayeredDocument!.layers[1].svgContent, svg)
  assert.equal(mixed.afterSummary!.typography.smallTextCount, 2)
  assert.equal(mixed.afterSummary!.typography.maxFontPt, 7)
  assert.deepEqual(new Set(mixed.appliedFixes), new Set(['scale-min-font', 'widen-thin-strokes']))
})
test('a clipped or transformed white rect cannot certify the full viewport', async () => {
  const defs = '<defs><clipPath id="tiny"><rect width="1" height="1"/></clipPath></defs>'
  const rect = '<rect width="72" height="36" fill="white"/>'
  for (const fragment of [
    rect.replace('<rect ', '<rect clip-path="url(#tiny)" '),
    '<g style="clip-path:url(#tiny)">' + rect + '</g>',
    '<defs><filter id="blur"><feGaussianBlur stdDeviation="1"/></filter></defs><g filter="url(#blur)">' + rect + '</g>',
    '<g transform="scale(0.8)">' + rect + '</g>',
    '<g transform="matrix(0.8 0 0 1 0 0)">' + rect + '</g>',
    '<g opacity="0.5">' + rect + '</g>',
    rect.replace('white', '#ffffff80'),
    rect.replace('<rect ', '<rect style="transform:translate(5 0)" ')
  ]) {
    const source = svg.replace('<g ', defs + fragment + '<g ')
    const r = await run({ svg: source, autoFix: { whiteBackground: true } })
    assert.equal(r.hasWhiteBackground, false, fragment)
    assert.equal(r.afterSummary!.hasWhiteBackground, true, fragment)
    assert.deepEqual(r.appliedFixes, ['flatten-white-background'])
  }
  const padded = svg.replace('viewBox=', 'width="72" height="72" viewBox=').replace('<g ', rect + '<g ')
  const r = await run({ svg: padded, autoFix: { whiteBackground: true } })
  assert.equal(r.hasWhiteBackground, false)
  assert.equal(r.afterSummary!.hasWhiteBackground, true)
  const rootClip = svg.replace('<svg ', '<svg clip-path="url(#tiny)" ').replace('<g ', defs + rect + '<g ')
  const clipped = await run({ svg: rootClip, autoFix: { whiteBackground: true } })
  assert.equal(clipped.hasWhiteBackground, false)
  assert.ok(clipped.fixedSvg!.includes(rootClip))
  assert.equal(clipped.afterSummary!.hasWhiteBackground, true)
  assert.deepEqual(clipped.afterSummary!.typography, clipped.typography)
  const shifted = svg.replace('<g ', '<g transform="translate(3 -2)">' +
    rect.replace('<rect ', '<rect x="-3" y="2" ') + '</g><g ')
  assert.equal((await run({ svg: shifted })).hasWhiteBackground, true)
  const translated = shifted.replace('translate(3 -2)', 'matrix(1 0 0 1 3 0) translate(0 -2)')
  assert.equal((await run({ svg: translated })).hasWhiteBackground, true)
})
test('bare panel sequences exclude variable and element labels but retain mixed case and explicit markers', async () => {
  for (const [values, expected, consistent] of [
    [['A', 'B', 'x', 'y'], ['A', 'B'], true],
    [['a', 'b', 'H', 'O', 'N', 'x', 'y', 'X', 'Y', 'Z'], ['a', 'b'], true],
    [['x', 'y', 'C', 'H', 'O', 'N'], [], true],
    [['A', 'b'], ['A', 'b'], false],
    [['A', 'b', 'C', 't'], ['A', 'b', 'C'], false],
    [['(x)', 'y)', 'Z.', 'n'], ['x', 'y', 'Z'], false]
  ] as const) {
    const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      values.map(value => '<text>' + value + '</text>').join('') + '</svg>'
    const result = await run({ svg: source })
    assert.deepEqual(result.panelLabels, { labels: expected, consistent })
    assert.equal(result.checks.find(c => c.id === 'publication-panels')!.status,
      !expected.length ? 'uncheckable' : consistent ? 'checked' : 'unmet')
  }
})
test('ownership checks precede access to task artifacts and account library', async () => {
  const input = { jobId: 'job', candidateId: 0 }
  await assert.rejects(preflightFigure(input, undefined, storage), { status: 401 })
  await assert.rejects(
    preflightFigure(input, { userId: 'different' }, { ...storage, job: async () => ({ userId: 'owner' }) }),
    { status: 403 }
  )
  await assert.rejects(
    preflightFigure({ resultId: 'a'.repeat(64) }, { guestOwner: 'guest:owner' }, storage),
    { status: 403 }
  )
  const r = await preflightFigure(
    { resultId: 'a'.repeat(64) },
    { userId: 'account' },
    {
      ...storage,
      library: async (owner) => {
        assert.equal(owner, 'account')
        return { format: 'svg', base64: Buffer.from(svg).toString('base64') }
      }
    }
  )
  assert.equal(r.widthMm, 85)
})
test('Cell Reports data redrawing blocks only the matching operation and job provenance is server-owned', async () => {
  const journalSelection = { ...defaultJournalSelection('cell-reports')!, contentType: 'data' as const }
  const snapshot = journalSnapshot(journalSelection)!
  const restriction = (issues: ReturnType<typeof journalPolicyIssues>) => {
    const issue = issues.find(i => i.code === 'policy-cell-data-refine')!
    assert.equal(issue.operation, 'generative-refine')
    assert.equal(issue.policyStatus, 'prohibited')
    assert.ok(issue.sourceIds!.length)
    return issue.blocking
  }
  assert.equal(restriction(journalPolicyIssues(snapshot)), false)
  for (const operation of ['generate', 'generative-refine', 'evaluate', undefined] as const) {
    const { report } = await inspectJournalFile(Buffer.from(svg), snapshot, { operation })
    assert.equal(restriction(report.policy), operation === 'generative-refine')
  }
  const other = await inspectJournalFile(Buffer.from(svg), snapshot, { operation: 'non-generative-edit' })
  assert.ok(other.report.policy.some(i => i.operation === 'non-generative-edit' && !i.blocking))
  assert.ok(!other.report.policy.some(i => i.blocking))
  const inline = await run({svg, journalSelection})
  assert.equal(restriction(inline.policy), false)
  for (const jobType of ['generate', 'refine', undefined]) {
    let reads = 0
    const input = {jobId:'job', candidateId:0, journalSelection, operation:jobType === 'refine' ? 'generate' : 'generative-refine'}
    const r = await preflightFigure(input, {userId:'owner'}, {
      ...storage,
      job: async () => {
        reads++
        return {userId:'owner', jobType, resultImages:[{candidateId:0, objectKey:'job/original.svg'}]}
      },
      readObject: async () => Buffer.from(svg)
    })
    assert.equal(reads, 1)
    assert.equal(restriction(r.policy), jobType === 'refine')
  }
})
test('two pending storage reads fill both preflight slots, including the direct inline entry', async () => {
  const gate = Promise.withResolvers<void>()
  let reads = 0
  const pending = {
    ...storage,
    job: async () => {
      reads++
      if (reads <= 2) await gate.promise
      return {userId:'owner', resultImages:[{candidateId:0, objectKey:'job/result.svg'}]}
    },
    readObject: async () => Buffer.from(svg)
  }
  const call = () => preflightFigure({jobId:'job', candidateId:0}, {userId:'owner'}, pending)
  const running = [call(), call()]
  try {
    assert.equal(reads, 2)
    await assert.rejects(call(), {status:429})
    await assert.rejects(preflightInlineFigure({svg}, {svg}), {status:429})
    assert.equal(reads, 2, 'the rejected request must not reach storage')
  } finally {
    gate.resolve()
    for (const result of await Promise.all(running)) assert.equal(result.code, 0)
  }
  await assert.rejects(run({jobId:'missing', candidateId:0}), {status:404})
  const storageFailure = new Error('simulated backend failure')
  await assert.rejects(
    preflightFigure({jobId:'failed',candidateId:0}, {userId:'owner'}, {...storage, job: async () => {throw storageFailure}}),
    error => error === storageFailure
  )
  const inline = [preflightInlineFigure({svg}, {svg}), preflightInlineFigure({svg}, {svg})]
  await assert.rejects(call(), {status:429})
  await Promise.all(inline)
  assert.equal(reads, 2)
})
test('SDK runs through authenticated Gateway and Core; account binding enforced', async () => {
  const runtime = await createRefineRuntime({ tokenDance: true })
  try {
    const r = await preflightFigureRequest(runtime.baseUrl, { svg }, { accountId: 'refine-owner' })
    assert.equal(r.code, 0)
    assert.equal(r.colorblind.status, 'fail')
    await assert.rejects(preflightFigureRequest(runtime.baseUrl, { svg }, { accountId: 'other' }), {
      status: 409
    })
    const denied = await runtime.post({ action: 'preflightFigure', svg }, 'anonymous')
    assert.equal(denied.status, 401)
  } finally {
    await runtime.close()
  }
})

function labels(fontSize: number, family: string, panels: string[], labelPt = fontSize) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 36">' +
    '<g font-family="' + family + '"><text x="10" y="24" font-size="' + fontSize + '">Measurement</text>' +
    panels.map((p,i) => '<text x="' + 20*i + '" y="8" font-size="' + labelPt + '">' + p + '</text>').join('') +
    '<path stroke="black" stroke-width="0.4" d="M0 0L10 10"/></g></svg>'
}

test('Nature 5.5 pt body and 8 pt panels pass in both modes without promoting production rules to initial gates', async () => {
  for (const checkMode of [undefined, 'stage', 'production-target'] as const) {
    const result = await run({
      svg: labels(5.5, 'Arial, sans-serif', ['a','b'], 8), widthMm:25.4, journalId:'nature', checkMode
    })
    assert.equal(result.journalSelection?.stage, 'initial')
    assert.equal(result.resolvedSpecs?.sourceStage, 'production')
    assert.equal(result.resolvedSpecs?.font?.maxPt, 7)
    assert.equal(result.typography.minRequiredPt, 5)
    assert.equal(result.typography.smallTextCount, 0)
    assert.ok(!result.fixes.some(f => f.kind === 'scale-min-font'))
    assert.ok(!result.checks.some(c => c.field === 'font' && c.status === 'unmet'))
    assert.ok(!result.checks.some(c => ['publication-font','publication-stroke','publication-panels'].includes(c.id)))
    assert.equal(result.checks.some(c => c.id === 'nature-format'), checkMode === 'production-target')
    for (const id of ['journal-font-min','journal-font-max','journal-font-family','journal-panel-case']) {
      const check = result.checks.find(c => c.id === id)!
      assert.equal(check.status, 'checked', id)
      assert.equal(check.advisoryInCurrentStage, true)
      assert.ok(check.sourceIds.length)
      if (checkMode !== 'production-target') assert.notEqual(check.requirement, 'hard')
    }
  }
})

test('explicit placement overrides a saved default and checks both embedded-image axes', async () => {
  const journalSelection=defaultJournalSelection('plos-one')!
  const image=await png()
  for(const [height,expected] of [[6,'checked'],[12,'unmet'],[3,'unmet']] as const) {
    const figure='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 36">' +
      '<image width="12" height="'+height+'" preserveAspectRatio="none" href="data:image/png;base64,'+image+'"/></svg>'
    const result=await run({svg:figure, widthMm:25.4, journalSelection})
    assert.equal(result.journalSelection?.widthMm,25.4)
    assert.equal(result.widthMm,25.4)
    assert.equal(result.checks.find(c=>c.id==='journal-embedded-ppi')?.status,expected)
    assert.equal(result.checks.some(c=>c.id==='publication-ppi'),false)
  }
  assert.equal(journalSelection.widthMm,85)
})

test('journal preflight compares declared fonts, upper size bound and the direction of panel case', async () => {
  for (const [journalId, fontPt, panels, caseText] of [
    ['nature', 7.1, ['A','B'], '小写'], ['cell-reports', 9, ['a','b'], '大写']
  ] as const) {
    const r = await run({svg:labels(fontPt, 'Times New Roman', [...panels]), widthMm:25.4, journalId, stage:'production'})
    for (const id of ['journal-font-family','journal-font-max','journal-panel-case']) {
      const check = r.checks.find(c => c.id === id)!
      assert.equal(check.status, 'unmet')
      assert.ok(check.sourceIds.length)
      if (id === 'journal-panel-case') assert.ok(check.text.includes(caseText))
    }
  }
  const r = await run({svg:labels(13,'Times',['a','b']), widthMm:25.4, journalId:'plos-one'})
  assert.equal(r.checks.find(c=>c.id==='journal-font-max')?.status,'unmet')
  assert.equal(r.checks.find(c=>c.id==='journal-panel-case')?.status,'checked')
  assert.equal(r.typography.minRequiredPt, 8)
  const repaired = await run({svg:labels(5,'Arial',['a','b']), widthMm:25.4, journalId:'cell-reports',
    autoFix:{scaleMinFontPt:6,minStrokePt:0.5}})
  assert.equal(repaired.strokes.minRequiredPt,0.5)
  assert.equal(repaired.strokes.thinStrokeCount,1)
  assert.equal(repaired.afterSummary?.strokes.thinStrokeCount,0)
  assert.equal(repaired.afterSummary?.typography.smallTextCount,0)
  await assert.rejects(run({svg,checkMode:'unknown' as never}), /checkMode/)
})

test('Nature Extended Data at 226 ppi respects the maximum, without a generic minimum', async () => {
  const pngBase64 = (await sharp({create:{width:226,height:113,channels:3,background:'white'}}).png().toBuffer()).toString('base64')
  for (const stage of ['initial','revision','production'] as const) {
    const r = await run({pngBase64,journalId:'nature',purpose:'supplementary',stage,widthMm:25.4})
    assert.deepEqual(r.resolvedSpecs?.dpi, {max:300})
    assert.equal(r.checks.find(c=>c.id==='nature-extended-dpi')?.status,'checked')
    assert.ok(!r.checks.some(c=>c.id==='publication-ppi'||c.field==='dpi'&&c.status==='unmet'))
    assert.ok(!r.fixes.some(f=>f.kind==='export-tiff-300dpi'))
    const high = await run({pngBase64,journalId:'nature',purpose:'supplementary',stage,widthMm:12.7})
    assert.equal(high.checks.find(c=>c.id==='nature-extended-dpi')?.status,'unmet')
  }
})
