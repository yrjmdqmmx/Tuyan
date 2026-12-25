import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const exists = (path) => existsSync(new URL(path, root))
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const retiredClients = ['miniprogram', 'android', 'desktop', 'harmony', 'ios', 'macos', 'windows']
const retainedApps = ['web', 'ecosystem-worker', 'auth-gateway', 'paperbanana-api', 'plot-worker', 'benchmark-worker']

test('repository retains Web as its only user client', () => {
  for (const app of retainedApps) assert.equal(exists(`apps/${app}/`), true, `apps/${app} must remain`)
  for (const app of retiredClients) assert.equal(exists(`apps/${app}/`), false, `apps/${app} must be removed`)
})

test('CI and release workflows no longer build retired clients', () => {
  const ci = read('.github/workflows/ci.yml')
  assert.doesNotMatch(ci, /apps\/(?:miniprogram|android|desktop|harmony|ios|macos|windows)|@paperbanana\/(?:miniprogram|android|desktop)|xcodebuild|dotnet build/u)
  assert.equal(exists('.github/workflows/release-desktop-windows.yml'), false)
  for (const file of ['package.json', 'pnpm-lock.yaml', 'scripts/sync-model-catalog.mjs', 'scripts/sync-card-display.mjs', 'scripts/sync-reference-upload.mjs', 'scripts/sync-workflow.mjs']) {
    assert.doesNotMatch(read(file), /miniprogram|mini-build-budget|--mini-(?:output|picker)/i, file)
  }
})

test('Web navigation and resources omit the retired client', () => {
  for (const file of ['workspacePageIds.js', 'workspaceRoutes.js', 'workspaceNavigationIndex.js', 'workspaceSearch.js', 'WorkspacePages.jsx', 'ResourceLinks.jsx']) {
    assert.doesNotMatch(read('apps/web/src/workspace/' + file), /mini-program|miniprogram|微信小程序/i, file)
  }
  assert.equal(exists('apps/web/public/miniprogram-code.png'), false)
  assert.equal(exists('apps/web/src/components/MiniProgramDialog.jsx'), false)
})

test('current repository docs describe the Web client', () => {
  const readme = read('README.md')
  const agents = read('AGENTS.md')
  for (const source of [readme, agents]) {
    assert.match(source, /Web/u)
    assert.doesNotMatch(source, /微信小程序|WeChat Mini Program/u)
    assert.doesNotMatch(source, /apps\/(?:miniprogram|android|desktop|harmony|ios|macos|windows)/u)
  }
  const packageJson = JSON.parse(read('package.json'))
  assert.equal(packageJson.name, 'tuyan-clients')
  assert.match(packageJson.description, /Web, API and workers/u)
})

test('public legal copy names only the current user clients', () => {
  const privacy = read('apps/web/public/privacy-policy.html')
  assert.match(privacy, /访问和使用图研 Tuyan 中国大陆站/u)
  assert.ok(privacy.includes('https://tuyansci.cn'))
  assert.doesNotMatch(privacy, /微信小程序|WeChat Mini Program/u)
})

test('retained clients link to the canonical GitHub repository', () => {
  const sources = [
    read('apps/web/src/components/WorkbenchHeader.jsx'),
    read('apps/web/src/workspace/ResourceLinks.jsx'),
  ]
  for (const source of sources) {
    assert.match(source, /https:\/\/github\.com\/yrjmdqmmx\/Tuyan(?=[\x27"/])/u)
    assert.doesNotMatch(source, /paperbanana-clients|PaperBanana-clients|Tuyan-clients/u)
  }
})
