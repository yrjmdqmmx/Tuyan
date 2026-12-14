const removed = require('../../../config/removed-models.json')
const r24 = require('../../../test-support/fixtures/model-card-r24.json')
const {sourceTitle,visibleSourceTitle}=require('../miniprogram/utils/card-presentation.js')
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { auditedModelSpecs } = require('../miniprogram/utils/model-audit.js')
const { STATIC_MODEL_REGISTRY } = require('../miniprogram/utils/static-model-catalog.js')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '../../..')

test('R12 compiled Mini URLs and labels match full Web objects for 74 captured pages, Bailian specificity and retirement', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-09'))
  const { loadCard, readPackedRegistry } = await import('../../../scripts/lib/model-card-audit.mjs')
  const { modelSourceName } = await import('../../web/src/lib/modelCardSources.js')
  const web = await loadCard(root), full = readPackedRegistry(path.join(root, 'apps/web/tests/fixtures/r11-registry-head.json'))
  // Exercise the compiled presenter even for historical cards the picker hides.
  const filename = path.join(root, 'apps/miniprogram/miniprogram/components/model-picker/model-picker.js')
  const context = { Component() {}, exports: {}, require: createRequire(filename) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8') + '\nthis.present = presentModel', context, { filename })
  const rendered = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/tests/fixtures/r12-tokendance-rendered.json')))
  const {expectedTokenDanceSources}=await import('../../../test-support/card-review-r22.mjs')
  const cases = [...rendered.rows.map(row => {
    return ['tokendance', row.modelId, expectedTokenDanceSources(row.modelId)[0], row.rendersModel ? '官方文档' : '原厂规格']
  }),
    ...[['qwen3.8-max', 'qwen3-8-max'], ['qwen3.7-max-2026-06-08', 'qwen3-7-max'], ['qwen3.8-flash', 'vision-model']].map(([id, page]) => ['bailian', id, 'https://help.aliyun.com/zh/model-studio/' + page, '官方文档']),
    ...['qwen3.5-plus', 'qwen3.5-plus-2026-02-15', 'qwen3.5-plus-2026-04-20'].map(id => ['bailian', id, 'https://help.aliyun.com/zh/model-studio/qwen3-5-plus', '官方文档'])]
  assert.equal(cases.length, 80)
  for (const [channel, id, url, label] of cases) {
    if (removed[channel + '/' + id]) continue
    const model = full.providers[channel].models.find(m => m.id === id)
    const card = web(channel, model), small = auditedModelSpecs(channel, id)
    assert.equal(card.sources[0], url); assert.equal(small.sourceUrl, url)
    assert.equal(modelSourceName(card, url), label); assert.equal(small.sourceLabel, label)
    const staticModel = STATIC_MODEL_REGISTRY[channel].models.find(m => m.id === id)
    const presented = context.present(staticModel, '', '', channel)
    assert.deepEqual(structuredClone(presented.specSources), [{ ...(['bailian/xiaomi/mimo-v2.5-pro', 'tokenhub/mimo-v2.5-pro'].includes(channel + '/' + id) ? {role:'vendor'} : {}), url, label: visibleSourceTitle(url, staticModel) }, ...small.vendorSources.filter(source => source !== url).map(source => ({url:source,label:source === r24.noticeUrl ? r24.noticeLabel : visibleSourceTitle(source, staticModel)})), ...small.retirementSources.map(url => ({url,label:visibleSourceTitle(url,staticModel)}))])
  }
})

test('R12C projection keeps every rendered fact, qualifier, note and source; only verified IDs use the TokenDance channel template', async () => {
  const { loadCard } = await import('../../../scripts/lib/model-card-audit.mjs')
  const { modelSourceName, isApiSource } = await import('../../web/src/lib/modelCardSources.js')
  const web = await loadCard(root)
  const full = JSON.parse(fs.readFileSync(path.join(root, 'config/model-audit.generated.json')))
  for (const [channel, provider] of Object.entries(STATIC_MODEL_REGISTRY)) for (const model of provider.models) {
    // Use the full Web static object, whose specifications Mini stores as facts.
    const original = (await import('../../web/src/lib/staticModelCatalog.js')).STATIC_MODEL_REGISTRY[channel].models.find(m => m.id === model.id)
    const card = web(channel, original), small = auditedModelSpecs(channel, model.id), key = channel + '/' + model.id
    for (const field of Object.keys(card.fields)) for (const property of ['value', 'state', 'provenance', 'unsupportedModalities'])
      assert.deepEqual(small.fields[field][property], card.fields[field][property], key + '/' + field + '/' + property)
    assert.equal(small.fields.totalContextTokens.suffix || '', card.fields.totalContextTokens.suffix || '', key + '/qualifier')
    assert.equal(small.note, [full.details[key]?.note, require('../../../test-support/fixtures/conflict-cards-r26.json').includes(key) && '该渠道页面与图研之前记录的信息不一致，这里只保留已经核实过的内容，没核实的显示为「未知」。'].filter(Boolean).join('；'), key + '/note')
    assert.equal(small.sourceUrl, card.sources[0], key + '/source')
    assert.equal(small.sourceLabel, modelSourceName(card, card.sources[0]), key + '/label')
    assert.equal(isApiSource(small.sourceUrl, full.sourceChecks), false, key)
  }
  const source = fs.readFileSync(path.join(root, 'apps/miniprogram/miniprogram/utils/model-audit-data.js'), 'utf8')
  const { unpackModelCatalog } = require('../miniprogram/utils/unpack-model-catalog.js')
  const data = unpackModelCatalog(JSON.parse(source.match(/unpackModelCatalog\((.*)\)\n/)[1]))
  const identities = Object.entries(STATIC_MODEL_REGISTRY).flatMap(([channel, provider]) => provider.models.map(model => channel + '/' + model.id))
  const flagged = identities.filter((_, i) => data.rows[i][4] === -2).sort()
  const verified = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/tests/fixtures/r12-tokendance-rendered.json'))).rows.filter(row => row.rendersModel && !removed['tokendance/' + row.modelId]).map(row => 'tokendance/' + row.modelId).sort()
  verified.push(...require('../../../config/channel-audit/tokendance-rendered-pages-20261130.json').pages.filter(row => row.verified).map(row => 'tokendance/' + row.id))
  assert.deepEqual(flagged, verified.sort()); assert.equal(flagged.length, 72)
  const templatedUrls = new Set(verified.map(key => 'https://tokendance.space/models/' + key.slice('tokendance/'.length)))
  assert.ok(data.sources.every(url => !templatedUrls.has(url)))
  assert.ok(Object.values(data.details).every(detail => !detail.sourceLinks && !detail.sourceUrls))
})

test('R13 compiled picker shows all seven vendor replacements and no catalog card selects a denylisted URL', () => {
  const checks = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/tests/fixtures/r12-final-link-check-20261109.json')))
  const dead = JSON.parse(fs.readFileSync(path.join(root, 'config/channel-audit/dead-links-20261109.json')))
  const deadUrls = new Set(dead.map(row => row.url))
  const filename = path.join(root, 'apps/miniprogram/miniprogram/components/model-picker/model-picker.js')
  const context = { Component() {}, exports: {}, require: createRequire(filename) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8') + '\nthis.present = presentModel', context, { filename })
  const repaired = checks.filter(row => row.originalStatus === 404)
  assert.equal(repaired.length, 7)
  for (const { channel, modelId, finalUrl } of repaired) {
    const entry = STATIC_MODEL_REGISTRY[channel].models.find(model => model.id === modelId)
    if (removed[channel + '/' + modelId]) { assert.equal(entry, undefined); continue }
    const small = auditedModelSpecs(channel, modelId)
    const label = modelId === 'xai:grok-imagine@image-quality' ? '下线公告' : '原厂规格'
    assert.equal(small.sourceUrl, finalUrl); assert.equal(small.sourceLabel, label)
    assert.equal(require('../miniprogram/utils/model-audit.js').removedModel(channel, modelId), null)
    const presented = context.present(entry, '', '', channel)
    assert.deepEqual(structuredClone(presented.specSources), [{ url: finalUrl, label: visibleSourceTitle(finalUrl, entry) }])
  }
  let cards = 0
  for (const [channel, provider] of Object.entries(STATIC_MODEL_REGISTRY)) for (const model of provider.models) {
    cards++
    const presented = context.present(model, '', '', channel)
    for (const source of presented.specSources) assert.ok(!deadUrls.has(source.url), channel + '/' + model.id)
    assert.ok(!deadUrls.has(auditedModelSpecs(channel, model.id).sourceUrl))
  }
  assert.equal(cards, 993)
})

test('R13B pre-phase-2 static notice priorities and all 34 visible notices remain reproducible', async () => {
  const { archivedAuditText, loadCard } = await import('../../../scripts/lib/model-card-audit.mjs')
  const web = await loadCard(root, 'd1fe6ff6')
  const source = archivedAuditText(root, 'd1fe6ff6', 'apps/web/src/lib/staticModelCatalog.js').replace(/export const /g, 'const ')
  const oldStatic = vm.runInNewContext(source + ';STATIC_MODEL_REGISTRY')
  const cases = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/tests/fixtures/r13b-notice-cards.json')))
  assert.equal(cases.length, 25)
  for (const { channel, modelId, url } of cases) {
    assert.equal(web(channel, oldStatic[channel].models.find(model => model.id === modelId)).sources[0], url)
  }
  let notices = 0
  for (const [channel, provider] of Object.entries(oldStatic)) for (const model of provider.models) {
    if (/llms-full\.txt|deprecat|depreciat|retire|sunset|下线|aliyun\.com\/notice\/\d+|docs\.x\.ai\/developers\/migration\//i.test(web(channel, model).sources[0])) notices++
  }
  assert.equal(notices, 34)
})

test('R13B compiled picker resolves full-model source priorities and retains notice labels', async () => {
  const {december7Projection} = await import('../../../test-support/retirement-projections.mjs')
  const {pmReview}=await import('../../../test-support/pm-decisions-r30.mjs')
  const {r31Patches}=await import('../../../test-support/primary-links-r31.mjs')
  const cases = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/tests/fixtures/r13b-notice-cards.json')))
  assert.equal(cases.length, 25)
  const filename = path.join(root, 'apps/miniprogram/miniprogram/components/model-picker/model-picker.js')
  const context = { Component() {}, exports: {}, require: createRequire(filename) }
  vm.runInNewContext(fs.readFileSync(filename, 'utf8') + '\nthis.present = presentModel', context, { filename })
  for (const row of [...cases.map(row => ({ ...row, url: row.fullFirstUrl, label: row.url === row.fullFirstUrl ? '下线公告' : '官方文档' })), {
    channel: 'tokendance', modelId: 'deepseek-chat-v3-0324', url: 'https://api-docs.deepseek.com/news/news250325', label: '原厂规格',
  }]) {
    const { channel, modelId, url, label } = row
    const entry = STATIC_MODEL_REGISTRY[channel].models.find(model => model.id === modelId)
    if (!entry) { assert.ok(require('../../../config/removed-models.json')[channel + '/' + modelId]); continue }
    if (removed[channel + '/' + modelId]) { assert.equal(entry, undefined); continue }
    const small = auditedModelSpecs(channel, modelId)
    const patches=[...(r31Patches.rows[channel+'/'+modelId]||[]),...(pmReview.rows[channel+'/'+modelId]||[])], expected=(path,fallback)=>patches.find(p=>p.path===path)?.after??fallback
    assert.equal(small.sourceUrl, expected('mini/audit/sourceUrl',url)); assert.equal(small.sourceLabel, expected('mini/audit/sourceLabel',label))
    assert.deepEqual(structuredClone(context.present(entry, '', '', channel).specSources), december7Projection('mini',channel+'/'+modelId)?.after?.rows || expected('mini/card/specSources', [{ ...(['bailian/xiaomi/mimo-v2.5-pro', 'tokenhub/mimo-v2.5-pro'].includes(channel + '/' + modelId) ? {role:'vendor'} : {}), url, label: visibleSourceTitle(url, entry) }, ...small.vendorSources.filter(source => source !== url).map(source => ({url:source,label:source === r24.noticeUrl ? r24.noticeLabel : visibleSourceTitle(source, entry)}))]))
  }
  let notices = 0
  const batchNoticeUrls = new Set(require('../../../config/channel-audit/retirements-20261117.json').upcoming.map(row => row.source))
  const week = require('../../../test-support/fixtures/new-models-20261130.json')
  const newModelLinks = new Set(week.filter(row => row.provider === 'tokendance').map(row => row.id))
  const appendedNotices = []
  for (const [channel, provider] of Object.entries(STATIC_MODEL_REGISTRY)) for (const model of provider.models) {
    for (const { url, label } of context.present(model, '', '', channel).specSources) {
      if (channel === 'tokendance' && newModelLinks.has(model.id) && url === 'https://tokendance.space/models/' + model.id) {
        assert.match(label, /TokenDance/)
        newModelLinks.delete(model.id)
        continue
      }
      if (batchNoticeUrls.has(url) || /llms-full\.txt|deprecat|depreciat|retire|sunset|下线|aliyun\.com\/notice\/\d+|docs\.x\.ai\/developers\/migration\//i.test(url)) {
        notices++
        const primary = auditedModelSpecs(channel, model.id).sourceUrl === url
        if (!primary) appendedNotices.push(channel + '/' + model.id)
        assert.equal(label, visibleSourceTitle(url), channel + '/' + model.id)
      }
    }
  }
  assert.equal(newModelLinks.size, 0)
  assert.equal(notices, 53)
  const december = require('../../../test-support/fixtures/catalog-20261207.json')
  const december14 = require('../../../test-support/fixtures/catalog-20261214.json')
  const lifecycle = [...december.lifecycle, ...december14.lifecycle].filter(({key}) => key.startsWith('bailian/') || key.startsWith('openai/')).map(row => row.key)
  // The December 11 OpenAI shutdowns leave the catalogue, so their appended notices go with them.
  assert.deepEqual(lifecycle.filter(key => removed[key]), ['openai/gpt-5', 'openai/gpt-5-2025-08-07', 'openai/gpt-5-pro', 'openai/gpt-5-pro-2025-10-06', 'openai/o3', 'openai/o3-2025-04-16', 'openai/o3-pro', 'openai/o3-pro-2025-06-10'])
  const secondary = lifecycle.filter(key => !removed[key])
  assert.equal(secondary.length, 33 + 7)
  assert.deepEqual(appendedNotices.sort(), [...secondary,'bailian/qwen3.5-plus', 'bailian/qwen3.5-plus-2026-02-15', 'bailian/qwen3.5-plus-2026-04-20', 'tokendance/qwen3.5-plus', 'tokendance/qwen3.5-plus'].sort())
})
