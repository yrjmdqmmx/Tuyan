import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import sharp from 'sharp'
import {
  JOURNAL_ARCHIVES, JOURNAL_SOURCES, JOURNAL_VERSION, JOURNALS,
  activeJournalRules, admitJournal, defaultJournalSelection, journalSnapshot, journalPolicyIssues,
  resolveJournalSpecs, journalWidthStatus, type JournalSelection,
} from '../../../packages/api/src/journal-rules.js'
import {JOURNALS as v12, JOURNAL_SOURCES as v12Sources} from '../../../packages/api/src/journal-catalog-v12.js'
import {pngGenerationPrompt, pngRefinePrompt, pngPlanningConstraint, PNG_REVISION_REQUIREMENTS} from '../../../packages/api/src/png-workflow.js'
import {inspectJournalFile} from '../src/journal-export.js'

const profile = (journalId:string, extra:Partial<JournalSelection>={}) =>
  journalSnapshot({...defaultJournalSelection(journalId), ...extra})!
const stages = ['initial','revision','production'] as const
const purposes = ['main','supplementary','graphical_abstract','toc','cover'] as const

test('the v13 implementation checks against the discriminated rule union, not just its declaration file', () => {
  execFileSync(process.execPath, [fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '--allowJs','--checkJs','--strict','--skipLibCheck','--noEmit','--target','ES2024','--module','NodeNext',
    fileURLToPath(new URL('../../../packages/api/src/journal-catalog-v13.js',import.meta.url))],{stdio:'inherit'})
})

test('v1–v12 exactly replay the pre-expansion archive, including policy dialects and source records', () => {
  // Golden digest of JSON.stringify(JOURNAL_ARCHIVES) before the v13 registration.
  const legacy = Object.entries(JOURNAL_ARCHIVES).slice(0,12)
  assert.equal(legacy.length,12)
  assert.equal(createHash('sha256').update(JSON.stringify(Object.fromEntries(legacy))).digest('hex'),
    '2e9020cd3cf52ee015ef1d5acde9ab4d018bd806197839f7414ccd5458477b69')
  for (const [version, archive] of legacy) for (const j of archive.journals) {
    const saved = profile(j.id,{version})
    assert.equal(saved.version,version)
    assert.deepEqual(saved.rules,j.rules)
    assert.deepEqual(saved.sources,j.sourceIds.map(id=>archive.sources[id]))
  }
  for (const [id,source] of Object.entries(v12Sources)) assert.deepEqual(JOURNAL_SOURCES[id],source)
  assert.deepEqual(JOURNALS.slice(0,18),v12.map(j=>({...j,version:JOURNAL_VERSION,
    rules:j.rules.map(r => ({...r,version:JOURNAL_VERSION}))})))
})

const widths:Record<string,number[]> = {
  'nsfc-proposal':[72,145], 'thesis-gbt7713':[72,145], 'academic-poster':[180,260], 'preprint-arxiv':[85,165],
  'springer-nature-general':[84,89,129,174,180], 'elsevier-general':[90,140,190], 'wiley-general':[85,178],
  'acs-general':[83,177.8], 'ieee-transactions':[88.9,182], 'aps-general':[86,178], 'rsc-general':[83,171],
  'mdpi-general':[85,130,170], 'taylor-francis-general':[80,168],
  science:[57,121,184], cell:[85,114,174], pnas:[87,114,178], lancet:[90,140,190],
  nejm:[85,175], jama:[85,175], bmj:[85,175], 'nature-communications':[89,120,183],
  'nature-medicine':[89,183], 'nature-methods':[89,183], jacs:[83,177.8], 'angewandte-chemie':[84,178],
  'advanced-materials':[85,178], prl:[86,178], est:[83,177.8],
  cvpr:[82.5,175], neurips:[140], icml:[82.5,171.5], iclr:[140], acl:[77,160], aaai:[83.8,177], 'acm-chi':[84.5,177.8],
  'chinese-science-bulletin':[70,140,170], 'scientia-sinica':[75,150,170], 'chinese-journal-of-computers':[80,165],
  'journal-of-software':[80,165], 'national-medical-journal-of-china':[80,165], 'economic-research-journal':[135,75], 'management-world':[135,75],
}

test('all 60 entries resolve with provenance, purpose and version, including 42 new sets of working widths', () => {
  assert.equal(JOURNAL_VERSION,'2026-12-14.v13')
  assert.equal(JOURNALS.length,60)
  assert.deepEqual(JOURNALS.slice(18).map(j=>j.id),Object.keys(widths))
  assert.deepEqual(['journal','conference','publisher-baseline','template'].map(kind=>JOURNALS.filter(j=>j.kind===kind).length),[40,7,9,4])
  const newRuleIds = new Set(v12.flatMap(j=>j.rules.map(r=>r.id)))
  for (const j of JOURNALS) {
    const snapshot = profile(j.id)
    assert.equal(snapshot.specSchemaVersion,1)
    assert.ok(snapshot.sources.every(s=>s.url && s.verifiedOn))
    assert.equal(snapshot.selection.version,JOURNAL_VERSION)
    assert.ok(Object.isFrozen(j.rules))
    assert.ok(j.rules.some(r=>['dpi','width','font','color'].includes(r.field) && r.value ||
      (r.field==='scope' && r.requirement==='pending' && r.text.trim())),j.id)
    if (!widths[j.id]) continue
    assert.equal(j.verifiedOn,'2026-12-14')
    assert.ok(['pending','partial'].includes(j.status))
    for (const r of j.rules) {
      assert.ok(!newRuleIds.has(r.id),r.id)
      newRuleIds.add(r.id)
      assert.ok(r.applicability.purposes?.length && r.sourceIds.length && r.sourceIds.every(id=>j.sourceIds.includes(id)),r.id)
      assert.equal(r.version,JOURNAL_VERSION)
      assert.equal(r.verifiedOn,'2026-12-14')
      if (r.requirement==='hard') assert.ok(r.sourceIds.some(id=>!JOURNAL_SOURCES[id].verification.startsWith('unverified')),r.id)
    }
    for (const stage of stages) {
      const resolved = resolveJournalSpecs(profile(j.id,{stage}),'png')
      assert.deepEqual(resolved.effective.widthPresets.map(p=>p.widthMm),widths[j.id],j.id)
      assert.ok(widths[j.id].includes(j.defaults.widthMm))
      if (stage!=='production') {
        assert.ok(resolved.productionTarget.every(r=>r.advisoryInCurrentStage && r.field!=='format' && r.field!=='ai'))
        assert.equal(resolved.effective.acceptedFormats.length,0)
      }
    }
    if (j.kind==='template') {
      assert.match(j.summary,/通用参考模板，非单一出版社强制规定，投稿\/申报前请以当年官方模板为准/)
      assert.ok(j.rules.some(r=>r.field==='scope' && r.text===j.summary))
    }
    if (j.kind==='conference' || j.kind==='template') assert.ok(!j.rules.some(r=>r.requirement==='hard'))
  }
})

test('AI restrictions are scoped to actual operations, purposes and image content', () => {
  for (const operation of ['generate','generative-refine'] as const) {
    for (const id of ['acs-general','est','jacs']) {
      assert.ok(admitJournal(profile(id).selection,'png','model-v1',undefined,operation))
      for (const purpose of ['toc','graphical_abstract'] as const) for (const stage of stages) {
        const p = profile(id,{stage,purpose})
        assert.ok(activeJournalRules(p).some(r=>r.field==='ai' && r.value?.blockAI && r.requirement==='hard'))
        for (const format of ['png','svg']) assert.throws(()=>admitJournal(p.selection,format,'smart-v2',undefined,operation),/TOC/)
      }
      const toc = resolveJournalSpecs(profile(id,{purpose:'toc'}),'png').effective
      assert.equal(toc.widthRule?.max,82.55)
      assert.equal(toc.heightMaxMm,44.45)
      const width = resolveJournalSpecs(profile(id),'png').effective.widthRule!
      assert.equal(journalWidthStatus(width,177.8),'checked')
      assert.equal(journalWidthStatus(width,178),'unmet')
      assert.equal(journalWidthStatus(width,90),'unmet')
    }
    const science = journalPolicyIssues(profile('science'),operation).find(i=>i.operation===operation)!
    assert.equal(science.policyStatus,'conditional')
    assert.match(science.text,/事先取得编辑书面许可/)
    assert.throws(()=>admitJournal(profile('science',{contentType:'primary'}).selection,'png','model-v1',undefined,operation),/原始科研图像/)
    const original=journalPolicyIssues(profile('nejm',{contentType:'primary'}),operation)
    assert.ok(original.some(i=>i.blocking && i.operation===operation && i.policyStatus==='prohibited' && i.sourceIds?.includes('nejmSubmission')))
    assert.match(journalPolicyIssues(profile('nejm'),operation).find(i=>i.operation===operation)!.text,/投稿信与稿件/)
    const cma='national-medical-journal-of-china'
    assert.throws(()=>admitJournal(profile(cma,{contentType:'data'}).selection,'png','model-v1',undefined,operation),/研究数据/)
    assert.equal(journalPolicyIssues(profile(cma,{contentType:'schematic'}),operation).find(i=>i.operation===operation)?.policyStatus,'conditional')
    assert.throws(()=>admitJournal(profile('jama',{contentType:'illustration'}).selection,'png','model-v1',undefined,operation),/临床/)
    for (const id of ['cell','elsevier-general','lancet']) {
      assert.throws(()=>admitJournal(profile(id,{purpose:'graphical_abstract'}).selection,'png','model-v1',undefined,operation),/图形摘要/)
      assert.equal(journalPolicyIssues(profile(id,{contentType:'data'}),operation).some(i=>i.blocking),operation==='generative-refine')
    }
  }
})

test('mixed, binary and supplementary artwork never silently take the grayscale or main-figure threshold', () => {
  const specs = (id:string, extra:Partial<JournalSelection>={}) => resolveJournalSpecs(profile(id,{stage:'production',...extra}),'png').effective
  for (const id of ['cell','lancet','elsevier-general','springer-nature-general']) {
    assert.equal(specs(id,{rasterKind:'grayscale'}).dpi?.min,300)
    assert.equal(specs(id,{rasterKind:'lineart'}).dpi?.min,1000)
  }
  assert.equal(specs('pnas',{rasterKind:'lineart'}).dpi?.min,1000)
  assert.equal(specs('ieee-transactions').dpi?.exclusiveMin,true)
  assert.equal(specs('nature-medicine',{purpose:'supplementary'}).dpi,undefined)
  assert.ok(activeJournalRules(profile('nature-medicine',{purpose:'supplementary',stage:'production'}),'png')
    .some(r=>r.field==='dpi' && r.requirement==='manual' && r.value?.extendedDataMax===300))
  assert.equal(specs('nature-medicine').dpi?.min,300)
  assert.equal(resolveJournalSpecs(profile('nature-medicine',{purpose:'supplementary'}),'svg').effective.dpi,undefined)
  assert.equal(specs('nature-communications').heightMaxMm,247)
  assert.equal(specs('nature-methods').panels?.labelPt,8)
  assert.equal(specs('cell',{purpose:'graphical_abstract'}).font?.maxPt,12)
  assert.equal(specs('cell').panels?.labelPt,12)
  assert.deepEqual(specs('advanced-materials',{purpose:'toc'}).widthPresets.map(p=>p.widthMm),[55,110])
  assert.ok(profile('angewandte-chemie').rules.some(r=>r.field==='dimensions' && r.requirement==='manual' && r.text.includes('115 × 25')))
})

test('Chinese title-specific evidence stays separate from working presets and unavailable portals', async () => {
  for(const id of ['management-world','chinese-journal-of-computers']){
    const p=profile(id,{stage:'production'})
    assert.ok(p.rules.some(r=>r.field==='width' && r.requirement==='manual'))
    for(const [background,expected] of [['red','unmet'],['#777','checked']] as const){
      const bytes=await sharp({create:{width:180,height:60,channels:3,background}}).png().toBuffer()
      const {report}=await inspectJournalFile(bytes,p)
      assert.equal(report.checks.find(r=>r.field==='color')?.status,expected)
      if(id==='management-world') assert.equal(report.checks.find(r=>r.field==='dpi')?.status,'unmet')
    }
  }
  assert.ok(profile('journal-of-software').rules.some(r=>r.field==='labels' && r.requirement==='hard' && r.sourceIds.includes('josGuide')))
  assert.ok(profile('chinese-journal-of-computers').rules.some(r=>r.field==='vector' && r.requirement==='hard' && r.sourceIds.includes('cjcWord')))
  assert.ok(activeJournalRules(profile('management-world',{stage:'initial'})).some(r=>r.field==='integrity' && r.text.includes('首页')))
  for(const id of ['management-world','economic-research-journal']){
    const p=profile(id)
    assert.ok(p.sources.some(s=>s.verification==='unverified-connection'))
    assert.ok(!p.sources[0].verification.startsWith('unverified'))
  }
})

test('MDPI uses minimum width and height, Cell stays square, and manual file-size guidance cannot fail an upload', async () => {
  const check = async (id:string,width:number,height:number,field='pixelDimensions') => {
    const bytes = await sharp({create:{width,height,channels:3,background:'white'}}).png().toBuffer()
    const {report}=await inspectJournalFile(bytes,profile(id,{stage:'production',purpose:field==='fileSize'?'main':'graphical_abstract'}))
    return report.checks.find(c=>c.field===field)?.status
  }
  assert.equal(await check('mdpi-general',1100,560),'checked')
  assert.equal(await check('mdpi-general',1200,600),'checked')
  assert.equal(await check('mdpi-general',1099,600),'unmet')
  assert.equal(await check('mdpi-general',1200,559),'unmet')
  assert.equal(await check('cell',1200,1200),'checked')
  assert.equal(await check('cell',1201,1200),'unmet')
  assert.equal(await check('cell-reports',1201,1200),'unmet')
  assert.equal(await check('pnas',100,100,'fileSize'),'uncheckable')
})

test('Wan 5,000 Unicode characters: 60 entries × 3 stages × 5 purposes × revision and both edit modes, without truncation', () => {
  const modelRoutes = {image:{accessProvider:'bailian',modelId:'wan2.7-image'}}
  const extra = {referenceAnalysis:'',retrievalContext:''}
  const plan = (body:Record<string,unknown>) => {
    const limit = Number(pngPlanningConstraint(body,extra).match(/at most (\d+) characters/)![1])
    assert.ok(limit>=400 && limit<=2400)
    return '🧬'.repeat(limit)
  }
  let count = 0
  for (const {id} of JOURNALS) for (const stage of stages) for (const purpose of purposes) {
    const journalProfile = profile(id,{stage,purpose})
    const body = {generationPath:'model-v1',methodContent:'绘制工作流',figureTypeId:'workflow',outputFormat:'png',modelRoutes,journalProfile}
    const text = plan(body)
    const revision = pngGenerationPrompt(body,text,{...extra,revisionRequirements:PNG_REVISION_REQUIREMENTS},true)
    assert.ok([...revision].length<=5000 && revision.endsWith(text) && revision.includes(JOURNAL_VERSION),id)
    count++
    for (const refineMode of ['direct-edit','regenerate']) {
      const refine = {action:'refineImage',modelRoutes,refineMode,editInstruction:'移动箭头🔬',generationContext:{journalProfile,negativePrompt:'保留标注'}}
      const edit = plan(refine), prompt = pngRefinePrompt(refine,edit)
      assert.ok([...prompt].length<=5000 && prompt.includes(edit) && prompt.includes('移动箭头🔬') && prompt.includes(JOURNAL_VERSION),id)
      count++
    }
  }
  assert.equal(count,2700)
})
