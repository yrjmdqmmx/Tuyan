import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ChangelogPage } from './ChangelogPage.jsx'
import { BenchmarkLocaleProvider, BenchmarkLanguageSwitch } from './BenchmarkLocale.jsx'
import ResourceLinks from '../workspace/ResourceLinks.jsx'
import { WORKSPACE_PAGE_LOADERS, publicPageForPath } from '../workspace/workspacePageLoaders.js'
import changelog from '../data/changelog.json'
import { loadLocaleMessages } from './benchmarkLocale.js'

afterEach(() => { cleanup(); window.history.replaceState({}, '', '/changelog') })

test('topics start collapsed, open independently, and bulk controls preserve source disclosure', () => {
  window.history.replaceState({}, '', '/changelog#v4-0-0')
  render(React.createElement(ChangelogPage, { embedded: true }))
  const entry = document.getElementById('v4-0-0')
  const topics = [...entry.querySelectorAll('.changelog-topic')]
  assert.equal(topics.length, 12)
  assert.ok(topics.every(topic => !topic.open))
  const svg = topics.find(topic => topic.querySelector('strong').textContent === 'SVG 编辑与手工绘图')
  const journal = topics.find(topic => topic.querySelector('strong').textContent === '期刊规则与投稿检查')
  fireEvent.click(svg.querySelector('summary'))
  fireEvent.click(journal.querySelector('summary'))
  assert.ok(svg.open && journal.open)
  assert.equal(svg.querySelectorAll('.changelog-changes li').length, 5)
  assert.match(svg.textContent, /修复旧 SVG 草稿覆盖历史原件/)
  fireEvent.click(svg.querySelector('summary'))
  assert.ok(!svg.open && journal.open)
  const source = entry.querySelector('.changelog-sources')
  fireEvent.click(source.querySelector('summary'))
  fireEvent.click(within(entry).getByRole('button', { name: '全部展开' }))
  assert.ok(topics.every(topic => topic.open))
  const original = changelog.entries.find(item => item.id === entry.id)
  assert.deepEqual([...entry.querySelectorAll('.changelog-changes li')].map(li => li.textContent).sort(), original.changes.map(c => c.text).sort())
  fireEvent.click(within(entry).getByRole('button', { name: '全部收起' }))
  assert.ok(topics.every(topic => !topic.open))
  assert.equal(source.open, true)
  assert.equal(window.location.hash, '#v4-0-0')
  assert.equal(document.querySelector('#v3-8-1 .changelog-topic'), null)
})

test('topic controls and summaries switch languages without closing the current topic', async () => {
  await loadLocaleMessages('en')
  render(React.createElement(BenchmarkLocaleProvider, null, React.createElement(BenchmarkLanguageSwitch), React.createElement(ChangelogPage)))
  const topic = document.querySelector('#v4-0-0 .changelog-topic')
  fireEvent.click(topic.querySelector('summary'))
  try {
    fireEvent.click(screen.getByRole('button', { name: 'English', exact: true }))
    assert.ok(topic.open)
    const milestone = document.getElementById('v5-0')
    assert.match(milestone.textContent, /¥29.*¥79.*¥199.*Alipay.*WeChat Pay/)
    assert.match(milestone.textContent, /GB 45438-2025.*AIGC/)
    assert.doesNotMatch(milestone.textContent, /\p{Script=Han}|Creem|USD|Ultra|Runware|ZenMux|\$/u)
    assert.match(topic.querySelector('summary').textContent, /Workspace and task management/)
    const controls = within(document.getElementById('v4-0-0'))
    assert.ok(controls.getByRole('button', { name: 'Expand all' }))
    assert.ok(controls.getByRole('button', { name: 'Collapse all' }))
    assert.match(topic.querySelector('summary').textContent, /12 updates/)
  } finally { fireEvent.click(screen.getByRole('button', { name: '中文', exact: true })) }
})

test('the 5.0 milestone expands independently of the original October release', () => {
  render(React.createElement(ChangelogPage))
  const current = screen.getByRole('article', { name: 'Tuyan 5.0' })
  const original = screen.getByRole('article', { name: 'Tuyan v4.0.0' })
  assert.equal(within(current).getByRole('link', { name: 'Tuyan 5.0' }).hash, '#v5-0')
  assert.equal(within(current).getByRole('heading', { level: 4 }).textContent, '国内会员套餐上线，论文图件可统一风格并导出可编辑 PPTX')
  assert.match(current.textContent, /版本回顾 · Web/)
  assert.match(original.textContent, /已发布 · Web/)
  fireEvent.click(within(current).getByRole('button', { name: '全部展开' }))
  assert.equal(current.querySelectorAll('.changelog-topic[open]').length, 7)
  assert.equal(original.querySelectorAll('.changelog-topic[open]').length, 0)
  assert.equal(current.querySelectorAll('.changelog-changes li').length, 22)
  assert.deepEqual([...current.querySelectorAll('.changelog-changes li')].map(li => li.textContent).sort(),
    changelog.entries[0].changes.filter(c => !c.editions || c.editions.includes('cn')).map(c => c.text).sort())
  assert.match(current.textContent, /GB 45438-2025.*原图.*AIGC/)
  assert.doesNotMatch(current.textContent, /Creem|USD|Ultra|Runware|ZenMux|\$/)
  fireEvent.click(within(current).getByRole('button', { name: '全部收起' }))
  assert.equal(current.querySelectorAll('.changelog-topic[open]').length, 0)
})

test('legacy published fragments scroll to the independent product entry', () => {
  const original = HTMLElement.prototype.scrollIntoView
  let target
  HTMLElement.prototype.scrollIntoView = function () { target = this.id }
  try {
    window.history.replaceState({}, '', '/changelog#early-ranking-mai')
    render(React.createElement(ChangelogPage))
    assert.equal(target, 'benchmark-v2-1')
  } finally { HTMLElement.prototype.scrollIntoView = original }
})

test('first load selects the overview and shows every public update in date groups', () => {
  render(React.createElement(ChangelogPage))
  const nav = within(screen.getByRole('navigation', { name: '更新分类' }))
  assert.deepEqual(nav.getAllByRole('link').map(link => link.textContent), ['更新日志', '图研工作台', 'Tuyan Benchmark', 'OpenAcad', '生态事件'])
  assert.equal(nav.getByRole('link', { name: '更新日志', exact: true }).getAttribute('aria-current'), 'page')
  const overview = screen.getByRole('region', { name: '更新日志', exact: true })
  assert.equal(within(overview).getAllByRole('article').length, 29)
  assert.equal(document.querySelectorAll('[id="date-2026-09-07"]').length, 1)
  assert.equal(within(screen.getByRole('region', { name: '2026-09-07' })).getAllByRole('article').length, 5)
  assert.equal(overview.querySelector('time').dateTime, '2026-12-31')
  assert.equal(overview.querySelector('article').id, 'v5-0')
  assert.ok(screen.getByRole('heading', { name: 'Tuyan v4.0.0' }))
  assert.ok(screen.getByRole('heading', { name: 'Tuyan v3.7.1' }))
  assert.ok(screen.getByRole('heading', { name: 'Tuyan Benchmark v2.5' }))
  assert.ok(screen.getByRole('heading', { name: 'OpenAcad v1.1.0' }))
  const event = document.getElementById('agent-copy-entry')
  assert.equal(within(event).getByRole('heading').textContent, '智能体接入口令')
  assert.equal(event.querySelector('.changelog-summary'), null)
  assert.equal(screen.queryByRole('searchbox'), null)
  assert.ok(screen.getByRole('heading', { name: 'Tuyan v3.8.0' }))
  assert.doesNotMatch(document.body.textContent, /时间轴|待发布版本|归属待核实|按版本回顾|按图研版本整理|历史微信公告整理稿|搜索更新日志/)
  const source = document.querySelector('#v3-7-1 summary')
  fireEvent.click(source)
  assert.equal(source.parentElement.open, true)
  assert.equal(screen.getByRole('link', { name: '观猹身份登录与绑定' }).getAttribute('href'), 'https://github.com/yrjmdqmmx/Tuyan/pull/193')
})

test('category selection shows only that category, updates selection and returns to the overview', async () => {
  render(React.createElement(ChangelogPage))
  const nav = within(screen.getByRole('navigation', { name: '更新分类' }))
  for (const [label, count] of [['图研工作台', 16], ['Tuyan Benchmark', 5], ['OpenAcad', 4], ['生态事件', 4], ['更新日志', 29]]) {
    fireEvent.click(nav.getByRole('link', { name: label, exact: true }))
    await waitFor(() => assert.equal(nav.getByRole('link', { name: label, exact: true }).getAttribute('aria-current'), 'page'))
    assert.equal(nav.getAllByRole('link').filter(link => link.hasAttribute('aria-current')).length, 1)
    assert.equal(screen.getAllByRole('article').length, count)
    assert.ok(screen.getByRole('region', { name: label, exact: true }))
    if (label === '图研工作台') assert.match(screen.getByRole('region', { name: label }).textContent, /PaperBanana 是 Tuyan 在 1.x–2.x 的历史品牌/)
  }
})

test('direct category links and browser hash navigation restore the selected view', async () => {
  window.history.replaceState({}, '', '/changelog#openacad')
  render(React.createElement(ChangelogPage))
  const nav = within(screen.getByRole('navigation', { name: '更新分类' }))
  assert.equal(nav.getByRole('link', { name: 'OpenAcad', exact: true }).getAttribute('aria-current'), 'page')
  assert.equal(screen.getAllByRole('article').length, 4)
  window.history.replaceState({}, '', '/changelog#benchmark')
  fireEvent(window, new window.HashChangeEvent('hashchange'))
  await waitFor(() => assert.equal(nav.getByRole('link', { name: 'Tuyan Benchmark', exact: true }).getAttribute('aria-current'), 'page'))
  assert.equal(screen.getAllByRole('article').length, 5)
  window.history.replaceState({}, '', '/changelog#unknown')
  fireEvent(window, new window.HashChangeEvent('hashchange'))
  await waitFor(() => assert.equal(nav.getByRole('link', { name: '更新日志', exact: true }).getAttribute('aria-current'), 'page'))
})

// The standalone changelog shell is retired: /changelog boots the routed
// workspace, which mounts the embedded page and owns the shared navigation.
test('routed changelog loads the embedded page without its own session request', async () => {
  const requests = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (input) => { requests.push(String(input)); throw new Error('changelog must not read the network') }
  try {
    assert.equal(publicPageForPath('/changelog'), 'changelog')
    const module = await WORKSPACE_PAGE_LOADERS.changelog()
    assert.equal(module.ChangelogPage, ChangelogPage)
    render(React.createElement(module.ChangelogPage, { embedded: true }))
    assert.equal(screen.queryByRole('heading', { level: 1, name: '更新日志' }), null)
    assert.ok(screen.getByRole('navigation', { name: '更新分类' }))
    assert.equal(screen.queryByRole('navigation', { name: '排行榜导航' }), null)
    assert.deepEqual(requests, [])
  } finally { globalThis.fetch = previousFetch }
})

test('workspace navigation marks only the changelog current, in the inline list and the compact menu', () => {
  for (const menu of [false, true]) {
    const visited = []
    const { unmount } = render(React.createElement(ResourceLinks, { page: 'changelog', menu, onNavigate: page => visited.push(page) }))
    const nav = screen.getByRole(menu ? 'menu' : 'navigation', { name: '资源与帮助' })
    const current = [...nav.querySelectorAll('[aria-current="page"]')]
    assert.deepEqual(current.map(item => item.textContent), ['更新日志'])
    if (menu) assert.ok([...nav.children].every(item => item.getAttribute('role') === 'menuitem' && item.tabIndex === -1))
    fireEvent.click(within(nav).getByRole(menu ? 'menuitem' : 'button', { name: '更新日志' }))
    assert.deepEqual(visited, ['changelog'])
    unmount()
  }
})


test('confirmed early releases show published status and 3.0.0 uses its announcement date', () => {
  render(React.createElement(ChangelogPage))
  for (const id of ['v1-0-0', 'v1-1-0', 'v1-3-0']) assert.match(document.getElementById(id).textContent, /已发布 · Web/)
  assert.equal(document.getElementById('v3-0-0').closest('.changelog-date-group').querySelector('time').dateTime, '2026-08-24')
})

test('an embedded domestic changelog can switch languages inside the Chinese workspace shell', async () => {
  await loadLocaleMessages('en')
  render(React.createElement(BenchmarkLocaleProvider, { translated: false }, React.createElement(ChangelogPage, { embedded: true })))
  const entry = document.getElementById('v5-0')
  const plans = entry.querySelector('.changelog-topic')
  fireEvent.click(plans.querySelector('summary'))
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }))
  try {
    assert.equal(document.documentElement.lang, 'zh-CN')
    assert.equal(document.getElementById('changelog-content').lang, 'en')
    assert.ok(plans.open)
    assert.match(entry.textContent, /¥29.*¥79.*¥199.*Alipay.*WeChat Pay/)
    assert.doesNotMatch(entry.textContent, /\p{Script=Han}|Creem|Ultra|Runware|ZenMux|\$/u)
  } finally { fireEvent.click(screen.getByRole('button', { name: '切换到中文' })) }
  assert.equal(document.getElementById('changelog-content').lang, 'zh-CN')
  assert.match(entry.textContent, /支付宝和微信支付/)
  assert.ok(plans.open)
})
