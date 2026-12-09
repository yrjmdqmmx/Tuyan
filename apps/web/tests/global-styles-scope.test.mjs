import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const cssImports = source => [...source.matchAll(/^import ['"]([^'"]+\.css)['"];?$/gmu)].map(match => match[1])

// UI batch 6: the global sheet holds only what every entry renders before any
// lazy chunk. Feature, page and dialog styles ride with their modules.
test('appStyles keeps only the global base stylesheets, in cascade order', () => {
  assert.deepEqual(cssImports(read('../src/appStyles.js')), [
    '../../../packages/design-tokens/src/tokens.css',
    './controls.css',
    './components/menus.css',
    './focus.css',
    './components/appRecovery.css',
    './styles.css',
    './mobile-workbench.css',
  ])
})

test('styles.css stays a small shared base instead of a page stylesheet', () => {
  const styles = read('../src/styles.css')
  assert.ok(styles.split('\n').length < 420, `styles.css grew to ${styles.split('\n').length} lines`)
  for (const feature of ['.guide-', '.reference-gallery', '.model-picker', '.job-record', '.stage-timeline', '.image-preview', '.universal-api', '.bench-', '.changelog']) {
    assert.equal(styles.includes(feature), false, `${feature} styles belong to their own module`)
  }
})

test('split feature stylesheets are imported by the modules that render them', () => {
  const owners = {
    '../src/components/ModelPicker.jsx': './modelPicker.css',
    '../src/components/ReferenceLibraryPanel.jsx': './referenceLibrary.css',
    '../src/components/ImagePreviewDialog.jsx': './imagePreviewDialog.css',
    '../src/components/StageTimeline.jsx': './stageTimeline.css',
    '../src/components/JobTable.jsx': './jobRecords.css',
    '../src/components/ResultFigure.jsx': './resultFigure.css',
    '../src/components/UniversalApiSettings.jsx': './universalApi.css',
    '../src/components/AuthUnavailablePanel.jsx': './authUnavailablePanel.css',
    '../src/components/LanguageSwitch.jsx': './languageSwitch.css',
    '../src/components/JobFailureNotice.jsx': './jobFailureNotice.css',
    '../src/components/ExampleTemplates.jsx': './exampleTemplates.css',
    '../src/components/RefineMaskEditor.jsx': './refineMask.css',
    '../src/components/AdminUsersTable.jsx': './adminTables.css',
  }
  for (const [module, stylesheet] of Object.entries(owners)) {
    assert.ok(cssImports(read(module)).includes(stylesheet), `${module} must import ${stylesheet}`)
  }
})

// Lazy chunks load in no fixed order, so a base rule that a page overrides
// with the same selector must not depend on coming first.
test('journal base label rule stays below the drawing-settings override in specificity', () => {
  assert.match(read('../src/components/journal-rules.css'), /\.journal-setting>:where\(label, \.control-field\)\{/u)
  assert.match(read('../src/workspace/drawingSettings.css'), /\.journal-setting>:is\(label, \.control-field\)\{[^}]*font-size:var\(--tuyan-text-base\)/u)
})

test('the routed leaderboard renders the ranking from static imports, not the standalone shell', () => {
  const source = read('../src/workspace/WorkspaceLeaderboard.jsx')
  assert.match(source, /^import BenchmarkPage from '\.\.\/components\/BenchmarkPage\.jsx';?$/mu)
  assert.match(source, /^import BenchmarkMethodologyPage from '\.\.\/components\/BenchmarkMethodologyPage\.jsx';?$/mu)
  assert.match(source, /from '\.\.\/components\/leaderboardSession\.jsx'/u)
  assert.doesNotMatch(source, /LeaderboardRoot\.jsx|\blazy\(|import\(/u,
    'a lazy import here must be named in the leaderboard critical-path budget')
})
