import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AccountSettingsDialog from '../src/components/AccountSettingsDialog.jsx'
import ContactDialog from '../src/components/ContactDialog.jsx'
import FeedbackDialog from '../src/components/FeedbackDialog.jsx'
import { BenchmarkEvidenceImage } from '../src/components/BenchmarkEvidencePages.jsx'

const h = React.createElement
const frame = () => act(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
const backdrop = () => document.querySelector('.accessible-dialog-backdrop')

afterEach(cleanup)

function Launcher({ label, renderDialog }) {
  const [open, setOpen] = React.useState(false)
  return h(React.Fragment, null,
    h('button', { type: 'button', onClick: () => setOpen(true) }, label),
    renderDialog(open, () => setOpen(false)))
}

test('contact dialog focuses its close button, traps Tab, closes on Escape and returns focus', async () => {
  const user = userEvent.setup()
  render(h(Launcher, { label: '联系作者入口', renderDialog: (open, close) => h(ContactDialog, { open, onClose: close }) }))
  const opener = screen.getByRole('button', { name: '联系作者入口' })
  await user.click(opener)
  const dialog = screen.getByRole('dialog', { name: '联系作者' })
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  await frame()
  const close = screen.getByRole('button', { name: '关闭' })
  assert.equal(document.activeElement, close)
  await user.tab()
  assert.equal(document.activeElement, close, 'Tab stays inside the dialog')
  await user.tab({ shift: true })
  assert.equal(document.activeElement, close)
  await user.keyboard('{Escape}')
  assert.equal(screen.queryByRole('dialog'), null)
  assert.equal(document.activeElement, opener)
})

test('feedback dialog cycles Tab between its first and last controls and closes from the backdrop', async () => {
  const user = userEvent.setup()
  let closed = 0
  render(h(FeedbackDialog, { open: true, isSubmitting: false, onClose: () => { closed += 1 }, onSubmit: async () => true }))
  await frame()
  const first = screen.getByRole('button', { name: '关闭意见反馈' })
  const last = screen.getByRole('textbox', { name: '联系方式' })
  assert.equal(document.activeElement, first)
  await user.tab({ shift: true })
  assert.equal(document.activeElement, last, 'Shift+Tab wraps from the first control to the last')
  await user.tab()
  assert.equal(document.activeElement, first, 'Tab wraps from the last control to the first')
  fireEvent.mouseDown(screen.getByRole('dialog', { name: '意见反馈' }))
  assert.equal(closed, 0, 'presses inside the panel do not close it')
  fireEvent.mouseDown(backdrop())
  assert.equal(closed, 1)
})

test('a submission in flight keeps the feedback dialog open', async () => {
  let closed = 0
  render(h(FeedbackDialog, { open: true, isSubmitting: true, onClose: () => { closed += 1 }, onSubmit: async () => true }))
  await frame()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  fireEvent.mouseDown(backdrop())
  assert.equal(closed, 0)
  assert.equal(screen.getByRole('button', { name: '关闭意见反馈' }).disabled, true)
})

test('Escape closes only the top dialog when two are stacked', async () => {
  const closed = []
  const { rerender } = render(h(React.Fragment, null,
    h(ContactDialog, { open: true, onClose: () => closed.push('contact') }),
    h(FeedbackDialog, { open: true, isSubmitting: false, onClose: () => closed.push('feedback'), onSubmit: async () => true })))
  await frame()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  assert.deepEqual(closed, ['feedback'])
  rerender(h(React.Fragment, null, h(ContactDialog, { open: true, onClose: () => closed.push('contact') })))
  fireEvent.keyDown(document.body, { key: 'Escape' })
  assert.deepEqual(closed, ['feedback', 'contact'])
})

test('account deletion in progress ignores Escape and backdrop presses until the request settles', async () => {
  const original = globalThis.fetch
  let settle
  globalThis.fetch = (_url, init) => {
    if (init?.method === 'POST') return new Promise(resolve => { settle = () => resolve(Response.json({ code: 202, accepted: true, phase: 'business' }, { status: 202 })) })
    return Promise.resolve(Response.json({ code: 0, state: 'active' }))
  }
  let closed = 0
  try {
    render(h(AccountSettingsDialog, { apiBase: '', email: 'fixture@example.test', onClose: () => { closed += 1 }, onDeleted: () => assert.fail('deletion is only accepted') }))
    await frame()
    assert.equal(document.activeElement, screen.getByRole('button', { name: '关闭账号设置' }))
    await waitFor(() => assert.ok(screen.getByLabelText('当前登录密码')))
    fireEvent.change(screen.getByLabelText('当前登录密码'), { target: { value: 'fixture-password' } })
    fireEvent.change(screen.getByLabelText('输入“删除账号”确认'), { target: { value: '删除账号' } })
    await waitFor(() => assert.equal(screen.getByRole('button', { name: '永久删除账号' }).disabled, false))
    fireEvent.click(screen.getByRole('button', { name: '永久删除账号' }))
    // Escape in the same tick as the submit still lands on the guard.
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => assert.ok(screen.getByRole('button', { name: '正在永久删除' })))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.mouseDown(backdrop())
    assert.equal(screen.getByRole('button', { name: '关闭账号设置' }).disabled, true)
    assert.equal(closed, 0)
    assert.ok(screen.getByRole('dialog', { name: '账号与隐私' }))

    await act(async () => { settle() })
    await waitFor(() => assert.match(screen.getByRole('status').textContent, /申请已受理/))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    assert.equal(closed, 1, 'Escape works again once the request settles')
  } finally { globalThis.fetch = original }
})

test('benchmark lightbox is a labelled modal with a close button, Escape, backdrop close and focus return', async () => {
  const user = userEvent.setup()
  const variants = [
    { kind: 'thumbnail', url: 'https://img.example/thumb.webp', width: 640, height: 320 },
    { kind: 'full', url: 'https://img.example/full.webp', width: 2400, height: 1200 },
  ]
  render(h(BenchmarkEvidenceImage, { variants, alt: '模型样本' }))
  const opener = screen.getByRole('button', { name: '查看模型样本高清图' })
  await user.click(opener)
  const dialog = screen.getByRole('dialog', { name: '模型样本高清图' })
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  await frame()
  const close = screen.getByRole('button', { name: '关闭高清图' })
  assert.equal(document.activeElement, close)
  await user.tab()
  assert.equal(document.activeElement, close, 'Tab stays on the only control')
  await user.keyboard('{Escape}')
  assert.equal(screen.queryByRole('dialog'), null)
  assert.equal(document.activeElement, opener)

  await user.click(opener)
  fireEvent.mouseDown(backdrop())
  assert.equal(screen.queryByRole('dialog'), null)
  await user.click(opener)
  await user.click(screen.getByRole('button', { name: '关闭高清图' }))
  assert.equal(screen.queryByRole('dialog'), null)
})
