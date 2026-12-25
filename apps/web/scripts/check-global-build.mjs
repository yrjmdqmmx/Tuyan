import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { legalLinks } from '../src/lib/siteEdition.js';

const forbidden = /浙ICP备|浙公网安备|mps-beian/u;
for (const file of readdirSync('dist', { recursive: true, withFileTypes: true })) {
  const path = join(file.parentPath, file.name);
  if (forbidden.test(path) || (file.isFile() && forbidden.test(readFileSync(path, 'utf8')))) {
    throw Error('Domestic filing leaked into ' + path);
  }
}
for (const [path] of legalLinks) {
  const page = readFileSync(join('dist', path), 'utf8');
  assert.match(page, /<html lang="en">/);
  assert.doesNotMatch(page, /\p{Script=Han}|CNY|WeChat|Alipay/iu);
  assert.ok(page.includes('Ningbo Topology Technology Co., Ltd.'));
}
console.log('Global static pages and filing isolation passed.');
