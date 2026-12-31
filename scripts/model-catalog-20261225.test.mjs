import { replayDecember28Notices } from '../test-support/catalog-history-20261231.mjs'
import { december31Projection } from '../test-support/retirement-projections.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PLUS_MODEL_POOL } from '../packages/api/src/plus.mjs'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'
import { MODEL_AUDIT_DATA, auditedModelLifecycle, removedModel, removedModelHint } from '../apps/web/src/lib/modelAudit.js'
import batch from '../test-support/fixtures/catalog-20261225.json' with {type:'json'}
import removed from '../config/removed-models.json' with {type:'json'}
import presentation from '../config/model-presentation.json' with {type:'json'}
import specifications from '../config/model-specifications.json' with {type:'json'}
import approved from '../config/tokendance/catalog.json' with {type:'json'}
import review from '../config/tokendance/drift-review.json' with {type:'json'}
import { loadCard } from './lib/model-card-audit.mjs'

const find = (provider, id) => registry[provider].models.find(model => model.id === id)
const split = key => [key.split('/')[0], key.slice(key.indexOf('/') + 1)]

test('December 25 channel-specific facts, vendor names and published limits have one consistent source per identity', async () => {
  const card = await loadCard(fileURLToPath(new URL('../', import.meta.url)))
  assert.equal(new Set(batch.models.map(m => m.provider + '/' + m.id)).size, 14)
  assert.equal(batch.models.filter(m => m.output.includes('image')).length, 7)
  for (const row of batch.models) {
    const {provider, id, input, output, context, maxOutput, source} = row
    const model = find(provider, id)
    assert.equal(model.label, row.label, id)
    assert.equal(model.selectable, true, id)
    assert.equal(model.vendorId, row.vendor, id)
    const vendor = presentation.vendors[row.vendor]
    assert.equal(model.vendor, vendor.labelZh || vendor.label, id)
    assert.notEqual(model.vendor, '开发方待确认', id)
    const entries = specifications.models.filter(m => m.provider === provider && m.modelId === id)
    assert.equal(entries.length, 1, id)
    assert.equal(entries[0].protocol, row.protocol, id)
    const spec = entries[0].specifications
    assert.equal(spec.checkedAt, '2026-12-25')
    assert.equal(spec.sourceUrls[0], source, id)
    assert.equal(spec.contextWindowTokens ?? null, context, id)
    assert.equal(spec.maxOutputTokens ?? null, maxOutput, id)
    const {fields, sources} = card(provider, model)
    assert.ok(sources.includes(source), id)
    assert.deepEqual(fields.inputModalities.value, input, id)
    assert.deepEqual(fields.outputModalities.value, output, id)
    const image = output.includes('image')
    if (image) {
      assert.equal(model.capabilities.imageEditing, input.includes('image'), id)
      assert.equal(model.capabilities.referenceImages, input.includes('image'), id)
    }
    for (const [field, value] of [['totalContextTokens',context], ['maxOutputTokens',maxOutput]]) {
      assert.equal(fields[field].value, value, id + '/' + field)
      assert.equal(fields[field].state, value !== null ? 'known' : image ? 'not-applicable' : 'unknown', id)
      assert.equal(fields[field].sourceUrl, source, id)
    }
  }
})

test('exact hosted TokenHub retirement leaves saved identities resolvable and manufacturer aliases selectable', () => {
  const id = 'deepseek-v4-flash-0731', key = 'tokenhub/' + id
  assert.deepEqual(batch.removed.map(row => row.key), [key])
  assert.deepEqual(removed[key], {
    stopDate:'2026-10-31', sourceUrl:'https://cloud.tencent.com/document/product/1823/130051',
    displayName:'DeepSeek-V4-Flash 0731 正式版', replacementApiId:null, replacementDisplayName:null, developer:'deepseek',
  })
  assert.equal(find('tokenhub', id), undefined)
  assert.equal(removedModelHint('tokenhub', id), 'DeepSeek-V4-Flash 0731 正式版：原型号已不可用，请重新选择。')
  assert.equal(find('tokenhub','deepseek/' + id).selectable, true)
  assert.equal(Object.values(registry.tokenhub.defaults).includes(id), false)
  for (const pool of Object.values(PLUS_MODEL_POOL)) for (const route of Object.values(pool)) {
    assert.notEqual(route.provider + '/' + route.modelId, key)
  }
  const all = Object.values(registry).flatMap(entry => entry.models)
  assert.equal(all.length, 1021)
  assert.equal(all.filter(m => m.selectable).length, 1013)
  assert.equal(Object.keys(removed).length, 255)
  assert.equal(Object.keys(MODEL_AUDIT_DATA.notices).length, 70)
})

test('eight new notices and updated Opus guidance remain selectable until the exact channel deadline', t => {
  replayDecember28Notices(t, 'antling')
  assert.equal(batch.lifecycle.length, 8)
  const opus = {key:'anthropic/claude-opus-4-5-20251101', date:'2027-01-22', replacement:'claude-opus-5-6', source:'https://platform.claude.com/docs/en/about-claude/model-deprecations'}
  for (const {key, date, replacement: original, source} of [...batch.lifecycle, opus]) {
    const replacement = key === 'antling/Ling-3.0-flash' ? 'Ling-3.3-flash' : original
    if (key === 'antling/Ling-3.0-flash') assert.equal(original, 'Ling-3.2-flash')
    const [provider, id] = split(key), deadline = Date.parse(date)
    assert.equal(find(provider, id).selectable, true, key)
    const notice = auditedModelLifecycle(provider, id, deadline - 1)
    assert.deepEqual([notice.state, notice.blocked, notice.stopDate, notice.replacement, notice.sourceUrl],
      ['scheduled', false, date, replacement, source], key)
    if (replacement) {
      const next = find(provider, replacement)
      assert.equal(next.selectable, true, key)
      assert.equal(notice.replacementDisplayName, next.label, key)
    }
    assert.equal(removedModel(provider, id, deadline - 1), null, key)
    assert.equal(auditedModelLifecycle(provider, id, deadline), null, key)
    assert.equal(removedModel(provider, id, deadline).replacementApiId, replacement, key)
  }
  const hy = find('tokenhub', 'hy4-flash')
  assert.equal(hy.label, 'Hy4.1 Flash')
  assert.deepEqual(hy.specifications.officialInputModalities, ['text', 'image'])
  assert.equal(hy.specifications.contextWindowTokens, 1000000)
  assert.equal(hy.specifications.maxOutputTokens, 64000)
})

test('TokenDance absence is reviewed against its exact protocol and roles, without promoting invalid or restricted routes', () => {
  const id = 'seed-2.0-code', sourceUrl = 'https://tokendance.space/gateway/v1/models'
  const entry = approved.models.find(m => m.id === id)
  assert.deepEqual([entry.selectedProtocol,entry.roles], ['openai:chat-completions',['main','optimize','vision']])
  assert.deepEqual(review.missingModels.filter(m => m.id === id), [{
    id, selectedProtocol:entry.selectedProtocol, roles:entry.roles, reviewedAt:'2026-12-25', sourceUrl,
    reason:'Absent from live public TokenDance gateway model list on 2026-12-25 with no official retirement announcement in changelog.md. Preserve history and presets while blocking runtime invocation until recovered or officially retired.',
  }])
  assert.deepEqual(find('tokendance',id).catalogPresence, {status:'absent',checkedAt:'2026-12-25',sourceUrl})
  assert.equal(removedModel('tokendance',id), null)
  assert.equal(december31Projection('catalog','kimi/kimi-k3.2-flash').before, null)
  assert.equal(find('kimi','kimi-k3.2-flash').selectable, true)
  for (const key of ['openai/gpt-6.2-cyber','fireworks/accounts/fireworks/routers/glm-5p3-flash-ultrafast','tokendance/seed-2.2-turbo','tokendance/deepseek-flash-latest']) {
    assert.equal(find(...split(key)), undefined, key)
  }
})
