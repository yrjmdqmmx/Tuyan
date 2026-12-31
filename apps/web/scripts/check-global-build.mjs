import { globalMessages, globalUiLeaks } from './global-ui-literals.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { globalLinks } from '../src/lib/siteEdition.js';

const messages = globalMessages();
let chunks = 0;
const leaks = [];
const forbidden = /浙ICP备|浙公网安备|mps-beian|2026071869|33020302002351|91330212MAK5HGAJ3C|带 AI 标识下载|无显式水印原图/u;
for (const file of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  const path = join(file.parentPath, file.name);
  const content = file.isFile() ? readFileSync(path, 'utf8') : '';
  if (path.endsWith('.html')) assert.doesNotMatch(content, /\p{Script=Han}|CNY|WeChat|Alipay|[¥￥]/iu, 'Domestic copy in ' + path);
  if (path.endsWith('.js') && file.isFile()) {
    chunks++;
    const found = globalUiLeaks(content, file.name, messages);
    if (found.length) leaks.push(path + ' ' + found.join(' | '));
  }
  if (forbidden.test(path) || forbidden.test(content)) {
    throw Error('Domestic filing or download UI leaked into ' + path);
  }
}
for (const [path] of [...globalLinks, ['/membership-terms.html']]) {
  const page = readFileSync(join('dist', path), 'utf8');
  assert.match(page, /<html lang="en">/);
  assert.ok(page.includes('Ningbo Topology Technology Co., Ltd.'));
  assert.match(page, /<nav [^>]*>.*href="\/pricing\.html">Pricing<\/a>/);
  if (['/pricing.html', '/billing-refund-policy.html', '/membership-terms.html'].includes(path)) {
    for (const price of [12, 29, 69, 149]) assert.ok(page.includes('>$' + price + '<'), 'Missing $' + price + ' in ' + path);
  }
}
assert.ok(chunks > 0, 'Missing Global JavaScript chunks');
if (leaks.length) throw Error('Untranslated Global UI in '+leaks.join('\n'));
console.log(`Global JS scan passed (${chunks} chunks).`);
console.log('Global static pages and filing isolation passed.');
