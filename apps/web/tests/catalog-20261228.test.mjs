import { replayDecember28Notices } from '../../../test-support/catalog-history-20261231.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { ModelLifecycleBadge } from '../src/components/ModelSpecifications.jsx'
import { auditedModelLifecycle } from '../src/lib/modelAudit.js'
import { STATIC_MODEL_REGISTRY } from '../src/lib/staticModelCatalog.js'
import { catalogRows } from '../src/workspace/WorkspaceModelCatalog.jsx'
import ModelPicker from '../src/components/ModelPicker.jsx'
import batch from '../../../test-support/fixtures/catalog-20261228.json' with { type: 'json' }

test('December 28 catalog and both role pickers preserve the exact channel ID', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T10:00:00+08:00'))
  const registry = { providers: STATIC_MODEL_REGISTRY }
  for (const { provider, id, label } of batch.models) for (const role of ['main', 'vision']) {
    const rows = catalogRows(registry, { provider, role, query: id })
    assert.deepEqual(rows.map(row => row.model.id), [id])
    const picked = []
    const view = render(React.createElement(ModelPicker, {
      label: role, role, registry, route: { accessProvider: provider, modelId: id },
      onRouteChange: value => picked.push(value),
    }))
    try {
      fireEvent.click(view.getByRole('button', {name: role, exact: true}))
      const dialog = within(view.getByRole('dialog'))
      const option = dialog.getByRole('button', { name: '选择 ' + label, exact: true })
      assert.equal(option.disabled, false)
      fireEvent.click(option)
      assert.equal(picked.length, 1)
      assert.equal(picked[0].accessProvider, provider)
      assert.equal(picked[0].modelId, id)
    } finally { cleanup() }
  }
})

test('AntLing retirement dialogs distinguish the standard and video-compatible replacements', t => {
  replayDecember28Notices(t, 'antling')
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T10:00:00+08:00'))
  for (const [modelId, name] of [['Ling-3.0-flash', 'Ling 3.3-flash'], ['Ling-3.0-flash-VL', 'Ling 3.2-flash']]) {
    const provider = 'antling', lifecycle = auditedModelLifecycle(provider, modelId)
    const view = render(React.createElement(ModelLifecycleBadge, { provider, modelId, lifecycle }))
    try {
      const badge = view.getByRole('button')
      assert.ok(badge.title.endsWith('可改选 ' + name))
      fireEvent.click(badge)
      const dialog = view.getByRole('dialog', { name: '下线公告' })
      assert.equal(dialog.querySelector('p').textContent, badge.title)
      assert.equal(within(dialog).getByRole('link').href, 'https://developer.ant-ling.com/zh-CN/docs/models/deprecation/')
    } finally { cleanup() }
  }
})
