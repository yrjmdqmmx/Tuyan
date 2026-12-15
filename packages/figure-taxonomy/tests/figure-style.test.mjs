import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FIGURE_STYLE_PRESETS,
  FIGURE_NODE_ROLES,
  FIGURE_ARROW_KINDS,
  PUBLICATION_PALETTES,
  createFigureStyleToken,
  resolveFigureStyle,
  figureStyleForRequest,
  normalizeFigureStyle,
  SCIENTIFIC_ICON_PATHS,
  SCIENTIFIC_ICON_IDS
} from '../src/index.js'

test('all theme, palette and physical-width combinations resolve to deterministic immutable tokens', () => {
  assert.deepEqual(FIGURE_STYLE_PRESETS, ['journal', 'mechanism', 'architecture', 'grayscale'])
  assert.deepEqual(FIGURE_NODE_ROLES, [
    'input',
    'module',
    'frozen',
    'trainable',
    'output',
    'decision',
    'container',
    'database',
    'stack'
  ])
  assert.deepEqual(FIGURE_ARROW_KINDS, ['arrow', 'bidirectional', 'inhibition', 'reversible'])
  const combinations = new Set()
  for (const stylePreset of FIGURE_STYLE_PRESETS)
    for (const { id: palette } of PUBLICATION_PALETTES)
      for (const widthMm of [85, 120, 175]) {
        const token = createFigureStyleToken({ stylePreset, palette, widthMm })
        assert.deepEqual(token, resolveFigureStyle({ widthMm, palette, stylePreset }))
        assert.equal(token.widthMm, widthMm)
        assert.equal(token.typography.title.weight, 700)
        assert.ok(token.typography.body.pt >= token.minFontPt)
        assert.equal(token.typography.latinItalic, true)
        assert.ok(token.strokes.strong > token.strokes.thin)
        assert.ok(token.roles.frozen.dash)
        assert.equal(token.roles.container.weight, 700)
        assert.equal(token.headerBar, stylePreset === 'architecture')
        for (const role of FIGURE_NODE_ROLES) assert.ok(Object.isFrozen(token.roles[role]))
        if (stylePreset === 'grayscale' || palette === 'grayscale') {
          for (const color of JSON.stringify(token).match(/#[\da-f]{6}/gi)) {
            assert.equal(color.slice(1, 3), color.slice(3, 5))
            assert.equal(color.slice(1, 3), color.slice(5, 7))
          }
        }
        combinations.add(JSON.stringify(token))
      }
  assert.equal(combinations.size, 4 * PUBLICATION_PALETTES.length * 3)
})
test('only scalar preset choices cross the trust boundary and existing publication IDs are reused', () => {
  assert.deepEqual(
    figureStyleForRequest({
      figureData: { options: { palette: 'okabe-ito' } },
      journalSelection: { widthMm: 85 },
      figureStyle: { stylePreset: 'architecture', minStrokePt: 0.35 }
    }),
    { stylePreset: 'architecture', palette: 'okabe_ito', widthMm: 85, minStrokePt: 0.35 }
  )
  assert.equal(resolveFigureStyle().minFontPt, 6)
  assert.equal(resolveFigureStyle().minStrokePt, 0.25)
  for (const invalid of [
    { stylePreset: 'constructor' },
    { palette: 'url(#sample)' },
    { widthMm: 0 },
    { widthMm: '85' },
    { minFontPt: NaN },
    { minStrokePt: Infinity },
    { style: { fill: '#fff' } },
    null,
    []
  ])
    assert.throws(() => normalizeFigureStyle(invalid), /FIGURE_STYLE_INVALID/)
  assert.ok(SCIENTIFIC_ICON_IDS.includes('dna'))
  assert.ok(SCIENTIFIC_ICON_IDS.length >= 10)
  for (const id of SCIENTIFIC_ICON_IDS) {
    assert.match(id, /^[\w-]+$/)
    assert.doesNotMatch(
      JSON.stringify(SCIENTIFIC_ICON_PATHS[id]),
      /url\(|href|script|https?:|<(?!path |circle |ellipse |rect |polyline |polygon |line )/i
    )
  }
})
