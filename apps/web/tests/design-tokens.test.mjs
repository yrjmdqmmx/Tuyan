import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { breakpoints, colors, media, radii, workspaceColors } from '../../../packages/design-tokens/src/index.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const kebab = key => key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`).replace(/(\D)(\d)/g, '$1-$2')
const declarations = (css, selector) => Object.fromEntries([...css.slice(css.indexOf(selector)).match(/\{([^}]*)\}/)[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
const cssFiles = dir => readdirSync(new URL(dir, import.meta.url), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.css')).map(entry => `${entry.parentPath}/${entry.name}`)

test('shared tokens.css mirrors the TypeScript tokens and is the first global stylesheet', () => {
  const tokens = declarations(read('../../../packages/design-tokens/src/tokens.css'), ':root')
  for (const [key, value] of Object.entries(colors)) assert.equal(tokens[`--tuyan-${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(workspaceColors)) assert.equal(tokens[`--tuyan-workspace-${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(radii)) assert.equal(tokens[`--tuyan-radius-${key}`], value, key)
  assert.match(read('../src/appStyles.js'), /^(?:\/\/.*\n)*import '\.\.\/\.\.\/\.\.\/packages\/design-tokens\/src\/tokens\.css';/u)
})

test('Web palettes keep the shared token values', () => {
  const root = declarations(read('../src/styles.css'), ':root {')
  for (const [key, value] of Object.entries(colors)) assert.equal(root[`--${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(radii)) assert.equal(root[`--radius-${key}`], value, key)
  const shell = declarations(read('../src/workspace/workspace.css'), '.tw-shell,.tw-dialog')
  for (const [key, value] of Object.entries(workspaceColors)) assert.equal(shell[`--tw-${key}`], value, key)
})

test('one compact breakpoint: stylesheets and scripts agree on 767/768', () => {
  assert.deepEqual(breakpoints, { compactMax: 767, wideMin: 768 })
  assert.equal(media.compact, '(max-width: 767px)')
  for (const file of cssFiles('../src/')) {
    const queries = [...readFileSync(file, 'utf8').matchAll(/@media[^{]*/g)].map(([query]) => query)
    for (const query of queries) assert.doesNotMatch(query, /\b(?:max-width\s*:\s*76[0-6]px|min-width\s*:\s*76[1-7]px)/u, `${file}: ${query}`)
  }
  for (const path of ['../src/workspace/TaskWorkspace.jsx', '../src/workspace/useWorkspaceMotion.js', '../src/hooks/useCompactLayout.js', '../src/components/TokenDancePanel.jsx', '../src/components/BenchmarkParetoScatter.jsx']) {
    const source = read(path)
    assert.match(source, /packages\/design-tokens\/src\/index\.ts/u, path)
    assert.doesNotMatch(source, /max-width:\s*76\dpx|innerWidth\s*<=\s*76\d/u, path)
  }
})
