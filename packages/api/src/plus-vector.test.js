import test from 'node:test'
import assert from 'node:assert/strict'
import { fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs'
import { plusTaskSpec, resolvePlusTextModel, SUBSCRIPTION_PLANS, PLUS_VECTOR_ENGINES } from './plus.mjs'
import { plusWorkspaceRequest } from './plus-request.mjs'
import { plusVectorStrategyHash } from './plus-vector.mjs'

const spec = { kind: 'generate', path: 'svg', mode: 'fast', imageSize: '1K' }
function workspace(extra = {}) {
  const w = fixturePlusWorkspace()
  Object.assign(w.request, {
    generationPath: 'smart-v2',
    vectorEngine: 'elk',
    figureTypeId: 'workflow',
    ...extra
  })
  return w
}
test('an inherited journal width is part of the strategy, and plot limits apply before quoting', () => {
  const journal = (widthMm) => plusWorkspaceRequest(workspace({ journalSelection: { widthMm } }), spec).request
  assert.deepEqual(journal(120).figureStyle, { widthMm: 120 })
  assert.notEqual(plusVectorStrategyHash(journal(85)), plusVectorStrategyHash(journal(175)))
  const plot = { vectorEngine: 'plot', figureTypeId: 'bar', materialFiles: [{ id: 'a' }] }
  for (const field of ['figureStyle', 'journalSelection'])
    assert.throws(() => plusWorkspaceRequest(workspace({ ...plot, [field]: { widthMm: 501 } }), spec))
  assert.equal(
    plusWorkspaceRequest(workspace({ ...plot, figureStyle: { widthMm: 500 } }), spec).request.figureStyle.widthMm,
    500
  )
})
test('all managed vector modes bind the server model and reject image routes, extra models and wrong versions', () => {
  assert.deepEqual(PLUS_VECTOR_ENGINES, ['auto', 'plot', 'elk', 'smiles', 'llm-svg', 'graphviz'])
  for (const tier of ['plus', 'pro', 'max', 'ultra'])
    for (const mode of ['fast', 'balanced', 'extreme']) {
      const w = workspace()
      const issued = plusTaskSpec({ ...spec, tier, mode, workspace: w })
      assert.equal(
        issued.mainModel,
        resolvePlusTextModel(SUBSCRIPTION_PLANS[tier].presets[mode].mainModel).key
      )
      assert.equal(issued.plusVectorStrategyVersion, 1)
      assert.deepEqual(plusTaskSpec(issued), issued)
      assert.deepEqual(plusTaskSpec({ ...issued, workspace: w }), issued)
      const alt = issued.mainModel === 'bailian:qwen4-max' ? 'bailian:qwen3.8-flash' : 'bailian:qwen4-max'
      for (const patch of [
        { mainModel: alt },
        { imageModel: 'bailian:qwen-image-3.0-pro' },
        { path: 'png' },
        { kind: 'edit' },
        { plusVectorStrategyVersion: 2 }
      ]) {
        assert.throws(() => plusTaskSpec({ ...issued, ...patch }))
        assert.throws(() => plusWorkspaceRequest(w, { ...issued, ...patch }))
      }
    }
})
test('strategy hashes normalize option order, retain material order and ignore server refreshed file metadata', () => {
  const files = [
    { id: 'a', filename: 'input.csv' },
    { id: 'b', filename: 'info.csv' }
  ]
  const plot = { vectorEngine: 'plot', figureTypeId: 'bar', materialFiles: files }
  const a = plusWorkspaceRequest(
    workspace({
      ...plot,
      figureStyle: { widthMm: 85, stylePreset: 'mechanism' },
      figureData: { options: { showGrid: true, orientation: 'horizontal' } }
    }),
    spec
  ).request
  const b = plusWorkspaceRequest(
    workspace({
      ...plot,
      figureStyle: { stylePreset: 'mechanism', widthMm: 85 },
      figureData: { options: { orientation: 'horizontal', showGrid: true } }
    }),
    spec
  ).request
  const hash = plusVectorStrategyHash(a)
  assert.equal(hash, plusVectorStrategyHash(b))
  assert.equal(hash, plusVectorStrategyHash({ ...b, materialFiles: files.map((f) => ({ ...f, size: 234 })) }))
  for (const patch of [
    { materialFiles: files.toReversed() },
    { materialFiles: [{ id: 'changed' }] },
    { figureStyle: { widthMm: 120 } },
    { figureData: { options: { showGrid: false } } },
    { requirements: 'Another chart.' }
  ]) {
    assert.notEqual(hash, plusVectorStrategyHash({ ...a, ...patch }))
  }
  assert.throws(() => plusVectorStrategyHash({ ...a, taskName: 'diagram' }), {
    code: 'VECTOR_ENGINE_CONFLICT'
  })
  assert.throws(() => plusWorkspaceRequest(workspace({ ...plot, materialFiles: [files[0], files[0]] }), spec))
})
test('legacy specs have no vector marker, opt-in is explicit and model routes remain private', () => {
  const old = fixturePlusWorkspace()
  const legacy = plusWorkspaceRequest(old, spec)
  assert.equal(legacy.request.generationPath, 'model-v1')
  assert.equal(Object.hasOwn(legacy.request, 'plusVectorStrategyVersion'), false)
  assert.equal(Object.hasOwn(plusTaskSpec({ ...spec, workspace: old }), 'plusVectorStrategyVersion'), false)
  for (const key of [
    'model',
    'modelId',
    'provider',
    'mainModel',
    'imageModel',
    'mainModelName',
    'modelRoutes',
    'imageModelName',
    'apiKeys',
    'plusBilling',
    'sourceMaterials',
    'figurePanels'
  ]) {
    assert.throws(() => plusWorkspaceRequest(workspace({ [key]: 'browser-value' }), spec))
  }
  assert.throws(() => plusWorkspaceRequest(workspace({ generationPath: 'model-v1' }), spec))
})

test('a managed plot preserves validated project and chart typography in the signed strategy', () => {
  const options = { fontFamily: 'Arial', minFontPt: 8, minLineWidthPt: 0.5 }
  const plot = { vectorEngine: 'plot', figureTypeId: 'bar', materialFiles: [{ id: 'a' }],
    projectFontFamily: 'Helvetica', figureData: { options } }
  const request = plusWorkspaceRequest(workspace(plot), spec).request
  assert.deepEqual(request.figureData.options, options)
  assert.equal(request.projectFontFamily, 'Helvetica')
  const hash = plusVectorStrategyHash(request)
  assert.notEqual(plusVectorStrategyHash({ ...request, projectFontFamily: 'Arial' }), hash)
  request.figureData.options.minFontPt = 9
  assert.notEqual(plusVectorStrategyHash(request), hash)
  for (const changes of [{projectFontFamily:'bad.ttf'},{figureData:{options:{minFontPt:37}}},
    {figureData:{options:{minLineWidthPt:0}}}])
    assert.throws(() => plusWorkspaceRequest(workspace({ ...plot, ...changes }), spec))
})
