// These test processes replay the last documented wire behavior of retired
// routes. Production and the current retirement tests never load this fixture.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AUDITED_CHANNEL_CONTRACTS } from '../../../../packages/api/src/audited-channel-data.js'
import { THINKING_PROFILES } from '../../../../packages/api/src/thinking-data.js'
const { contracts, profiles } = JSON.parse(readFileSync(new URL('../../../../test-support/fixtures/catalog-history-20261231.json', import.meta.url), 'utf8'))
for (const key of Object.keys(contracts)) assert.equal(AUDITED_CHANNEL_CONTRACTS[key], undefined)
Object.assign(AUDITED_CHANNEL_CONTRACTS, contracts)
THINKING_PROFILES.push(...profiles)
