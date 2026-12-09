import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readSource = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('guide contents stay sticky on desktop and stack above the guide on compact screens', () => {
  // The guide's styles load with its lazy chunk; the global sheet keeps no legacy guide rules.
  const styles = readSource('../src/components/guidePanel.css')
  assert.match(styles, /\.tuyan-guide-toc\s*\{[^}]*position:\s*sticky/u)
  assert.match(styles, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.tuyan-guide-toc\s*\{[^}]*position:\s*static/u)
  assert.doesNotMatch(readSource('../src/styles.css'), /\.guide-(?:directory|panel|layout)\b/u)
})

test('mobile workbench uses available width and safe-area gutters without a fixed card cap', () => {
  const styles = readSource('../src/components/header-navigation.css')
  assert.match(styles, /\.app-shell\s*\{[\s\S]*?width:\s*100%;\s*max-width:\s*none/u)
  assert.match(styles, /env\(safe-area-inset-left\)/u)
  assert.match(styles, /env\(safe-area-inset-right\)/u)
  assert.doesNotMatch(readSource('../src/styles.css'), /width:\s*min\(calc\(100vw - 24px\), 366px\)/u)
})
