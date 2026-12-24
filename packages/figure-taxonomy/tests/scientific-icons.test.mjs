import assert from 'node:assert/strict'
import test from 'node:test'
import { SCIENTIFIC_ICONS, SCIENTIFIC_ICON_IDS, SCIENTIFIC_ICON_PATHS } from '../src/index.js'

const original = ['cell','membrane','dna','mitochondria','antibody','protein','benzene','flask','beaker',
  'neural-network','transformer','database','tensor','chip','server','microscope']

test('offline vector catalog, lightweight workflow IDs and geometry map agree', () => {
  assert.ok(SCIENTIFIC_ICONS.length >= 120)
  assert.deepEqual(SCIENTIFIC_ICON_IDS.slice(0,16),original)
  assert.deepEqual(SCIENTIFIC_ICON_IDS,SCIENTIFIC_ICONS.map(item=>item.id))
  assert.deepEqual(Object.keys(SCIENTIFIC_ICON_PATHS),SCIENTIFIC_ICON_IDS)
  assert.equal(new Set(SCIENTIFIC_ICONS.map(item=>item.svgBody)).size,SCIENTIFIC_ICONS.length)
  assert.equal(new Set(SCIENTIFIC_ICONS.map(item=>item.category)).size,6)
  for (const item of SCIENTIFIC_ICONS) {
    const {id,viewBox,svgBody,nameZh,nameEn,source,license,attribution,tagsZh,tagsEn} = item
    assert.match(nameZh,/\p{Script=Han}/u)
    assert.match(nameEn,/[a-z]/i)
    assert.ok(tagsZh.length && tagsEn.length && attribution)
    assert.equal(viewBox,'0 0 24 24')
    assert.equal(SCIENTIFIC_ICON_PATHS[id],svgBody)
    assert.match(svgBody,/^<(?:path|circle|rect|ellipse|line|polygon|polyline) /i)
    assert.doesNotMatch(svgBody,/\son\w+\s*=|href|src=|@import|url\s*\(|style=|script|image|foreignObject|http:|https:/i)
    if (source==='Tuyan') {
      assert.ok(original.includes(id))
      assert.equal(license,'Apache-2.0')
    } else if (source.startsWith('healthicons@3.1.0/public/icons/svg/outline/')) {
      assert.equal(license,'CC0-1.0')
      assert.match(attribution,/Resolve to Save Lives/)
    } else {
      assert.equal(source,'@tabler/icons@3.61.0/icons/outline/'+id+'.svg')
      assert.equal(license,'MIT')
      assert.match(attribution,/Paweł Kuna/)
    }
  }
})
