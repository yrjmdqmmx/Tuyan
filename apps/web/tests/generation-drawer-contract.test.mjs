import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const readSource = (relativePath) => readFileSync(new URL(relativePath, import.meta.url), 'utf8')

test('wide model drawer has desktop rails, incremental model rows, and a mobile replacement layout', () => {
  const styles = readSource('../src/components/modelPicker.css')
  assert.match(styles, /\.model-route-backdrop\s*\{[\s\S]*?position:\s*fixed/u)
  assert.match(styles, /\.model-route-drawer\s*\{[\s\S]*?width:\s*min\(1180px/u)
  assert.match(styles, /\.model-route-desktop-layout\s*\{[\s\S]*?grid-template-columns:/u)
  assert.match(styles, /\.model-option\s*\{[\s\S]*?padding:\s*14px 16px 10px/u)
  assert.match(styles, /@media \(max-width:\s*1076px\)[\s\S]*?\.model-route-drawer\s*\{[\s\S]*?inset:\s*0/u)
  assert.match(styles, /\.model-route-mobile-step/u)
  assert.doesNotMatch(styles, /\.feedback-fab/u)
})

test('model picker supports provider grouping, search, disabled reasons and bounded incremental rows', () => {
  const source = readSource('../src/components/ModelPicker.jsx')
  assert.doesNotMatch(source, /changeCatalogMode/u)
  assert.match(source, /服务端模型目录/u)
  assert.match(source, /type="search"/u)
  assert.match(source, /groupRegistryModels/u)
  assert.match(source, /COMPATIBLE_PAGE_SIZE/u)
  assert.match(source, /rows\.slice\(0, compatibleLimit\)/u)
  assert.match(source, /t\("显示更多模型"\)/u)
  assert.doesNotMatch(source, /复制模型 ID|model-option-details|model-option-badges/u)
  assert.match(source, /<ModelSpecifications provider=/u)
  assert.match(source, /API 接入渠道/u)
  assert.match(source, /模型厂商/u)
  assert.doesNotMatch(source, /暂不兼容/u)
  assert.match(source, /model-route-mobile-step/u)
  assert.match(source, /const COMPACT_MEDIA_QUERY = '\(max-width: 1076px\)'/u)
  assert.match(source, /previousFocusRef\.current\?\.focus/u)
  assert.match(source, /summary/u)
})

test('model search has a visible keyboard focus indicator', () => {
  const styles = readSource('../src/components/modelPicker.css')
  assert.match(styles, /\.model-picker-search input:focus-visible\s*\{[\s\S]*?outline:\s*2px solid/u)
  assert.match(styles, /\.model-picker-search input:focus-visible\s*\{[\s\S]*?outline-offset:/u)
})

test('mobile top tabs fill the row with touch-sized controls', () => {
  const styles = readSource('../src/components/header-navigation.css')
  assert.match(styles, /\.paper-tabs\s*\{[^}]*width:\s*100%[^}]*flex-wrap:\s*wrap/u)
  assert.match(styles, /\.paper-tabs > :is\(button, a\)\s*\{[^}]*min-height:\s*(?:44|48)px/u)
})
