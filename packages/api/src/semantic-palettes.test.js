import test from 'node:test'
import assert from 'node:assert/strict'
import { JOURNALS } from './journal-rules.js'
import {
  SEMANTIC_PALETTES, SEMANTIC_PALETTE_ROLES, JOURNAL_VISUAL_PRESETS, semanticPalette,
  normalizeProjectVisualProfile, recommendedVisualProfileForJournal, formatVisualProfilePrompt
} from './semantic-palettes.mjs'

function luminance(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(channel => {
    const x = parseInt(channel, 16) / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126*r + 0.7152*g + 0.0722*b
}

test('28 immutable tables have licensed sources, role-specific shape, contrast and anchors', () => {
  assert.deepEqual(SEMANTIC_PALETTE_ROLES.map(role => SEMANTIC_PALETTES.filter(p => p.role === role).length), [7,5,7,6,3])
  assert.equal(new Set(SEMANTIC_PALETTES.map(p => p.id)).size, 28)
  assert.ok(Object.isFrozen(SEMANTIC_PALETTES))
  for (const p of SEMANTIC_PALETTES) {
    for (const role of SEMANTIC_PALETTE_ROLES) {
      const profile = recommendedVisualProfileForJournal('nature')
      const check = () => normalizeProjectVisualProfile({ ...profile, palettes: { ...profile.palettes, [role]: p.id } })
      if (role === p.role) assert.equal(check().palettes[role], p.id)
      else assert.throws(check)
    }
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.colors))
    assert.ok(p.label && p.labelZh && p.licenseId && p.attribution && p.sourceUrl.startsWith('https://'))
    for (const color of p.colors) {
      assert.match(color, /^#[A-F0-9]{6}$/)
      if (p.role === 'softFill') assert.ok((luminance(color)+0.05)/(luminance('#1C2733')+0.05) >= 4.5, color)
    }
    if (p.role === 'diverging') {
      assert.equal(p.zeroAnchor, true)
      assert.equal(p.colors.length, 9)
      assert.equal(p.colors[4], p.midpointHex)
    }
    if (p.role === 'periodic') {
      assert.equal(p.cyclic, true)
      assert.equal(p.colors.length, 9)
      assert.equal(p.colors.at(-1), p.colors[0])
    }
    if (p.role === 'sequential') assert.ok(p.cvdSafe)
  }
})

test('all v14 presets match journal widths and return independent complete profiles', () => {
  assert.equal(Object.keys(JOURNAL_VISUAL_PRESETS).length, 60)
  for (const {id,defaults} of JOURNALS) {
    const preset = JOURNAL_VISUAL_PRESETS[id], profile = recommendedVisualProfileForJournal(id)
    assert.ok(preset && Object.isFrozen(preset.palettes))
    assert.equal(profile.widthMm, defaults.widthMm)
    assert.deepEqual(normalizeProjectVisualProfile(profile),profile)
    assert.deepEqual(Object.keys(profile.palettes), SEMANTIC_PALETTE_ROLES)
    for (const role of SEMANTIC_PALETTE_ROLES) assert.equal(semanticPalette(profile.palettes[role]).role,role)
    profile.palettes.categorical = 'invalid'
    assert.notEqual(preset.palettes.categorical, 'invalid')
  }
  assert.equal(recommendedVisualProfileForJournal('constructor').palettes.categorical, 'tuyan_academic')
})
test('closed, bounded profiles normalize in stable order and resolve data-only bindings', () => {
  const input = {version:1, palettes:{categorical:'okabe_ito'}}
  assert.deepEqual(normalizeProjectVisualProfile(input), input)
  const row = {id:'a',label:' α ',role:'baseline',color:'#aaBBcc',lineStyle:'dotted',marker:'circle'}
  const profile = {...recommendedVisualProfileForJournal('nature'),entityBindings:[row]}
  const prompt = formatVisualProfilePrompt(profile, 'Helvetica')
  assert.equal(prompt.fontFamily,'Helvetica')
  assert.equal(formatVisualProfilePrompt(profile, 'Noto Sans CJK SC').fontFamily, 'Noto Sans CJK SC')
  assert.throws(() => formatVisualProfilePrompt(profile, 'url(x)'))
  assert.equal(prompt.palettes.diverging.midpointHex,'#ECECEB')
  assert.equal(prompt.palettes.periodic.wrap,'0 = 2π')
  assert.deepEqual(prompt.entityBindings, [{...row,label:'α',color:'#AABBCC'}])
  for (const change of [
    {version:'1'}, {extra:1}, {lockMode:'yes'}, {stylePreset:'architecture'}, {panelLabelStyle:'x'},
    {fontFamily:'url(x)'}, {widthMm:1001}, {minFontPt:3.99}, {minFontPt:25}, {minFontPt:NaN},
    {minStrokePt:0.09}, {minStrokePt:4.01}, {minStrokePt:'1'},
    {palettes:{}}, {palettes:{categorical:'crameri_vik'}}, {palettes:{...input.palettes,foo:'xyz'}},
    {palettes:{...input.palettes,periodic:'constructor'}}, {entityBindings:[row,{...row,id:'b',label:'Α'}]},
    {entityBindings:Array.from({length:25},(_,i)=>({...row,id:'row'+i,label:'entity'+i}))},
    ...[{id:'a'.repeat(41)},{color:'red'},{label:'a\nb'},{label:' '},{label:'x'.repeat(61)},
      {color:'#00112233'},{marker:'+'},{lineStyle:'--'},{role:'raw'},{expr:'x'}]
      .map(patch=>({entityBindings:[{...row,...patch}]}))
  ]) assert.throws(()=>normalizeProjectVisualProfile({...profile,...change}))
})
