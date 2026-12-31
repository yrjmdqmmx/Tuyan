import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import {cleanup, render, within} from '@testing-library/react'
import fixture from '../../../test-support/fixtures/catalog-20261207.json' with {type:'json'}
import december8 from '../../../test-support/fixtures/catalog-20261208.json' with {type:'json'}
import december21 from '../../../test-support/fixtures/catalog-20261221.json' with {type:'json'}
import december14 from '../../../test-support/fixtures/catalog-20261214.json' with {type:'json'}
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {auditedModelLifecycle, removedModel} from '../src/lib/modelAudit.js'
import {modelRetiredFromCatalog} from '../src/lib/modelRegistry.js'
import {modelOption} from '../src/workspace/workspaceModels.js'
import {WorkspaceModelManager} from '../src/workspace/WorkspaceModelPanels.jsx'

const parts = key => [key.slice(0,key.indexOf('/')),key.slice(key.indexOf('/')+1)]
const noon = Date.parse('2026-12-07T12:00:00+08:00')
const limits = new Map([[262144,'≈ 262K tokens'],[524288,'≈ 524K tokens'],[1048576,'≈ 1M tokens'],[1024000,'≈ 1M tokens'],[1000000,'1M tokens'],[128000,'128K tokens'],[64000,'64K tokens'],[256000,'256K tokens'],[131072,'≈ 131K tokens']])
// December 8 deliberately advanced these December 7 identities; every other row keeps its December 7 facts.
const december8Replacements = new Map([['qianfan/glm-5.1','glm-5.4'],['qianfan/glm-5.2','glm-5.4']])
import december31 from '../../../test-support/fixtures/catalog-20261231.json' with {type:'json'}
const december31Retired = new Map(december31.removed.map(row => [row.key, row]))
const december8Retired = new Map(december8.removed.map(row => [row.key, row]))
// December 14 retired eight OpenAI and three Together identities that December 7 had scheduled.
const december21Retired = new Map(december21.removed.map(row => [row.key, row]))
const december14Retired = new Map(december14.removed.map(row => [row.key, row]))

test('GLM-5.4 never inherits token limits or input support from its namesake on another channel', () => {
  const fields = provider => modelCardSpecifications(provider,catalog[provider].models.find(row=>row.id==='glm-5.4')).fields
  const direct = fields('zhipu'), reseller = fields('tokenhub'), router = fields('tokendance')
  assert.deepEqual(direct.inputModalities.value,['text','image','video','file'])
  assert.equal(direct.totalContextTokens.value,1048576)
  assert.equal(reseller.totalContextTokens.value,1000000)
  assert.equal(reseller.maxOutputTokens.value,128000)
  assert.equal(router.maxOutputTokens.state,'unknown')
  for (const field of [router.inputModalities,reseller.inputModalities]) assert.equal(field.state,'unknown')
})

test('December 7 removed pairs retain exact saved identities, guidance and replacement hints', context => {
  context.mock.method(Date,'now',()=>noon)
  assert.equal(fixture.removed.length,13)
  for (const {key,replacement,source} of fixture.removed) {
    const [provider,id] = parts(key)
    assert.equal(catalog[provider].models.some(model=>model.id===id),false,key)
    const tombstone = removedModel(provider,id)
    assert.equal(tombstone.sourceUrl,source,key)
    assert.equal(tombstone.replacementApiId ?? null,december8Replacements.get(key) ?? replacement,key)
    const entry = {id:'saved',connectionId:'connection',modelId:id}
    const library = {connections:[{provider,id:'connection',hasCredential:true}],models:[entry]}
    const original = structuredClone(library)
    assert.match(modelOption(entry,library,{providers:catalog},'main','svg').reason,/原型号已不可用，请重新选择/,key)
    assert.deepEqual(library,original,key)
  }
})

test('December 7 cutoffs keep their timezone and exact replacement identity', () => {
  assert.equal(fixture.lifecycle.length,56)
  for (const {key,date,replacement} of fixture.lifecycle) {
    const [provider,id] = parts(key)
    const model = catalog[provider].models.find(row=>row.id===id)
    const cutoff = Date.parse(date)
    if (december31Retired.has(key) || december21Retired.has(key) || december8Retired.has(key) || december14Retired.has(key)) {
      // The passed cutoff moved this identity to the removed table with the same reviewed date and source.
      const retired = december31Retired.get(key) || december21Retired.get(key) || december8Retired.get(key) || december14Retired.get(key), tombstone = removedModel(provider,id)
      assert.equal(model,undefined,key)
      assert.equal(retired.date,date.slice(0,10),key)
      assert.equal(tombstone.stopDate,date.slice(0,10),key)
      assert.equal(tombstone.replacementApiId ?? null,december8Replacements.get(key) ?? replacement,key)
      assert.equal(auditedModelLifecycle(provider,id,cutoff-1),null,key)
      continue
    }
    assert.equal(model.expirationDate,date.slice(0,10),key)
    assert.equal(modelRetiredFromCatalog(model,cutoff-1),false,key)
    assert.equal(modelRetiredFromCatalog(model,cutoff),true,key)
    if (december8Replacements.has(key)) assert.equal(replacement,null,key)
    assert.equal(auditedModelLifecycle(provider,id,cutoff-1)?.replacement ?? null,december8Replacements.get(key) ?? replacement,key)
  }
})

test('December 7 renders selectable cards with channel-specific limits, evidence and unknowns', context => {
  context.mock.method(Date,'now',()=>noon)
  context.after(cleanup)
  assert.equal(fixture.models.length,15)
  for (const original of fixture.models) {
    // December 8 replaced Qwen4-35B-A3B's release-summary facts with its dedicated page.
    const updated = december8.updated.find(next => next.provider === original.provider && next.id === original.id)
    const refreshed = december21.updated.find(next => next.provider === original.provider && next.id === original.id)
    const row = refreshed || updated || original, checkedAt = refreshed ? '2026-12-21' : updated ? '2026-12-08' : '2026-12-07'
    const {provider,id,context:window,maxOutput} = row
    const model = catalog[provider].models.find(model=>model.id===id)
    assert.equal(model.label,provider==='tokendance'?row.label.split(': ')[1]:row.label,id)
    assert.equal(model.selectable,true,id)
    const card = modelCardSpecifications(provider,model)
    assert.equal(card.checkedAt, checkedAt, id)
    for (const fact of Object.values(card.fields)) if (fact.state === 'known') assert.equal(fact.verifiedAt, checkedAt, id)
    assert.deepEqual(card.fields.inputModalities.value ?? [],row.input,id)
    assert.deepEqual(card.fields.outputModalities.value ?? [],row.output,id)
    assert.equal(card.fields.totalContextTokens.value,window,id)
    assert.equal(card.fields.maxOutputTokens.value,maxOutput,id)
    assert.ok(model.specifications.sourceUrls.includes(row.source),id)
    if (['zhipu','minimax','together','bfl','ideogram'].includes(provider)) {
      const documentation = row.source.replace(/\.md$/, '')
      assert.equal(model.specifications.sourceUrls[0],documentation,id)
      assert.ok(card.sources.includes(documentation),id)
    }
    const registry = {providers:{[provider]:{...catalog[provider],models:[model]}}}
    const view = render(React.createElement(WorkspaceModelManager,{models:{registry,library:{connections:[],models:[]},ready:true,registryStatus:'ready'}}))
    const article = within(view.getByRole('article'))
    if (provider === 'tokendance') {
      const changelog = 'https://tokendance.space/docs/changelog'
      assert.equal(card.sources[0], changelog, id)
      assert.equal(article.getByRole('link', {name:'渠道资料 · TokenDance · 渠道变更记录'}).getAttribute('href'), changelog, id)
    }
    const missing = row.output.includes('image') ? '不适用' : '未公布'
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent,limits.get(window) ?? missing,id)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent,limits.get(maxOutput) ?? missing,id)
    assert.equal(article.getByRole('button',{name:/^添加 /}).disabled,false,id)
    view.unmount()
  }
})

test('all eleven OpenAI replacement updates retain the model document and a separate retirement link across cutoff', t => {
  const clock = t.mock.method(Date, 'now')
  const records = fixture.lifecycle.filter(row => row.key.startsWith('openai/'))
  assert.equal(records.length, 11)
  // Eight of them passed their December 11 cutoff and are now December 14 tombstones in the Web catalog.
  const retired = records.filter(row => december14Retired.has(row.key))
  assert.deepEqual(retired.map(row => row.key), ['openai/gpt-5', 'openai/gpt-5-2025-08-07', 'openai/gpt-5-pro', 'openai/gpt-5-pro-2025-10-06', 'openai/o3', 'openai/o3-2025-04-16', 'openai/o3-pro', 'openai/o3-pro-2025-06-10'])
  clock.mock.mockImplementation(() => Date.parse('2026-12-14T12:00:00+08:00'))
  for (const {key, date, replacement} of retired) {
    const [, id] = parts(key), removal = december14Retired.get(key)
    assert.equal(catalog.openai.models.some(model => model.id === id), false, key)
    assert.equal(removal.date, date, key)
    assert.equal(removal.replacement, replacement, key)
    assert.equal(removedModel('openai', id).sourceUrl, removal.source, key)
    assert.equal(removedModel('openai', id).replacementApiId, replacement, key)
  }
  for (const {key, date, displaySource} of records.filter(row => !december14Retired.has(row.key))) {
    const [, id] = parts(key)
    const page = 'https://developers.openai.com/api/docs/models/' + id.replace(/-20\d\d-\d\d-\d\d$/, '')
    for (const offset of [-1, 0]) {
      clock.mock.mockImplementation(() => Date.parse(date) + offset)
      const web = modelCardSpecifications('openai', {id})
      assert.equal(web.sources[0], page, key)
      assert.ok(web.lifecycleSources.includes(displaySource), key)
      assert.equal(Boolean(web.lifecycle), offset < 0, key)
    }
  }
})
