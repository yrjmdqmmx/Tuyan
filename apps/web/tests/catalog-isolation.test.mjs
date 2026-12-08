import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ModelPicker from '../src/components/ModelPicker.jsx'

afterEach(() => { cleanup(); document.body.innerHTML = '' })

test('quarantined TokenDance models are hidden from search and recover without changing selection', async () => {
  const user = userEvent.setup(), changes = []
  const model = { id: 'deepseek-v3.2', label: 'DeepSeek V3', vendor: '深度求索', roles: ['main'], selectable: false, disabledReason: 'supported_protocols 返回 null，已暂停调用；请稍后重试目录。' }
  const props = { label: '主模型', role: 'main', provider: 'tokendance', value: 'qwen3.8-flash', onChange: id => changes.push(id), models: [
    { id: 'qwen3.8-flash', label: 'Qwen 3.8 Flash', roles: ['main'], selectable: true }, model,
  ] }
  const view = render(React.createElement(ModelPicker, props))
  await user.click(screen.getByRole('button', { name: '主模型', exact: true }))
  await waitFor(() => assert.ok(document.activeElement === screen.getByRole('button', { name: '关闭模型选择' })))
  await user.type(screen.getByRole('searchbox', { name: '搜索主模型' }), model.id)
  assert.equal(screen.getByRole('searchbox', { name: '搜索主模型' }).value, model.id)
  assert.equal(screen.queryByRole('region', { name: '暂不可用的模型' }), null)
  assert.equal(screen.queryByRole('button', { name: '选择 DeepSeek V3' }), null)
  assert.deepEqual(changes, [])
  view.rerender(React.createElement(ModelPicker, { ...props, models: [props.models[0], { ...model, selectable: true, disabledReason: '' }] }))
  assert.equal(screen.queryByRole('region', { name: '暂不可用的模型' }), null)
  assert.ok(screen.getByRole('button', { name: '选择 DeepSeek V3' }))
  assert.deepEqual(changes, [])
})

test('compact picker hides quarantined choices while explaining the saved selection', async () => {
  const previous = window.matchMedia
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  try {
    const user = userEvent.setup()
    render(React.createElement(ModelPicker, { label: '主模型', role: 'main', provider: 'tokendance', value: 'deepseek-v3.2', onChange() { assert.fail('must not select quarantined model') }, models: [
      { id: 'deepseek-v3.2', label: 'DeepSeek V3', vendor: '深度求索', roles: ['main'], selectable: false, disabledReason: '目录读取超时，请稍后重试目录。' },
    ] }))
    await user.click(screen.getByRole('button', { name: '主模型', exact: true }))
    assert.equal(screen.queryByRole('button', { name: /观猹/ }), null)
    assert.equal(screen.queryByRole('button', { name: '厂商 深度求索' }), null)
    assert.equal(screen.queryByRole('region', { name: '暂不可用的模型' }), null)
    assert.ok(screen.getByText('所选模型当前不可用，请重新选择。'))
    assert.equal(screen.queryByRole('button', { name: '选择 DeepSeek V3' }), null)
  } finally { window.matchMedia = previous }
})
