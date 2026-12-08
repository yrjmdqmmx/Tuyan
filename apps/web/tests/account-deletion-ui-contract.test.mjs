import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const account = readFileSync(new URL('../src/workspace/WorkspaceAccount.jsx', import.meta.url), 'utf8')
const hook = readFileSync(new URL('../src/hooks/useAuthSession.js', import.meta.url), 'utf8')

test('a committed account deletion signs out locally and invalidates pending account actions', () => {
  assert.match(hook, /function clear\(\)/)
  assert.match(hook, /return \{ session, isPending, error, refresh, clear \}/)
  const handler = account.match(/onDeleted=\{\(\) => \{([^}]*)\}\}/u)?.[1] || ''
  assert.ok(handler.indexOf('action.current++') < handler.indexOf('auth.clear()'), 'late sign-in replies cannot restore the deleted account')
  assert.match(handler, /auth\.clear\(\);\s*setPanel\(null\)/u)
  assert.doesNotMatch(handler, /refresh\(/u)
})
