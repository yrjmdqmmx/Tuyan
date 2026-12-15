import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { BUDGET, MANIFEST_DIR, MANIFEST_FILE, checkBundleBudget, htmlAssets, removeViteManifest, staticImports } from '../scripts/check-bundle-budget.mjs'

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
const healthyManifest = {
  'index.html': { file: 'assets/main.js', name: 'main', isEntry: true, imports: ['_vendor.js'], css: ['assets/app.css'] },
  'leaderboard/index.html': { file: 'assets/public.js', name: 'leaderboard', isEntry: true, imports: ['_vendor.js', '_shared.js'], css: ['assets/app.css'] },
  '_vendor.js': { file: 'assets/vendor.js', name: 'vendor' },
  '_shared.js': { file: 'assets/shared.js', name: 'shared' },
  'src/workspace/WorkspaceRoot.jsx': { file: 'assets/WorkspaceRoot-r1.js', name: 'WorkspaceRoot', imports: ['_vendor.js'], css: ['assets/workspace.css'] },
  'src/workspace/WorkspaceHost.jsx': { file: 'assets/WorkspaceHost-h1.js', name: 'WorkspaceHost', imports: ['_exec.js'], css: ['assets/host.css'] },
  '_exec.js': { file: 'assets/workspaceExecution-a1.js', name: 'workspaceExecution' },
  'src/workspace/WorkspaceLeaderboard.jsx': { file: 'assets/WorkspaceLeaderboard-l1.js', name: 'WorkspaceLeaderboard', imports: ['_vendor.js', '_bench.js'] },
  '_bench.js': { file: 'assets/benchmark-l2.js', name: 'benchmark', css: ['assets/leaderboard.css'] },
}
const healthy = {
  'index.html': page(entryTags),
  'leaderboard/index.html': page('<script type="module" crossorigin src="/assets/public.js"></script>'),
  'changelog/index.html': page('<script type="module" crossorigin src="/assets/public.js"></script>'),
  'assets/main.js': 'import{a}from"./vendor.js";const l=()=>import("./workspaceExecution-a1.js");',
  'assets/public.js': 'import"./vendor.js";export{b}from"./shared.js";const l=()=>import("./WorkspaceModelPanels-b2.js");',
  'assets/vendor.js': 'export const a=1;',
  'assets/shared.js': 'export const b=2;',
  'assets/app.css': 'body{color:#171513}',
  'assets/workspace.css': '.tw-shell{display:flex}',
  'assets/host.css': '.tw-status{display:block}',
  'assets/leaderboard.css': '.bench-shell{display:grid}',
  'assets/WorkspaceRoot-r1.js': 'import"./vendor.js";export const root=1;',
  'assets/WorkspaceHost-h1.js': 'import"./workspaceExecution-a1.js";export const host=1;',
  'assets/WorkspaceLeaderboard-l1.js': 'import"./vendor.js";export const wl=1;',
  'assets/benchmark-l2.js': 'export const lr=1;',
  'assets/workspaceExecution-a1.js': 'export const run=1;',
  'assets/WorkspaceModelPanels-b2.js': 'export const panel=1;',
  'assets/pdf.worker.min-c3.mjs': 'x'.repeat(2048),
  [MANIFEST_FILE]: JSON.stringify(healthyManifest),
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

test('critical paths follow manifest imports and CSS, fail when missing or over budget, and manifest cleanup strips .vite', () => {
  const dist = fixtureDist(healthy)
  try {
    const ok = checkBundleBudget(dist)
    assert.deepEqual(ok.failures, [])
    assert.deepEqual(ok.criticalPaths.workspace.files, [
      'WorkspaceHost-h1.js',
      'WorkspaceRoot-r1.js',
      'app.css',
      'host.css',
      'main.js',
      'vendor.js',
      'workspace.css',
      'workspaceExecution-a1.js',
    ])
    assert.deepEqual(ok.criticalPaths.leaderboard.files, [
      'WorkspaceLeaderboard-l1.js',
      'WorkspaceRoot-r1.js',
      'app.css',
      'benchmark-l2.js',
      'leaderboard.css',
      'public.js',
      'shared.js',
      'vendor.js',
      'workspace.css',
    ])

    const tight = {
      ...BUDGET,
      criticalPaths: {
        ...BUDGET.criticalPaths,
        workspace: { ...BUDGET.criticalPaths.workspace, js: { raw: 10, gzip: 10 }, css: { raw: 5, gzip: 5 } },
      },
    }
    const overFailures = checkBundleBudget(dist, tight).failures
    assert.ok(overFailures.some(item => /critical path workspace JS raw \d+ B > 10 B/.test(item)))
    assert.ok(overFailures.some(item => /critical path workspace CSS raw \d+ B > 5 B/.test(item)))

    const missingChunkManifest = { ...healthyManifest }
    delete missingChunkManifest['src/workspace/WorkspaceHost.jsx']
    writeFileSync(path.join(dist, MANIFEST_FILE), JSON.stringify(missingChunkManifest))
    assert.ok(checkBundleBudget(dist).failures.some(item => /critical chunk WorkspaceHost is missing from the manifest/.test(item)))

    removeViteManifest(dist)
    assert.equal(existsSync(path.join(dist, MANIFEST_DIR)), false)
    assert.ok(checkBundleBudget(dist).failures.some(item => /\.vite\/manifest\.json is missing/.test(item)))
  } finally { rmSync(dist, { recursive: true, force: true }) }
})

test('web build runs the bundle budget after vite', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.match(pkg.scripts.build, /^vite build && .*node scripts\/check-bundle-budget\.mjs$/)
})

test('P2 components and SDK are forbidden in the workspace static closure even when tiny', () => {
  assert.deepEqual(BUDGET.criticalPaths.workspace.js, { raw: 780000, gzip: 260000 })
  assert.deepEqual(BUDGET.criticalPaths.workspace.css, { raw: 129000, gzip: 28300 })
  const chunks = ['MultiPanelComposerDialog', 'TabularColumnMapper', 'DslRecompilePanel', 'AiPatchPreviewCard', 'figure-p2']
  const files = Object.fromEntries(chunks.map(name => ['assets/' + name + '-tiny.js', 'export const version=2;']))
  const dist = fixtureDist({ ...healthy, ...files })
  try {
    const host = path.join(dist, 'assets/WorkspaceHost-h1.js')
    writeFileSync(host, chunks.map(name => 'import("./' + name + '-tiny.js");').join(''))
    assert.deepEqual(checkBundleBudget(dist).failures, [])
    writeFileSync(host, chunks.map(name => 'import "./' + name + '-tiny.js";').join(''))
    const result = checkBundleBudget(dist)
    for (const name of chunks) assert.ok(result.failures.includes('critical path workspace statically loads ' + name + '-tiny.js'))
  } finally { rmSync(dist, {recursive:true, force:true}) }
})
