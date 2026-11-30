import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {cleanup, fireEvent, render, within} from '@testing-library/react'
import cases from '../../../test-support/fixtures/new-models-20261130.json' with {type:'json'}
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import ModelPicker from '../src/components/ModelPicker.jsx'
import {WorkspaceModelManager} from '../src/workspace/WorkspaceModelPanels.jsx'
import {modelOption} from '../src/workspace/workspaceModels.js'

const pending = '在线目录已发现；此型号的调用适配尚未核对'
const limits = new Map([[1050000,'≈ 1.1M tokens'],[1000000,'1M tokens'],[1048576,'≈ 1M tokens'],
  [1024000,'≈ 1M tokens'],[128000,'128K tokens'],[65536,'≈ 66K tokens'],[131072,'≈ 131K tokens'],[64000,'64K tokens']])

test('November 30 catalog renders each exact channel identity, numeric limit and pending binding', t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  t.after(cleanup)
  assert.equal(cases.length,25)
  assert.equal(cases.filter(row=>row.selectable).length,9)
  assert.equal(cases.filter(row=>!row.selectable).length,16)
  for (const row of cases) {
    const {provider,id,selectable} = row
    const model = catalog[provider].models.find(item=>item.id === id)
    assert.equal(model?.label,row.label,provider+'/'+id)
    assert.equal(model.selectable,selectable,id)
    const allowedInputs = selectable ? (provider === 'tokenhub' ? ['text'] : ['text', 'image']) : []
    assert.deepEqual(model.inputModalities, allowedInputs, id)
    assert.deepEqual(model.outputModalities, selectable ? ['text'] : [], id)
    assert.equal(model.capabilities.referenceImages, allowedInputs.includes('image'), id)
    const card = modelCardSpecifications(provider,model)
    const missing = row.output?.includes('image') ? '不适用' : '未公布'
    assert.deepEqual(card.fields.inputModalities.value,row.input,id)
    assert.deepEqual(card.fields.outputModalities.value,row.output,id)
    assert.equal(card.fields.totalContextTokens.value,row.context,id)
    assert.equal(card.fields.maxOutputTokens.value,row.maxOutput,id)
    assert.equal(model.specifications.sourceUrls[0],row.source)
    assert.ok(card.sources.includes(provider === 'tokendance' ? 'https://tokendance.space/docs/changelog.md' : row.source),id)
    const registry = {providers:{[provider]:{...catalog[provider],models:[model]}}}
    const library = {connections:[],models:[]}
    const view = render(React.createElement(WorkspaceModelManager,{models:{registry,library,registryStatus:'ready',ready:true}}))
    const article = within(view.getByRole('article'))
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent,limits.get(row.context) || missing,id)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent,limits.get(row.maxOutput) || missing,id)
    assert.equal(article.getByRole('button',{name:/^添加 /}).disabled,!selectable,id)
    for (const [direction, values] of [['输入', row.input], ['输出', row.output]]) {
      const group = article.getByRole('group', {name: direction + '模态'})
      const icons = within(group).getAllByRole('img')
      assert.deepEqual(icons.map(icon => icon.dataset.state),
        ['text', 'image', 'video', 'audio'].map(kind => values?.includes(kind) ? 'supported' : 'unknown'), id)
    }
    if (!selectable) {
      assert.ok(article.getByText(pending))
      const connection = {id:'c',provider,hasCredential:true}
      const entry = {id:'m',modelId:id,connectionId:'c'}
      const option = modelOption(entry,{connections:[connection],models:[entry]},registry,model.roles[0],'png')
      assert.equal(option.reason,pending,id)
      view.unmount()
      const picker = render(React.createElement(ModelPicker, {
        label: '选择模型', role: model.roles[0], registry, route: {accessProvider:provider,modelId:id},
        onRouteChange: () => assert.fail('Pending routes must stay disabled'),
      }))
      fireEvent.click(picker.getByRole('button', {name:'选择模型',exact:true}))
      const choose = picker.getByRole('button', {name:'选择 '+model.label,exact:true})
      assert.equal(choose.disabled,true,id)
      assert.ok(picker.getByText(pending))
      fireEvent.click(choose)
      picker.unmount()
    } else view.unmount()
  }
  const edit = catalog.runware.models.find(model => model.id === 'ideogram:4.6@precise-edit')
  assert.deepEqual(edit.specifications.notes, [
    '仅支持编辑。必须提供源图和文本指令，源图最大为 8192×8192 像素，输出保留源图尺寸。',
  ])
  assert.equal(edit.catalogReview.kind, 'adapter')
  assert.equal(edit.capabilities.requiresSourceImage, true)
  assert.equal(edit.capabilities.imageGeneration, false)
  assert.equal(edit.capabilities.imageEditing, false)
})
