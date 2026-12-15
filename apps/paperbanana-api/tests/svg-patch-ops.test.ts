import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { getPublicationPalette } from '../../../packages/figure-taxonomy/src/index.js'
import { renderProgrammaticSvg } from '../src/programmatic-svg.js'
import { applySvgPatchOperations as apply, CONNECTOR_KINDS, type SvgPatchOperation } from '../src/svg-patch-ops.js'
import { svgElements } from '../src/svg-semantic-layers.js'
import { MAX_SVG_BYTES } from '../src/svg-source-limit.cjs'

const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">'
const end = '</svg>'
const other = '<g data-tuyan-id="other" fill="navy"><text x="90" y="40">🖊 原样 &amp; Q</text></g>'
const box = '<rect data-tuyan-id="r" x="1" y="5" width="40" height="25" style="fill:red !important;stroke-linejoin:round"/>'
const edge = '<path data-tuyan-id="e" d="M20 35L180 35" stroke="#334455" fill="none"/>'
const label = '<text data-tuyan-id="t" x="35" y="50" transform="rotate(10 35 50)">Old</text>'
const svg = head + '<!-- preserved -->\r\n' + box + other + edge + label + end
const byId = (source: string, id: string) =>
  svgElements(source, false, true).find(el => el.attributes['data-tuyan-id'] === id)!
const fill = { op: 'setFill', targetId: 'r', value: '#0aB18e' } as const

test('edits only requested opening tags and escaped text, including inline CSS and pre-existing transforms', () => {
  const text = 'A < B & "C" <script>alert(1)</script> 🧪'
  const ops: SvgPatchOperation[] = [
    fill, { op: 'setStroke', targetId: 'r', value: 'navy' },
    { op: 'setStrokeWidth', targetId: 'r', value: 1.5 },
    { op: 'setOpacity', targetId: 'r', value: 0.625 },
    { op: 'setTypography', targetId: 't', fontFamily: 'Noto Sans, 宋体', fontSize: 16, fontWeight: 600,
      fontStyle: 'italic', textAnchor: 'middle' },
    { op: 'setText', targetId: 't', text },
    { op: 'moveElement', targetId: 'r', dx: -12.5, dy: 5 },
    { op: 'moveLabel', targetId: 't', dx: 3, dy: -4 }
  ]
  const result = apply(svg, ops)
  assert.deepEqual(result, apply(svg, ops))
  assert.equal(result.appliedOps, ops.length)
  assert.deepEqual(result.changedIds, ['r', 't'])
  assert.ok(result.summary.includes('8'))
  assert.ok(result.svg.includes(other + edge))
  assert.ok(result.svg.startsWith(head + '<!-- preserved -->\r\n'))
  assert.doesNotMatch(result.svg, /<script>/)
  const a = byId(result.svg, 'r').attributes
  assert.equal(a.fill, fill.value)
  assert.match(a.style, /fill:#0aB18e !important/)
  assert.match(a.style, /stroke-linejoin:round/)
  assert.doesNotMatch(a.style, /red/)
  assert.equal(a.stroke, 'navy')
  assert.equal(a['stroke-width'], '1.5')
  assert.equal(a.opacity, '0.625')
  assert.equal(a.transform, 'translate(-12.5 5)')
  const t = byId(result.svg, 't')
  assert.equal(t.directText, text)
  for (const [key, value] of Object.entries({
    'font-family': 'Noto Sans, 宋体', 'font-size': '16', 'font-weight': '600',
    'font-style': 'italic', 'text-anchor': 'middle', transform: 'translate(3 -4) rotate(10 35 50)'
  })) assert.equal(t.attributes[key], value)
})

test('leaf text accepts empty and self-closing elements without erasing nested labels', () => {
  const child = '<tspan data-tuyan-id="sub" dy="4">i</tspan>'
  const nested = head + '<text data-tuyan-id="main">x' + child + '</text><text data-tuyan-id="empty"/>' + end
  assert.throws(() => apply(nested, [{ op: 'setText', targetId: 'main', text: 'y' }]), /descendant/)
  const edited = apply(nested, [
    { op: 'setText', targetId: 'empty', text: 'A\rB' },
    { op: 'setTypography', targetId: 'main', fontWeight: 'bold' }
  ])
  assert.ok(edited.svg.includes(child))
  assert.equal(byId(edited.svg, 'empty').directText, 'A\rB')
  const cleared = apply(edited.svg, [{ op: 'setText', targetId: 'sub', text: '' }])
  assert.equal(byId(cleared.svg, 'sub').directText, undefined)
})

test('connector kinds render via local marker geometry, safely reusing only matching definitions', async () => {
  const original = head + '<defs><marker id="tuyan-arrow"><circle r="1"/></marker></defs>' +
    CONNECTOR_KINDS.map((_, i) => edge.replace('id="e"', 'id="e' + i + '"').replaceAll('35', String(15 + i * 28))).join('') + end
  const ops: SvgPatchOperation[] = CONNECTOR_KINDS.map((kind, i) =>
    ({ op: 'setConnectorKind', targetId: 'e' + i, kind, dashed: i % 2 === 1 }))
  const result = apply(original, ops)
  const markers = svgElements(result.svg).filter(el => el.name === 'marker')
  assert.equal(markers.length, 7) // Four end markers, two mirrored starts and the pre-existing collision.
  const ids = new Set(markers.map(el => el.attributes.id))
  assert.equal(ids.size, markers.length)
  for (const [i, kind] of CONNECTOR_KINDS.entries()) {
    const a = byId(result.svg, 'e' + i).attributes
    assert.equal(a['data-tuyan-arrow-kind'], kind)
    assert.ok(ids.has(a['marker-end'].slice(5, -1)))
    assert.notEqual(a['marker-end'], 'url(#tuyan-arrow)')
    assert.equal(a['marker-start'], i === 1 || i === 3 ? 'url(#tuyan-' + kind + '-start)' : 'none')
    assert.equal(a['stroke-dasharray'], i % 2 === 1 ? '6 4' : 'none')
  }
  assert.equal(apply(result.svg, ops).svg, result.svg)
  assert.deepEqual(apply(result.svg, ops).changedIds, [])
  const changed = apply(result.svg, [{ op: 'setConnectorKind', targetId: 'e1', kind: 'inhibition', dashed: false }])
  assert.equal(byId(changed.svg, 'e1').attributes['marker-start'], 'none')
  assert.equal(byId(changed.svg, 'e1').attributes['marker-end'], byId(changed.svg, 'e2').attributes['marker-end'])
  assert.equal(svgElements(changed.svg).filter(el => el.name === 'marker').length, 7)
  const raster = await renderProgrammaticSvg(result.svg)
  assert.equal(raster.width, 200)
  assert.notEqual(raster.pngHash, (await renderProgrammaticSvg(original)).pngHash)
})

test('both ends of a vertical link actually point outward in the packaged renderer', async () => {
  const line = head + '<line x1="100" y1="15" x2="100" y2="105" stroke="#000" stroke-width="3" data-tuyan-id="e"/>' + end
  const result = apply(line, [{ op: 'setConnectorKind', targetId: 'e', kind: 'bidirectional' }])
  const { png } = await renderProgrammaticSvg(result.svg)
  const rgba = await sharp(png).ensureAlpha().raw().toBuffer()
  const alpha = (x: number, y: number) => rgba[4 * (y * 200 + x) + 3]
  // The bases of both triangles lie inside the segment. A fixed-angle
  // marker or two forward triangles would miss one or both sample pairs.
  for (const x of [96,103]) {
    for (const y of [29,90]) assert.equal(alpha(x,y), 255)
    for (const y of [10,109]) assert.equal(alpha(x,y), 0)
  }
})

test('CSSOM marker URLs and style precedence survive sequential operations', () => {
  const source = head + '<defs><marker id="old.tip"/></defs>' +
    '<line data-tuyan-id="e" style="marker-end: url(&quot;#old.tip&quot;) !important;stroke:#aaa;stroke-dasharray:3,3"/>' + end
  const changed = apply(source, [
    { op: 'setConnectorKind', targetId: 'e', kind: 'reversible', dashed: true },
    { op: 'setStroke', targetId: 'e', value: '#224466' },
    { op: 'setConnectorKind', targetId: 'e', kind: 'arrow', dashed: false }
  ])
  const a = byId(changed.svg, 'e').attributes
  assert.doesNotMatch(a.style, /old\.tip|3,3|#aaa/)
  assert.match(a.style, /marker-end:url\(#tuyan-arrow\)/)
  assert.ok(changed.svg.includes('fill="#224466"'))
  assert.doesNotMatch(changed.svg, /reversible/)
})

test('recoloring a connector follows both generated heads without changing a shared or custom marker', () => {
  const source = head + edge + edge.replace('id="e"', 'id="f"') + end
  const original = apply(source, [
    { op: 'setConnectorKind', targetId: 'e', kind: 'bidirectional' },
    { op: 'setConnectorKind', targetId: 'f', kind: 'bidirectional' }
  ]).svg
  const paint = { op: 'applyPalette', property: 'stroke', targetIds: ['e'], palette: 'nature' } as const
  const patched = apply(original, [paint])
  assert.deepEqual(patched.changedIds, ['e'])
  assert.deepEqual(byId(patched.svg, 'f').attributes, byId(original, 'f').attributes)
  const selected = byId(patched.svg, 'e').attributes
  for (const prop of ['marker-start', 'marker-end']) {
    const id = selected[prop].slice(5, -1)
    const shape = svgElements(patched.svg).find(el => el.parent?.attributes.id === id)!
    assert.equal(shape.attributes.fill, getPublicationPalette('nature')!.colors[0])
  }
  assert.deepEqual(apply(patched.svg, [paint]).changedIds, [])
  const custom = original.replaceAll('M0 1L9 5L0 9Z', 'M9 5L1 0L1 10Z')
  assert.equal(byId(apply(custom, [paint]).svg, 'e').attributes['marker-end'], 'url(#tuyan-bidirectional)')
})

test('shared palettes follow target order, canonical IDs and the chosen paint channel', () => {
  const result = apply(svg, [
    { op: 'applyPalette', targetIds: ['t','r'], palette: 'okabe-ito' },
    { op: 'applyPalette', targetIds: ['e','r'], palette: 'nature', property: 'stroke' }
  ])
  const colors = getPublicationPalette('okabe_ito')!.colors
  assert.equal(byId(result.svg, 't').attributes.fill, colors[0])
  assert.equal(byId(result.svg, 'r').attributes.fill, colors[1])
  assert.equal(byId(result.svg, 'r').attributes.stroke, getPublicationPalette('nature')!.colors[1])
  assert.equal(byId(result.svg, 'e').attributes.fill, 'none')
  assert.deepEqual(result.changedIds, ['t','r','e'])
})

const bboxes = { r: { x: 0, y: 0, width: 20, height: 10 }, t: { x: 50, y: 20, width: 30, height: 20 } }
for (const [align, expected] of [
  ['left', [null, 'translate(-50 0)']], ['right', ['translate(60 0)', null]],
  ['centerX', ['translate(30 0)', 'translate(-25 0)']], ['top', [null, 'translate(0 -20)']],
  ['bottom', ['translate(0 30)', null]], ['centerY', ['translate(0 15)', 'translate(0 -10)']]
] as const) {
  test('aligns to the selection union at ' + align, () => {
    const result = apply(svg, [{ op: 'alignElements', targetIds: ['r','t'], align, bboxes }])
    const attrs = ['r','t'].map(id => byId(result.svg, id).attributes.transform)
    assert.equal(attrs[0], expected[0] ?? undefined)
    assert.equal(attrs[1], (expected[1] ? expected[1] + ' ' : '') + 'rotate(10 35 50)')
  })
}

test('alignment includes earlier deltas and refuses incomparable or nested targets', () => {
  const align = { op: 'alignElements', targetIds: ['r','t'], align: 'left', bboxes } as const
  const result = apply(svg, [{ op: 'moveElement', targetId: 'r', dx: 7, dy: 1 }, align, align])
  assert.equal(byId(result.svg, 't').attributes.transform, 'translate(-43 0) rotate(10 35 50)')
  assert.throws(() => apply(head + box + '<g transform="scale(2)">' + label + '</g>' + end, [align]), /coordinate/)
  assert.throws(() => apply(head + '<g data-tuyan-id="r">' + label + '</g>' + end, [align]), /nested/)
})

test('validates the entire selection and protects locked ancestors, descendants, definitions and siblings', () => {
  const locked = '<g data-tuyan-locked="true">'
  for (const source of [
    head + locked + box + '</g>' + end, head + box.replace('<rect', '<rect data-tuyan-locked="true"') + end,
    head + '<g data-tuyan-id="r">' + locked + label + '</g></g>' + end,
    head + '<defs>' + box + '</defs>' + end, head + '<g data-tuyan-hidden="true">' + box + '</g>' + end
  ]) assert.throws(() => apply(source, [fill]), /protected/)
  assert.ok(apply(head + locked + label + '</g>' + box + end, [fill]).svg.includes(label))
  assert.throws(() => apply(svg, [fill, { op: 'setText', targetId: 'missing', text: 'z' }]), /target/)
  assert.throws(() => apply(svg, [fill, { op: 'applyPalette', targetIds: ['r','missing'], palette: 'nature' }]))
  assert.ok(svg.includes(box))
})

test('rejects malformed operations, arbitrary fragments, external URLs, duplicate IDs and active SVG', () => {
  const bad = (item: unknown) => apply(svg, [item as SvgPatchOperation])
  for (const item of [
    null, {}, { ...fill, xml: '<script/>' }, { ...fill, op: 'replace' }, { ...fill, value: 'url(#local)' },
    { ...fill, value: 'url(https://example.org/p)' }, { ...fill, value: 'red" onclick="x' },
    { ...fill, value: '__proto__' }, { ...fill, value: 'black;fill:red' },
    { op: 'setText', targetId: 't', text: '\0' }, { op: 'setText', targetId: 'r', text: 'x' },
    { op: 'setTypography', targetId: 't' }, { op: 'setTypography', targetId: 't', fontFamily: 'url(x)' },
    { op: 'setTypography', targetId: 't', fontStyle: 'script' }, { op: 'setTypography', targetId: 't', fontSize: NaN },
    { op: 'setTypography', targetId: 't', textAnchor: 'end;fill:red' },
    { op: 'setStrokeWidth', targetId: 'r', value: -1 }, { op: 'setOpacity', targetId: 't', value: 1.1 },
    { op: 'moveLabel', targetId: 'r', dx: 1, dy: 2 }, { op: 'moveElement', targetId: 'r', dx: Infinity, dy: 0 },
    { op: 'moveElement', targetId: 'r', dx: '1) scale(0)', dy: 0 },
    { op: 'setConnectorKind', targetId: 'r', kind: 'arrow' }, { op: 'setConnectorKind', targetId: 'e', kind: 'bad' },
    { op: 'setConnectorKind', targetId: 'e', kind: 'arrow', dashed: 1 },
    { op: 'applyPalette', targetIds: ['r','r'], palette: 'nature' }, { op: 'applyPalette', targetIds: ['r'], palette: 'bad' },
    { op: 'alignElements', targetIds: ['r','t'], align: 'left', bboxes: { r: bboxes.r } },
    { op: 'alignElements', targetIds: ['r','t'], align: 'left', bboxes: { ...bboxes, t: { ...bboxes.t, width: -1 } } }
  ]) assert.throws(() => bad(item))
  for (const unsafe of [
    box, '<path id="x"/><rect id="x"/>', '<foreignObject/>', '<script/>', '<g onload="a"/>',
    '<use href="https://example.org/s"/>', '<use href="#missing"/>', '<path fill="url(//example.org/x)"/>',
    '<g style="fill:u\\72l(x)"/>', '<g style="stroke:&#117;rl(https://example.org/x)"/>',
    '<style>@import "remote.css";</style>', '<style>.x {fill: url(//x)}</style>',
    '<path marker-end="url(#unknown)"/>', '<g xml:base="https://example.org/"/>'
  ]) assert.throws(() => apply(head + box + unsafe + end, [fill]))
  assert.throws(() => apply('<!DOCTYPE svg>' + svg, [fill]))
  assert.throws(() => apply(svg, []))
  assert.throws(() => apply(svg, Array(65).fill(fill)))
  assert.equal(apply(svg, Array(64).fill(fill)).appliedOps, 64)
})

test('checks the UTF-8 limit both before and after a batch', () => {
  const source = head + '<!--' + '-->' + label + end
  const padded = source.replace('<!--', '<!--' + 'x'.repeat(MAX_SVG_BYTES - Buffer.byteLength(source)))
  assert.equal(Buffer.byteLength(padded), MAX_SVG_BYTES)
  assert.throws(() => apply(padded + ' ', [fill]), /5 MiB/)
  assert.throws(() => apply(padded, [{ op: 'setText', targetId: 't', text: '中文' }]), /5 MiB/)
  assert.doesNotThrow(() => apply(padded, [{ op: 'setText', targetId: 't', text: 'Q' }]))
})
