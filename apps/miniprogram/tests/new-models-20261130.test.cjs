const assert = require('node:assert/strict')
const test = require('node:test')
const {STATIC_MODEL_REGISTRY} = require('../miniprogram/utils/static-model-catalog.js')
const {normalizeModelRegistry} = require('../miniprogram/utils/model-registry.js')
const additions = require('../../../test-support/fixtures/new-models-20261130.json')

test('November 30 reviewed entries retain their IDs and availability in the compiled Mini catalog', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+08:00'))
  const providers = {...STATIC_MODEL_REGISTRY, openrouter: STATIC_MODEL_REGISTRY.openai}
  const registry = normalizeModelRegistry({registryVersion:'offline', routeContractVersion:1, supportsModelRoutes:true, providers})
  for (const {provider, id} of additions) {
    const entry = registry.providers[provider]
    const model = entry.models.find(model => model.id === id)
    assert.ok(model, provider + '/' + id)
    assert.equal(model.selectable, true, id)
    if (id === 'ideogram:4.6@precise-edit') {
      assert.equal(model.capabilities.imageGeneration, false)
      assert.equal(model.capabilities.imageEditing, true)
      assert.deepEqual(model.capabilities.refineResolutions, ['auto'])
    }
  }
})
