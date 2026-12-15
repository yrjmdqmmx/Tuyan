import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import sharp from 'sharp'
import {
  JOURNAL_ARCHIVES, JOURNAL_LEVELS, JOURNAL_VERSION as currentVersion, JOURNAL_VERSION_V13,
  activeJournalRules, admitJournal, compactJournalPrompt, defaultJournalSelection, journalPolicyIssues, journalPreflight,
  journalPrompt, journalSnapshot, resolveJournalSpecs, type JournalSelection,
} from '../../../packages/api/src/journal-rules.js'
import {JOURNALS, JOURNAL_SOURCES, JOURNAL_VERSION, VERIFIED_ON, policySchemaVersion} from '../../../packages/api/src/journal-catalog-v14.js'
import {inspectJournalFile} from '../src/journal-export.js'
import {assertWanJournalBudget} from './helpers/journal-wan-budget.js'

const profile = (journalId:string, extra:Partial<JournalSelection>={}) =>
  journalSnapshot({...defaultJournalSelection(journalId), version:JOURNAL_VERSION, stage:'production', ...extra})!
const png = (width:number, height=50) => sharp({create:{width,height,channels:3,background:'white'}}).png().toBuffer()
const previous = JOURNAL_ARCHIVES[JOURNAL_VERSION_V13]

test('strictly type-check the v14 implementation against the rule union', () => {
  execFileSync(process.execPath, [fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '--allowJs','--checkJs','--strict','--skipLibCheck','--noEmit','--target','ES2024','--module','NodeNext',
    fileURLToPath(new URL('../../../packages/api/src/journal-catalog-v14.js',import.meta.url))],{stdio:'inherit'})
})

test('v1–v13 replay every original definition, source record and policy dialect', () => {
  const legacy = Object.entries(JOURNAL_ARCHIVES).slice(0,13)
  assert.equal(legacy.length,13)
  // SHA-256 of the entire registry before registering v14.
  assert.equal(createHash('sha256').update(JSON.stringify(Object.fromEntries(legacy))).digest('hex'),
    '5f435bdc059b84d17c7327c5e90215089ff062be26721194b22dead4741adbde')
  for (const [version,archive] of legacy) for (const journal of archive.journals) {
    const selection = {...defaultJournalSelection(journal.id)!, version, widthMm:journal.defaults.widthMm}
    assert.deepEqual(journalSnapshot(selection), {
      ...journal, selection, snapshotSchema:1, sources:journal.sourceIds.map(id=>archive.sources[id]),
    })
  }
})

test('v14 retains 60 entries, updates only reviewed evidence and keeps only HSSC’s inheritance difference', () => {
  assert.equal(JOURNAL_VERSION,'2026-12-15.v14')
  assert.equal(currentVersion,JOURNAL_VERSION)
  assert.equal(VERIFIED_ON,'2026-12-15')
  assert.equal(policySchemaVersion,3)
  assert.equal(JOURNAL_ARCHIVES[JOURNAL_VERSION].journals,JOURNALS)
  assert.equal(JOURNAL_ARCHIVES[JOURNAL_VERSION].sources,JOURNAL_SOURCES)
  assert.equal(JOURNALS.length,60)
  assert.equal(JOURNAL_LEVELS.conflict,'官方口径差异')
  assert.deepEqual(JOURNALS.flatMap(j=>j.rules.filter(r=>r.requirement==='conflict')),[])
  assert.deepEqual(JOURNALS.flatMap(j=>j.inheritance.filter(i=>i.status==='conflict').map(i=>[j.id,i.sourceId])),
    [['hssc','snVisualAi']])

  const reviewed = new Set(['natureInitial','natureFormatting','natureFinal','naturePanels','natureSpecs',
    'natureExtended','plos','hsscPolicy','hsscGuide','snVisualAi'])
  assert.deepEqual(Object.keys(JOURNAL_SOURCES),Object.keys(previous.sources))
  for (const [id,source] of Object.entries(previous.sources)) {
    if (reviewed.has(id)) {
      assert.notEqual(JOURNAL_SOURCES[id],source)
      assert.deepEqual(JOURNAL_SOURCES[id],{...source,verifiedOn:VERIFIED_ON})
    } else assert.deepEqual(JOURNAL_SOURCES[id],source)
  }
  assert.deepEqual(new Set(Object.keys(JOURNAL_SOURCES).filter(id=>JOURNAL_SOURCES[id].verifiedOn===VERIFIED_ON)),reviewed)

  const changed:string[] = []
  for (const [index,j] of JOURNALS.entries()) {
    const old = previous.journals[index]
    assert.equal(defaultJournalSelection(j.id)?.version,JOURNAL_VERSION)
    assert.equal(j.version,JOURNAL_VERSION)
    assert.equal(j.verifiedOn,j.id==='nature'?VERIFIED_ON:old.verifiedOn)
    assert.equal(j.id,old.id)
    assert.equal(j.rules.length,old.rules.length)
    for (const [i,rule] of j.rules.entries()) {
      const prior = old.rules[i]
      assert.equal(rule.id,prior.id)
      assert.equal(rule.version,JOURNAL_VERSION)
      assert.deepEqual(rule.sourceIds,prior.sourceIds)
      if (prior.requirement==='conflict' || rule.id==='nature-format') {
        changed.push(rule.id)
        assert.equal(rule.verifiedOn,rule.id==='ami-dpi'?'2026-10-13':VERIFIED_ON)
      } else assert.deepEqual(rule,{...prior,version:JOURNAL_VERSION})
    }
  }
  assert.deepEqual(changed.sort(),['ami-dpi','nature-dpi','nature-extended-height','nature-format',
    'nature-format-conflict','nature-legend-length','nature-width','plos-size'])
})

test('Nature checks 300 dpi only for main production research rasters, independently of format acceptance', async () => {
  const primary = profile('nature',{contentType:'primary',widthMm:25.4})
  const dpi = primary.rules.find(r=>r.id==='nature-dpi')!
  assert.equal(dpi.requirement,'hard')
  assert.deepEqual(dpi.value,{min:300})
  assert.deepEqual(dpi.applicability,{stages:['production'],purposes:['main'],contentTypes:['primary'],formats:['png','tiff','jpeg']})
  assert.match(dpi.text,/建议提供 450 dpi/)
  for (const format of ['png','tiff','jpeg']) assert.deepEqual(resolveJournalSpecs(primary,format).effective.dpi,{min:300})
  for (const stage of ['initial','revision'] as const) {
    const early = profile('nature',{stage,contentType:'primary'})
    assert.ok(!activeJournalRules(early,'png').some(r=>r.id==='nature-dpi'))
    assert.ok(resolveJournalSpecs(early,'png').productionTarget.some(r=>r.id==='nature-dpi' && r.advisoryInCurrentStage))
  }
  for (const width of [299,300]) {
    const input = await png(width)
    for (const options of [{},{format:'tiff',flattenWhite:true}]) {
      const {report} = await inspectJournalFile(input,primary,options)
      assert.equal(report.checks.find(c=>c.id==='nature-dpi')?.status,width<300?'unmet':'checked')
      assert.equal(report.checks.find(c=>c.id==='nature-format')?.status,'pending')
      assert.equal(report.checks.find(c=>c.id==='nature-format-conflict')?.status,'uncheckable')
    }
  }
  for (const contentType of ['schematic','data','illustration'] as const) {
    const p = profile('nature',{contentType})
    assert.equal(resolveJournalSpecs(p,'png').effective.dpi,undefined)
    assert.ok(!(await inspectJournalFile(await png(100),p)).report.checks.some(c=>c.id==='nature-dpi'))
  }
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"/>')
  const {report} = await inspectJournalFile(svg,primary)
  assert.equal(resolveJournalSpecs(primary,'svg').effective.dpi,undefined)
  assert.ok(!report.checks.some(c=>c.id==='nature-dpi'))
  assert.equal(report.checks.find(c=>c.id==='nature-format')?.status,'checked')
  assert.equal(report.checks.find(c=>c.id==='svg-editability')?.status,'uncheckable')
  assert.throws(()=>admitJournal(primary.selection),/原始科研图像/)
})

test('Nature distinguishes working widths, legend guidance, file formats and the 170 mm Extended Data height', async () => {
  const p = profile('nature',{widthMm:128})
  const rule = (id:string) => p.rules.find(r=>r.id===id)!
  assert.match(p.summary,/分层 PSD\/TIFF.*450\+ dpi/)
  assert.match(p.inheritance.find(i=>i.sourceId==='naturePanels')!.scope,/图件高度与整页尺寸/)
  assert.equal(rule('nature-width').requirement,'recommendation')
  assert.deepEqual(rule('nature-width').value,{presets:[
    {label:'单栏',widthMm:89,columns:'1'}, {label:'双栏',widthMm:183,columns:'2'},
  ]})
  for (const widthMm of [89,90,128,180,183]) {
    assert.ok(!journalPreflight(profile('nature',{widthMm}),'png').some(i=>i.code==='width-mismatch'))
  }
  assert.equal((await inspectJournalFile(await png(100),p)).report.checks.find(c=>c.id==='nature-width')?.status,'uncheckable')
  assert.ok(journalPrompt({journalProfile:p}).rules.some(r=>r.id==='nature-width'))
  assert.ok(!compactJournalPrompt({journalProfile:p})!.rules.some(r=>r.id==='nature-width'))
  assert.equal(compactJournalPrompt({journalProfile:p})!.scope.widthMm,128)
  assert.equal(rule('nature-legend-length').requirement,'recommendation')
  assert.equal(rule('nature-legend-length').value,null)
  assert.match(rule('nature-legend-length').text,/250 词.*300 词/)
  const oldFormat = profile('nature',{version:JOURNAL_VERSION_V13}).rules.find(r=>r.id==='nature-format')!
  assert.equal(rule('nature-format').requirement,'hard')
  assert.deepEqual(rule('nature-format').value,oldFormat.value)
  assert.deepEqual(rule('nature-format').pendingFormats,oldFormat.pendingFormats)
  assert.match(rule('nature-format').text,/plain SVG.*照片类位图.*高分辨率 TIFF/)
  assert.equal(rule('nature-format-conflict').requirement,'manual')
  assert.match(rule('nature-format-conflict').text,/不会产生可编辑图层/)
  assert.ok(journalPreflight(p,'tiff').some(i=>i.code==='format-unconfirmed'))
  assert.throws(()=>admitJournal(profile('nature',{purpose:'cover'}).selection),/封面.*不允许/)

  const extended = profile('nature',{purpose:'supplementary',widthMm:100})
  assert.equal(rule('nature-extended-height').requirement,'hard')
  assert.deepEqual(rule('nature-extended-height').value,{max:170})
  assert.match(rule('nature-extended-height').text,/180×240 mm.*含图注/)
  for (const height of [170,171]) {
    const {report} = await inspectJournalFile(await png(100,height),extended)
    assert.equal(report.facts.heightMm,height)
    assert.equal(report.checks.find(c=>c.id==='nature-extended-height')?.status,height===170?'checked':'unmet')
    assert.ok(!report.checks.some(c=>c.id==='nature-height'))
  }
})

test('PLOS ONE enforces its file limit outside the inclusive decimal/binary ambiguity interval', async () => {
  const p = profile('plos-one')
  assert.match(p.summary,/单文件上限 10 MB/)
  assert.doesNotMatch(p.summary,/冲突/)
  const limit = p.rules.find(r=>r.id==='plos-size')!
  assert.equal(limit.requirement,'hard')
  assert.deepEqual(limit.value,{boundaryMB:10})
  assert.match(limit.text,/10 MB or less.*边界区间待人工确认/)
  const upper = 10*1024*1024
  const bytes = Buffer.alloc(upper+1)
  ;(await png(10)).copy(bytes)
  for (const [size,status] of [[9_999_999,'checked'],[10_000_000,'pending'],[upper,'pending'],[upper+1,'unmet']] as const) {
    const {report} = await inspectJournalFile(bytes.subarray(0,size),p)
    assert.equal(report.checks.find(c=>c.id==='plos-size')?.status,status)
  }
})

test('AMI enforces the archived 300 dpi requirement without claiming a new verification', async () => {
  const p = profile('advanced-materials-interfaces',{widthMm:25.4})
  assert.match(p.summary,/封面禁止生成式 AI.*≥ 300 dpi/)
  assert.doesNotMatch(p.summary,/冲突/)
  const dpi = p.rules.find(r=>r.id==='ami-dpi')!
  assert.equal(dpi.requirement,'hard')
  assert.deepEqual(dpi.value,{min:300})
  assert.equal(dpi.verifiedOn,'2026-10-13')
  assert.equal(p.sources.find(s=>s.id==='ami')?.verifiedOn,'2026-10-13')
  assert.match(dpi.text,/must be at least 300 dpi.*preferably at least 300 dpi/)
  for (const width of [299,300]) {
    const {report} = await inspectJournalFile(await png(width),p)
    assert.equal(report.checks.find(c=>c.id==='ami-dpi')?.status,width===300?'checked':'unmet')
  }
})

test('HSSC retains the narrower journal exceptions and operation-specific AI decisions', () => {
  const hssc = profile('hssc')
  const inherited = hssc.inheritance.find(i=>i.sourceId==='snVisualAi')!
  assert.equal(inherited.status,'conflict')
  assert.match(inherited.scope,/2026-12-15.*本刊政策页与投稿指南.*无替代声明.*从严/)
  const archived = profile('hssc',{version:JOURNAL_VERSION_V13})
  for (const operation of ['generate','generative-refine','non-generative-edit'] as const) {
    const issues = journalPolicyIssues(hssc,operation)
    assert.deepEqual(issues,journalPolicyIssues(archived,operation))
    const issue = issues.find(i=>i.operation===operation)!
    assert.equal(issue.kind,'manual')
    assert.equal(issue.policyStatus,'conditional')
    assert.equal(issue.blocking,false)
    if (operation!=='non-generative-edit') assert.match(issue.text,/本刊图像专节.*集团较宽细则不能单独证明本刊许可/)
  }
})

test('v14 Wan 5,000 Unicode characters: 60 entries × 3 stages × 5 purposes × revision and both edit modes', () => {
  assertWanJournalBudget(JOURNALS,JOURNAL_VERSION)
})
