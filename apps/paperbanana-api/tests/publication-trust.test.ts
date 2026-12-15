import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import sharp from 'sharp'
import { exportInlineFigure } from '../src/figure-export.js'
import { preflightFigure } from '../src/figure-preflight.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'
import { composeVectorPanels } from '../src/figure-composition.js'

const svg = (parts: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' + parts + '</svg>'
const store = {
  job: async () => null,
  deleted: async () => false,
  readObject: async () => {
    throw Error('Unexpected read')
  }
}
const inspect = (svg: string) => preflightFigure({ svg, widthMm: 25.4 }, { userId: 'owner' }, store)
const bytes = (out: Awaited<ReturnType<typeof exportInlineFigure>>) => Buffer.from(out.file.base64, 'base64')
async function slide(source: string) {
  const out = await exportInlineFigure({ svg: source }, { format: 'pptx', widthMm: 25.4, heightMm: 25.4 })
  return {
    xml: strFromU8(unzipSync(bytes(out))['ppt/slides/slide1.xml']),
    messages: out.degradations.join('\n')
  }
}
const tip =
  '<marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="context-stroke"/></marker>'
test('all nine editor primitives pass preflight, export and reopening while only a real arrow maps to an arrowhead', async () => {
  const shapes = [
    '<text x="10" y="20" font-size="14">Label</text>',
    '<rect x="1" width="4" height="4"/>',
    '<rect x="6" width="4" height="4" rx="1"/>',
    '<ellipse cx="45" cy="45" rx="12" ry="9"/>',
    '<circle cx="25" cy="25" r="8"/>',
    '<line x1="10" y1="80" x2="60" y2="80"/>',
    '<line x1="10" y1="90" x2="60" y2="90"/>',
    '<path d="M1 4 C10 2 30 3 40 10"/>',
    '<path d="M 5 5 A 15 10 0 0 1 35 5"/>'
  ]
  const source = svg(
    '<defs>' +
      tip +
      '</defs><style>.unused{fill:red}</style>' +
      shapes
        .map((shape, i) => {
          const end = i === 6 ? 'url(#tip)' : 'none'
          const style =
            'mask: none !important; clip-path: none !important; opacity: 1 !important; fill-opacity: 1 !important; stroke-opacity: 1 !important; stroke-width: 2px !important; marker-start: none !important; marker-end: ' +
            end.replace('#tip', '&quot;#tip&quot;') +
            ' !important;' +
            (i === 0 ? 'font-size: 14px !important;' : '')
          return shape.replace(
            ' ',
            ' data-tuyan-id="obj-' +
              i +
              '" mask="none" clip-path="none" opacity="1" stroke="#35647d" stroke-width="2" marker-start="none" marker-mid="none" marker-end="' +
              end +
              '" style="' +
              style +
              '" '
          )
        })
        .join('')
  )
  await assert.rejects(renderProgrammaticSvg(source), /COMPOSITING/)
  const audit = await inspect(source)
  assert.equal(audit.typography.textCount, 1)
  assert.equal(audit.strokes.strokedCount, 9)
  const copy = bytes(await exportInlineFigure({ svg: source }, { format: 'svg' })).toString()
  assert.equal(copy.match(/data-tuyan-id=/g)?.length, 9)
  assert.doesNotMatch(copy, /\bmask[=:]/)
  await inspect(copy)
  const ppt = await slide(source)
  assert.equal(ppt.xml.match(/<a:tailEnd type="triangle"/g)?.length, 1)
  assert.doesNotMatch(ppt.xml, /<a:headEnd type="triangle"/)
  for (const format of ['png', 'pdf', 'eps', 'tiff'] as const)
    assert.ok(bytes(await exportInlineFigure({ svg: source }, { format, widthMm: 25.4 })).length > 100)
})

test('no silent PowerPoint arrow on none, non-marker fragments, inhibition bars or paired reversible heads', async () => {
  const source = svg(
    '<defs><path id="wrong" d="M0 0H1"/><marker id="inhibit" markerWidth="10" markerHeight="10" refX="5" refY="5" orient="auto"><path d="M5 1V9" stroke="#234567"/></marker>' +
      '<marker id="rev" markerWidth="10" markerHeight="10"><path d="M0 1L9 1L7 0"/><path d="M9 3L0 3L2 4"/></marker></defs>' +
      ['none', 'url(#wrong)', 'url(#inhibit)', 'url(#rev)']
        .map(
          (m, i) =>
            '<line x1="20" x2="150" y1="' +
            (20 + i * 15) +
            '" y2="' +
            (20 + i * 15) +
            '" stroke="black" marker-start="none" marker-end="' +
            m +
            '"/>'
        )
        .join('')
  )
  const { xml, messages } = await slide(source)
  assert.doesNotMatch(xml, /type="triangle"/)
  assert.match(messages, /marker-end #inhibit/)
  assert.match(messages, /marker-end #rev/)
  assert.match(messages, /#wrong/)
  assert.doesNotMatch((await slide(svg('<line x2="30" stroke="black" marker-end="none"/>'))).messages, /三角/)
  const hidden = svg(
    '<defs>' +
      tip.replace('<path ', '<path opacity="0" ') +
      '</defs><line x2="30" stroke="black" marker-end="url(#tip)"/>'
  )
  assert.doesNotMatch((await slide(hidden)).xml, /type="triangle"/)
  await assert.rejects(slide(svg('<path d="M0 0H20" marker-end="url(#missing)"/>')), /unresolved/)
})

test('PPTX retains cumulative dy and scoped baseline-shift on editable runs, EPS discloses actual outlines only', async () => {
  const source = svg(
    '<text x="20" y="40" font-size="20">H<tspan font-size="10" dy="4">2</tspan><tspan dy="-4">O</tspan><tspan baseline-shift="super">+</tspan><tspan style="baseline-shift: sub !important">n</tspan></text>'
  )
  const { xml } = await slide(source)
  const baselines = Object.fromEntries(
    [...xml.matchAll(/<a:r><a:rPr([^>]*)>[\s\S]*?<a:t>([^<]+)<\/a:t>/g)].map(([, attrs, text]) => [
      text,
      Number(attrs.match(/baseline="(-?\d+)"/)?.[1] || 0)
    ])
  )
  assert.deepEqual(baselines, { H: 0, '2': -40000, O: 0, '+': 30000, n: -40000 })
  assert.match((await slide(source.replace('dy="4"', 'dy="2 3"'))).messages, /dy.*上下标/)
  for (const [input, expected] of [
    [source, true],
    [svg('<text display="none">hidden</text><rect width="30" height="30"/>'), false]
  ] as const) {
    const out = await exportInlineFigure({ svg: input }, { format: 'eps' })
    assert.equal(
      out.degradations.some((s) => s.includes('文本已转为矢量轮廓')),
      expected
    )
  }
})

test('two physical dimensions fit and center the drawing in raster, SVG and native slide geometry; stretch is explicit', async () => {
  const source = svg('<rect x="0" y="0" width="200" height="100" fill="#ff0000"/>')
  const size = { widthMm: 25.4, heightMm: 25.4 }
  for (const stretch of [undefined, true]) {
    const result = await exportInlineFigure({ svg: source }, { ...size, format: 'svg', stretch })
    assert.ok(
      bytes(result)
        .toString()
        .includes('preserveAspectRatio="' + (stretch ? 'none' : 'xMidYMid meet') + '"')
    )
    assert.equal(
      result.degradations.some((s) => s.includes('拉伸')),
      !!stretch
    )
    const png = bytes(
      await exportInlineFigure({ svg: source }, { ...size, format: 'png', stretch, background: 'white' })
    )
    const data = await sharp(png).ensureAlpha().raw().toBuffer()
    const pixel = (y: number) => [...data.subarray(4 * (300 * y + 150), 4 * (300 * y + 151))]
    assert.deepEqual(pixel(25), stretch ? [255, 0, 0, 255] : [255, 255, 255, 255])
    assert.deepEqual(pixel(150), [255, 0, 0, 255])
    assert.deepEqual(pixel(274), pixel(25))
  }
  const { xml } = await slide(source)
  assert.match(xml, /<a:off x="0" y="228600"\s*\/>/)
  assert.match(xml, /<a:ext cx="914400" cy="457200"\s*\/>/)
  await assert.rejects(
    exportInlineFigure({ svg: source }, { format: 'svg', stretch: 'true' as any }),
    /Unsupported/
  )
})

test('normalization does not hide active effects, invalid namespaces, instruction nodes or oversized UTF-8 input', async () => {
  for (const attr of [
    'mask="url(#test)"',
    'style="mask: url(https://example.invalid)"',
    'mask="none" onclick="1"',
    'style="mask:none;filter:url(#a)"',
    'mask="none" xmlns:bad="urn:other"',
    'mask="none" style="opacity: 2 !important"'
  ]) {
    await assert.rejects(inspect(svg('<rect ' + attr + ' width="12" height="4"/>')), /UNSAFE|COMPOSITING/)
  }
  await assert.rejects(inspect('<?bad data?>' + svg('<rect mask="none"/>')), /UNSAFE/)
  await assert.rejects(
    inspect(svg('<rect style="opacity:1 !important; opacity:.5" width="10" height="10"/>')),
    /COMPOSITING/
  )
  const large = svg('<!--' + '科'.repeat(1800000) + '-->')
  for (const source of [large, ' ']) {
    await assert.rejects(inspect(source), /5 MiB.*5242880/)
    await assert.rejects(renderProgrammaticSvg(source), /5 MiB.*5242880/)
  }
})
test('composition scopes XML references and editor IDs per panel', async () => {
  const source = svg(
    '<defs>' + tip + '</defs><path data-tuyan-id="a" d="M5 5H90" stroke="#111" marker-end="url(#tip)"/>'
  )
  const result = await composeVectorPanels(
    ['A', 'B'].map((label) => ({ label, typeId: 'workflow', svg: source }))
  )
  assert.deepEqual(
    [...result.svg.matchAll(/data-tuyan-id="([^"]+)"/g)].map((m) => m[1]),
    ['panel0_a', 'panel1_a']
  )
  assert.match(result.svg, /url\(#panel1_tip\)/)
  const repeated = source.replace(
    '</svg>',
    '<circle data-tuyan-id="a-2" r="2"/><circle data-tuyan-id="a" r="3"/></svg>'
  )
  const again = await composeVectorPanels(
    ['A', 'B'].map((label) => ({ label, typeId: 'workflow', svg: repeated }))
  )
  const ids = [...again.svg.matchAll(/data-tuyan-id="([^"]+)"/g)].map((m) => m[1])
  assert.equal(new Set(ids).size, 6)
  assert.ok(ids.includes('panel1_a-3'))
})

test('preflight fixes the fitted size of a wide layer placed inside a square frame', async () => {
  const layeredDocument = {
    schemaVersion: 1 as const,
    width: 72,
    height: 72,
    background: '#ffffff',
    layers: [
      {
        id: 'text',
        name: 'Label',
        kind: 'svg' as const,
        semanticRole: 'labels' as const,
        visible: true,
        locked: false,
        zIndex: 0,
        x: 0,
        y: 0,
        width: 72,
        height: 72,
        opacity: 1,
        svgContent: svg('<text x="5" y="50" font-size="10">Label</text>')
      }
    ]
  }
  const out = await preflightFigure(
    { layeredDocument, widthMm: 25.4, autoFix: { scaleMinFontPt: 7 } },
    { userId: 'owner' },
    store
  )
  assert.ok(Math.abs(out.typography.minFontPt! - 3.6) < 0.001)
  assert.ok(Math.abs(out.afterSummary!.typography.minFontPt! - 7) < 0.001)
  const exported = bytes(await exportInlineFigure({ layeredDocument }, { format: 'svg' })).toString()
  assert.doesNotMatch(exported, /<(?:svg|rect)\b[^>]*data-tuyan-layer=/)
  assert.match(exported, /data-tuyan-document-background="true"/)
  assert.match(exported, /<g\b[^>]*data-tuyan-layer="labels"/)
})
