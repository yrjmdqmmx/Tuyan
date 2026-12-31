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
import { modelOption } from '../src/workspace/workspaceModels.js'
import { thinkingProfile } from '../src/lib/thinking.js'
import batch from '../../../test-support/fixtures/catalog-20261231.json' with { type: 'json' }

test('December 31 catalog and all applicable role pickers preserve the exact channel ID', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T10:00:00+08:00'))
  const registry = { providers: STATIC_MODEL_REGISTRY }
  for (const { provider, id, label, input, output } of batch.models) {
    const roles = output.includes('image') ? ['image'] : input.includes('image') ? ['main', 'vision'] : ['main']
    for (const role of roles) {
      const operation = id.endsWith('/edit') ? 'editing' : 'generation'
      const rows = catalogRows(registry, { provider, role, query: id })
      assert.deepEqual(rows.map(row => row.model.id), [id])
      const picked = []
      const view = render(React.createElement(ModelPicker, {
        label: role, role, registry, operation, outputFormat:'png', route: { accessProvider: provider, modelId: id },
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
  }
})

test('retired library entries keep their exact ID, remain unavailable and offer explicit reselection', () => {
  for (const { key, image } of batch.removed) {
    const [provider,modelId] = key.split('/')
    const entry = {id:'saved', connectionId:'c', modelId}
    const library = {connections:[{provider,id:'c',hasCredential:true}], models:[entry]}
    const before = structuredClone(library)
    const option = modelOption(entry, library, {providers:STATIC_MODEL_REGISTRY}, image ? 'image' : 'main', image ? 'png' : 'svg')
    assert.match(option.reason, /原型号已不可用，请重新选择/, key)
    assert.equal(thinkingProfile(provider,modelId,'main','openai-chat-completions'), undefined)
    assert.deepEqual(library, before)
  }
})

test('Bailian and SiliconFlow show the exact date, replacement and notice link', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-31T10:00:00+08:00'))
  for (const { key, date, displaySource, replacement } of batch.lifecycle) {
    const [provider,...rest] = key.split('/'), modelId = rest.join('/')
    const lifecycle = auditedModelLifecycle(provider,modelId)
    const view = render(React.createElement(ModelLifecycleBadge, {provider,modelId,lifecycle}))
    try {
      const badge = view.getByRole('button')
      assert.ok(badge.textContent.includes(date))
      assert.equal(badge.title.includes('可改选'), Boolean(replacement), key)
      if (replacement) assert.ok(badge.title.endsWith(lifecycle.replacementDisplayName))
      fireEvent.click(badge)
      const dialog = view.getByRole('dialog', {name:'下线公告'})
      assert.equal(dialog.querySelector('p').textContent, badge.title)
      assert.equal(within(dialog).getByRole('link').href, displaySource)
    } finally { cleanup() }
  }
})
