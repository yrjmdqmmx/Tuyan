import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx'
import assert from 'node:assert/strict'
import { test, afterEach } from 'node:test'
import React, { useReducer, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { defaultJournalSelection, JOURNAL_SOURCES } from '@paperbanana/api/journal-rules'
import { getJournalStyleCard } from '../../../packages/figure-taxonomy/src/journal-style-cards.js'
import { parseSvg } from '../src/lib/svgDocument.js'
import JournalStyleGallery from '../src/components/JournalStyleGallery.jsx'
import ReferenceLibraryPanel from '../src/components/ReferenceLibraryPanel.jsx'
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx'
import WorkspaceReferences from '../src/workspace/WorkspaceReferences.jsx'
import { currentDraft, currentJournal, currentTask, newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js'

window.matchMedia = media => ({ media, matches: false, addEventListener() {}, removeEventListener() {} })
afterEach(cleanup)
const click = (name, root = screen) => fireEvent.click(root.getByRole('button', { name }))
const articles = () => screen.queryAllByRole('article').map(el => el.getAttribute('aria-label'))
const tab = () => screen.findByRole('tab', { name: '顶刊风格' }, { timeout: 8000 })

test('gallery tab filters, inspects licensed specimens and applies a v14 journal without network access', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network request') })
  const apply = t.mock.fn()
  function Gallery() {
    const [active, onTab] = useState('templates')
    return React.createElement(ReferenceLibraryPanel, {
      tab: active, onTab, references: [], selectedIds: [], templates: '模板', infographics: '信息图',
      journalStyles: React.createElement(JournalStyleGallery, { tier:'pro', onApplyJournalStyle: apply }),
    })
  }
  render(React.createElement(Gallery))
  assert.equal(articles().length, 0)
  fireEvent.click(await tab())
  assert.equal(articles().length, 12)
  for (const image of screen.getAllByRole('img', { name: /合成示例/ })) {
    assert.match(image.src, /^data:image\/svg\+xml;charset=utf-8,/)
    const { root, box } = parseSvg(decodeURIComponent(image.src.split(',')[1]))
    assert.deepEqual(box, [0, 0, 420, 240])
    assert.match(root.textContent, /Synthetic specimen/)
  }
  click('物理学')
  assert.deepEqual(articles(), ['PRL'])
  click('临床医学')
  assert.deepEqual(articles(), ['The Lancet', 'NEJM'])
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'polack' } })
  assert.deepEqual(articles(), ['NEJM'])
  click('详情')
  const card = getJournalStyleCard('nejm')
  const dialog = within(screen.getByRole('dialog', { name: card.name }))
  const links = dialog.getAllByRole('link')
  for (const url of [...card.officialGuidelineSourceIds.map(id => JOURNAL_SOURCES[id].url), ...card.referenceDois.map(p => p.url)]) {
    assert.ok(links.some(a => a.href === url && a.target === '_blank' && a.rel === 'noopener noreferrer'))
  }
  assert.equal(dialog.getByRole('link', { name: '下载示例 SVG' }).href, dialog.getByAltText(/合成示例/).src)
  for (const license of card.palette.licenses) assert.ok(dialog.getAllByText(license.licenseId).length)
  assert.equal(dialog.getAllByRole('img', { name: /色阶/ }).length, 5)
  fireEvent.keyDown(window, { key: 'Escape' })
  assert.equal(screen.queryByRole('dialog', { name: card.name }), null)
  assert.equal(screen.getByRole('dialog', { name: '参考图库' }).contains(search), true)
  click('详情')
  click('应用到当前图件')
  assert.equal(apply.mock.callCount(), 1)
  assert.deepEqual(apply.mock.calls[0].arguments, [card, { ...defaultJournalSelection('nejm'), widthMm: 84 }])
  assert.equal(fetch.mock.callCount(), 0)
})

test('direct journalStyles entry is lazy, searchable and has a recoverable empty state', async () => {
  render(React.createElement(EntitlementProvider,{tier:'pro'},React.createElement(WorkspaceReferences, { initialTab: 'journalStyles', onClose() {} })))
  assert.equal((await tab()).getAttribute('aria-selected'), 'true')
  fireEvent.change(await screen.findByRole('searchbox', {}, { timeout: 8000 }), { target: { value: 'unknown-venue' } })
  assert.equal(articles().length, 0)
  click('清除筛选')
  assert.equal(articles().length, 12)
  assert.ok(within(screen.getByRole('article', { name: 'Nature' })).getByRole('button', { name: '应用风格' }).disabled)
})

test('one click updates the current draft, preserves other settings and never classifies an uploaded source', async () => {
  let latest
  const initial = newWorkspace('gallery')
  const draft = currentDraft(initial)
  draft.text = '保留草稿'
  draft.attachments.push({ id: 'input', name: 'sample.png', purpose: 'source', status: 'local', type: 'image/png' })
  draft.settings.simple.figureStyle = { minFontPt: 7, widthMm: 95 }
  draft.settings.advanced.figureStyle = { palette: 'tuyan' }
  const initialTaskId = currentTask(initial).id
  function Harness() {
    const [state, dispatch] = useReducer(workspaceReducer, initial)
    latest = state
    return React.createElement(TaskWorkspace, { state, dispatch, onFiles() {}, onSubmit() {} })
  }
  render(React.createElement(EntitlementProvider,{tier:'pro'},React.createElement(Harness)))
  click('参考图库')
  fireEvent.click(await tab())
  const card = await screen.findByRole('article', { name: 'PRL' }, { timeout: 8000 })
  await act(async () => { click('应用风格', within(card)) })
  assert.equal(screen.queryByRole('dialog'), null)
  assert.equal(currentTask(latest).id, initialTaskId)
  assert.equal(currentDraft(latest).text, draft.text)
  assert.deepEqual(currentTask(latest).journalSelection, defaultJournalSelection('prl'))
  const { simple, advanced } = currentDraft(latest).settings
  assert.deepEqual(simple.figureStyle, { minFontPt: 7, widthMm: 86, palette: 'tol_bright', stylePreset: 'journal' })
  assert.deepEqual(advanced.figureStyle, draft.settings.advanced.figureStyle)
  assert.deepEqual(simple.journalSelection, advanced.journalSelection)
  assert.equal(simple.sourceDeclaration, undefined)
  assert.equal(advanced.sourceDeclaration, undefined)
  assert.equal(currentJournal(latest).refineContext.contentType, undefined)
})
