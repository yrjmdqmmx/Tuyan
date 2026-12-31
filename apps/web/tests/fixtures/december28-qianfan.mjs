// Load the frozen console data before the Web module indexes its profiles.
// This process exercises only the pre-retirement switch and save/load behavior.
import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
import { runtimeThinkingProfile } from '../../../../scripts/lib/runtime-thinking-profile.mjs'
import history from '../../../../test-support/fixtures/catalog-history-20261231.json' with { type:'json' }

const thinking = new URL('../../src/lib/thinking.js', import.meta.url).href
const prior = history.profiles.filter(p => p.provider === 'qianfan').map(runtimeThinkingProfile)
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context)
    if (url !== thinking) return result
    const source = String(result.source)
    const declaration = /^export const THINKING_PROFILES = unpackThinkingProfiles\(.*\)$/m
    assert.match(source, declaration)
    return {...result, source:source.replace(declaration, line => line + '.concat(' + JSON.stringify(prior) + ')')}
  },
})
