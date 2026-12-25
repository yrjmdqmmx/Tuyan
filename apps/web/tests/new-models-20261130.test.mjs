import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {cleanup, render, within} from '@testing-library/react'
import cases from '../../../test-support/fixtures/new-models-20261130.json' with {type:'json'}
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {WorkspaceModelManager} from '../src/workspace/WorkspaceModelPanels.jsx'

const limits = new Map([[1050000,'≈ 1.1M tokens'],[1000000,'1M tokens'],[1048576,'≈ 1M tokens'],
  [1024000,'≈ 1M tokens'],[128000,'128K tokens'],[65536,'≈ 66K tokens'],[131072,'≈ 131K tokens'],[64000,'64K tokens']])

test('November 30 catalog renders each exact channel identity, numeric limit and enabled binding', t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  t.after(cleanup)
  assert.equal(cases.length,25)
  assert.equal(cases.filter(row=>row.selectable).length,25)
  for (const row of cases) {
    const {provider,id,selectable} = row
    const model = catalog[provider].models.find(item=>item.id === id)
    const refreshed = provider==='tokenhub' && id==='hy4-flash'
    if (refreshed) assert.equal(row.label,'Hy4-Flash')
    assert.equal(model?.label,refreshed ? 'Hy4.1 Flash' : row.label,provider+'/'+id)
    assert.equal(model.selectable,selectable,id)
    const generationOnly = provider === 'tokendance' && id.startsWith('kling-image')
    const hasImages = row.input.includes('image') && provider !== 'tokenhub' && !generationOnly
    assert.deepEqual(model.inputModalities, hasImages ? ['text','image'] : ['text'], id)
    assert.deepEqual(model.outputModalities, row.output.includes('image') ? ['image'] : ['text'], id)
    assert.equal(model.capabilities.referenceImages, hasImages, id)
    const card = modelCardSpecifications(provider,model)
    const missing = row.output.join() === 'image' ? '不适用' : '未公布'
    assert.deepEqual(card.fields.inputModalities.value,row.input,id)
    assert.deepEqual(card.fields.outputModalities.value,row.output,id)
    assert.equal(card.fields.totalContextTokens.value,row.context,id)
    assert.equal(card.fields.maxOutputTokens.value,row.maxOutput,id)
    assert.equal(model.specifications.sourceUrls[0],row.source)
    assert.ok(card.sources.length, id)
    const registry = {providers:{[provider]:{...catalog[provider],models:[model]}}}
    const library = {connections:[],models:[]}
    const view = render(React.createElement(WorkspaceModelManager,{models:{registry,library,registryStatus:'ready',ready:true}}))
    const article = within(view.getByRole('article'))
    assert.equal(Boolean(article.queryByText('清晰度 · 2K / 4K / 8K')),
      id === 'klingai:kling-image@4.0' || id === 'kling-image-4.0',id)
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent,limits.get(row.context) || missing,id)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent,limits.get(row.maxOutput) || missing,id)
    assert.equal(article.getByRole('button',{name:/^添加 /}).disabled,!selectable,id)
    for (const [direction, values] of [['输入', row.input], ['输出', row.output]]) {
      const group = article.getByRole('group', {name: direction + '模态'})
      const icons = within(group).getAllByRole('img')
      assert.deepEqual(icons.map(icon => icon.dataset.state),
        ['text', 'image', 'video', 'audio'].map(kind => values?.includes(kind) ? 'supported' : provider === 'tokendance' ? 'unsupported' : 'unknown'), id)
    }
    view.unmount()
  }
})
