// Only imported by the original October regression files. Node isolates test
// files. Load profiles before thinking.ts builds its private ID index.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AUDITED_CHANNEL_CONTRACTS } from '../../../../packages/api/src/audited-channel-data.js'
import { IMAGE_CHANNEL_ROUTES } from '../../../../packages/api/src/image-channel-routes.js'
import { THINKING_PROFILES } from '../../../../packages/api/src/thinking-data.js'

const history = JSON.parse(readFileSync(new URL('../../../../test-support/fixtures/october-transports-e13f73f5.json', import.meta.url),'utf8'))
const retired = JSON.parse(readFileSync(new URL('../../../../config/removed-models.json', import.meta.url),'utf8'))
for (const key of Object.keys(history.models)) {
  assert.ok(retired[key], key)
  assert.equal(AUDITED_CHANNEL_CONTRACTS[key], undefined, key)
  assert.equal(IMAGE_CHANNEL_ROUTES[key], undefined, key)
}
export function replayReplicateContracts() {
  Object.assign(AUDITED_CHANNEL_CONTRACTS, history.AUDITED_CHANNEL_CONTRACTS)
}
export function replayTogetherRoute() {
  Object.assign(IMAGE_CHANNEL_ROUTES, history.IMAGE_CHANNEL_ROUTES)
}
THINKING_PROFILES.push(...history.profiles)

export function replayCatalog(live: any) {
  const registry = structuredClone(live)
  for (const [key, model] of Object.entries(history.models)) {
    const provider = key.split('/')[0]
    assert.ok(!registry[provider].models.some((row: any) => provider + '/' + row.id === key), key)
    registry[provider].models.push(model)
  }
  return registry
}
