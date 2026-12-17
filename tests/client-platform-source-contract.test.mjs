import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
}

const webJobs = source('packages/api/src/jobs.js')
assert.match(webJobs, /const CLIENT_PLATFORM = 'web'/)
assert.match(webJobs, /clientPlatform: CLIENT_PLATFORM/)
const types = source('packages/types/src/index.ts')
assert.match(types, /export type ActiveClientPlatform = "web";/)
assert.match(types, /export type HistoricalClientPlatform = ActiveClientPlatform \| "miniprogram" \| "desktop" \| "android" \| "ios" \| "windows" \| "macos" \| "harmony";/)
assert.match(types, /export type PaperBananaClientPlatform = HistoricalClientPlatform;/)

const core = source('apps/paperbanana-api/runtime/handler.ts')
assert.match(core, /type ClientPlatform = 'web' \| 'miniprogram' \| 'android' \| 'ios' \| 'windows' \| 'macos' \| 'harmony'/)
assert.match(core, /clientPlatform:\s*normalizeClientPlatform\(body\.clientPlatform\)/)
assert.match(core, /const clientPlatform = normalizeClientPlatform\(job\.clientPlatform\) \|\| normalizeClientPlatform\(job\.client_platform\)/)
assert.match(core, /clientPlatform,\s*client_platform:\s*clientPlatform/)
assert.match(core, /Invalid clientPlatform/)

console.log('client-platform-source-contract.test.mjs passed')
