import assert from 'node:assert/strict'
import test from 'node:test'
import { PUBLIC_WORKSPACE_PAGES, TRANSLATED_WORKSPACE_PAGES, WIDE_WORKSPACE_PAGES, WORKSPACE_PAGES, workspacePageId, workspacePageLabel } from '../src/workspace/workspacePageIds.js'
import { WORKSPACE_PAGE_LOADERS, publicPageForPath } from '../src/workspace/workspacePageLoaders.js'

test('page IDs are stable English slugs; Chinese names remain accepted as legacy IDs', () => {
  for (const [id, label] of Object.entries(WORKSPACE_PAGES)) {
    assert.match(id, /^[a-z]+(?:-[a-z]+)*$/u)
    assert.equal(workspacePageId(id), id)
    assert.equal(workspacePageId(label), id, label)
    assert.equal(workspacePageLabel(id), label)
    assert.equal(workspacePageLabel(label), label)
  }
  for (const value of [undefined, null, '', 'constructor', '__proto__', 'toString', 'Leaderboard']) {
    assert.equal(workspacePageId(value), null, String(value))
    assert.equal(workspacePageLabel(value), '')
  }
  for (const set of [PUBLIC_WORKSPACE_PAGES, WIDE_WORKSPACE_PAGES, TRANSLATED_WORKSPACE_PAGES, new Set(Object.keys(WORKSPACE_PAGE_LOADERS))]) {
    for (const id of set) assert.ok(Object.hasOwn(WORKSPACE_PAGES, id), id)
  }
  // Only the fully translated leaderboard follows the English preference.
  assert.deepEqual([...TRANSLATED_WORKSPACE_PAGES], ['leaderboard'])
})

test('public entries preload the page chunk from the path alone', () => {
  for (const [path, page] of [['/leaderboard/', 'leaderboard'], ['/Tuyan/leaderboard/methodology/', 'leaderboard'], ['/bench/', 'leaderboard'],
    ['/changelog/', 'changelog'], ['/leaderboard/admin/prompt-submissions/', null], ['/', null], ['/leaderboards', null]]) {
    assert.equal(publicPageForPath(path), page, path)
  }
})
