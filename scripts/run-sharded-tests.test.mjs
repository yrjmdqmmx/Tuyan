import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { collectTests, parseShard, selectShard } from './run-sharded-tests.mjs'

test('directory discovery and overlapping globs partition every file exactly once', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'shard-'))
  t.after(() => rmSync(cwd, { recursive: true }))
  for (const dir of ['src', 'tests', 'node_modules/lib']) mkdirSync(join(cwd, dir), { recursive: true })
  const expected = ['src/card.test.js', 'tests/a.test.mjs', 'tests/b.test.ts', 'tests/test-queue.cjs']
  for (const file of [...expected, 'tests/helper.mjs', 'node_modules/lib/leak.test.mjs']) writeFileSync(join(cwd, file), file)
  const all = collectTests(['.', 'tests/*.test.*', join(cwd, 'src/card.test.js')], cwd)
  assert.deepEqual(all, expected)
  for (let total = 1; total <= 9; total++) {
    const shards = Array.from({ length: total }, (_, i) => {
      const shard = parseShard(`${i + 1}/${total}`)
      const files = selectShard(all, shard, cwd)
      assert.deepEqual(selectShard([...all].reverse(), shard, cwd), files)
      return files
    })
    assert.deepEqual(shards.flat().sort(), expected)
    assert.equal(shards.filter(files => files.length).length, Math.min(total, all.length))
  }
  assert.throws(() => collectTests(['missing/*.ts'], cwd), /No match/)
  const runner = resolve('scripts/run-sharded-tests.mjs')
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  const empty = spawnSync(process.execPath, [runner, '--shard', '8/8', 'tests'], { cwd, env, encoding: 'utf8' })
  assert.equal(empty.status, 0)
  assert.match(empty.stdout, /0 of 3 test files/)
  assert.doesNotMatch(empty.stdout, /TAP version/)
  writeFileSync(join(cwd, 'tests/a.test.mjs'), 'throw Error("fixture")')
  const failed = spawnSync(process.execPath, [runner, '--shard', '1/1', 'tests/a.test.mjs'], { cwd, env })
  assert.equal(failed.status, 1)
})

test('rejects malformed, unsafe and out-of-range shard identifiers', () => {
  for (const value of [undefined, '', '0/4', '1/0', '5/4', '01/4', '-1/4', '1.5/4', '1/4x', '1/9007199254740992']) {
    assert.throws(() => parseShard(value))
  }
})
