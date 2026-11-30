const assert = require('node:assert/strict')
const test = require('node:test')
const {loadComponent} = require('./helpers/component.cjs')
const {STATIC_MODEL_REGISTRY} = require('../miniprogram/utils/static-model-catalog.js')
const {normalizeModelRegistry} = require('../miniprogram/utils/model-registry.js')
const additions = require('../../../test-support/fixtures/new-models-20261130.json')

test('November 30 directory-only entries remain visible and disabled in the compiled Mini picker', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T12:00:00+08:00'))
  const providers = {...STATIC_MODEL_REGISTRY, openrouter: STATIC_MODEL_REGISTRY.openai}
  const registry = normalizeModelRegistry({registryVersion:'offline', routeContractVersion:1, supportsModelRoutes:true, providers})
  for (const {provider, id} of additions.filter(row => !row.selectable)) {
    const entry = registry.providers[provider]
    const model = entry.models.find(model => model.id === id)
    const {instance, events} = loadComponent('components/model-picker/model-picker.js')
    instance.getRegistry = () => ({...registry, providers:{[provider]:{...entry, models:[model]}}})
    Object.assign(instance.properties, {role:model.roles[0], outputFormat:'png', selectedProvider:provider, selectedModel:id})
    instance.resetFlow()
    instance.selectProvider({currentTarget:{dataset:{provider}}})
    instance.selectVendor({currentTarget:{dataset:{vendor:instance.data.vendorCards[0].vendor}}})
    const [card] = instance.data.visibleCompatibleModels
    assert.equal(card.id, id)
    assert.equal(card.disabled, true, id)
    assert.equal(card.disabledReason, '在线目录已发现；此型号的调用适配尚未核对', id)
    if (provider === 'runware' && id === 'ideogram:4.6@precise-edit') {
      assert.match(card.availabilityNotes, /8192×8192 像素，输出保留源图尺寸/)
      assert.match(card.availabilityNotes, /仅图像编辑/)
      assert.doesNotMatch(card.capabilityText, /生图/)
      assert.deepEqual(card.specRows.slice(2, 4).map(row => row.value), ['不适用', '不适用'])
    }
    instance.choose({currentTarget:{dataset:{model:id}}})
    assert.ok(!events.some(event => event.name === 'select'), id)
  }
})
