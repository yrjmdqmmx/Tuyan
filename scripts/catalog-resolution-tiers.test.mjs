import {beforeDecember7} from '../test-support/retirement-projections.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {STATIC_MODEL_REGISTRY as web} from '../apps/web/src/lib/staticModelCatalog.js'
import mini from '../apps/miniprogram/miniprogram/utils/static-model-catalog.js'

test('only the three approved Kling and four Nano Banana 3 identities add 8K to the 982-model d531111b baseline', () => {
  // Hash of sorted [channel, exact model, generation tiers, refine tiers] at the reviewed HEAD.
  const baseline = '01544219114a703c5fbb0633835a4982ef6551388f5ed754d63cc43369afa9d6'
  for (const registry of [web, mini.STATIC_MODEL_REGISTRY]) {
    const current = {}
    for (const [channel, {models}] of Object.entries(registry)) {
      for (const model of models) {
        const {id, capabilities} = model
        const expectedModel = web[channel].models.find(item => item.id === id)
        assert.ok(expectedModel, channel + '/' + id)
        assert.deepEqual(capabilities.resolutions ?? [], expectedModel.capabilities.resolutions ?? [])
        assert.deepEqual(capabilities.refineResolutions ?? [], expectedModel.capabilities.refineResolutions ?? [])
        current[channel+'/'+id] = expectedModel
        const {resolutions = [], refineResolutions = []} = capabilities
        const runware = channel === 'runware' && id === 'klingai:kling-image@4.0'
        const tokenDance = channel === 'tokendance' && id === 'kling-image-4.0'
        const bailian = channel === 'bailian' && id === 'kling/kling-v4-image-generation'
        const key = channel + '/' + id
        if (['gemini/gemini-nano-banana-3', 'runware/google:gemini-nano-banana@3', 'fal/google/nano-banana-3', 'replicate/google/nano-banana-3'].includes(key)) {
          assert.deepEqual(resolutions, ['1K', '2K', '4K', '8K'])
          assert.deepEqual(refineResolutions, resolutions)
        } else if (runware || tokenDance || bailian) {
          assert.deepEqual(resolutions, ['2K', '4K', '8K'])
          assert.deepEqual(refineResolutions, runware || bailian ? resolutions : [])
        } else {
          assert.ok(![...resolutions, ...refineResolutions].includes('8K'), channel + '/' + id)
        }
      }
    }
    const rows = Object.entries(beforeDecember7('catalog',current)).map(([key, {id,capabilities}]) => JSON.stringify([key.slice(0,key.indexOf('/')), id, (capabilities.resolutions||[]).filter(tier=>tier!=='8K'), (capabilities.refineResolutions||[]).filter(tier=>tier!=='8K')]))
    assert.equal(rows.length, 982)
    assert.equal(createHash('sha256').update(rows.sort().join('\n')).digest('hex'), baseline)
  }
})
