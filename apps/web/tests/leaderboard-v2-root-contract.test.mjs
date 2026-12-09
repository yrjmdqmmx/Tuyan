import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = relativePath => readFileSync(new URL(relativePath, import.meta.url), 'utf8')
const main = read('../src/main.jsx')
const publicEntry = read('../src/publicEntry.jsx')

test('every leaderboard route boots the new workspace and reuses its account session', () => {
  for (const entry of [main, publicEntry]) {
    assert.match(entry, /WorkspaceRoot/u)
    assert.doesNotMatch(entry, /LeaderboardSessionProvider/u)
  }
  const embedded = read('../src/workspace/WorkspaceLeaderboard.jsx')
  assert.match(embedded, /LeaderboardSessionProvider/u)
  assert.match(embedded, /authEnabled=\{false\}/u)
  assert.doesNotMatch(main.slice(main.indexOf('createRoot(document')), /leaderboardRoute\.methodology\s*\?/u)
})

// The standalone site shell (header, auth/account dialogs and feedback) is
// retired with its unused helpers; restoring one would ship a second login path.
test('retired standalone shell modules stay removed', () => {
  for (const file of [
    'components/LeaderboardRoot.jsx', 'components/ChangelogRoot.jsx', 'components/PageNavigation.jsx',
    'components/AuthUnavailablePanel.jsx', 'components/authUnavailablePanel.css', 'components/leaderboard-mobile.css',
    'components/AdminFeedbackTable.jsx', 'components/AdminUsersTable.jsx', 'components/adminTables.css',
    'components/ExampleTemplates.jsx', 'components/exampleTemplates.css', 'workspace/WorkspaceLocalDrafts.jsx',
  ]) assert.equal(existsSync(new URL(`../src/${file}`, import.meta.url)), false, file)
})

test('the workspace, not the leaderboard, owns sign-in, account and sign-out', () => {
  const embedded = read('../src/workspace/WorkspaceLeaderboard.jsx')
  // The provider is keyed by account and seeded from the workspace session.
  assert.match(embedded, /<LeaderboardSessionProvider key=\{account\?\.user\?\.id\|\|'guest'\} authEnabled=\{false\} initialSession=\{account\?\.user\?\{user:account\.user\}:null\}>/u)
  assert.match(embedded, /account\?\.onSignIn\?\.\(\)/u)
  for (const owned of [/AuthPanel/u, /AccountSettingsDialog/u, /FeedbackDialog/u, /authClient/u, /signOut/u, /getSession/u]) {
    assert.doesNotMatch(embedded, owned)
  }
  const session = read('../src/components/leaderboardSession.jsx')
  assert.doesNotMatch(session, /signOut|clearPrivateWorkspace/u)
})
