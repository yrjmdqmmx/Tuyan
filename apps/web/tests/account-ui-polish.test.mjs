import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import WechatIdentityPanel from '../src/components/WechatIdentityPanel.jsx';
import GithubIdentityPanel from '../src/components/GithubIdentityPanel.jsx';

const read = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
afterEach(cleanup);

test('login, identity and account-dialog styles load with their lazy chunks, not the entry stylesheet', () => {
  const entry = read('appStyles.js');
  for (const sheet of ['github', 'google', 'wechat', 'social-identity', 'phone-auth']) assert.doesNotMatch(entry, new RegExp(`components/${sheet}\\.css`, 'u'), sheet);
  assert.match(read('components/AuthPanel.jsx'), /import '\.\/phone-auth\.css';/u);
  assert.match(read('components/PhoneCodeForm.jsx'), /import '\.\/phone-auth\.css';/u);
  for (const panel of ['GithubIdentityPanel', 'GoogleIdentityPanel', 'WechatIdentityPanel', 'PhoneBindingPanel']) assert.match(read(`components/${panel}.jsx`), /import '\.\/social-identity\.css';/u, panel);
  assert.match(read('components/AccountSettingsDialog.jsx'), /import '\.\/accountSettingsDialog\.css'/u);
  const global = read('styles.css');
  for (const selector of ['.account-dialog', '.account-delete-panel', '.danger-button', '.legal-links', '.dialog-close']) assert.ok(!global.includes(`${selector} {`), `${selector} left styles.css`);
  // The required-login dialog renders before the login chunk loads, so its focus rule stays global.
  assert.match(read('workspace/workspace.css'), /@layer control-focus\{\.tw-required-login-dialog:focus-visible/u);
  assert.doesNotMatch(read('components/phone-auth.css'), /tw-required-login-dialog/u);
});

test('irreversible deletion keeps a danger treatment and visible 44px controls', () => {
  const css = read('components/accountSettingsDialog.css');
  assert.match(css, /\.account-delete-panel \{[^}]*background: var\(--tuyan-danger-soft\);[^}]*border: 1px solid var\(--tuyan-danger-border\)/u);
  assert.match(css, /\.danger-button \{[^}]*min-height: 44px;[^}]*background: var\(--tuyan-danger\)/u);
  assert.match(css, /\.danger-button:disabled \{ cursor: not-allowed; opacity: 0\.55; \}/u);
});

test('WeChat and phone bindings share the GitHub row; bound state is a status badge', () => {
  render(React.createElement(React.Fragment, null,
    React.createElement(GithubIdentityPanel, { loggedIn: true, controller: { status: { available: true, linked: true }, start() {} } }),
    React.createElement(WechatIdentityPanel, { loggedIn: true, controller: { status: { available: true, linked: true }, start() {} } }),
    React.createElement(WechatIdentityPanel, { controller: { status: { available: true }, start() {} } })));
  const rows = [...document.querySelectorAll('.social-identity-account')];
  assert.deepEqual(rows.map(row => row.getAttribute('aria-label')), ['GitHub 登录', '微信登录']);
  for (const row of rows) assert.equal(row.querySelector('[role=status]').className, 'social-identity-linked');
  assert.ok(screen.getByRole('button', { name: '微信扫码登录' }).classList.contains('auth-provider-button'));
  const phone = read('components/PhoneBindingPanel.jsx');
  assert.match(phone, /className="social-identity-account phone-binding-panel" aria-label="手机号登录"/u);
});

test('account, login and dialog stylesheets keep 12px text, tokenised colours and the sage heatmap', () => {
  const files = ['workspace/account-settings.css', 'workspace/account-profile.css', 'components/accountSettingsDialog.css', 'components/phone-auth.css', 'components/social-identity.css', 'workspace/workspacePromptGuide.css', 'workspace/workspaceArchive.css'];
  for (const file of files) {
    const css = read(file);
    for (const [, size] of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/gu)) assert.ok(Number(size) >= 12, `${file}: ${size}px`);
    assert.doesNotMatch(css, /#0b87ff|#0757a4|#6bb7ff|#cce6ff|#64748b|#b42318/iu, file);
  }
  const activity = read('workspace/account-profile.css');
  assert.match(activity, /--activity-4:var\(--tuyan-sage\)/u);
  assert.match(activity, /\.tw-heatmap-cells button\[data-level="4"\]\{background:var\(--activity-4\)\}/u);
});
