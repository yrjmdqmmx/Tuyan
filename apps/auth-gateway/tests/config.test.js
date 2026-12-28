import assert from 'node:assert/strict';
import test from 'node:test';

import { loadGatewayConfig } from '../src/config.js';

function validEnv(overrides = {}) {
  return {
    NODE_ENV: 'production',
    AUTH_BASE_URL: 'https://api.paperbanana.asia',
    BETTER_AUTH_SECRET: 'better-auth-secret-with-at-least-32-bytes',
    MONGODB_URI: 'mongodb://mongo:27017/paperbanana_auth',
    PAPERBANANA_API_URL: 'http://paperbanana-api:3006/paperbanana-api',
    PAPERBANANA_GATEWAY_TOKEN: 'gateway-token',
    PAPERBANANA_GUEST_COOKIE_SECRET: 'guest-cookie-secret-with-at-least-32-bytes',
    ADMIN_USER_IDS: 'admin-id',
    ...overrides,
  };
}

test('ecosystem service is optional but configured URL and token must be complete and bounded', () => {
  assert.deepEqual(loadGatewayConfig(validEnv()).ecosystem, {});
  const token = 'test-ecosystem-token-at-least-32-bytes';
  assert.deepEqual(loadGatewayConfig(validEnv({ECOSYSTEM_WORKER_URL:'http://ecosystem-worker:8092',ECOSYSTEM_WORKER_TOKEN:token})).ecosystem, {url:'http://ecosystem-worker:8092',token});
  for (const url of ['file:///tmp/worker', 'http://user:pass@worker', 'http://worker/render', 'http://worker?secret=x', 'http://worker#x']) assert.throws(() => loadGatewayConfig(validEnv({ECOSYSTEM_WORKER_URL:url,ECOSYSTEM_WORKER_TOKEN:token})));
  assert.throws(() => loadGatewayConfig(validEnv({ECOSYSTEM_WORKER_URL:'http://worker',ECOSYSTEM_WORKER_TOKEN:'short'})));
  assert.throws(() => loadGatewayConfig(validEnv({ECOSYSTEM_WORKER_TOKEN:token})));
});

test('requires an explicit backend URL', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ PAPERBANANA_API_URL: '', LAF_API_URL: '' })),
    /PAPERBANANA_API_URL is required/,
  );
});

test('prefers the Node API when both backend URLs are configured', () => {
  const config = loadGatewayConfig(validEnv({ LAF_API_URL: 'https://legacy.example/paperbanana-api' }));

  assert.equal(config.backend.mode, 'node');
  assert.equal(config.backend.url, 'http://paperbanana-api:3006/paperbanana-api');
});

test('retired backend URL cannot replace the required Node API', () => {
  assert.throws(() => loadGatewayConfig(validEnv({ PAPERBANANA_API_URL: '', LAF_API_URL: 'https://retired.example/api' })), /PAPERBANANA_API_URL is required/);
});

test('rejects a missing shared gateway token', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ PAPERBANANA_GATEWAY_TOKEN: '   ' })),
    /PAPERBANANA_GATEWAY_TOKEN is required/,
  );
});

test('requires a 32-byte guest cookie secret', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ PAPERBANANA_GUEST_COOKIE_SECRET: 'too-short' })),
    /PAPERBANANA_GUEST_COOKIE_SECRET must be at least 32 bytes/,
  );
});

test('validates the previous guest cookie secret when configured', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ PAPERBANANA_GUEST_COOKIE_SECRET_PREVIOUS: 'too-short' })),
    /PAPERBANANA_GUEST_COOKIE_SECRET_PREVIOUS must be at least 32 bytes/,
  );
});

test('parses bounded timeouts and the single trusted ingress hop', () => {
  const config = loadGatewayConfig(validEnv({ PAPERBANANA_BACKEND_TIMEOUT_MS: '2500' }));

  assert.equal(config.backend.timeoutMs, 2500);
  assert.equal(config.trustProxy, 1);
  assert.equal(config.listenHost, '0.0.0.0');
});

test('requires immutable admin user IDs and rejects email-shaped values', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ ADMIN_USER_IDS: '' })),
    /ADMIN_USER_IDS is required/,
  );
  assert.throws(
    () => loadGatewayConfig(validEnv({ ADMIN_USER_IDS: 'owner@example.com' })),
    /ADMIN_USER_IDS must contain immutable user IDs/,
  );
  assert.throws(
    () => loadGatewayConfig(validEnv({ ADMIN_USER_IDS: ',,,' })),
    /ADMIN_USER_IDS must contain at least one immutable user ID/,
  );

  const config = loadGatewayConfig(validEnv({ ADMIN_USER_IDS: 'admin-1,admin-2,admin-1' }));
  assert.deepEqual([...config.adminUserIds], ['admin-1', 'admin-2']);
  assert.equal(config.adminEmails, undefined);
});

test('Plus beta IDs are optional, exact, deduplicated and independent of administrators', () => {
  for (const value of [undefined, '', '  , , ']) {
    assert.deepEqual(loadGatewayConfig(validEnv({ PLUS_BETA_USER_IDS: value })).plus.plusBetaUserIds, new Set());
  }
  const config = loadGatewayConfig(validEnv({ PLUS_BETA_USER_IDS: ' beta-A, ,beta-b, beta-A , ' }));
  assert.deepEqual(config.plus.plusBetaUserIds, new Set(['beta-A', 'beta-b']));
  assert.deepEqual(config.adminUserIds, new Set(['admin-id']));
  assert.equal(config.plus.adminOnly, true);
  assert.throws(() => loadGatewayConfig(validEnv({
    PLUS_ENABLED: 'true', PLUS_PAYMENT_ENVIRONMENT: 'live', PLUS_ADMIN_ONLY: 'true',
    PLUS_BETA_USER_IDS: 'beta-A', PLUS_NEW_PURCHASES_ENABLED: 'true',
  })), /PLUS_LIVE_NOT_READY/);
  for (const value of ['beta-A,*', 'bad id', 'alias@domain', 'x'.repeat(201)]) {
    assert.throws(() => loadGatewayConfig(validEnv({ PLUS_BETA_USER_IDS: value })), {
      message: 'PLUS_BETA_USER_IDS must contain immutable user IDs',
    });
  }
});

test('default origins include exact WeChat runtime and developer tool origins', () => {
  const config = loadGatewayConfig(validEnv());

  assert.deepEqual(config.frontendOrigins, [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://tuyansci.cn',
    'https://www.paperbanana.asia',
    'https://paperbanana.asia',
    'https://servicewechat.com',
    'https://developers.weixin.qq.com',
  ]);
});

test('explicit legacy Web origins cannot omit required WeChat origins', () => {
  const config = loadGatewayConfig(
    validEnv({
      FRONTEND_ORIGINS: 'https://www.paperbanana.asia,https://paperbanana.asia',
    }),
  );

  assert.deepEqual(config.frontendOrigins, [
    'https://www.paperbanana.asia',
    'https://paperbanana.asia',
    'https://servicewechat.com',
    'https://developers.weixin.qq.com',
  ]);
});

test('email security defaults are fail-safe and use fixed HTTPS account pages', () => {
  const config = loadGatewayConfig(validEnv());

  assert.deepEqual(config.authEmail, {
    deliveryEnabled: false,
    requireVerification: false,
    verificationCallbackUrl: 'https://tuyansci.cn/account/email-verified.html',
    resetPasswordUrl: 'https://tuyansci.cn/account/reset-password.html',
    windowSeconds: 900,
    windowMax: 3,
    dailyMax: 10,
    directMail: null,
  });
});

test('email delivery requires dedicated DirectMail credentials and approved callback origins', () => {
  assert.throws(
    () => loadGatewayConfig(validEnv({ AUTH_REQUIRE_EMAIL_VERIFICATION: 'true' })),
    /AUTH_EMAIL_DELIVERY_ENABLED must be enabled/,
  );
  assert.throws(
    () => loadGatewayConfig(validEnv({ AUTH_EMAIL_DELIVERY_ENABLED: 'true' })),
    /ALIBABA_DIRECTMAIL_ACCESS_KEY_ID is required/,
  );
  assert.throws(
    () => loadGatewayConfig(validEnv({
      AUTH_EMAIL_DELIVERY_ENABLED: 'true',
      ALIBABA_DIRECTMAIL_ACCESS_KEY_ID: 'dedicated-id',
      ALIBABA_DIRECTMAIL_ACCESS_KEY_SECRET: 'dedicated-secret',
      ALIBABA_DIRECTMAIL_ENDPOINT: 'dm.example.invalid',
      AUTH_VERIFICATION_CALLBACK_URL: 'http://paperbanana.asia/account/email-verified.html',
    })),
    /AUTH_VERIFICATION_CALLBACK_URL must use https/,
  );
  assert.throws(
    () => loadGatewayConfig(validEnv({
      AUTH_EMAIL_DELIVERY_ENABLED: 'true',
      ALIBABA_DIRECTMAIL_ACCESS_KEY_ID: 'dedicated-id',
      ALIBABA_DIRECTMAIL_ACCESS_KEY_SECRET: 'dedicated-secret',
      ALIBABA_DIRECTMAIL_ENDPOINT: 'dm.example.invalid',
      AUTH_PASSWORD_RESET_URL: 'https://evil.example/reset',
    })),
    /AUTH_PASSWORD_RESET_URL must use paperbanana.asia/,
  );
});

test('email delivery defaults to the Hangzhou DirectMail API and remains bounded', () => {
  const config = loadGatewayConfig(validEnv({
    AUTH_EMAIL_DELIVERY_ENABLED: 'true',
    AUTH_REQUIRE_EMAIL_VERIFICATION: 'true',
    ALIBABA_DIRECTMAIL_ACCESS_KEY_ID: 'dedicated-id',
    ALIBABA_DIRECTMAIL_ACCESS_KEY_SECRET: 'dedicated-secret',
    ALIBABA_DIRECTMAIL_ACCOUNT_NAME: 'account@mail.paperbanana.asia',
    ALIBABA_DIRECTMAIL_FROM_ALIAS: '图研 Tuyan',
    AUTH_EMAIL_WINDOW_MAX: '4',
    AUTH_EMAIL_DAILY_MAX: '12',
  }));

  assert.equal(config.authEmail.deliveryEnabled, true);
  assert.equal(config.authEmail.requireVerification, true);
  assert.equal(config.authEmail.windowMax, 4);
  assert.equal(config.authEmail.dailyMax, 12);
  assert.deepEqual(config.authEmail.directMail, {
    accessKeyId: 'dedicated-id',
    accessKeySecret: 'dedicated-secret',
    endpoint: 'dm.aliyuncs.com',
    regionId: 'cn-hangzhou',
    accountName: 'account@mail.paperbanana.asia',
    fromAlias: '图研 Tuyan',
  });
});

test('domestic login ignores stale Watcha and Google OAuth configuration', () => {
  for(const env of [{}, {SITE_EDITION:'cn', WATCHA_OAUTH_ENABLED:'false'}, {SITE_EDITION:'cn', WATCHA_OAUTH_ENABLED:'true', GOOGLE_OAUTH_ENABLED:'true'}]) {
    const config=loadGatewayConfig(validEnv(env));
    assert.deepEqual(config.watcha,{enabled:false,clientId:'',clientSecret:'',scopes:'read email'});
    assert.deepEqual(config.google,{enabled:false});
  }
});


test('new gateway can use exact Hangzhou account origin while old gateway stays unchanged', () => {
  const config = loadGatewayConfig(validEnv({
    AUTH_BASE_URL: 'https://tuyansci.cn', FRONTEND_ORIGINS: 'https://tuyansci.cn',
    AUTH_VERIFICATION_CALLBACK_URL: 'https://tuyansci.cn/account/email-verified.html',
    AUTH_PASSWORD_RESET_URL: 'https://tuyansci.cn/account/reset-password.html',
  }));
  assert.equal(config.authBaseUrl, 'https://tuyansci.cn/');
  assert.equal(config.cookieSameSite, 'lax');
  assert.equal(config.cookieDomain, '');
  assert.ok(config.frontendOrigins.includes('https://tuyansci.cn'));
  for (const origin of ['https://tuyansci.cn.evil.example', 'https://evil.tuyansci.cn', 'https://tuyansci.cn:444', 'http://tuyansci.cn']) {
    assert.throws(() => loadGatewayConfig(validEnv({ AUTH_PASSWORD_RESET_URL: origin + '/account/reset-password.html' })));
  }
  assert.equal(loadGatewayConfig(validEnv()).authEmail.resetPasswordUrl, 'https://tuyansci.cn/account/reset-password.html');
});

test('site configuration defaults to CN and scopes account and payment callbacks to the configured site', async () => {
  const { returnUrl, notifyUrl } = await import('../src/payments/common.js');
  const { renderAccountEmail } = await import('../src/email.js');
  const cn = loadGatewayConfig(validEnv());
  assert.equal(cn.siteEdition, 'cn');
  assert.equal(cn.publicSiteOrigin, 'https://tuyansci.cn');
  assert.equal(returnUrl(), 'https://tuyansci.cn/?view=account&section=account');
  const origin = 'https://preview.example.org';
  const globalEnv = validEnv({ SITE_EDITION: 'global', PUBLIC_SITE_ORIGIN: origin + '/', SMS_LOGIN_ENABLED: 'true', WECHAT_OAUTH_ENABLED: 'true' });
  const site = loadGatewayConfig(globalEnv);
  assert.equal(site.sms.enabled || site.wechat.enabled, false);
  assert.equal(site.authEmail.resetPasswordUrl, origin + '/account/reset-password.html');
  assert.equal(notifyUrl('example', site.publicSiteOrigin), origin + '/api/plus/webhooks/example');
  assert.doesNotMatch(JSON.stringify(renderAccountEmail('verification', site.authEmail.verificationCallbackUrl, 'global')), /\p{Script=Han}/u);
  assert.throws(() => loadGatewayConfig({ ...globalEnv, AUTH_PASSWORD_RESET_URL: 'https://tuyansci.cn/' }));
  assert.throws(() => loadGatewayConfig({ ...globalEnv, PLUS_ENABLED: 'true', PLUS_ALIPAY_ENABLED: 'true' }), /GLOBAL_ADMIN_PILOT/);
  assert.throws(() => loadGatewayConfig(validEnv({ SITE_EDITION: 'abroad' })), /SITE_EDITION/);
  for (const PUBLIC_SITE_ORIGIN of ['http://example.org', 'https://example.org/x', 'https://example.org/?a=1', 'https://user@example.org']) {
    assert.throws(() => loadGatewayConfig(validEnv({ PUBLIC_SITE_ORIGIN })), /PUBLIC_SITE_ORIGIN/);
  }
});
