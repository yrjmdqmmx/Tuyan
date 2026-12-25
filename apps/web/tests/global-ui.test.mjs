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
const { default: AuthPanel } = await import('../src/components/AuthPanel.jsx');
const { default: PlusPanel } = await import('../src/components/PlusPanel.jsx');
const { accountPageUrl } = await import('../src/lib/runtimePolicy.js');
const h = React.createElement;
afterEach(cleanup);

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
  assert.ok(await screen.findByText('Credits and billing period'));
  assert.ok(screen.getByRole('link', { name: 'Billing & Refund Policy' }));
  assert.doesNotMatch(container.innerHTML, /\p{Script=Han}|mps-beian|wechat|alipay|¥/iu);
  assert.deepEqual(calls, ['/catalog', '/account']);
});
