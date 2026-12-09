import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

// Not named tsconfig.json: tsx (the test loader) would honour allowJs and resolve
// .js imports to sibling .ts sources, e.g. the mini program's compiled pages.
test('progressive checkJs covers non-component Web modules with the package-owned compiler', () => {
  assert.equal(existsSync(new URL('../tsconfig.json', import.meta.url)), false)
  const config = JSON.parse(read('../tsconfig.check.json'))
  assert.equal(config.compilerOptions.checkJs, true)
  assert.equal(config.compilerOptions.noEmit, true)
  assert.ok(config.files.length >= 59)
  assert.equal(new Set(config.files).size, config.files.length)
  for (const file of config.files) {
    assert.match(file, /^src\/(?:(?:lib|workspace|plus)\/)?[\w-]+\.js$/)
    assert.doesNotMatch(file, /\.test\.js$/)
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file)
  }
  // Generated mirrors are owned by scripts/sync-*.mjs and must type-check as
  // emitted: a type fix belongs in their TypeScript source, never the mirror.
  const generated = config.files.filter(file => /^\/\/ Generated (?:by|from) /m.test(read(`../${file}`).split('\n', 2).join('\n'))).sort()
  assert.deepEqual(generated, ['src/lib/aspectRatios.js', 'src/lib/providerRegions.js', 'src/lib/refineControls.js'])
  for (const file of ['src/workspace/workspaceHistory.js', 'src/workspace/workspaceHistorySync.js', 'src/workspace/workspaceSync.js', 'src/workspace/useWorkspaceSync.js', 'src/plus/plusClient.js', 'src/config.js']) {
    assert.ok(config.files.includes(file), file)
  }
  const pkg = JSON.parse(read('../package.json'))
  assert.equal(pkg.scripts.check, 'tsc -p tsconfig.check.json --noEmit')
  assert.match(pkg.devDependencies.typescript, /^\^5\.9\.\d+$/)
  assert.doesNotMatch(pkg.scripts.check, /miniprogram/)
})
