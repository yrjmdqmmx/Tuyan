import test from 'node:test'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {
  JOURNAL_ARCHIVES, JOURNAL_VERSION as currentVersion, JOURNALS as current, admitJournal, defaultJournalSelection,
  journalSnapshot, journalPrompt, compactJournalPrompt, activeJournalRules, journalPolicyIssues, resolveJournalSpecs, journalWidthStatus,
  type JournalSelection
} from '../../../packages/api/src/journal-rules.js'
import { JOURNALS, JOURNAL_SOURCES, JOURNAL_VERSION } from '../../../packages/api/src/journal-catalog-v12.js'
import { JOURNAL_NAMES, journalSelectionSummary } from '../../../packages/api/src/journal-constants.js'

const profile = (id: string, extra: Partial<JournalSelection> = {}) =>
  journalSnapshot({...defaultJournalSelection(id), version:JOURNAL_VERSION, ...extra})!

test('v12 retains all source records, original verification dates and immutable historical definitions', () => {
  assert.equal(JOURNAL_VERSION, '2026-12-14.v12')
  assert.deepEqual(Object.values(JOURNAL_ARCHIVES).slice(0,12).map(a => a.policySchemaVersion), [1,2,3,3,3,3,3,3,3,3,3,3])
  const previous = JOURNAL_ARCHIVES['2026-10-19.v11']
  assert.deepEqual(JOURNAL_SOURCES, previous.sources)
  assert.deepEqual(JOURNALS.map(j => j.id), previous.journals.map(j => j.id))
  assert.ok(Object.isFrozen(previous.journals[0].rules[0].applicability))
  for (const [index,journal] of JOURNALS.entries()) {
    const old = previous.journals[index]
    assert.equal(journal.verifiedOn, old.verifiedOn)
    assert.ok(journal.subjects?.length)
    assert.equal(journal.kind, 'journal')
    assert.deepEqual(journal.sourceIds, old.sourceIds)
    assert.equal(new Set(journal.rules.map(r => r.id)).size, journal.rules.length)
    for (const rule of journal.rules) {
      assert.equal(rule.version, JOURNAL_VERSION)
      assert.ok(rule.sourceIds.every(s => journal.sourceIds.includes(s)))
      assert.doesNotMatch(rule.text, /尚无 PDF 导出|PDF\/JPG 导出尚未实现|当前工作台未提供 JPG|当前工作台不生成或认证可编辑 PDF|本导出只提供图件/)
    }
  }
  assert.ok(previous.journals.find(j => j.id === 'cell-reports')!.rules.some(r => r.text.includes('尚无 PDF')))
  assert.match(journalSelectionSummary(profile('nature').selection), /初次投稿.*89 mm/)
})

test('lightweight selection, specs and palette entrypoints never import the catalogue', () => {
  assert.deepEqual(JOURNAL_NAMES,Object.fromEntries(current.map(j => [j.id,j.name])))
  const out = execFileSync(process.execPath,['--input-type=module','-e',`
    import {registerHooks} from 'node:module'
    registerHooks({load(url,context,next) {
      if (/journal-(catalog|rules)/.test(url)) throw Error('Unexpected journal catalogue dependency')
      return next(url,context)
    }})
    const {JOURNAL_VERSION, JOURNAL_NAMES} = await import('@paperbanana/api/journal-constants')
    const {resolveJournalSpecs} = await import('@paperbanana/api/journal-specs')
    const {PUBLICATION_PALETTE_IDS} = await import('@paperbanana/api/publication-palettes')
    console.log([JOURNAL_VERSION,JOURNAL_NAMES.nature,resolveJournalSpecs(null).rules.length,PUBLICATION_PALETTE_IDS.length].join(','))
  `], {cwd:new URL('../../../packages/api/',import.meta.url),encoding:'utf8'})
  assert.equal(out.trim(),currentVersion+',Nature,0,10')
})

test('production references fill missing visual dimensions without changing admission, formats or frozen prompts', () => {
  for (const stage of ['initial','revision'] as const) {
    const journalProfile = profile('nature', {stage})
    const result = resolveJournalSpecs(journalProfile, 'svg')
    assert.equal(result.sourceStage, 'production')
    assert.ok(result.productionTarget.every(r => r.advisoryInCurrentStage && r.field !== 'format' && r.field !== 'ai'))
    assert.deepEqual(result.effective.widthPresets.map(p => p.widthMm), [89,183])
    assert.deepEqual(result.effective.acceptedFormats, [])
    assert.ok(resolveJournalSpecs(journalProfile, 'svg', {checkMode:'production-target'}).effective.acceptedFormats.includes('svg'))
    assert.ok(!activeJournalRules(journalProfile).some(r => r.field === 'font'))
    assert.equal(journalProfile.selection.stage, stage)
    for (const prompt of [journalPrompt({journalProfile}), compactJournalPrompt({generationContext:{journalProfile}})]) {
      assert.equal(prompt?.targetSpecs?.font?.minPt, 5)
      assert.equal(prompt?.targetSpecs?.panels?.case, 'lower')
      assert.equal(prompt?.targetSpecs?.advisoryInCurrentStage, true)
      assert.match(prompt?.targetSpecs?.instruction ?? '', /终稿排版参考/)
    }
  }
  for (const id of ['nature','plos-one','cell-reports','scientific-reports']) {
    assert.ok(compactJournalPrompt({journalProfile:profile(id)})?.targetSpecs)
    for (const old of [profile(id, {version:'2026-10-19.v11'}),profile(id, {stage:'production'})])
      assert.ok(!Object.hasOwn(compactJournalPrompt({journalProfile:old})!, 'targetSpecs'))
  }
  const extended = resolveJournalSpecs(profile('nature',{purpose:'supplementary'}), 'png')
  assert.deepEqual(extended.effective.dpi, {max:300})
  assert.equal(extended.effective.font, undefined)
  assert.equal(resolveJournalSpecs(profile('nature',{purpose:'supplementary'}), 'svg').effective.dpi, undefined)
  assert.deepEqual(resolveJournalSpecs(profile('plos-one',{purpose:'supplementary'}), 'png').productionTarget, [])
  assert.deepEqual(resolveJournalSpecs(profile('scientific-reports',{stage:'revision'}), 'png').productionTarget, [])
  assert.equal(resolveJournalSpecs(profile('scientific-reports'), 'svg').effective.font?.minPt, undefined)
  assert.equal(resolveJournalSpecs(profile('hssc'), 'png').effective.whiteBackground, true)
  assert.equal(resolveJournalSpecs(profile('hssc'), 'png').sourceStages.dpi, 'initial')
})

test('raster class, format exceptions, combined font rules and chemical bonds keep distinct scopes', () => {
  const get = (id:string, extra:Partial<JournalSelection> = {}) => resolveJournalSpecs(profile(id, extra),'png').effective
  assert.equal(get('cell-reports', {rasterKind:'lineart'}).dpi?.min, 1000)
  assert.deepEqual(get('acs-omega').font, {minPt:4.5,families:['Helvetica','Arial']})
  const acs = get('acs-omega')
  assert.deepEqual(acs.widthPresets.map(p=>p.widthMm), [83,178])
  assert.equal(journalWidthStatus(acs.widthRule!,177.8),'checked')
  assert.equal(journalWidthStatus(acs.widthRule!,178),'unmet')
  assert.equal(get('frontiers-ai').stroke?.minPt, 2)
  assert.equal(get('frontiers-ai',{contentSource:'figure-type',figureTypeId:'chemical_reaction'}).stroke?.minPt, 0.6)
  assert.deepEqual(get('frontiers-ai',{stage:'production'}).acceptedFormats, ['tiff','jpeg','eps'])
  assert.deepEqual(get('frontiers-ai').acceptedFormats, ['tiff','jpeg'])
  for (const archive of Object.values(JOURNAL_ARCHIVES)) {
    const f = profile('frontiers-ai',{version:archive.journals[0].version,stage:'production'})
    assert.deepEqual(activeJournalRules(f).filter(r => r.field==='format').map(r=>r.id), ['frontiers-format-final'])
  }
  const custom = profile('nature')
  custom.rules = [{...custom.rules[0], excludeStages:['initial']}]
  assert.deepEqual(activeJournalRules(custom), [])
})

test('both generation paths share operation-specific gates, including future modern policy versions', () => {
  const main = profile('nature')
  for (const path of ['model-v1','smart-v2'] as const) {
    assert.deepEqual(admitJournal(main.selection, 'svg', path), main)
    assert.throws(() => admitJournal({...main.selection, purpose:'cover'},'png',path), /封面/)
    assert.throws(() => admitJournal({...main.selection, contentType:'primary'},'svg',path), /原始科研图像/)
  }
  const future = {...main, version:'2099-01-01.v99'}
  assert.deepEqual(journalPolicyIssues(future,'generate'), journalPolicyIssues(main,'generate'))
  assert.throws(() => journalSnapshot({...main.selection,version:future.version}), /版本不可用/)
})
