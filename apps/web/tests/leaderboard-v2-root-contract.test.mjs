import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8')
const publicEntry = readFileSync(new URL('../src/publicEntry.jsx', import.meta.url), 'utf8')
const rootUrl = new URL('../src/components/LeaderboardRoot.jsx', import.meta.url)

test('every leaderboard route boots the new workspace and reuses its account session', () => {
  for (const entry of [main, publicEntry]) {
    assert.match(entry, /WorkspaceRoot/u)
    assert.doesNotMatch(entry, /LeaderboardRoot|LeaderboardSessionProvider/u)
  }
  const embedded = readFileSync(new URL('../src/workspace/WorkspaceLeaderboard.jsx', import.meta.url), 'utf8')
  assert.match(embedded, /LeaderboardSessionProvider/u)
  assert.match(embedded, /authEnabled=\{false\}/u)
  assert.doesNotMatch(main.slice(main.indexOf('createRoot(document')), /leaderboardRoute\.methodology\s*\?/u)
})

test('unified leaderboard header owns auth, account, feedback, and sign-out controls', () => {
  assert.equal(existsSync(rootUrl), true)
  const source = readFileSync(rootUrl, 'utf8')
  assert.match(source, /BenchmarkSiteHeader/u)
  assert.match(source, /AuthPanel/u)
  assert.match(source, /AuthUnavailablePanel/u)
  assert.match(source, /AccountSettingsDialog/u)
  assert.match(source, /lazy\(\(\)\s*=>\s*import\('\.\/AccountSettingsDialog\.jsx'\)\)/u)
  assert.match(source, /FeedbackDialog/u)
  assert.match(source, /authClient\.signOut/u)
  assert.doesNotMatch(source, /clearPrivateWorkspace/u)
})
