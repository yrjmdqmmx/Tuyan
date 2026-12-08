const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../miniprogram')
const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
const subPages = (app.subPackages || []).flatMap(pkg => pkg.pages.map(page => `${pkg.root}/${page}`))
const routes = new Set([...app.pages, ...subPages])
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)])

test('tab pages stay in the main package and detail flows load as subpackages', () => {
  assert.equal(app.pages[0], 'pages/index/index')
  for (const item of app.tabBar.list) assert.ok(app.pages.includes(item.pagePath), `${item.pagePath} must stay in the main package`)
  assert.deepEqual(subPages.sort(), ['pages/job-detail/job-detail', 'pages/watcha/watcha'])
  for (const pkg of app.subPackages) {
    assert.ok(!app.pages.some(page => page.startsWith(`${pkg.root}/`)), `${pkg.root} must not also hold main pages`)
    for (const name of Object.keys(app.preloadRule || {}).flatMap(page => app.preloadRule[page].packages)) assert.ok(app.subPackages.some(item => item.name === name || item.root === name))
  }
  for (const route of routes) for (const ext of ['.ts', '.js', '.wxml', '.json']) assert.ok(fs.existsSync(path.join(root, route + ext)), `${route}${ext}`)
})

test('main package code never requires subpackage modules and every page link resolves', () => {
  const subRoots = app.subPackages.map(pkg => path.join(root, pkg.root) + path.sep)
  for (const file of files(root).filter(file => /\.(ts|js)$/.test(file) && !subRoots.some(dir => file.startsWith(dir)))) {
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(/(?:from |require\()['"](\.[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(file), spec)
      assert.ok(!subRoots.some(dir => target.startsWith(dir)), `${path.relative(root, file)} requires subpackage module ${spec}`)
    }
  }
  for (const file of files(root).filter(file => /\.(ts|wxml)$/.test(file))) {
    for (const [, route] of fs.readFileSync(file, 'utf8').matchAll(/url[=:]\s*["'`]\/(pages\/[\w-]+\/[\w-]+)/g)) assert.ok(routes.has(route), `${path.relative(root, file)} links missing route ${route}`)
  }
})
