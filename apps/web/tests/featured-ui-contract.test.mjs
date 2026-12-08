import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readSource = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('guide directory stays sticky on desktop and scrolls horizontally on compact screens', () => {
  const styles = readSource('../src/styles.css')
  assert.match(styles, /\.guide-directory\s*\{[\s\S]*?position:\s*sticky/u)
  assert.match(styles, /@media\s*\(max-width:\s*767px\)[\s\S]*?\.guide-directory\s*\{[\s\S]*?overflow-x:\s*auto/u)
})

test('mobile workbench uses available width and safe-area gutters without a fixed card cap', () => {
  const styles = readSource('../src/mobile-workbench.css')
  assert.match(styles, /\.app-shell\s*\{[\s\S]*?width:\s*100%;\s*max-width:\s*none/u)
  assert.match(styles, /env\(safe-area-inset-left\)/u)
  assert.match(styles, /env\(safe-area-inset-right\)/u)
  assert.doesNotMatch(readSource('../src/styles.css'), /width:\s*min\(calc\(100vw - 24px\), 366px\)/u)
})
