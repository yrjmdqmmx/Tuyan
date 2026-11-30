import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import {cleanup, render, screen} from '@testing-library/react'
import {STATIC_MODEL_REGISTRY} from '../src/lib/staticModelCatalog.js'
import {RESOLUTION_OPTIONS} from '../src/constants.js'
import WorkspaceDrawingSettings from '../src/workspace/WorkspaceDrawingSettings.jsx'
import {newDraft} from '../src/workspace/workspaceState.js'
import {chooseMenuOption, menuOptions} from './menu-helpers.mjs'

test('Precise Edit displays 自动 and preserves the explicit auto resolution separately from the model default', t => {
  t.after(cleanup)
  const draft = newDraft()
  draft.mode = 'advanced'
  const settings = draft.settings.advanced
  settings.models = {image:{accessProvider:'runware', modelId:'ideogram:4.6@precise-edit'}}
  settings.imageSize = ''
  const props = {draft, path:'png', editing:true, models:{registry:{providers:STATIC_MODEL_REGISTRY}},
    onChange: updated => { draft.settings.advanced = updated }}
  const view = render(React.createElement(WorkspaceDrawingSettings, props))
  const control = screen.getByRole('combobox', {name:'清晰度'})
  assert.deepEqual(menuOptions(control).map(({value, textContent}) => [value, textContent]),
    [['', '沿用模型默认'], ['auto', '自动']])
  chooseMenuOption(control, 'auto')
  assert.equal(draft.settings.advanced.imageSize, 'auto')
  view.rerender(React.createElement(WorkspaceDrawingSettings, props))
  assert.equal(control.value, 'auto')
  assert.equal(control.textContent, '自动')
  assert.equal(RESOLUTION_OPTIONS.find(([value]) => value === 'auto')[1], '自动')
})

test('workspace model-specific menus submit the selected Kling tier', t => {
  t.after(cleanup)
  for (const [accessProvider,modelId,editing,tiers] of [
    ['runware','klingai:kling-image@4.0',false,['2K','4K','8K']],
    ['runware','klingai:kling-image@4.0',true,['2K','4K','8K']],
    ['tokendance','kling-image-4.0',false,['2K','4K','8K']],
    ['tokendance','kling-image-4.0-long-image',false,['1K','2K']],
  ]) {
    const draft = newDraft()
    draft.mode = 'advanced'
    draft.settings.advanced.models = {image:{accessProvider,modelId}}
    const view = render(React.createElement(WorkspaceDrawingSettings, {draft, path:'png', editing,
      models:{registry:{providers:STATIC_MODEL_REGISTRY}}, onChange:updated => { draft.settings.advanced = updated }}))
    const control = screen.getByRole('combobox',{name:'清晰度'})
    assert.deepEqual(menuOptions(control).map(row => row.value),['',...tiers])
    chooseMenuOption(control,tiers.at(-1))
    assert.equal(draft.settings.advanced.imageSize,tiers.at(-1))
    view.unmount()
  }
})
