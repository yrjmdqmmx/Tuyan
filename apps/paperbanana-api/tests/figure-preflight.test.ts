import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { preflightFigure } from '../src/figure-preflight.js'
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
