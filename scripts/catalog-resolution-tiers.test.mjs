import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {STATIC_MODEL_REGISTRY as web} from '../apps/web/src/lib/staticModelCatalog.js'
import mini from '../apps/miniprogram/miniprogram/utils/static-model-catalog.js'

test('only the two approved Kling identities add 8K to the 982-model d531111b baseline', () => {
  // Hash of sorted [channel, exact model, generation tiers, refine tiers] at the reviewed HEAD.
  const baseline = '01544219114a703c5fbb0633835a4982ef6551388f5ed754d63cc43369afa9d6'
  for (const registry of [web, mini.STATIC_MODEL_REGISTRY]) {
    const rows = []
    for (const [channel, {models}] of Object.entries(registry)) {
      for (const {id, capabilities} of models) {
        const {resolutions = [], refineResolutions = []} = capabilities
        const runware = channel === 'runware' && id === 'klingai:kling-image@4.0'
        const tokenDance = channel === 'tokendance' && id === 'kling-image-4.0'
        if (runware || tokenDance) {
          assert.deepEqual(resolutions, ['2K', '4K', '8K'])
          assert.deepEqual(refineResolutions, runware ? resolutions : [])
        } else {
          assert.ok(![...resolutions, ...refineResolutions].includes('8K'), channel + '/' + id)
        }
        rows.push(JSON.stringify([channel, id, resolutions.filter(tier => tier !== '8K'),
          refineResolutions.filter(tier => tier !== '8K')]))
      }
    }
    assert.equal(rows.length, 982)
    assert.equal(createHash('sha256').update(rows.sort().join('\n')).digest('hex'), baseline)
  }
})
