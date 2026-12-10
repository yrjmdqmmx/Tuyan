import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import WorkspaceAccount from '../src/workspace/WorkspaceAccount.jsx'

const STATUS = /\/api\/auth\/(watcha|wechat|github|google)\/status$/
const providers = requests => requests.map(url => url.match(STATUS)?.[1]).filter(Boolean).sort()
const tick = () => new Promise(resolve => setTimeout(resolve, 20))
afterEach(cleanup)

function mockStatus(t) {
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(String(url))
    return Response.json({ available: true, linked: false, pending: null })
  })
  return requests
}
function Account({ session }) {
  const client = { getSession: async () => ({ data: session }), signOut: async () => ({ data: { success: true } }) }
  return React.createElement(WorkspaceAccount, { client, enabled: true, productionPreview: false, requireLogin: false, apiBase: 'https://account.example.test' }, account =>
    React.createElement('div', null,
      React.createElement('p', null, account.user ? `signed in ${account.user.id}` : 'anonymous'),
      React.createElement('button', { type: 'button', onClick: account.requestIdentityStatus }, 'account page'),
      React.createElement('button', { type: 'button', onClick: account.onSignIn }, 'sign in')))
}

test('a signed-in first screen reads no identity provider status until a page asks for it', async t => {
  const requests = mockStatus(t)
  render(React.createElement(Account, { session: { user: { id: 'user-1', email: 'a@example.test' } } }))
  await screen.findByText('signed in user-1')
  await tick()
  assert.deepEqual(providers(requests), [])
  fireEvent.click(screen.getByRole('button', { name: 'account page' }))
  await waitFor(() => assert.deepEqual(providers(requests), ['github', 'google', 'watcha', 'wechat']))
})

test('opening the login dialog reads identity provider status', async t => {
  const requests = mockStatus(t)
  render(React.createElement(Account, { session: null }))
  await screen.findByText('anonymous')
  await tick()
  assert.deepEqual(providers(requests), [])
  fireEvent.click(screen.getByRole('button', { name: 'sign in' }))
  await waitFor(() => assert.deepEqual(providers(requests), ['github', 'google', 'watcha', 'wechat']))
  assert.ok(await screen.findByRole('dialog', { name: '登录图研' }))
})
