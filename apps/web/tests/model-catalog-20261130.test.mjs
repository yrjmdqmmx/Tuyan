import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {render,cleanup} from '@testing-library/react'
import {ModelSpecifications} from '../src/components/ModelSpecifications.jsx'
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {auditedModelLifecycle,removedModel} from '../src/lib/modelAudit.js'
import {modelOption} from '../src/workspace/workspaceModels.js'

import {modelRetiredFromCatalog} from '../src/lib/modelRegistry.js'
import november30 from '../../../config/channel-audit/retirements-20261130.json' with {type:'json'}
import december14 from '../../../test-support/fixtures/catalog-20261214.json' with {type:'json'}
// December 14 moved the passed Together and Runware November 30 notices into the removed table.
const december14Removed = new Set(december14.removed.map(row => row.key))

for (const [provider, id, date] of [
  ['gemini', 'gemini-2.5-flash', '2026-12-01'],
  ['gemini', 'gemini-2.5-pro', '2026-12-01'],
  ['siliconflow', 'XingChenAGI/Xing4.0-29B', '2026-12-04'],
  ['runware', 'openai:gpt@5-mini', '2026-12-11'],
]) {
  test(`saved ${provider}/${id} becomes unavailable at 08:00 Shanghai on ${date}`, t => {
    t.after(cleanup)
    const entry = {id:'saved', connectionId:'c', modelId:id}
    const library = {connections:[{id:'c', provider, hasCredential:true}], models:[entry]}
    const original = structuredClone(library)
    const option = () => modelOption(entry, library, {providers:catalog}, 'main', 'svg')
    const cutoff = Date.parse(date + 'T08:00:00+08:00')
    const clock = t.mock.method(Date, 'now', () => Date.parse('2026-11-30T23:59:59+08:00'))
    // December 14 retired Runware GPT-5 Mini on the same reviewed date, so all four are tombstones now.
    if (provider === 'runware') assert.ok(december14Removed.has(provider + '/' + id))
    const tombstone = removedModel(provider, id)
    assert.equal(tombstone.stopDate, date)
    assert.equal(Date.parse(tombstone.stopDate), cutoff)
    for (const instant of [cutoff - 1, cutoff]) {
      clock.mock.mockImplementation(() => instant)
      assert.equal(catalog[provider].models.some(row => row.id === id), false)
      assert.equal(auditedModelLifecycle(provider, id), null)
      assert.match(option().reason, /原型号已不可用，请重新选择/)
    }
    if (provider === 'runware') assert.equal(option().reason, 'GPT-5 Mini：原型号已不可用，请重新选择。推荐：GPT-5.4 Mini')
    assert.deepEqual(library, original)
  })
}

test('all November 30 notices use the reviewed cutoffs and preserve other channels', () => {
  for (const {provider,id,date,source} of november30.upcoming) {
    const stop = Date.parse(date + 'T00:00:00Z')
    if (['gemini/gemini-2.5-flash', 'gemini/gemini-2.5-pro', 'siliconflow/XingChenAGI/Xing4.0-29B',
      'openai/gpt-image-1.5', 'openai/gpt-image-1-mini', 'openai/chatgpt-image-latest', 'runware/openai:4@1', 'runware/openai:1@2'].includes(provider + '/' + id)
      || december14Removed.has(provider + '/' + id)) {
      assert.equal(catalog[provider].models.some(row => row.id === id), false)
      assert.equal(Date.parse(removedModel(provider, id, stop).stopDate), stop)
      assert.equal(auditedModelLifecycle(provider, id, stop - 1), null)
      continue
    }
    assert.equal(auditedModelLifecycle(provider, id, stop - 1).sourceUrl, source)
    const model = catalog[provider].models.find(m => m.id === id)
    assert.equal(modelRetiredFromCatalog(model, stop - 1), false)
    assert.equal(modelRetiredFromCatalog(model, stop), true)
    assert.equal(removedModel(provider, id, stop - 1), null)
    assert.equal(removedModel(provider, id, stop).stopDate, date)
  }
  const day = Date.parse('2026-12-12T12:00:00+08:00')
  assert.equal(removedModel('openrouter', 'google/gemini-2.5-flash', day), null)
  const other = catalog.replicate.models.find(m => m.id === 'google/gemini-2.5-flash')
  assert.equal(other.selectable, true)
  assert.equal(other.expirationDate, null)
  assert.equal(removedModel('replicate', other.id, day), null)
  for (const id of ['MiniMax-M2','MiniMax-M2.1','MiniMax-M2.1-highspeed']) {
    assert.equal(catalog.minimax.models.some(m => m.id === id), false)
    assert.equal(removedModel('minimax',id,day).replacementApiId, 'MiniMax-M3.1-Flash')
  }
})

test('Anthropic cards render exact output limits with the model overview source', t => {
  t.mock.method(Date,'now',() => Date.parse('2026-11-30T10:00:00+08:00'))
  t.after(cleanup)
  for (const [tokens, ids] of [
    [128000, ['claude-opus-5','claude-sonnet-5','claude-fable-5','claude-opus-4-8','claude-opus-4-7','claude-sonnet-4-6','claude-opus-4-6']],
    [64000, ['claude-opus-4-5-20251101','claude-haiku-4-5-20251001']],
  ]) for (const id of ids) {
    const model = catalog.anthropic.models.find(m => m.id === id)
    const card = modelCardSpecifications('anthropic',model)
    assert.equal(card.fields.maxOutputTokens.value,tokens)
    assert.equal(card.fields.maxOutputTokens.sourceUrl,'https://platform.claude.com/docs/en/about-claude/models/overview')
    const view = render(React.createElement(ModelSpecifications,{provider:'anthropic',model}))
    const output = view.getByText('最大输出').closest('div').querySelector('dd')
    assert.equal(output.textContent, tokens / 1000 + 'K tokens')
    assert.equal(output.title, tokens.toLocaleString('en-US') + ' tokens')
    view.unmount()
  }
  // Inkling 2 Small replaced the retired Inkling on December 14; Together still publishes no output limit.
  const unknown = catalog.together.models.find(m => m.id === 'thinkingmachines/Inkling-2-Small')
  const card = modelCardSpecifications('together',unknown)
  assert.equal(card.fields.maxOutputTokens.state,'unknown')
  assert.equal(card.maxOutput,'未公布')
})


test('existing OpenAI and Qianfan deadlines keep their original cutoffs', () => {
  // The twelve December 11 OpenAI shutdowns are December 14 tombstones with that exact stop date.
  const retired = december14.removed.filter(row => row.key.startsWith('openai/'))
  assert.equal(retired.length, 12)
  for (const {key, date} of retired) {
    const id = key.slice('openai/'.length)
    assert.equal(date, '2026-12-11', key)
    assert.equal(catalog.openai.models.some(model => model.id === id), false, key)
    assert.equal(removedModel('openai', id).stopDate, '2026-12-11', key)
  }
  assert.equal(catalog.openai.models.filter(model => model.expirationDate === '2026-12-11').length, 0)
  // The bare GPT-4o / GPT-4.1 aliases now share their dated snapshots' January 14 cutoff.
  const openai = catalog.openai.models.filter(model => model.expirationDate === '2027-01-14')
  assert.equal(openai.length, 9)
  for (const model of openai) {
    const stop = Date.parse('2027-01-14T08:00:00+08:00')
    assert.equal(model.replacementModelId, 'gpt-6-luna', model.id)
    assert.equal(modelRetiredFromCatalog(model, stop - 1), false, model.id)
    assert.equal(modelRetiredFromCatalog(model, stop), true, model.id)
  }
  const stop = Date.parse('2026-12-04T00:00:00+08:00')
  const id = 'deepseek-v4-flash-0731'
  assert.equal(Date.parse(removedModel('qianfan', id, stop - 1).stopDate), stop)
  assert.equal(removedModel('qianfan', id, stop).replacementApiId, 'deepseek-v4.1-flash-1017')
})
