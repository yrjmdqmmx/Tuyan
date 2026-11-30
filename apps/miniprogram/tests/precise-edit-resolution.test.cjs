const assert = require('node:assert/strict')
const test = require('node:test')
const {loadComponent} = require('./helpers/component.cjs')
const {STATIC_MODEL_REGISTRY} = require('../miniprogram/utils/static-model-catalog.js')
const {RESOLUTION_OPTIONS} = require('../miniprogram/utils/constants.js')
const {normalizeJob} = require('../miniprogram/utils/jobs.js')

test('Precise Edit uses 自动 in native picker options and records while retaining the stored tier', () => {
  const {instance} = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js', {
    '../../utils/model-registry-store': {getModelRegistryState: () => ({registry:{providers:STATIC_MODEL_REGISTRY}})},
  })
  const image = {accessProvider:'runware', modelId:'ideogram:4.6@precise-edit'}
  const text = {accessProvider:'runware', modelId:'openai:gpt@6.2-astra'}
  instance.properties.purpose = 'refine'
  instance.properties.settings = {configurationMode:'advanced', modelRoutes:{image, main:text, vision:text},
    outputFormat:'png', aspectRatio:'auto', imageSize:'2K'}
  instance.resetDraft()
  const option = {value:'auto', label:'自动'}
  assert.deepEqual(instance.data.resolutionOptions, [option])
  instance.onResolutionChange({detail:{value:instance.data.resolutionIndex}})
  assert.equal(instance.data.draft.imageSize, 'auto')
  assert.deepEqual(RESOLUTION_OPTIONS.find(row => row.value === 'auto'), option)
  for (const record of [{image_size:'auto'}, {imageSize:'auto'}]) {
    const job = normalizeJob(record)
    assert.equal(job.image_size, 'auto')
    assert.equal(job.image_size_text, '自动')
  }
})

test('native image settings keep Kling 8K only for supported operations', () => {
  for (const [accessProvider,modelId,purpose,tiers] of [
    ['runware','klingai:kling-image@4.0','generate',['2K','4K','8K']],
    ['runware','klingai:kling-image@4.0','refine',['2K','4K','8K']],
    ['tokendance','kling-image-4.0','generate',['2K','4K','8K']],
    ['tokendance','kling-image-4.0-long-image','generate',['1K','2K']],
  ]) {
    const {instance} = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js', {
      '../../utils/model-registry-store': {getModelRegistryState: () => ({registry:{providers:STATIC_MODEL_REGISTRY}})},
    })
    const text = {accessProvider:'runware', modelId:'openai:gpt@6.2-astra'}
    instance.properties.purpose = purpose
    instance.properties.settings = {configurationMode:'advanced', modelRoutes:{main:text,vision:text,image:{accessProvider,modelId}},
      outputFormat:'png', aspectRatio:'auto', imageSize:'2K'}
    instance.resetDraft()
    assert.deepEqual(instance.data.resolutionOptions.map(row => row.value),tiers)
    instance.onResolutionChange({detail:{value:tiers.length-1}})
    assert.equal(instance.data.draft.imageSize,tiers.at(-1))
  }
})
