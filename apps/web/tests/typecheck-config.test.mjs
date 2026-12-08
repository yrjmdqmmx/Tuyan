import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

// Not named tsconfig.json: tsx (the test loader) would honour allowJs and resolve
// .js imports to sibling .ts sources, e.g. the mini program's compiled pages.
test('progressive checkJs covers hand-written lib/workspace modules only', () => {
  assert.equal(existsSync(new URL('../tsconfig.json', import.meta.url)), false)
  const config = JSON.parse(read('../tsconfig.check.json'))
  assert.equal(config.compilerOptions.checkJs, true)
  assert.equal(config.compilerOptions.noEmit, true)
  assert.ok(config.files.length >= 30)
  for (const file of config.files) {
    assert.match(file, /^src\/(?:lib|workspace)\/[\w-]+\.js$/)
    assert.doesNotMatch(file, /\.test\.js$/)
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file)
    // Generated mirrors are owned by scripts/sync-*.mjs and are not edited for types.
    assert.doesNotMatch(read(`../${file}`).split('\n', 2).join('\n'), /^\/\/ Generated (?:by|from) /m, file)
  }
  const pkg = JSON.parse(read('../package.json'))
  assert.match(pkg.scripts.check, /typescript\/bin\/tsc -p tsconfig\.check\.json --noEmit$/)
})
