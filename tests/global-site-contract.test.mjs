import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const template = readFileSync(new URL('../deploy/nginx/tuyanlab.com.conf.example', import.meta.url), 'utf8');
test('the global vhost binds only the chosen interface and keeps callback and probe routes local', () => {
  const rendered = template.replaceAll('${TUYAN_ETH0_IPV4}', '192.0.2.42');
  assert.deepEqual([...rendered.matchAll(/\blisten\s+([^;]+);/g)].map(match => match[1]),
    ['192.0.2.42:80', '192.0.2.42:443 ssl http2']);
  for (const header of ['Strict-Transport-Security', 'X-Content-Type-Options nosniff', 'X-Frame-Options SAMEORIGIN',
    'Referrer-Policy', 'Permissions-Policy']) assert.ok(rendered.includes('add_header ' + header));
  assert.match(rendered, /map \$uri \$tuyan_redirectable \{\s+default 1;\s+\/health 0;\s+\/ready 0;\s+~\^\/api\/plus\/webhooks\/ 0;\s+\/api\/creem\/webhook 0;\s+\}/);
  assert.ok(rendered.includes('~*(googlebot|bingbot) 1;'));
  assert.match(rendered, /map "\$tuyan_country_code:\$tuyan_redirectable:\$tuyan_crawler:\$tuyan_debug" \$tuyan_redirect_cn \{\s+default 0;[^\n]*\s+"CN:1:0:0" 1;\s+\}/);
  assert.ok(rendered.includes('if ($tuyan_redirect_cn) { return 302 https://tuyansci.cn/; }'));
  const hidden = rendered.match(/if \(\$uri ~ "([^"]+)"\) \{ return 403; \}/);
  assert.ok(hidden && hidden.index < rendered.indexOf('return 302'));
  for (const path of ['/.env', '/.git/config', '/nested/.env']) assert.match(path, new RegExp(hidden[1]));
});
