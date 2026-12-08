import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { BUDGET, checkBundleBudget, htmlAssets, staticImports } from '../scripts/check-bundle-budget.mjs'

function fixtureDist(files) {
  const dist = mkdtempSync(path.join(tmpdir(), 'tuyan-bundle-budget-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dist, name)), { recursive: true })
    writeFileSync(path.join(dist, name), content)
  }
  return dist
}
const page = scripts => `<!doctype html><html><head>${scripts}<link rel="stylesheet" crossorigin href="/assets/app.css"></head><body></body></html>`
const entryTags = '<script type="module" crossorigin src="/assets/main.js"></script><link rel="modulepreload" crossorigin href="/assets/vendor.js">'
const healthy = {
  'index.html': page(entryTags),
  'leaderboard/index.html': page('<script type="module" crossorigin src="/assets/public.js"></script>'),
  'changelog/index.html': page('<script type="module" crossorigin src="/assets/public.js"></script>'),
  'assets/main.js': 'import{a}from"./vendor.js";const l=()=>import("./workspaceExecution-a1.js");',
  'assets/public.js': 'import"./vendor.js";export{b}from"./shared.js";const l=()=>import("./WorkspaceModelPanels-b2.js");',
  'assets/vendor.js': 'export const a=1;',
  'assets/shared.js': 'export const b=2;',
  'assets/app.css': 'body{color:#171513}',
  'assets/workspaceExecution-a1.js': 'export const run=1;',
  'assets/WorkspaceModelPanels-b2.js': 'export const panel=1;',
  'assets/pdf.worker.min-c3.mjs': 'x'.repeat(2048),
}

test('static import parsing ignores dynamic imports and keeps re-exports', () => {
  assert.deepEqual(staticImports('import{a as b}from"./vendor-react.js";export{c}from"../x.js";import"./side.js";const l=()=>import("./lazy.js")'), ['./vendor-react.js', '../x.js', './side.js'])
  const { js, css } = htmlAssets('/dist', page(entryTags + '<link rel="icon" href="/assets/logo.svg">'))
  assert.deepEqual([...js].map(file => path.basename(file)), ['main.js', 'vendor.js'])
  assert.deepEqual([...css].map(file => path.basename(file)), ['app.css'])
})

test('budget passes healthy output and reports each regression', () => {
  const dist = fixtureDist(healthy)
  try {
    const result = checkBundleBudget(dist)
    assert.deepEqual(result.failures, [])
    assert.deepEqual(result.entries['leaderboard/index.html'].files.sort(), ['public.js', 'shared.js', 'vendor.js'])
    assert.notEqual(result.largest.name, 'pdf.worker.min-c3.mjs')

    writeFileSync(path.join(dist, 'assets/shared.js'), 'import"./workspaceExecution-a1.js";export const b=2;')
    assert.ok(checkBundleBudget(dist).failures.some(item => /leaderboard\/index\.html statically loads workspaceExecution-a1\.js/.test(item)))

    const tight = { ...BUDGET, entryJs: { raw: 10, gzip: 10_000 }, chunk: { raw: 10, gzip: 10_000 } }
    const failures = checkBundleBudget(dist, tight).failures
    assert.ok(failures.some(item => /index\.html static JS raw \d+ B > 10 B/.test(item)))
    assert.ok(failures.some(item => /chunk .* raw \d+ B > 10 B/.test(item)))
  } finally { rmSync(dist, { recursive: true, force: true }) }
})

test('gzip budget is enforced on every chunk, not only the largest raw chunk', () => {
  let seed = 0x12345678
  const incompressible = Array.from({ length: 400 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return String.fromCharCode((seed % 90) + 35)
  }).join('')
  const dist = fixtureDist({
    ...healthy,
    'assets/big-compressible-a1.js': `export const pad=${JSON.stringify('a'.repeat(4000))};`,
    'assets/small-dense-b2.js': `export const dense=${JSON.stringify(incompressible)};`,
  })
  try {
    const result = checkBundleBudget(dist, { ...BUDGET, chunk: { raw: 10_000, gzip: 150 } })
    assert.equal(result.largest.name, 'big-compressible-a1.js')
    assert.ok(result.failures.some(item => /chunk small-dense-b2\.js gzip \d+ B > 150 B/.test(item)))
    assert.ok(!result.failures.some(item => /big-compressible-a1\.js/.test(item)))
  } finally { rmSync(dist, { recursive: true, force: true }) }
})

test('missing entries fail instead of passing silently', () => {
  const dist = fixtureDist({ 'assets/main.js': '' })
  try { assert.ok(checkBundleBudget(dist).failures.some(item => /index\.html is missing/.test(item))) } finally { rmSync(dist, { recursive: true, force: true }) }
})

test('web build runs the bundle budget after vite', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(pkg.scripts.build, /^vite build && .*node scripts\/check-bundle-budget\.mjs$/)
})
