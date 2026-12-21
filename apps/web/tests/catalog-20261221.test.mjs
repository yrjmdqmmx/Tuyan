import assert from 'node:assert/strict'
import test, {afterEach} from 'node:test'
import React from 'react'
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import fixture from '../../../test-support/fixtures/catalog-20261221.json' with {type:'json'}
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {auditedModelLifecycle, removedModel} from '../src/lib/modelAudit.js'
import {catalogRows} from '../src/workspace/WorkspaceModelCatalog.jsx'
import {WorkspaceModelConfig, WorkspaceModelManager} from '../src/workspace/WorkspaceModelPanels.jsx'
import {modelOption} from '../src/workspace/workspaceModels.js'
import {workspaceImageResolution} from '../src/workspace/workspaceImageSize.js'
import WorkspaceDrawingSettings from '../src/workspace/WorkspaceDrawingSettings.jsx'
import {menuOptions} from './menu-helpers.mjs'
import {newDraft} from '../src/workspace/workspaceState.js'

afterEach(cleanup)
const h = React.createElement
const noon = Date.parse('2026-12-21T12:00:00+08:00')
const registry = {providers: catalog}
const find = (provider, id) => catalog[provider].models.find(model => model.id === id)
const split = key => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]
const configModels = library => ({registry, library, ready: true, busy: false, registryStatus: 'ready', save: async () => assert.fail('no library write without confirmation')})
test('December 21 retires 34 routes as tombstones whose replacements stay on the same channel', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(fixture.removed.length, 34)
  for (const {key, date, source, replacement} of fixture.removed) {
    const [provider, id] = split(key)
    assert.equal(find(provider, id), undefined, key)
    const tombstone = removedModel(provider, id)
    assert.equal(tombstone.stopDate, date, key)
    assert.equal(tombstone.sourceUrl, source, key)
    assert.equal(tombstone.replacementApiId, replacement, key)
    assert.equal(auditedModelLifecycle(provider, id), null, key)
    if (replacement) {
      assert.equal(find(provider, replacement).selectable, true, key)
      assert.equal(tombstone.replacementDisplayName, find(provider, replacement).label, key)
    } else assert.equal(tombstone.replacementDisplayName, null, key)
    for (const query of [id, tombstone.displayName]) {
      assert.deepEqual(catalogRows(registry, {provider, query}).filter(row => row.model.id === id), [], key + ' ' + query)
    }
  }
})

test('saved presets on retired December 21 routes keep their identity and show the reselect hint across reopenings', t => {
  t.mock.method(Date, 'now', () => noon)
  const presets = fixture.removed.map(({key, image, replacement}) => {
    const [provider,id] = split(key)
    const row = removedModel(provider,id)
    const hint = row.displayName + '：原型号已不可用，请重新选择。' + (replacement ? '推荐：' + row.replacementDisplayName : '')
    return [provider, id, image ? 'image' : 'main', image ? 'png' : 'svg', hint, Boolean(replacement)]
  })
  for (const [provider, id, role, path, hint, switchable] of presets) {
    const library = {connections: [{provider, id: 'connection', label: provider, hasCredential: true}], models: [{id: 'saved', connectionId: 'connection', modelId: id}]}
    const original = structuredClone(library)
    assert.equal(modelOption(library.models[0], library, registry, role, path).reason, hint, id)
    for (const reopen of [1, 2]) {
      const draft = newDraft()
      draft.settings.simple.models = {[role]: {libraryModelId: 'saved', connectionId: 'connection', accessProvider: provider, modelId: id}}
      const before = structuredClone(draft)
      const view = render(h(WorkspaceModelConfig, {models: configModels(library), draft, path, onChange: () => assert.fail('a retired preset is never rewritten')}))
      const notice = screen.getByRole('status')
      assert.ok(notice.textContent.startsWith(hint), id + ' reopen ' + reopen)
      const reselect = within(notice).queryByRole('button', {name: '改选'})
      assert.equal(Boolean(reselect), switchable, id)
      if (reselect) {
        // Choosing a replacement only opens the confirmation; nothing changes until the user confirms.
        fireEvent.click(reselect)
        assert.ok(screen.getByRole('dialog', {name: '确认切换模型'}), id)
        fireEvent.click(screen.getByRole('button', {name: '取消'}))
      }
      assert.deepEqual(draft, before, id)
      view.unmount()
    }
    assert.deepEqual(library, original, id)
  }
})

test('December 21 displays verified channel limits, sources and accessible actions on all 42 cards', t => {
  t.mock.method(Date,'now',()=>noon)
  for (const row of [...fixture.models,...fixture.updated]) {
    const {provider,id} = row, model = find(provider,id), key = provider + '/' + id
    const card = modelCardSpecifications(provider,model)
    const view = render(h(WorkspaceModelManager, {models:{...configModels({connections:[],models:[]}),registry:{providers:{[provider]:{...catalog[provider],models:[model]}}}}}))
    const article = within(view.getByRole('article'))
    assert.equal(article.getByRole('heading', {name:row.label}).textContent,row.label,key)
    assert.equal(article.getByRole('button',{name:/^添加 /}).disabled,false,key)
    assert.equal(article.getByRole('link').getAttribute('href'),card.sources[0],key)
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent,card.context,key)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent,card.maxOutput,key)
    assert.doesNotMatch(view.container.textContent,/开发方待确认/,key)
    view.unmount()
  }
})

test('omitted resolution keeps native generation and edit ratios available in both Web modes', () => {
  const defaults = {
    'replicate/prunaai/p-image-2': '1MP',
    'runware/prunaai:p-image@2': '1K',
    'tokenhub/hy-image-v3.5': 'auto',
    'minimax/MiniMax-H3-Image': '4K',
    'minimax/MiniMax-H3-Image-Highspeed': '4K',
    'fal/meta/muse-image-2': 'auto',
    'ideogram/gpt-image-2-6-flare': 'auto',
    'ideogram/gpt-image-2-6-sunburst': 'auto',
  }
  for (const {provider, id, output} of fixture.models) {
    if (!output.includes('image')) continue
    const route = {accessProvider: provider, modelId: id}
    const caps = find(provider, id).capabilities
    for (const editing of [false,true]) {
      const expected = defaults[provider+'/'+id] ?? (editing ? '2K' : '1K')
      assert.equal(workspaceImageResolution(caps, '', editing, route), expected, id)
      const ratios = (editing ? caps.refineAspectRatiosByResolution : caps.aspectRatiosByResolution)[expected]
      for (const mode of [newDraft().mode,'advanced']) {
        const draft = newDraft()
        draft.mode = mode
        draft.settings[mode].models = {image:route}
        const page = render(h(WorkspaceDrawingSettings, {draft, path:'png', editing, models:{registry}, onChange:()=>{}}))
        const options = menuOptions(screen.getByRole('combobox',{name:/比例/}))
        assert.deepEqual(options.filter(o=>!o.disabled).map(o=>o.value), ['auto',...ratios], id)
        page.unmount()
      }
    }
  }
})
