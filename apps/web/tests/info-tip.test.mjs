import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import InfoTip from '../src/components/InfoTip.jsx'
import AccessibleDialog from '../src/components/AccessibleDialog.jsx'

const h = React.createElement
const tip = (props = {}) => h(InfoTip, { label: '评审轮数说明', ...props }, props.children ?? '最多评审 3 次。')
const frame = () => act(() => new Promise(resolve => requestAnimationFrame(() => resolve())))

afterEach(cleanup)

test('the trigger is a labelled icon button that exposes its note only while open', () => {
  render(tip())
  const button = screen.getByRole('button', { name: '评审轮数说明' })
  assert.equal(button.getAttribute('type'), 'button')
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(button.getAttribute('aria-controls'), null)
  assert.equal(button.getAttribute('aria-describedby'), null)
  assert.equal(button.querySelector('svg').getAttribute('aria-hidden'), 'true')
  assert.equal(screen.queryByRole('tooltip'), null)

  fireEvent.mouseEnter(button.parentElement)
  const note = screen.getByRole('tooltip')
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  assert.equal(button.getAttribute('aria-controls'), note.id)
  assert.equal(button.getAttribute('aria-describedby'), note.id)
  assert.equal(note.textContent, '最多评审 3 次。')
  fireEvent.mouseLeave(button.parentElement)
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(screen.queryByRole('tooltip'), null)
})

test('keyboard focus previews the note and blur outside closes it', () => {
  render(h('div', null, tip(), h('button', { type: 'button' }, '下一项')))
  const button = screen.getByRole('button', { name: '评审轮数说明' })
  fireEvent.focus(button)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  fireEvent.blur(button, { relatedTarget: screen.getByRole('button', { name: '下一项' }) })
  assert.equal(button.getAttribute('aria-expanded'), 'false')
})

test('click pins the note through hover changes; a second click, an outside press or Escape closes it', () => {
  render(h('div', null, tip({ title: '评审轮数' }), h('p', null, '页面其他内容')))
  const button = screen.getByRole('button', { name: '评审轮数说明' })
  fireEvent.mouseEnter(button.parentElement)
  fireEvent.click(button)
  fireEvent.mouseLeave(button.parentElement)
  assert.equal(button.getAttribute('aria-expanded'), 'true', 'pinned notes survive hover-out')
  assert.ok(screen.getByRole('tooltip').textContent.startsWith('评审轮数'))

  fireEvent.pointerDown(screen.getByRole('tooltip'))
  assert.equal(button.getAttribute('aria-expanded'), 'true', 'pressing inside the note keeps it open')
  fireEvent.click(button)
  assert.equal(button.getAttribute('aria-expanded'), 'false')

  fireEvent.click(button)
  fireEvent.pointerDown(screen.getByText('页面其他内容'))
  assert.equal(button.getAttribute('aria-expanded'), 'false')

  fireEvent.click(button)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  fireEvent.mouseEnter(button.parentElement)
  fireEvent.mouseLeave(button.parentElement)
  assert.equal(button.getAttribute('aria-expanded'), 'false', 'Escape also clears the pin')
})

test('touch taps toggle the note without a hover preview', () => {
  render(tip())
  const button = screen.getByRole('button', { name: '评审轮数说明' })
  fireEvent.pointerEnter(button.parentElement, { pointerType: 'touch' })
  fireEvent.mouseEnter(button.parentElement)
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  fireEvent.click(button)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  fireEvent.mouseLeave(button.parentElement)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  fireEvent.click(button)
  assert.equal(button.getAttribute('aria-expanded'), 'false')
})

test('opening one note closes any other open note', () => {
  render(h('div', null, tip({ label: '第一项说明' }), tip({ label: '第二项说明' })))
  const first = screen.getByRole('button', { name: '第一项说明' })
  const second = screen.getByRole('button', { name: '第二项说明' })
  fireEvent.click(first)
  fireEvent.click(second)
  assert.equal(first.getAttribute('aria-expanded'), 'false')
  assert.equal(second.getAttribute('aria-expanded'), 'true')
  assert.equal(screen.getAllByRole('tooltip').length, 1)
})

test('Escape inside a dialog closes only the note; the next Escape closes the dialog', async () => {
  let closed = 0
  render(h(AccessibleDialog, { open: true, onClose: () => { closed += 1 }, labelledBy: 'tip-dialog-title' },
    h('h2', { id: 'tip-dialog-title' }, '生成设置'), tip()))
  await frame()
  const button = screen.getByRole('button', { name: '评审轮数说明' })
  fireEvent.focus(button)
  fireEvent.keyDown(button, { key: 'Escape' })
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.equal(closed, 0, 'the dialog stays open')
  fireEvent.keyDown(button, { key: 'Escape' })
  assert.equal(closed, 1)
})

test('a region note is named by its trigger and carries an optional title', () => {
  render(tip({ bubbleRole: 'region', title: '完整生成', children: h('span', { className: 'info-tip-line' }, '增加风格整理') }))
  fireEvent.click(screen.getByRole('button', { name: '评审轮数说明' }))
  const region = screen.getByRole('region', { name: '评审轮数说明' })
  assert.equal(region.querySelector('.info-tip-title').textContent, '完整生成')
  assert.ok(region.textContent.includes('增加风格整理'))
})

test('the note flips above and clamps inside the viewport, correcting for an offset containing block', () => {
  const original = window.HTMLElement.prototype.getBoundingClientRect
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('info-tip-button')) return rect(1000, 700, 28, 28)
    // A transformed ancestor renders the fixed note 50px right and 20px down of its coordinates.
    if (this.classList.contains('info-tip-bubble')) return rect((parseFloat(this.style.left) || 0) + 50, (parseFloat(this.style.top) || 0) + 20, 300, 200)
    return rect(0, 0, 0, 0)
  }
  try {
    render(tip())
    const button = screen.getByRole('button', { name: '评审轮数说明' })
    fireEvent.click(button)
    const note = screen.getByRole('tooltip')
    assert.equal(note.dataset.side, 'top')
    assert.equal(note.style.visibility, '')
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth
    assert.equal(parseFloat(note.style.left) + 50, viewportWidth - 300 - 8, 'right edge stays 8px inside the viewport')
    assert.equal(parseFloat(note.style.top) + 20, 700 - 6 - 200, 'sits 6px above the trigger')
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = original
  }
})

test('the note stays below the trigger when there is room and never starts left of the margin', () => {
  const original = window.HTMLElement.prototype.getBoundingClientRect
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('info-tip-button')) return rect(4, 40, 28, 28)
    if (this.classList.contains('info-tip-bubble')) return rect(parseFloat(this.style.left) || 0, parseFloat(this.style.top) || 0, 300, 120)
    return rect(0, 0, 0, 0)
  }
  try {
    render(tip())
    fireEvent.click(screen.getByRole('button', { name: '评审轮数说明' }))
    const note = screen.getByRole('tooltip')
    assert.equal(note.dataset.side, 'bottom')
    assert.equal(parseFloat(note.style.left), 8)
    assert.equal(parseFloat(note.style.top), 74)
    cleanup()
    render(tip({ preferRight: true }))
    fireEvent.click(screen.getByRole('button', { name: '评审轮数说明' }))
    const beside = screen.getByRole('tooltip')
    assert.equal(beside.dataset.side, 'right')
    assert.equal(parseFloat(beside.style.left), 38)
    assert.equal(parseFloat(beside.style.top), 8)
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = original
  }
})
