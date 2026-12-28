import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { siteBuild } from '../scripts/site-build.mjs';

function build(t, edition) {
  const dir = mkdtempSync(join(tmpdir(), 'tuyan-site-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pages = ['about.html', 'privacy-policy.html', 'terms-of-service.html', 'membership-terms.html',
    'account', 'ecosystem-preview.html', 'sitemap.xml', 'robots.txt'];
  for (const path of pages) cpSync(new URL('../public/' + path, import.meta.url), join(dir, path), { recursive: true });
  const plugin = siteBuild();
  plugin.configResolved({ env: { VITE_SITE_EDITION: edition } });
  plugin.writeBundle({ dir });
  return dir;
}

const hosted = [
  ['Plus', '$12 / month', '2,000', '1'],
  ['Pro', '$29 / month', '5,500', '2'],
  ['Max', '$69 / month', '14,000', '3'],
  ['Ultra', '$149 / month', '32,000', '5'],
];

test('Global acceptable use explicitly covers prohibited content, screening and consequences', t => {
  const dir = build(t, 'global');
  const doc = new JSDOM(readFileSync(join(dir, 'terms-of-service.html'), 'utf8')).window.document;
  const policy = doc.querySelector('h2 + p + section[aria-labelledby="content-policy"]');
  assert.equal(policy.previousElementSibling.previousElementSibling.textContent, 'Accounts and acceptable use');
  for (const phrase of ['generate, edit or export illegal, abusive or sexual content', 'sexually explicit',
    'adult (NSFW) imagery', 'nudity', 'CSAM', 'child exploitation', 'non-consensual intimate imagery',
    'hate speech', 'harassment', 'extreme violence', 'illegal materials', 'Automated content moderation screens',
    'all generation and editing prompts before any model is invoked', 'immediately block',
    'immediate account termination without refund']) assert.ok(policy.textContent.includes(phrase), phrase);
});

test('English public pages link directly to pricing and expose the same USD terms without a session', t => {
  const dir = build(t, 'global');
  const read = name => readFileSync(join(dir, name), 'utf8');
  assert.match(read('sitemap.xml'), /https:\/\/tuyanlab\.com\/pricing\.html/);
  for (const page of ['about', 'terms-of-service', 'privacy-policy', 'pricing', 'billing-refund-policy', 'membership-terms']) {
    const html = read(page + '.html');
    assert.doesNotMatch(html, /\p{Script=Han}|mps-beian|2026071869|33020302002351|CNY|Alipay|WeChat|[¥￥]|not yet on sale/iu);
    const doc = new JSDOM(html).window.document;
    assert.equal(doc.documentElement.lang, 'en');
    assert.equal(doc.querySelector('script'), null);
    assert.equal(doc.querySelector('footer nav a[href="/pricing.html"]').textContent, 'Pricing');
    assert.ok(doc.querySelector('footer').textContent.includes('© 2026 Ningbo Topology Technology Co., Ltd. · Tuyan'));
    for (const path of ['about', 'terms-of-service', 'privacy-policy', 'billing-refund-policy']) {
      assert.ok(doc.querySelector('nav a[href="/' + path + '.html"]'));
    }
    assert.ok(doc.querySelector('a[href="mailto:dingyi@tuyansci.cn"]'));
    if (!['pricing', 'billing-refund-policy', 'membership-terms'].includes(page)) continue;
    const text = doc.querySelector('main').textContent;
    for (const phrase of ['USD', 'auto-renew monthly', 'Cancel anytime', 'your account', 'Creem customer portal',
      'Merchant of Record', 'VAT at checkout', 'end of the current billing period', 'bills you directly']) {
      assert.ok(text.includes(phrase), phrase);
    }
    const rows = Array.from(doc.querySelectorAll('table[aria-label="Monthly plans in USD"] tbody tr'), row =>
      Array.from(row.cells, cell => cell.textContent.trim().replace(/\s+/g, ' ')));
    if (page === 'pricing') {
      assert.equal(doc.querySelector('#workflow').textContent, 'Workflow features by tier');
      assert.deepEqual([...doc.querySelectorAll('.features tbody tr')].map(row=>row.cells[2].textContent), ['1 / 20','5 / 100','25 / 300','100 / 1,000']);
      for (const phrase of ['31 scientific icons', '86 scientific icons', '162 scientific icons', 'zero hosted credits', 'require Max or Ultra']) assert.ok(text.includes(phrase), phrase);
      assert.deepEqual(rows.shift(), ['BYOK Free', '$0 / month', 'Unlimited', 'Standard']);
      assert.deepEqual(rows, hosted.map(([name, ...values]) => [name === 'Pro' ? 'Pro Recommended' : name, ...values]));
      for (const name of ['Gemini', 'Claude', 'GPT', 'Flux', 'Qwen', 'Seedream', 'free forever', 'own API keys']) {
        assert.ok(text.includes(name), name);
      }
    } else {
      assert.deepEqual(rows, hosted);
      for (const phrase of ['14 days', 'prorated refund', 'Failed jobs', 'original payment method']) {
        assert.ok(text.includes(phrase), phrase);
      }
    }
  }
});

test('default and explicit cn builds exclude USD pages and preserve domestic membership terms', t => {
  for (const edition of [undefined, 'cn']) {
    const dir = build(t, edition);
    for (const path of ['pricing.html', 'billing-refund-policy.html']) {
      assert.equal(existsSync(join(dir, path)), false);
      assert.equal(existsSync(join(dir, 'global', path)), false);
    }
    assert.deepEqual(readFileSync(join(dir, 'membership-terms.html')), readFileSync(new URL('../public/membership-terms.html', import.meta.url)));
    assert.doesNotMatch(readFileSync(join(dir, 'sitemap.xml'), 'utf8'), /pricing\.html|billing-refund-policy/);
  }
});
