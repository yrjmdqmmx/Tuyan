import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import FigureTypePicker, { loadFigureTypeDialog } from '../src/components/FigureTypePicker.jsx'
import { loadWorkspaceApiSetup } from '../src/workspace/WorkspaceModelPanels.jsx'

afterEach(cleanup)

const src = fileURLToPath(new URL('../src/', import.meta.url))
const STATIC_IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g

// Walks only static `import … from` / `export … from` edges; `import()` stays a lazy boundary.
function staticGraph(entry) {
  const seen = new Set()
  const queue = [path.join(src, entry)]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(jsx?|mjs)$/.test(file)) continue
    const code = fs.readFileSync(file, 'utf8')
    for (const [, spec] of code.matchAll(STATIC_IMPORT)) {
      if (!spec.startsWith('.')) continue
      const resolved = path.resolve(path.dirname(file), spec)
      if (fs.existsSync(resolved)) queue.push(resolved)
    }
  }
  return [...seen].map(file => path.relative(src, file).split(path.sep).join('/'))
}

test('drawing settings keep figure previews, picker dialog and reference library out of the static graph', () => {
  const graph = staticGraph('workspace/WorkspaceDrawingSettings.jsx')
  assert.ok(graph.includes('components/FigureTypePicker.jsx'), 'trigger stays in the settings chunk')
  for (const lazy of ['data/figure-type-previews.js', 'components/FigureTypeDialog.jsx', 'workspace/WorkspaceReferences.jsx'])
    assert.ok(!graph.includes(lazy), `${lazy} must be loaded on demand`)
  const picker = fs.readFileSync(path.join(src, 'components/FigureTypePicker.jsx'), 'utf8')
  assert.match(picker, /import\(['"]\.\/FigureTypeDialog\.jsx['"]\)/)
  assert.match(picker, /onPointerEnter=\{preloadFigureTypeDialog\}/)
  assert.match(picker, /onFocus=\{preloadFigureTypeDialog\}/)
})

test('model panels load custom API setup and capability editors on demand', () => {
  const graph = staticGraph('workspace/WorkspaceModelPanels.jsx')
  for (const lazy of ['workspace/WorkspaceApiSetup.jsx', 'workspace/WorkspaceCustomModel.jsx', 'components/UniversalCapabilities.jsx', 'components/UniversalExtensions.jsx'])
    assert.ok(!graph.includes(lazy), `${lazy} must be loaded on demand`)
  const panels = fs.readFileSync(path.join(src, 'workspace/WorkspaceModelPanels.jsx'), 'utf8')
  assert.match(panels, /onPointerEnter=\{preloadWorkspaceApiSetup\}/)
  assert.match(panels, /onFocus=\{preloadWorkspaceApiSetup\}/)
  assert.match(panels, /密钥以明文存于本浏览器本地存储；公共或共享设备请勿使用，或用后清除网站数据。/)
})

test('lazy loaders resolve to renderable modules', async () => {
  const [dialog, setup] = await Promise.all([loadFigureTypeDialog(), loadWorkspaceApiSetup()])
  assert.equal(typeof dialog.default, 'function')
  assert.equal(typeof setup.default, 'function')
})

test('figure type trigger opens the lazily loaded picker with keyboard-accessible controls', async () => {
  const chosen = []
  render(React.createElement(FigureTypePicker, { value: 'method_framework', onChange: id => chosen.push(id) }))
  const trigger = screen.getByLabelText('信息图类别')
  assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog')
  fireEvent.focus(trigger)
  fireEvent.click(trigger)
  const search = await screen.findByRole('searchbox', { name: '搜索图类' })
  const dialog = screen.getByRole('dialog', { name: '选择信息图类别' })
  assert.equal(dialog.closest('.tw-dialog'), null, 'picker is portaled outside parent dialogs')
  fireEvent.change(search, { target: { value: 'PCA' } })
  fireEvent.click(screen.getByRole('button', { name: /排序投影图 Ordination/ }))
  assert.deepEqual(chosen, ['ordination'])
  assert.equal(screen.queryByRole('dialog', { name: '选择信息图类别' }), null)
})

test('task shell and drawing settings keep the subscription catalog and overseas pool out of the static graph', async () => {
  const managed = /(?:packages\/api\/src\/(?:plus|overseas-channels)\.mjs|plus\/(?:plusCatalog|plusWorkspace|managedDrawingKit)\.js|plus\/(?:managedModelOptions|PlusTaskConfirm|PlusPage)\.jsx|components\/PlusPanel\.jsx)$/
  for (const entry of ['workspace/WorkspaceHost.jsx', 'workspace/WorkspaceDrawingSettings.jsx'])
    for (const file of staticGraph(entry)) assert.doesNotMatch(file, managed, `${entry} statically pulls ${file}`)
  const { STATIC_MODEL_REGISTRY } = await import('../src/lib/staticModelCatalog.js')
  // Runware is an existing BYOK channel; the managed ZenMux text pool never is.
  assert.ok(!('zenmux' in STATIC_MODEL_REGISTRY), 'managed overseas text models must stay out of BYOK pickers')
})
