import assert from 'node:assert/strict'
import test from 'node:test'
import { semanticPalette } from '../../api/src/semantic-palettes.mjs'
import { JOURNALS, JOURNAL_SOURCES } from '../../api/src/journal-catalog-v14.js'
import { normalizeFigureStyle } from '../src/figure-style.js'
import { JOURNAL_STYLE_CARDS as cards, JOURNAL_STYLE_DISCIPLINES, getJournalStyleCard, filterJournalStyleCards } from '../src/journal-style-cards.js'
import { renderJournalStyleSpecimenSvg as render } from '../src/journal-style-svg.js'
import { validate } from '../../../apps/paperbanana-api/assets/svg-review/programmatic-worker.cjs'

const papers = {
  nature: ['10.1038/s41586-021-03819-2', '10.1038/s41467-020-19160-7'],
  science: ['10.1126/science.1225829'],
  cell: ['10.1016/j.cell.2011.02.013'],
  prl: ['10.1103/PhysRevLett.116.061102'],
  'ieee-transactions': ['10.1109/TPAMI.2016.2577031', '10.1109/CVPR.2016.90'],
  jacs: ['10.1021/ja809598r'],
  pnas: ['10.1073/pnas.0507655102'],
  lancet: ['10.1016/S0140-6736(20)30183-5'],
  nejm: ['10.1056/NEJMoa2034577'],
  'nature-methods': ['10.1038/nmeth.1618'],
  'advanced-materials': ['10.1002/adma.201102306', '10.1002/adma.201401991'],
  neurips: ['10.48550/arXiv.1706.03762'],
}

test('twelve immutable cards bind official v14 sources, exact DOI records and valid workspace presets', () => {
  assert.equal(cards.length, 12)
  assert.ok(Object.isFrozen(cards))
  assert.deepEqual(cards.map(card => card.journalId), Object.keys(papers))
  for (const card of cards) {
    const { journalId, applyPreset, referenceDois } = card
    assert.ok(Object.isFrozen(card) && Object.isFrozen(referenceDois[0]))
    assert.equal(getJournalStyleCard('style-' + journalId), card)
    const journal = JOURNALS.find(j => j.id === journalId)
    assert.ok(journal && card.officialGuidelineSourceIds.length)
    for (const id of card.officialGuidelineSourceIds) {
      assert.ok(journal.sourceIds.includes(id))
      const source = JOURNAL_SOURCES[id]
      assert.equal(source.id, id)
      assert.match(source.verification, /^official-/)
      assert.equal(new URL(source.url).protocol, 'https:')
    }
    assert.equal(new Set(referenceDois.map(p => p.doi)).size, referenceDois.length)
    assert.deepEqual(referenceDois.map(p => p.doi), papers[journalId])
    for (const { doi, url, citation, designTakeawayZh } of referenceDois) {
      assert.match(doi, /^10\.\d{4,9}\/[^\s]+$/)
      assert.equal(url, 'https://doi.org/' + doi)
      assert.ok(citation && designTakeawayZh)
    }
    assert.equal(applyPreset.journalId, journalId)
    assert.equal(applyPreset.widthMm, card.visualAnatomy.columnWidthsMm.single)
    const style = { stylePreset: applyPreset.stylePreset, palette: applyPreset.legacyPaletteId, widthMm: applyPreset.widthMm }
    assert.deepEqual(normalizeFigureStyle(style), style)
  }
})

test('every role cites an allowed source, with exact zero and cyclic endpoints', () => {
  const allowed = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'CC0-1.0', 'LicenseRef-Matplotlib'])
  for (const { palette } of cards) {
    assert.doesNotMatch(JSON.stringify(palette), /ggsci|prl-style|GPL|unlicensed/i)
    assert.ok(Object.isFrozen(palette.categoricalColors))
    assert.deepEqual(new Set(Object.values(palette.roleSources)), new Set(palette.licenses))
    for (const role of ['categorical', 'softFill', 'sequential', 'diverging', 'periodic']) {
      const source = palette.roleSources[role]
      assert.ok(allowed.has(source.licenseId) && source.family && source.citation)
      assert.equal(new URL(source.sourceUrl).protocol, 'https:')
      const colors = palette[role + 'Colors']
      const entry = semanticPalette(palette[role + 'Id'])
      assert.equal(entry.role, role)
      assert.equal(colors, entry.colors)
      assert.equal(source.licenseId, entry.licenseId)
      assert.equal(source.sourceUrl, entry.sourceUrl)
      assert.equal(source.citation, entry.attribution)
      assert.ok(colors.length >= 3 && colors.every(hex => /^#[A-F0-9]{6}$/.test(hex)))
    }
    assert.equal(palette.softFillColors.length, palette.categoricalColors.length)
    assert.equal(palette.divergingMidpointHex, palette.divergingColors[(palette.divergingColors.length - 1) / 2])
    assert.equal(palette.periodicColors[0], palette.periodicColors.at(-1))
  }
})

test('filters combine discipline, Chinese text, case-insensitive venue and DOI search', () => {
  assert.equal(JOURNAL_STYLE_DISCIPLINES.length, 6)
  assert.deepEqual(filterJournalStyleCards(), cards)
  assert.deepEqual(filterJournalStyleCards({ discipline: 'physics', query: ' prL   振荡 ' }), [getJournalStyleCard('prl')])
  assert.deepEqual(filterJournalStyleCards({ query: 'NEJMoa2034577' }), [getJournalStyleCard('nejm')])
  assert.deepEqual(filterJournalStyleCards({ discipline: 'physics', query: 'Lancet' }), [])
})

test('specimens pass the actual static SVG validator and remain distinct without text or color', () => {
  const geometry = new Set()
  const limits = { maxBytes: 100000, maxEdge: 4096, maxPixels: 8000000, maxElements: 12000,
    maxDepth: 64, maxAttributes: 80, maxExpandedElements: 50000, maxTextCharacters: 100000 }
  for (const card of cards) {
    const svg = render(card)
    assert.equal(svg, render(structuredClone(card)))
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 420 240">/)
    assert.match(svg, /font-size="8"[^>]*>Synthetic specimen<\/text>/)
    assert.doesNotMatch(svg.replace('http://www.w3.org/2000/svg', ''), /https?:|(?:script|foreignObject|filter|mask|image|use)\b|\sopacity=|\son\w+=|href=|url\(|NaN|Infinity/i)
    validate(svg, limits)
    geometry.add(svg.replace(/<text[^>]*>.*?<\/text>|<title>.*?<\/title>|#[a-f0-9]{6}/gi, ''))
  }
  assert.equal(geometry.size, 12)
  assert.equal(new Set(cards.map(c => c.specimen.archetype)).size, 12)
  const prl = getJournalStyleCard('prl')
  assert.equal(render({ ...prl, palette: { categoricalColors: ['"><script/>'] } }), render(prl))
  assert.throws(() => render({ id: 'unknown' }), RangeError)
  assert.match(render(prl), />\(a\)<.*>\(b\)</)
  assert.match(render(getJournalStyleCard('nature-methods')), />−1<.*>0<.*>1</)
  assert.match(render(getJournalStyleCard('nejm')), />At risk</)
})
