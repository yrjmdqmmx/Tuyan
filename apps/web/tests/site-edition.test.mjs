import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { globalPages } from '../scripts/global-pages.mjs';
import { resolveSiteEdition, globalSite } from '../src/lib/siteEdition.js';
import { readBenchmarkLocale } from '../src/components/benchmarkLocale.js';

afterEach(cleanup);

test('domestic is the default and global host detection uses exact HTTPS origins', () => {
  assert.equal(globalSite, false);
  assert.equal(readBenchmarkLocale(), 'zh-CN');
  for (const origin of ['https://tuyansci.cn', 'http://tuyanlab.com', 'https://tuyanlab.com.example.org']) {
    assert.equal(resolveSiteEdition(origin), 'cn');
    assert.equal(resolveSiteEdition(origin, true), 'global');
  }
  for (const origin of ['https://tuyanlab.com', 'https://www.tuyanlab.com']) assert.equal(resolveSiteEdition(origin), 'global');
});

test('international hosts replace domestic attribution and both filing links', async () => {
  const { default: WorkspaceFrame } = await import('../src/workspace/WorkspaceFrame.jsx');
  const { container } = render(React.createElement(WorkspaceFrame, { origin: 'https://www.tuyanlab.com' }));
  const footer = screen.getByRole('contentinfo');
  assert.ok(footer.textContent.startsWith('© 2026 Ningbo Topology Technology Co., Ltd. · Tuyan'));
  assert.deepEqual(screen.getAllByRole('link').map(a => a.textContent),
    ['About', 'Terms of Service', 'Privacy Policy', 'Billing & Refund Policy', 'dingyi@tuyansci.cn']);
  assert.doesNotMatch(container.innerHTML, /\p{Script=Han}|mps-beian|miit.gov|mps.gov/u);
});

test('all four English pages expose the configured contact and policies without domestic checkout or filings', () => {
  const pages = globalPages('support@example.org');
  assert.equal(pages.length, 4);
  for (const [path, html] of pages) {
    assert.ok(html.includes('https://tuyanlab.com' + path));
    assert.ok(html.includes('mailto:support@example.org'));
    assert.ok(html.includes('Ningbo Topology Technology Co., Ltd.'));
    assert.doesNotMatch(html, /\p{Script=Han}|mps-beian|CNY|Alipay|WeChat/u);
    for (const [route] of pages) assert.ok(html.includes('href="' + route + '"'));
  }
  assert.throws(() => globalPages('bad"address@example.com'));
});
