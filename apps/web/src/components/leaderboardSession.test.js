import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import React from 'react'

import { BenchmarkPromptAdminPage, BenchmarkPromptSubmissionPage } from './BenchmarkEvidencePages.jsx'
import { LeaderboardSessionProvider, useLeaderboardSession } from './leaderboardSession.jsx'
import WorkspaceLeaderboard from '../workspace/WorkspaceLeaderboard.jsx'
import ResourceLinks from '../workspace/ResourceLinks.jsx'

// The standalone leaderboard shell (LeaderboardRoot) is retired. Every
// leaderboard route renders WorkspaceLeaderboard inside the workspace, which
// owns sign-in and the account; this provider only shares that session.
afterEach(cleanup)

function SessionConsumer({ label }) {
  const auth = useLeaderboardSession()
  return React.createElement('output', { 'aria-label': label }, auth.isPending ? 'pending' : auth.session?.user?.email || 'anonymous')
}

function ClearSessionButton() {
  const auth = useLeaderboardSession()
  return React.createElement('button', { type: 'button', onClick: auth.clear }, '清除排行榜会话')
}

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

test('one provider performs exactly one session request for multiple route consumers', async () => {
  let requests = 0
  const client = {
    async getSession() {
      requests += 1
      return { data: { user: { id: 'user-1', email: 'reader@example.com' } }, error: null }
    },
  }
  render(React.createElement(LeaderboardSessionProvider, { authEnabled: true, client },
    React.createElement(SessionConsumer, { label: 'ranking session' }),
    React.createElement(SessionConsumer, { label: 'submission session' }),
    React.createElement(SessionConsumer, { label: 'admin session' }),
  ))
  assert.equal(screen.getByLabelText('ranking session').textContent, 'pending')
  await waitFor(() => assert.equal(screen.getByLabelText('ranking session').textContent, 'reader@example.com'))
  assert.equal(screen.getByLabelText('submission session').textContent, 'reader@example.com')
  assert.equal(screen.getByLabelText('admin session').textContent, 'reader@example.com')
  assert.equal(requests, 1)
})

test('disabled auth and an initial session never request a second session', async () => {
  let requests = 0
  const client = { async getSession() { requests += 1; return { data: null, error: null } } }
  render(React.createElement(React.Fragment, null,
    React.createElement(LeaderboardSessionProvider, { authEnabled: false, client }, React.createElement(SessionConsumer, { label: 'guest session' })),
    React.createElement(LeaderboardSessionProvider, { authEnabled: true, client, initialSession: { user: { id: 'user-1', email: 'reader@example.com' } } },
      React.createElement(SessionConsumer, { label: 'workspace session' })),
  ))
  await act(async () => {})
  assert.equal(screen.getByLabelText('guest session').textContent, 'anonymous')
  assert.equal(screen.getByLabelText('workspace session').textContent, 'reader@example.com')
  assert.equal(requests, 0)
})

test('session consumers outside a provider fail loudly instead of reading a stale session', () => {
  const original = console.error
  console.error = () => {}
  try {
    assert.throws(() => render(React.createElement(SessionConsumer, { label: 'orphan' })), /LeaderboardSessionProvider is required/)
  } finally { console.error = original }
})

test('clearing the session advances the generation and ignores a late session response', async () => {
  const pending = deferred()
  let captured
  function Capture() { captured = useLeaderboardSession(); return null }
  render(React.createElement(LeaderboardSessionProvider, { authEnabled: true, client: { getSession: () => pending.promise } },
    React.createElement(Capture), React.createElement(SessionConsumer, { label: 'session' })))
  const before = captured.generation
  assert.equal(captured.isCurrentGeneration(before), true)
  act(() => captured.clear())
  assert.equal(captured.generation, before + 1)
  assert.equal(captured.isCurrentGeneration(before), false)
  assert.equal(captured.isCurrentGeneration(captured.generation), true)
  await act(async () => { pending.resolve({ data: { user: { id: 'late', email: 'late@example.com' } }, error: null }); await pending.promise })
  assert.equal(screen.getByLabelText('session').textContent, 'anonymous')
  assert.equal(captured.session, null)
  assert.equal(captured.isPending, false)
})

test('submission page consumes the provider session instead of fetching a second session', () => {
  render(React.createElement(LeaderboardSessionProvider, { authEnabled: true, initialSession: { user: { id: 'user-1', email: 'reader@example.com' } } },
    React.createElement(BenchmarkPromptSubmissionPage, { apiBase: 'https://gateway.example', backendMode: 'gateway', showNavigation: false }),
  ))
  assert.ok(screen.getByRole('button', { name: '提交候选提示词' }))
  assert.equal(screen.queryByText('登录后提交评估题'), null)
})

test('clearing session immediately clears admin rows and ignores late queue responses', async () => {
  const previousFetch = globalThis.fetch
  const queueOperations = []
  globalThis.fetch = async (_input, options = {}) => {
    const body = JSON.parse(options.body)
    if (body.action === 'adminStatus') return new Response(JSON.stringify({ code: 0, isAdmin: true }), { status: 200 })
    if (body.action === 'adminCommunityList') {
      const operation = deferred()
      queueOperations.push(operation)
      return operation.promise
    }
    throw new Error(`unexpected ${body.action}`)
  }
  try {
    render(React.createElement(LeaderboardSessionProvider, { authEnabled: true, initialSession: { user: { id: 'admin-1', email: 'admin@example.com' } } },
      React.createElement(ClearSessionButton),
      React.createElement(BenchmarkPromptAdminPage, { apiBase: 'https://gateway.example', backendMode: 'gateway', showNavigation: false }),
    ))
    await waitFor(() => assert.equal(queueOperations.length, 1))
    fireEvent.click(screen.getByRole('button', { name: '清除排行榜会话' }))
    await act(async () => {
      queueOperations.forEach((operation, index) => operation.resolve(new Response(JSON.stringify({ code: 0, pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }, rows: [{ submissionId: `late-${index}`, status: 'pending', prompt: '迟到数据', capability: 'race' }] }), { status: 200 })))
      await Promise.all(queueOperations.map((operation) => operation.promise))
    })
    assert.equal(screen.queryByText('迟到数据'), null)
    assert.ok(screen.getByText('需要站长账号才能访问。'))
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('routed leaderboard shares the workspace account session and never reads its own', async () => {
  const previousFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (input) => { requests.push(String(input)); return new Response(JSON.stringify({ error: 'Fixture unavailable' }), { status: 503 }) }
  try {
    const { rerender } = render(React.createElement(WorkspaceLeaderboard, { account: { user: { id: 'user-1', email: 'reader@example.com' } }, enabled: false }))
    fireEvent.click(screen.getByRole('button', { name: '提交评估题' }))
    assert.ok(screen.getByRole('button', { name: '提交候选提示词' }))
    // Switching accounts remounts the provider instead of keeping the old session.
    rerender(React.createElement(WorkspaceLeaderboard, { account: { onSignIn() {} }, enabled: false }))
    fireEvent.click(screen.getByRole('button', { name: '提交评估题' }))
    await screen.findByRole('heading', { name: '登录后提交评估题' })
    assert.equal(screen.queryByRole('button', { name: '提交候选提示词' }), null)
    assert.equal(requests.some(url => /get-session|\/api\/auth\//.test(url)), false)
  } finally { globalThis.fetch = previousFetch }
})

for (const [path, active] of [['/leaderboard', '综合排名'], ['/leaderboard/methodology', '评估方法'], ['/leaderboard/submit-prompt', '提交评估题']]) {
  test(`routed leaderboard navigation highlights ${active} for ${path}`, () => {
    const visited = []
    render(React.createElement(WorkspaceLeaderboard, { account: {}, enabled: false, navigation: { route: { leaderboardPath: path }, navigateHref: href => visited.push(href) } }))
    const nav = screen.getByRole('navigation', { name: '排行榜页面' })
    assert.deepEqual(within(nav).getAllByRole('button').map(button => button.textContent).slice(0, 3), ['综合排名', '评估方法', '提交评估题'])
    assert.deepEqual([...nav.querySelectorAll('[aria-current="page"]')].map(item => item.textContent), [active])
    assert.equal(within(nav).queryByRole('button', { name: '社区评估题审核' }), null)
    fireEvent.click(within(nav).getByRole('button', { name: '评估方法' }))
    assert.deepEqual(visited, ['/leaderboard/methodology'])
  })
}

test('workspace resource links keep exact outbound targets in new tabs', () => {
  render(React.createElement(ResourceLinks, { page: 'leaderboard', onNavigate() {} }))
  const nav = screen.getByRole('navigation', { name: '资源与帮助' })
  for (const [name, href] of [['GitHub', 'https://github.com/yrjmdqmmx/Tuyan'], ['OpenAcad', 'https://openacad.xyz/']]) {
    const link = within(nav).getByRole('link', { name })
    assert.equal(link.getAttribute('href'), href)
    assert.equal(link.getAttribute('target'), '_blank')
    assert.match(link.getAttribute('rel'), /noopener/)
  }
  assert.equal(nav.querySelectorAll('[aria-current="page"]').length, 0)
})
