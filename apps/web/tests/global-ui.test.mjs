import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';

// Simulate the production origin before evaluating any app module. Node's
// test runner isolates each test file, including the saved locale.
Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://tuyanlab.com/') });
const { loadLocaleMessages, readBenchmarkLocale } = await import('../src/components/benchmarkLocale.js');
await loadLocaleMessages('en');
const { AppLocaleProvider } = await import('../src/components/BenchmarkLocale.jsx');
const { ChangelogPage } = await import('../src/components/ChangelogPage.jsx');
const { default: AuthPanel } = await import('../src/components/AuthPanel.jsx');
const { default: PlusPanel } = await import('../src/components/PlusPanel.jsx');
const { accountPageUrl } = await import('../src/lib/runtimePolicy.js');
const h = React.createElement;
afterEach(cleanup);

test('Global changelog includes English source links and only shows USD plans for Tuyan 4.0', () => {
  const { container } = render(h(AppLocaleProvider, null, h(ChangelogPage)));
  // textContent includes the collapsed topics and historical source links.
  assert.doesNotMatch(container.textContent, /\p{Script=Han}|beian/iu);
  const milestone = screen.getByRole('article', { name: 'Tuyan 4.0' });
  assert.equal(milestone.querySelector('h4').textContent, 'New subscription plans, with Pro unlocking every workflow');
  assert.match(milestone.querySelector('.changelog-summary').textContent, /BYOK Free.*Plus.*Pro.*Max and Ultra/);
  const current = milestone.textContent;
  assert.match(current, /BYOK Free, Plus, Pro \(recommended\), Max and Ultra/);
  assert.match(current, /Plus at \$12, Pro at \$29, Max at \$69 and Ultra at \$149/);
  assert.match(current, /email, Google or GitHub/);
  assert.doesNotMatch(current, /[¥￥]|CNY|Alipay|WeChat|30 calendar days/iu);
});

test('global login defaults to English, even if domestic providers report availability', () => {
  const provider = { status: { available: true, linked: false } };
  assert.equal(readBenchmarkLocale(), 'en');
  assert.equal(accountPageUrl('email-verify.html'), 'https://tuyanlab.com/account/email-verify.html');
  const { container } = render(h(AppLocaleProvider, null, h(AuthPanel, {
    google: provider, github: provider, phoneController: provider, wechat: provider, watcha: provider,
  })));
  assert.equal(document.documentElement.lang, 'en');
  assert.ok(screen.getByLabelText('Email'));
  assert.ok(screen.getByLabelText('Password'));
  for (const name of ['Continue with Google', 'Continue with GitHub']) assert.ok(screen.getByRole('button', { name }));
  assert.doesNotMatch(container.innerHTML, /\p{Script=Han}|mps-beian|wechat|\+86|phone-auth|sms-login/iu);
});

test('global account displays credits without rendering domestic checkout even with a purchasable catalog', async () => {
  const calls = [];
  const request = async path => {
    calls.push(path);
    return path === '/catalog' ? { environment: 'live', capabilities: { canManage: true, canPurchase: true, enabledProviders: ['alipay', 'wechatpay'] } }
      : { membership: { status: 'active', available: 10, held: 1 }, ledger: [] };
  };
  const { container } = render(h(PlusPanel, { userId: 'test-owner', enabled: true, request }));
  assert.ok(await screen.findByText('My credits & billing'));
  assert.ok(screen.getByRole('link', { name: '14-day refunds for unused plans' }));
  assert.doesNotMatch(container.innerHTML, /\p{Script=Han}|mps-beian|wechat|alipay|¥/iu);
  assert.deepEqual(calls, ['/catalog', '/account']);
});

test('global OAuth launch URLs reject domestic and legacy hosts', async () => {
  const { googleLaunchUrl } = await import('../src/lib/google.js');
  const { githubLaunchUrl } = await import('../src/lib/github.js');
  const { AGENT_INSTALLATION_URL, AGENT_SETUP_COMMANDS } = await import('../src/lib/agentAccess.js');
  const globalOrigin = 'https://tuyanlab.com';
  assert.ok(AGENT_INSTALLATION_URL.startsWith(globalOrigin + '/'));
  assert.ok(AGENT_SETUP_COMMANDS.Codex.endsWith(globalOrigin + '/mcp'));
  for (const [provider, launch] of [['google', googleLaunchUrl], ['github', githubLaunchUrl]]) {
    const path = '/api/auth/' + provider + '/launch?ticket=' + '0'.repeat(64);
    assert.equal(launch(globalOrigin + path, '', globalOrigin), globalOrigin + path);
    for (const untrusted of ['https://tuyansci.cn', 'https://openacad.xyz', 'https://tuyanlab.com.example.org']) {
      assert.throws(() => launch(untrusted + path, '', globalOrigin));
    }
  }
});

test('selected figures and published references use English labels and the original paper title', async () => {
  const { default: FigureTypePicker } = await import('../src/components/FigureTypePicker.jsx');
  const { default: ReferenceLibraryPanel } = await import('../src/components/ReferenceLibraryPanel.jsx');
  render(h(FigureTypePicker, { value: 'workflow' }));
  render(h(ReferenceLibraryPanel, {
    templates: 'Templates', selectedIds: [], onRequest() {},
    references: [{ id: 'example', figureTypeId: 'workflow', title: 'A methods paper', titleZh: '图题',
      summary: 'Study workflow', shortIntroZh: '方法', imageUrl: '/example.png', researchDomain: '生命科学' }],
  }));
  assert.ok(screen.getByText('A methods paper'));
  assert.ok(screen.getByText('Study workflow'));
  assert.doesNotMatch(document.body.textContent, /\p{Script=Han}/u);
  screen.getByRole('button', { name: /A methods paper/ }).click();
  assert.ok(await screen.findByRole('button', { name: 'Close image preview' }));
  assert.doesNotMatch(document.body.textContent, /\p{Script=Han}/u);
});

test('account errors keep their actions and provider messages in English', async () => {
  const { formatErrorMessage } = await import('../src/utils.js');
  assert.equal(formatErrorMessage({ code: 'INVALID_EMAIL_OR_PASSWORD' }), 'Incorrect email or password.');
  assert.equal(formatErrorMessage({ code: 'EMAIL_NOT_VERIFIED' }), 'Verify your email to sign in.');
  assert.match(formatErrorMessage({ message: 'ACCOUNT_DELETION_WAITING_FOR_UPLOADS' }), /Deletion will resume when uploads finish/);
});

test('search keeps drafts, submitted tasks, features and tools under translated headings', async () => {
  const { default: WorkspaceSearch } = await import('../src/workspace/WorkspaceSearch.jsx');
  const { newWorkspace } = await import('../src/workspace/workspaceState.js');
  const base = newWorkspace('global-search').tasks[0];
  const tasks = [
    { ...base, id: 'draft', title: 'Draft chart', automaticTitle: false },
    { ...base, id: 'submitted', title: 'Submitted figure', runs: [{ accepted: true, input: { text: 'chart' } }] },
  ];
  render(h(WorkspaceSearch, { tasks, searchStateRef: { current: { query: '', archived: false } }, onClose() {} }));
  for (const text of ['Draft chart', 'Submitted figure', 'Leaderboard', 'Journal guidelines']) {
    assert.ok(screen.getByText(text));
  }
  assert.doesNotMatch(document.body.textContent, /\p{Script=Han}/u);
});
