import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { STATIC_MODEL_REGISTRY } from '../src/lib/staticModelCatalog.js';
import useWorkspaceModels from '../src/workspace/useWorkspaceModels.js';
import { WorkspaceModelManager } from '../src/workspace/WorkspaceModelPanels.jsx';
import { browserCredentialKey } from '../src/workspace/workspaceModels.js';

// Exercises the current workspace model manager and its real save hook; only
// the network is replaced. No provider is called.
const BASE = 'https://byok.fixture';
Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
const original = globalThis.fetch;
let puts, stored;
beforeEach(() => {
  window.localStorage.clear(); puts = []; stored = { revision: 1, connections: [], models: [] };
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).endsWith('/api/model-library')) {
      if (options.method === 'PUT') {
        const { credentials, ...input } = JSON.parse(options.body);
        puts.push({ ...input, credentials });
        // The real service encrypts the key and reports only that one exists.
        stored = { ...input, revision: input.revision + 1, connections: input.connections.map(c => ({ ...c, ...(credentials?.[c.id] ? { hasCredential: true } : {}) })) };
      }
      return Response.json(stored);
    }
    const action = options.body && JSON.parse(options.body).action;
    return Response.json(action === 'modelRegistry' ? { providers: STATIC_MODEL_REGISTRY } : action === 'tokenDanceStatus' ? { available: false, connected: false } : { runtime: 'gateway' });
  };
});
afterEach(() => { cleanup(); globalThis.fetch = original; window.localStorage.clear(); });

function Host({ userId }) {
  const models = useWorkspaceModels(userId, BASE);
  return React.createElement(WorkspaceModelManager, { models, initialView: 'connections', onSignIn() {} });
}
const storedValues = () => Object.keys(window.localStorage).map(key => window.localStorage.getItem(key)).join('\n');
const dialog = () => screen.getByRole('dialog', { name: '配置渠道连接' });
async function openNew() {
  // Wait for the catalog so the form opens on a standard channel.
  await waitFor(() => assert.notEqual(screen.getByRole('button', { name: /^模型目录/ }).textContent, '模型目录0'));
  await waitFor(() => assert.equal(screen.getAllByRole('button', { name: '添加连接' })[0].disabled, false));
  fireEvent.click(screen.getAllByRole('button', { name: '添加连接' })[0]);
  return dialog();
}

test('signed-in users store a new key in the encrypted account store by default, never in localStorage', async () => {
  render(React.createElement(Host, { userId: 'owner' }));
  const form = await openNew();
  const account = within(form).getByRole('radio', { name: /绑定图研账号/ }), browser = within(form).getByRole('radio', { name: /保存在当前浏览器/ });
  assert.equal(account.checked, true);
  assert.equal(browser.checked, false);
  fireEvent.change(within(form).getByRole('textbox', { name: '连接名称' }), { target: { value: '账号密钥' } });
  fireEvent.change(within(form).getByLabelText('API 密钥'), { target: { value: 'sk-account-only-fixture' } });
  fireEvent.click(within(form).getByRole('button', { name: '保存连接' }));
  await waitFor(() => assert.equal(puts.length, 1));
  const [put] = puts, [connection] = put.connections;
  assert.equal(connection.scope, 'account');
  assert.deepEqual(put.credentials, { [connection.id]: 'sk-account-only-fixture' });
  assert.doesNotMatch(JSON.stringify(put.connections), /sk-account-only-fixture/, 'library metadata carries no key');
  await waitFor(() => assert.equal(screen.queryByRole('dialog', { name: '配置渠道连接' }), null));
  assert.doesNotMatch(storedValues(), /sk-account-only-fixture/);
  assert.equal(window.localStorage.getItem(browserCredentialKey(BASE, 'owner', connection)), null);
});

test('guests default to this browser and see that the key is stored as plaintext', async () => {
  render(React.createElement(Host, { userId: null }));
  const form = await openNew();
  const browser = within(form).getByRole('radio', { name: /保存在当前浏览器/ }), account = within(form).getByRole('radio', { name: /绑定图研账号/ });
  assert.equal(browser.checked, true);
  assert.equal(account.disabled, true);
  const warning = browser.closest('label').querySelector('.tw-storage-warning');
  assert.match(warning.textContent, /明文/);
  assert.match(warning.textContent, /本地存储/);
  assert.match(warning.textContent, /公共或共享设备/);
  fireEvent.change(within(form).getByRole('textbox', { name: '连接名称' }), { target: { value: '本机密钥' } });
  fireEvent.change(within(form).getByLabelText('API 密钥'), { target: { value: 'sk-browser-fixture' } });
  fireEvent.click(within(form).getByRole('button', { name: '保存连接' }));
  await waitFor(() => assert.match(storedValues(), /sk-browser-fixture/));
  assert.equal(puts.length, 0, 'a guest library never reaches the account service');
});

test('moving a browser key to the account requires re-entry and leaves no plaintext in localStorage', async () => {
  const connection = { id: 'browser-conn', provider: 'bailian', label: '浏览器连接', scope: 'browser', region: 'global', disabled: false };
  stored = { revision: 3, connections: [connection], models: [] };
  const browserKey = browserCredentialKey(BASE, 'owner', connection);
  window.localStorage.setItem(browserKey, 'sk-old-browser-fixture');
  render(React.createElement(Host, { userId: 'owner' }));
  await waitFor(() => assert.ok(screen.getByText('浏览器连接')));
  fireEvent.click(screen.getByRole('button', { name: '配置', exact: true }));
  const form = dialog();
  assert.equal(within(form).getByRole('radio', { name: /保存在当前浏览器/ }).checked, true, 'an existing connection keeps its location');
  fireEvent.click(within(form).getByRole('radio', { name: /绑定图研账号/ }));
  fireEvent.click(within(form).getByRole('button', { name: '保存连接' }));
  assert.match(within(form).getByRole('alert').textContent, /重新输入/);
  assert.equal(puts.length, 0, 'the old browser key is never copied automatically');
  fireEvent.change(within(form).getByLabelText('API 密钥'), { target: { value: 'sk-new-account-fixture' } });
  fireEvent.click(within(form).getByRole('button', { name: '保存连接' }));
  await waitFor(() => assert.equal(puts.length, 1));
  assert.equal(puts[0].connections[0].scope, 'account');
  assert.deepEqual(puts[0].credentials, { 'browser-conn': 'sk-new-account-fixture' });
  assert.doesNotMatch(JSON.stringify(puts[0]), /sk-old-browser-fixture/);
  await waitFor(() => assert.equal(window.localStorage.getItem(browserKey), null));
  assert.doesNotMatch(storedValues(), /sk-new-account-fixture|sk-old-browser-fixture/);
});
