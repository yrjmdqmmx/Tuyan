import { replayDecember28Notices } from '../test-support/catalog-history-20261231.mjs'
import { december31Projection } from '../test-support/retirement-projections.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { STATIC_MODEL_REGISTRY as registry } from '../apps/web/src/lib/staticModelCatalog.js'
import { MODEL_AUDIT_DATA, auditedModelLifecycle, removedModel } from '../apps/web/src/lib/modelAudit.js'
import { modelDeveloper } from '../apps/web/src/lib/modelPresentation.js'
import approved from '../config/tokendance/catalog.json' with { type: 'json' }
import review from '../config/tokendance/drift-review.json' with { type: 'json' }
import specifications from '../config/model-specifications.json' with { type: 'json' }
import { PLUS_MODEL_POOL } from '../packages/api/src/plus.mjs'
import batch from '../test-support/fixtures/catalog-20261228.json' with { type: 'json' }
import { buildTokenDanceDriftReport, tokenDanceDriftExitCode } from './check-tokendance-catalog.mjs'
import { loadCard } from './lib/model-card-audit.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const find = (provider, id) => registry[provider].models.find(model => model.id === id)

test('December 28 channel identities, capabilities, vendor filters and unknown output limits agree on all four cards', async () => {
  const card = await loadCard(root)
  assert.deepEqual(batch.models.map(m => m.provider + '/' + m.id), [
    'antling/Ling-3.3-flash', 'fireworks/accounts/fireworks/models/hy4p1-flash',
    'tokendance/hy4.1-flash', 'tokendance/ling-3.2-flash',
  ])
  const managed = Object.values(PLUS_MODEL_POOL).flatMap(pool => Object.values(pool))
  assert.equal(december31Projection('catalog','kimi/kimi-k3.2-flash').before, null)
  assert.equal(find('kimi','kimi-k3.2-flash').selectable, true)
  for (const { provider, id, label, vendor, protocol, input, output, source, context } of batch.models) {
    const model = find(provider, id)
    assert.deepEqual([model.label, model.vendorId, model.protocol, model.selectable], [label, vendor, protocol, true], id)
    assert.equal(modelDeveloper(provider, model).id, vendor)
    assert.notEqual(model.vendor, '开发方待确认')
    assert.deepEqual(model.roles, ['main', 'vision'])
    assert.deepEqual(model.inputModalities, input)
    assert.deepEqual(model.outputModalities, output)
    assert.equal(model.capabilities.referenceImages, true)
    assert.equal(managed.some(row => row.provider === provider && row.modelId === id), false)
    const entries = specifications.models.filter(m => m.provider === provider && m.modelId === id)
    assert.equal(entries.length, 1, id)
    const spec = entries[0].specifications
    assert.equal(entries[0].protocol, protocol)
    assert.equal(spec.checkedAt, '2026-12-28')
    assert.equal(spec.sourceUrls[0], source)
    assert.deepEqual(spec.officialInputModalities, input)
    assert.deepEqual(spec.officialOutputModalities, output)
    assert.equal(spec.contextWindowTokens, context)
    assert.equal(spec.maxOutputTokens, undefined)
    const { fields, sources, maxOutput } = card(provider, model)
    assert.equal(sources[0], source, id)
    assert.deepEqual(fields.inputModalities.value, input)
    assert.deepEqual(fields.outputModalities.value, output)
    assert.equal(fields.totalContextTokens.value, context)
    assert.equal(fields.maxOutputTokens.state, 'unknown')
    assert.equal(fields.maxOutputTokens.value, null)
    assert.equal(maxOutput, '未公布')
    if (provider === 'antling') {
      assert.equal(model.releasedAt, '2026-12-26')
      assert.deepEqual(fields.inputModalities.unsupportedModalities, ['video'])
    }
  }
  const models = Object.values(registry).flatMap(provider => provider.models)
  assert.equal(models.length, 1021)
  assert.equal(models.filter(model => model.selectable).length, 1013)
  assert.equal(Object.keys(MODEL_AUDIT_DATA.removed).length, 255)
  assert.equal(Object.keys(MODEL_AUDIT_DATA.notices).length, 70)
  for (const [provider, id] of [['fireworks', 'accounts/fireworks/models/hy4-flash'], ['tokendance', 'hy4-flash']]) {
    assert.equal(find(provider, id).selectable, true)
  }
  for (const [provider, id] of [['tokendance', 'seed-2.2-turbo'], ['openai', 'gpt-6.2-cyber']]) {
    assert.equal(find(provider, id), undefined)
  }
})

test('standard and VL notices preserve the same UTC+8 cutoff and distinct same-channel replacements', t => {
  replayDecember28Notices(t, 'antling')
  const stopDate = '2026-12-31T00:00:00+08:00', deadline = Date.parse(stopDate)
  for (const [id, replacement] of [['Ling-3.0-flash', 'Ling-3.3-flash'], ['Ling-3.0-flash-VL', 'Ling-3.2-flash']]) {
    const model = find('antling', id)
    assert.equal(model.selectable, true)
    assert.equal(model.expirationAt, stopDate)
    assert.equal(model.replacementModelId, replacement)
    const notice = auditedModelLifecycle('antling', id, deadline - 1)
    assert.equal(notice.stopDate, stopDate)
    assert.equal(notice.sourceUrl, 'https://developer.ant-ling.com/zh-CN/docs/models/deprecation/')
    assert.equal(notice.replacement, replacement)
    assert.equal(notice.replacementDisplayName, find('antling', replacement).label)
    assert.equal(removedModel('antling', id, deadline - 1), null)
    assert.equal(removedModel('antling', id, deadline).replacementApiId, replacement)
  }
})

test('December 28 TokenDance protocol sets coexist with the reviewed absence and missing-protocol quarantine', () => {
  const chat = 'openai:chat-completions'
  const expected = [
    ['hy4.1-flash', 'tencent', 1798192169, ['anthropic:messages', chat, 'openai:responses']],
    ['ling-3.2-flash', 'ant', 1798181940, ['anthropic:messages', chat]],
  ]
  for (const [id, vendor, created, protocols] of expected) {
    const entry = approved.models.find(row => row.id === id)
    assert.deepEqual([entry.reviewedAt, entry.vendorId, entry.created, entry.context_length], ['2026-12-28', vendor, created, 1000000])
    assert.deepEqual(entry.roles, ['main', 'optimize', 'vision'])
    assert.deepEqual(entry.supported_protocols, protocols)
    assert.equal(entry.selectedProtocol, chat)
    assert.deepEqual(entry.inputModalities, ['text', 'image', 'video'])
    assert.deepEqual(entry.outputModalities, ['text'])
  }
  const data = approved.models.filter(row => row.id !== 'seed-2.0-code')
  data.push({ id: 'seed-2.2-turbo', supported_protocols: null })
  const reports = [buildTokenDanceDriftReport(approved, { data }, review)]
  // Optional local replay of the full official response. CI needs no external files or network.
  if (process.env.TUYAN_TOKENDANCE_SNAPSHOT) {
    const replay = JSON.parse(execFileSync(process.execPath,
      ['scripts/check-tokendance-catalog.mjs', '--file', process.env.TUYAN_TOKENDANCE_SNAPSHOT], { cwd: root, encoding: 'utf8' }))
    assert.equal(replay.liveCount, 154)
    reports.push(replay)
  }
  for (const report of reports) {
    assert.equal(report.status, 'review')
    assert.equal(tokenDanceDriftExitCode(report), 0)
    assert.deepEqual(report.critical, { newMissingModels: [], selectedProtocolMissing: [], contextReductions: [] })
    assert.ok(report.knownMissingModels.includes('seed-2.0-code'))
    assert.deepEqual(report.quarantinedInvalidModels, [{ id: 'seed-2.2-turbo', field: 'supported_protocols', reason: 'missing' }])
    for (const [id] of expected) assert.ok(!report.newModels.includes(id) && !report.missingModels.includes(id))
  }
})
