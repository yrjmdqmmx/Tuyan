const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const read = relative => fs.readFileSync(path.resolve(__dirname, relative), 'utf8')

// packages/design-tokens is ESM TypeScript; read its literal palette instead of importing it.
const source = read('../../../packages/design-tokens/src/index.ts')
const paletteBlock = source.slice(source.indexOf('export const colors'), source.indexOf('});', source.indexOf('export const colors')))
const colors = Object.fromEntries([...paletteBlock.matchAll(/(\w+): "(#[0-9a-f]{6})"/g)].map(([, key, value]) => [key, value]))
const cssName = key => '--tuyan-' + key.replace(/([A-Z])/g, '-$1').replace(/(\d)/g, '-$1').toLowerCase()

test('mini theme tokens and native chrome colors come from the shared brand palette', () => {
  assert.ok(Object.keys(colors).length >= 12, 'palette must parse from packages/design-tokens')
  const css = read('../miniprogram/app.wxss')
  const page = css.match(/(?:^|\n)page \{([^}]*)\}/)[1]
  const declared = Object.fromEntries([...page.matchAll(/(--tuyan-[\w-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]))
  assert.deepEqual(declared, Object.fromEntries(Object.entries(colors).map(([key, value]) => [cssName(key), value])))
  const outsidePage = css.replace(page, '')
  for (const [key, value] of Object.entries(colors)) assert.ok(!outsidePage.toLowerCase().includes(value), `use var(${cssName(key)}) instead of ${value}`)
  for (const name of outsidePage.match(/var\((--tuyan-[\w-]+)\)/g).map(item => item.slice(4, -1))) assert.ok(name in declared, name)
  const app = JSON.parse(read('../miniprogram/app.json'))
  const palette = new Set(Object.values(colors))
  for (const color of [app.window.navigationBarBackgroundColor, app.window.backgroundColor, app.tabBar.color, app.tabBar.selectedColor, app.tabBar.backgroundColor]) assert.ok(palette.has(color), color)
})
