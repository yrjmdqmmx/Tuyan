import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';

import { createAccountDeletionService, createDeletionStore } from '../src/account-deletion.js';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { createApp } from '../src/app.js';
import { createModelLibraryStore } from '../src/model-library.js';
import { loadGatewayConfig } from '../src/config.js';
import { createPlusStore } from '../src/plus-store.js';
import { plusStoreNamespace } from '../src/plus-admin-pilot.js';
import { createOrderService } from '../src/payments/orders.js';
import { createGuestToken, readGuestIdentity } from '../src/guest-identity.js';

function config(overrides = {}) {
  return {
    production: true,
    requireLogin: false, // Explicit legacy compatibility fixture; production defaults to required.
    frontendOrigins: ['https://paperbanana.asia'],
    trustProxy: 1,
    adminToken: 'internal-admin-token',
    adminUserIds: new Set(['admin-id']),
    guestCookie: {
      name: '__Host-paperbanana_guest',
      secret: 'current-guest-cookie-secret-32-bytes-long',
      previousSecret: '',
      ttlSeconds: 30 * 24 * 60 * 60,
      secure: true,
    },
    backend: { mode: 'node' },
    maintenance: { retryAfterSeconds: 120 },
    oss: {
      bucket: 'paperbanana-hk',
      publicEndpoint: 'https://oss-cn-hongkong.aliyuncs.com',
      allowLegacyExternalRefineUrl: false,
    },
    ...overrides,
  };
}

function productionConfig(overrides = {}) {
  return loadGatewayConfig({
    NODE_ENV: 'production',
    AUTH_BASE_URL: 'https://api.paperbanana.asia',
    BETTER_AUTH_SECRET: 'better-auth-secret-with-at-least-32-bytes',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/paperbanana-test',
    PAPERBANANA_API_URL: 'http://paperbanana-api:3006/paperbanana-api',
    PAPERBANANA_GATEWAY_TOKEN: 'gateway-token',
    PAPERBANANA_GUEST_COOKIE_SECRET: 'guest-cookie-secret-with-at-least-32-bytes',
    ADMIN_USER_IDS: 'admin-id',
    FRONTEND_ORIGINS: 'https://www.paperbanana.asia,https://paperbanana.asia',
    ...overrides,
  });
}

function fakeAuth(overrides = {}) {
  const events = [];
  const webRequests = [];
  return {
    events,
    webRequests,
    handler(_req, res) {
      res.status(200).json({ code: 0, auth: true });
    },
    async webHandler(request) {
      const body = request.method === 'GET' ? '' : await request.text();
      webRequests.push({ request, body });
      return Response.json({ code: 0, auth: true, body });
    },
    async optionalSession(req) {
      const value = req.get('x-test-session');
      if (!value) return null;
      const [id, email] = value.split('|');
      return { user: { id, email } };
    },
    async verifyPassword() {
      events.push('password');
      return true;
    },
    async clearSessionCookie(_req, res) {
      events.push('clear');
      res.append('set-cookie', 'paperbanana.session=; Max-Age=0; Path=/; HttpOnly');
    },
    async deleteUser(userId) {
      events.push(`delete:${userId}`);
    },
    async listUsers() {
      return { users: [{ id: 'user-1', email: 'one@example.com' }] };
    },
    cachedStatus() {
      return { ok: true, checkedAt: 'cached-auth' };
    },
    async ready() {
      return { ok: true };
    },
    async close() {},
    ...overrides,
  };
}

function fakeBackend(resolver = async () => ({ status: 200, data: { code: 0, ok: true } })) {
  const calls = [];
  return {
    mode: 'node',
    calls,
    async call(body, context, options) {
      calls.push({ body, context, options });
      return resolver(body, context, options, calls);
    },
    cachedStatus() {
      return { mode: 'node', ok: true, checkedAt: 'cached-backend' };
    },
    async ready(context) {
      calls.push({ body: { action: 'health' }, context, ready: true });
      return { ok: true, result: { status: 200, data: { code: 0, ok: true } } };
    },
  };
}

async function withApp({
  auth = fakeAuth(),
  backend = fakeBackend(),
  appConfig = config(),
  nowSeconds = () => 1_800_000_000,
  isMaintenance = () => false,
  logger = { info() {}, warn() {}, error() {} },
}, run) {
  const accountDeletion = createAccountDeletionService({ auth, backend, store: createDeletionStore(memoryDb().collection('operations')), isMaintenance, logger });
  const app = createApp({
    accountDeletion,
    config: appConfig,
    auth,
    backend,
    isMaintenance,
    nowSeconds,
    randomBytes: () => Buffer.alloc(32, 5),
    logger,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ baseUrl, auth, backend });
  } finally {
    server.close();
    await once(server, 'close');
  }
}

async function post(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/paperbanana-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('allows exact WeChat origins and rejects lookalike domains', async () => {
  await withApp({ appConfig: productionConfig() }, async ({ baseUrl }) => {
    for (const origin of [
      'https://servicewechat.com',
      'https://developers.weixin.qq.com',
    ]) {
      const response = await fetch(`${baseUrl}/api/auth/get-session`, {
        headers: { Origin: origin },
      });

      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    }

    const rejected = await fetch(`${baseUrl}/api/auth/get-session`, {
      headers: { Origin: 'https://servicewechat.com.evil.example' },
    });

    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  });
});

function cookiePair(response) {
  return String(response.headers.get('set-cookie') || '').split(';', 1)[0];
}

function chunkedRequest(url, chunks) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const request = httpRequest(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'transfer-encoding': 'chunked',
        },
      },
      (response) => {
        const body = [];
        response.on('data', (chunk) => body.push(chunk));
        response.on('end', () => resolve({
          status: response.statusCode,
          body: Buffer.concat(body).toString('utf8'),
        }));
      },
    );
    request.on('error', reject);
    for (const chunk of chunks) request.write(chunk);
    request.end();
  });
}

test('Better Auth receives bounded request bodies through the Web handler bridge', async () => {
  const auth = fakeAuth();
  await withApp({ auth }, async ({ baseUrl }) => {
    const payload = JSON.stringify({ email: 'owner@example.com', password: 'secret' });
    const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    assert.equal(response.status, 200);
    assert.equal(auth.webRequests.length, 1);
    assert.equal(auth.webRequests[0].body, payload);
  });
});

test('Better Auth rejects bodies larger than 1 MiB with the stable envelope', async () => {
  const auth = fakeAuth();
  await withApp({ auth }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(1024 * 1024) }),
    });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { code: 413, error: 'Request body too large' });
    assert.equal(auth.webRequests.length, 0);
  });
});

test('Better Auth counts chunked bytes instead of trusting Content-Length', async () => {
  const auth = fakeAuth();
  await withApp({ auth }, async ({ baseUrl }) => {
    const response = await chunkedRequest(`${baseUrl}/api/auth/sign-up/email`, [
      '{"padding":"',
      'x'.repeat(600 * 1024),
      'x'.repeat(600 * 1024),
      '"}',
    ]);
    assert.equal(response.status, 413);
    assert.deepEqual(JSON.parse(response.body), { code: 413, error: 'Request body too large' });
    assert.equal(auth.webRequests.length, 0);
  });
});

test('Better Auth still receives a valid chunked body below the limit', async () => {
  const auth = fakeAuth();
  await withApp({ auth }, async ({ baseUrl }) => {
    const response = await chunkedRequest(`${baseUrl}/api/auth/sign-up/email`, [
      '{"email":"owner@',
      'example.com"}',
    ]);
    assert.equal(response.status, 200);
    assert.equal(auth.webRequests.length, 1);
    assert.equal(auth.webRequests[0].body, '{"email":"owner@example.com"}');
  });
});

test('keeps HTTP-200 business envelopes including public saturation code 429', async () => {
  const backend = fakeBackend(async () => ({ status: 200, data: { code: 429, error: 'busy' } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const response = await post(baseUrl, { action: 'createJob' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 429, error: 'busy' });
  });
});

test('relays a real upstream HTTP status and envelope unchanged', async () => {
  const backend = fakeBackend(async () => ({ status: 422, data: { code: 422, error: 'invalid' } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const response = await post(baseUrl, { action: 'modelCapability' });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { code: 422, error: 'invalid' });
  });
});

test('optimizeInputs relays the business envelope with an exact anonymous DTO and dedicated timeout', async () => {
  const backend = fakeBackend(async () => ({
    status: 422,
    data: { code: 422, error: 'INPUT_OPTIMIZATION_INVALID' },
  }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const response = await post(baseUrl, {
      action: 'optimizeInputs',
      target: 'caption',
      inputs: {
        methodContent: 'Method snapshot',
        caption: 'Caption snapshot',
        negativePrompt: 'Avoid gradients',
        injected: 'must-not-relay',
      },
      mainRoute: {
        accessProvider: 'openai',
        modelId: 'gpt-5.6-sol',
        imageModelId: 'must-not-relay',
      },
      apiKey: 'selected-provider-key',
      apiKeys: { openai: 'must-not-relay' },
      modelRoutes: { image: { accessProvider: 'bailian', modelId: 'must-not-relay' } },
      clientPlatform: 'web',
      userId: 'forged-user',
      userEmail: 'forged@example.com',
      image: 'must-not-relay',
      vision: 'must-not-relay',
      unexpected: 'must-not-relay',
    });

    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { code: 422, error: 'INPUT_OPTIMIZATION_INVALID' });
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(backend.calls.length, 1);
    assert.deepEqual(backend.calls[0].body, {
      action: 'optimizeInputs',
      target: 'caption',
      inputs: {
        methodContent: 'Method snapshot',
        caption: 'Caption snapshot',
        negativePrompt: 'Avoid gradients',
      },
      mainRoute: { accessProvider: 'openai', modelId: 'gpt-5.6-sol' },
      apiKey: 'selected-provider-key',
    });
    assert.deepEqual(backend.calls[0].options, { timeoutMs: 50_000 });
  });
});

test('maintenance blocks optimizeInputs before it reaches the backend', async () => {
  const backend = fakeBackend();
  await withApp({ backend, isMaintenance: () => true }, async ({ baseUrl }) => {
    const response = await post(baseUrl, { action: 'optimizeInputs' });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 503, error: 'MAINTENANCE_MODE' });
    assert.equal(backend.calls.length, 0);
  });
});

test('CN checks domestic BYOK routes before forwarding and scopes registry reads on the server', async () => {
  await withApp({appConfig:config({siteEdition:'cn'})},async({baseUrl,backend})=>{
    for(const provider of ['openai','anthropic','gemini','xai','openrouter','mistral','together','fireworks','fal',
      'bfl','stability','ideogram','recraft','replicate','runware','novita','custom']) {
      assert.equal((await post(baseUrl,{action:'createJob',provider})).status,403,provider);
      assert.equal((await post(baseUrl,{action:'modelRegistry',provider})).status,403,provider);
    }
    for(const body of [
      {action:'createJob',provider:'minimax'},
      {action:'createJob',provider:'minimax',providerRegions:{minimax:'global'}},
      {action:'providerAccountCatalog',provider:'minimax',mode:'catalog',region:'global'},
      {action:'providerAccountCatalog',provider:'bailian',mode:'catalog',region:'ap-southeast-1'},
      {action:'optimizeInputs',mainRoute:{accessProvider:'bailian',bailian:{region:'us-east-1'}}},
      {action:'universalApiCheck'}, {action:'decomposeImageLayers',mode:'ai-rgba-layers'},
    ]) assert.equal((await post(baseUrl,body,body.action==='decomposeImageLayers'?figureHeaders:{})).status,403,body.action);
    assert.equal(backend.calls.length,0);
    for(const provider of ['bailian','ark','deepseek','kimi','zhipu','siliconflow','minimax','stepfun','qianfan',
      'tokenhub','xiaomi','sensenova','iflytek','longcat','antling','tokendance']) {
      const region=provider==='minimax'?'cn':provider==='bailian'?'cn-beijing':undefined;
      assert.equal((await post(baseUrl,{action:'providerAccountCatalog',provider,mode:'catalog',region},{'x-test-session':'owner'})).status,200,provider);
      const {body}=backend.calls.at(-1);
      assert.equal(body.domesticByok,true);
      assert.equal(body.region,region);
      assert.equal(body.provider,provider);
    }
    assert.equal((await post(baseUrl,{action:'createJob',provider:'minimax',providerRegions:{minimax:'cn'}})).status,200);
    assert.deepEqual(backend.calls.at(-1).body.providerRegions,{minimax:'cn'});
    assert.equal((await post(baseUrl,{action:'tokenDanceStatus'})).status,401);
    for (const action of ['tokenDanceStatus','tokenDanceAuthorize','tokenDanceExchange','tokenDanceDisconnect']) {
      assert.equal((await post(baseUrl,{action},{'x-test-session':'owner'})).status,200);
      assert.equal(backend.calls.at(-1).options.authUserId,'owner');
    }
    for (const action of ['tokenDanceResume','providerResume']) {
      assert.equal((await post(baseUrl,{action,jobId:'existing',domesticByok:false},{'x-test-session':'owner'})).status,200);
      assert.equal(backend.calls.at(-1).body.domesticByok,true);
    }
    assert.equal((await post(baseUrl,{action:'createJob',provider:'tokendance'},{'x-test-session':'owner'})).status,200);
    assert.equal(backend.calls.at(-1).options.authUserId,'owner');
    assert.equal((await post(baseUrl,{action:'modelRegistry',domesticByok:false})).status,200);
    assert.equal(backend.calls.at(-1).body.domesticByok,true);
  });
  await withApp({appConfig:config({siteEdition:'global'})},async({baseUrl,backend})=>{
    assert.equal((await post(baseUrl,{action:'modelRegistry',provider:'openai'})).status,200);
    assert.equal(backend.calls.at(-1).body.domesticByok,undefined);
  });
});

test('modelRegistry is a public read-only backend action', async () => {
  const backend = fakeBackend(async (body) => ({
    status: 200,
    data: { code: 0, registryVersion: '2026-08-19', provider: body.provider },
  }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const response = await post(baseUrl, { action: 'modelRegistry', provider: 'gemini' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      code: 0,
      registryVersion: '2026-08-19',
      provider: 'gemini',
    });
    assert.equal(backend.calls[0].body.action, 'modelRegistry');
  });
});

test('large public registries negotiate gzip and preserve every catalog field on the wire', async () => {
  const data = { code: 0, registryVersion: 'fixture', providers: { example: {
    defaults: { main: 'model-0' },
    models: Array.from({ length: 3500 }, (_, i) => ({
      id: `model-${i}`, roles: ['main', 'vision'], selectable: i !== 3,
      capabilities: { referenceImages: true }, disabledReason: i === 3 ? 'unavailable' : '',
      specifications: { notes: ['offline catalog regression fixture '.repeat(45)] },
    })),
  } } };
  const backend = fakeBackend(async () => ({ status: 200, data }));
  await withApp({ backend }, async ({ baseUrl }) => {
    async function raw(headers) {
      return new Promise((resolve, reject) => {
        const request = httpRequest(`${baseUrl}/paperbanana-api`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        }, response => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
          response.on('error', reject);
        });
        request.on('error', reject);
        request.end(JSON.stringify({ action: 'modelRegistry' }));
      });
    }
    const compressed = await raw({ 'Accept-Encoding': 'br, gzip', Origin: 'https://paperbanana.asia' });
    assert.equal(compressed.status, 200);
    assert.equal(compressed.headers['content-encoding'], 'gzip');
    assert.match(compressed.headers.vary, /Origin/);
    assert.match(compressed.headers.vary, /Accept-Encoding/);
    assert.equal(compressed.headers['cache-control'], 'no-store');
    const validated = await raw({ 'If-None-Match': compressed.headers.etag, 'Accept-Encoding': 'identity' });
    assert.equal(validated.status, 304);
    assert.equal(validated.headers.etag, compressed.headers.etag);
    assert.equal(validated.body.length, 0);
    const decoded = gunzipSync(compressed.body);
    assert.deepEqual(JSON.parse(decoded.toString()), data);
    assert.ok(compressed.body.length < decoded.length / 10);
    for (const headers of [{}, { 'Accept-Encoding': 'gzip;q=0, identity' }]) {
      const plain = await raw(headers);
      assert.equal(plain.headers['content-encoding'], undefined);
      assert.deepEqual(JSON.parse(plain.body.toString()), data);
    }
  });
});

test('registry coalesces public reads by provider, expires entries and invalidates aggregate on refresh', async () => {
  let clock = 100;
  const backend = fakeBackend(async (body, _context, _options, calls) => ({
    status: 200, data: { code: 0, providers: {}, variant: body.provider || 'all', generation: calls.length },
  }));
  await withApp({ backend, nowSeconds: () => clock }, async ({ baseUrl }) => {
    const read = async body => (await post(baseUrl, { action: 'modelRegistry', ...body })).json();
    const [first, joined] = await Promise.all([read({}), read({})]);
    assert.deepEqual(joined, first);
    assert.equal((await read({provider:'gemini'})).variant, 'gemini');
    assert.equal((await read({})).generation, first.generation);
    await read({provider:'gemini',refreshCatalog:true});
    assert.equal((await read({})).generation, 4);
    clock += 31;
    assert.equal((await read({})).generation, 5);
    await read({unknownField:true});
    assert.equal((await read({})).generation, 5);
  });
});

test('registry errors and other public responses are not compressed by the registry path', async () => {
  const errorData = { code: 503, error: 'unavailable '.repeat(200) };
  const backend = fakeBackend(async body => body.action === 'modelRegistry'
    ? { status: 503, data: errorData } : { status: 200, data: { code: 0, text: 'other '.repeat(1000) } });
  await withApp({ backend }, async ({ baseUrl }) => {
    const error = await post(baseUrl, { action: 'modelRegistry' }, { 'Accept-Encoding': 'gzip' });
    assert.equal(error.status, 503);
    assert.equal(error.headers.get('content-encoding'), null);
    assert.deepEqual(await error.json(), errorData);
    const other = await post(baseUrl, { action: 'modelCapability' }, { 'Accept-Encoding': 'gzip' });
    assert.equal(other.headers.get('content-encoding'), null);
  });
});

test('benchmark public actions are anonymous read-only backend actions', async () => {
  const backend = fakeBackend(async (body) => ({ status: 200, data: { code: 0, action: body.action } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    for (const action of ['benchmarkLeaderboard', 'benchmarkModelProfile', 'benchmarkMethodology', 'benchmarkCaseEvidence']) {
      const response = await post(baseUrl, { action, modelId: 'model-a' });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { code: 0, action });
    }
    assert.equal(backend.calls.length, 4);
    assert.deepEqual(backend.calls.map(call => call.options), [
      undefined, { timeoutMs: 60_000 }, undefined, { timeoutMs: 60_000 },
    ]);
  });
});

test('benchmark prompt submissions require an account and replace forged identity', async () => {
  const backend = fakeBackend(async (body) => ({ status: 200, data: { code: 0, submissionId: body.userId } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const denied = await post(baseUrl, { action: 'benchmarkPromptSubmission', prompt: 'candidate' });
    assert.equal(denied.status, 401);
    assert.equal(backend.calls.length, 0);

    const allowed = await post(
      baseUrl,
      { action: 'benchmarkPromptSubmission', prompt: 'candidate', userId: 'forged', userEmail: 'forged@example.com' },
      { 'x-test-session': 'account-1|Owner@Example.com' },
    );
    assert.equal(allowed.status, 200);
    assert.equal(backend.calls[0].body.userId, 'account-1');
    assert.equal(backend.calls[0].body.userEmail, 'Owner@Example.com');
  });
});

test('benchmark admin actions require immutable admin identity before forwarding', async () => {
  const backend = fakeBackend();
  await withApp({ backend }, async ({ baseUrl }) => {
    const denied = await post(baseUrl, { action: 'adminBenchmarkCandidates' });
    assert.equal(denied.status, 401);
    assert.equal(backend.calls.length, 0);

    const allowed = await post(baseUrl, { action: 'adminBenchmarkCandidates' }, { 'x-test-session': 'admin-id|admin@example.com' });
    assert.equal(allowed.status, 200);
    assert.equal(backend.calls[0].body.action, 'adminBenchmarkCandidates');
    assert.equal(backend.calls[0].options.adminAction, true);
    assert.equal(backend.calls[0].options.adminUserId, 'admin-id');
  });
});

test('benchmark prompt moderation actions use the existing immutable admin transport', async () => {
  const backend = fakeBackend();
  await withApp({ backend }, async ({ baseUrl }) => {
    for (const action of ['adminBenchmarkPromptQueue', 'adminBenchmarkPromptDigest', 'adminBenchmarkPromptDecision']) {
      const denied = await post(baseUrl, { action });
      assert.equal(denied.status, 401);
      const allowed = await post(baseUrl, { action }, { 'x-test-session': 'admin-id|admin@example.com' });
      assert.equal(allowed.status, 200);
      const call = backend.calls.at(-1);
      assert.equal(call.body.action, action);
      assert.equal(call.options.adminAction, true);
      assert.equal(call.options.adminUserId, 'admin-id');
    }
  });
});

test('anonymous writes receive a stable guest owner while raw forwarding headers are not relayed', async () => {
  await withApp({}, async ({ baseUrl, backend }) => {
    const first = await post(
      baseUrl,
      { action: 'createJob', userId: 'forged-account' },
      {
        'x-forwarded-for': '198.51.100.99, 203.0.113.10',
        'x-real-ip': '198.51.100.88',
        'user-agent': 'client-agent',
      },
    );
    const cookie = cookiePair(first);
    assert.match(cookie, /^__Host-paperbanana_guest=/);
    assert.match(backend.calls[0].body.userId, /^guest:/);
    assert.equal(backend.calls[0].body.userEmail, '');
    assert.equal(backend.calls[0].context.clientIp, '203.0.113.10');
    assert.equal(backend.calls[0].context.userAgent, 'client-agent');

    await post(baseUrl, { action: 'prepareReferenceUpload' }, { cookie });
    assert.equal(backend.calls[1].body.userId, backend.calls[0].body.userId);
    await post(baseUrl, { action: 'finalizeReferenceUpload', uploads: [] }, { cookie });
    assert.equal(backend.calls[2].body.userId, backend.calls[0].body.userId);
  });
});

test('logged-in writes use the account identity and never create a guest cookie', async () => {
  await withApp({}, async ({ baseUrl, backend }) => {
    const response = await post(
      baseUrl,
      { action: 'createJob', userId: 'forged' },
      { 'x-test-session': 'account-1|Owner@Example.com' },
    );
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(backend.calls[0].body.userId, 'account-1');
    assert.equal(backend.calls[0].body.userEmail, 'Owner@Example.com');
  });
});

test('create and refine preserve explicit mixed routes and legacy fields without top-provider rewrites', async () => {
  const modelRoutes = {
    main: { accessProvider: 'openai', modelId: 'gpt-5.6-sol' },
    image: { accessProvider: 'bailian', modelId: 'wan2.7-image-pro' },
    vision: { accessProvider: 'gemini', modelId: 'gemini-3.7-flash' },
  };
  const backend = fakeBackend(async (body) => body.action === 'getJob'
    ? { status: 200, data: { code: 0, job: { id: body.jobId, userId: 'account-1' } } }
    : { status: 200, data: { code: 0, jobId: `${body.action}-1` } });
  await withApp({ backend }, async ({ baseUrl }) => {
    await post(baseUrl, {
      action: 'createJob',
      provider: 'openai',
      modelRoutes,
      mainModelName: 'gpt-5.6-sol',
      imageModelName: 'wan2.7-image-pro',
      referenceVisionModelName: 'gemini-3.7-flash',
      apiKeys: { openai: 'openai-secret', bailian: 'bailian-secret', gemini: 'gemini-secret' },
      gatewayToken: 'forged-gateway-token',
      adminToken: 'forged-admin-token',
    }, { 'x-test-session': 'account-1|owner@example.com' });
    await post(baseUrl, {
      action: 'refineImage',
      provider: 'openai',
      modelRoutes,
      mainModelName: 'gpt-5.6-sol',
      imageModelName: 'wan2.7-image-pro',
      referenceVisionModelName: 'gemini-3.7-flash',
      apiKeys: { openai: 'openai-secret', bailian: 'bailian-secret', gemini: 'gemini-secret' },
      sourceImageObjectKey: 'source-job/candidate.png',
      gatewayToken: 'forged-gateway-token',
      adminToken: 'forged-admin-token',
    }, { 'x-test-session': 'account-1|owner@example.com' });
    await post(baseUrl, {
      action: 'createJob',
      provider: 'gemini',
      modelRoutes: {
        main: { accessProvider: 'gemini', modelId: 'gemini-3.7-flash' },
        image: { accessProvider: 'gemini', modelId: 'gemini-3.1-flash-image-preview' },
        vision: { accessProvider: 'gemini', modelId: 'gemini-3.7-flash' },
      },
      mainModelName: 'gemini-3.7-flash',
      imageModelName: 'gemini-3.1-flash-image-preview',
    }, { 'x-test-session': 'account-1|owner@example.com' });

    const [created, sourceLookup, refined, aliasCreate] = backend.calls;
    for (const call of [created, refined]) {
      assert.equal(call.body.provider, 'openai');
      assert.deepEqual(call.body.modelRoutes, modelRoutes);
      assert.equal(call.body.mainModelName, 'gpt-5.6-sol');
      assert.equal(call.body.imageModelName, 'wan2.7-image-pro');
      assert.equal(call.body.referenceVisionModelName, 'gemini-3.7-flash');
      assert.equal(call.body.userId, 'account-1');
      assert.equal(call.body.userEmail, 'owner@example.com');
      assert.equal(call.body.gatewayToken, 'forged-gateway-token');
      assert.equal(call.body.adminToken, 'forged-admin-token');
    }
    assert.equal(sourceLookup.body.action, 'getJob');
    assert.equal(aliasCreate.body.imageModelName, 'gemini-3.1-flash-image-preview');
    assert.equal(aliasCreate.body.modelRoutes.image.modelId, 'gemini-3.1-flash-image-preview');
  });
});

test('providerAccountCatalog receives the same authenticated-or-guest write principal as jobs', async () => {
  await withApp({}, async ({ baseUrl, backend }) => {
    const anonymous = await post(baseUrl, {
      action: 'providerAccountCatalog',
      apiKeys: { ark: 'ark-secret', openai: 'openai-secret' },
      api_keys: { bailian: 'alias-secret' },
      accessToken: 'unrelated-secret',
      probes: [{ role: 'main', modelId: 'doubao-seed-2-0-mini-260428' }],
      confirmPaidImageProbe: false,
    });
    assert.equal(anonymous.status, 200);
    assert.match(cookiePair(anonymous), /^__Host-paperbanana_guest=/);
    assert.match(backend.calls[0].body.userId, /^guest:/);
    assert.equal(backend.calls[0].body.userEmail, '');
    assert.deepEqual(backend.calls[0].body.apiKeys, { ark: 'ark-secret' });
    assert.equal(Object.hasOwn(backend.calls[0].body, 'api_keys'), false);
    assert.equal(Object.hasOwn(backend.calls[0].body, 'accessToken'), false);
    assert.deepEqual(backend.calls[0].body.probes, [{ role: 'main', modelId: 'doubao-seed-2-0-mini-260428' }]);
    assert.equal(backend.calls[0].body.confirmPaidImageProbe, false);

    await post(baseUrl, { action: 'providerAccountCatalog', apiKeys: { ark: 'ark-secret' } }, {
      'x-test-session': 'account-1|owner@example.com',
    });
    assert.equal(backend.calls[1].body.userId, 'account-1');
    assert.equal(backend.calls[1].body.userEmail, 'owner@example.com');
  });
});

test('getJob allows a matching guest owner and rejects missing or mismatched ownership', async () => {
  let owner = '';
  let job = null;
  const backend = fakeBackend(async (body) => {
    if (body.action === 'createJob') {
      owner = body.userId;
      return { status: 200, data: { code: 0, jobId: 'job-1' } };
    }
    return { status: 200, data: { code: 0, job } };
  });
  await withApp({ backend }, async ({ baseUrl }) => {
    const created = await post(baseUrl, { action: 'createJob' });
    const cookie = cookiePair(created);

    job = { id: 'job-1', userId: owner };
    assert.equal((await post(baseUrl, { action: 'getJob', jobId: 'job-1' }, { cookie })).status, 200);
    assert.deepEqual(backend.calls.at(-1).options,{guestOwner:owner});
    assert.equal((await post(baseUrl, { action: 'getJob', jobId: 'job-1' })).status, 403);
    assert.equal(backend.calls.length,2);

    job = { id: 'job-1' };
    assert.equal((await post(baseUrl, { action: 'getJob', jobId: 'job-1' }, { cookie })).status, 403);
  });
});

test('getJob rejects historical email-only ownership and accepts immutable-id admins', async () => {
  let job = { id: 'job-1', userEmail: 'old@example.com' };
  const backend = fakeBackend(async () => ({ status: 200, data: { code: 0, job } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    assert.equal(
      (await post(baseUrl, { action: 'getJob' }, { 'x-test-session': 'new-id|OLD@example.com' })).status,
      403,
    );
    assert.deepEqual(backend.calls.at(-1).options,{authUserId:'new-id'});
    job = {};
    assert.equal(
      (await post(baseUrl, { action: 'getJob' }, { 'x-test-session': 'admin-id|admin@example.com' })).status,
      200,
    );
    assert.deepEqual(backend.calls.at(-1).options,{authUserId:'admin-id',adminUserId:'admin-id',adminAction:true});
  });
});

test('matching an admin email or caller token never grants admin access', async () => {
  const backend = fakeBackend(async () => ({ status: 200, data: { code: 0, job: {} } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const sameEmail = await post(
      baseUrl,
      { action: 'adminUsers', adminToken: 'internal-admin-token' },
      {
        'x-test-session': 'attacker-id|admin@example.com',
        'x-admin-token': 'internal-admin-token',
      },
    );
    assert.equal(sameEmail.status, 403);

    const unauthenticated = await post(
      baseUrl,
      { action: 'adminUsers', adminToken: 'internal-admin-token' },
      { 'x-admin-token': 'internal-admin-token' },
    );
    assert.equal(unauthenticated.status, 401);

    const getJob = await post(
      baseUrl,
      { action: 'getJob', adminToken: 'internal-admin-token' },
      { 'x-test-session': 'attacker-id|admin@example.com' },
    );
    assert.equal(getJob.status, 403);
  });
});

test('getJob rotates a valid previous-key guest cookie while preserving access', async () => {
  const previousSecret = 'previous-guest-cookie-secret-32-bytes-long';
  const appConfig = config({
    guestCookie: {
      ...config().guestCookie,
      previousSecret,
    },
  });
  const token = createGuestToken({
    random: Buffer.alloc(32, 18).toString('base64url'),
    expiresAt: 1_800_001_000,
    secret: previousSecret,
  });
  const guest = readGuestIdentity({
    cookieHeader: `__Host-paperbanana_guest=${token}`,
    config: appConfig.guestCookie,
    nowSeconds: 1_800_000_000,
  });
  const backend = fakeBackend(async () => ({
    status: 200,
    data: { code: 0, job: { id: 'job-1', userId: guest.owner } },
  }));

  await withApp({ appConfig, backend }, async ({ baseUrl }) => {
    const response = await post(
      baseUrl,
      { action: 'getJob', jobId: 'job-1' },
      { cookie: `__Host-paperbanana_guest=${token}` },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie') || '', /^__Host-paperbanana_guest=/);
  });
});

test('guest identity never enables myJobs, admin lists, or account deletion', async () => {
  await withApp({}, async ({ baseUrl }) => {
    const created = await post(baseUrl, { action: 'createJob' });
    const cookie = cookiePair(created);
    assert.equal((await post(baseUrl, { action: 'myJobs' }, { cookie })).status, 401);
    assert.equal((await post(baseUrl, { action: 'adminUsers' }, { cookie })).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/account/delete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ email: 'guest@example.com', password: 'secret' }),
        })
      ).status,
      401,
    );
  });
});

test('refine checks source job ownership before dispatch and prefers the object key', async () => {
  const backend = fakeBackend(async (body) => {
    if (body.action === 'getJob') {
      return { status: 200, data: { code: 0, job: { id: body.jobId, userId: 'account-1' } } };
    }
    return { status: 200, data: { code: 0, jobId: 'refine-1' } };
  });
  await withApp({ backend }, async ({ baseUrl }) => {
    const response = await post(
      baseUrl,
      {
        action: 'refineImage',
        sourceImageObjectKey: 'source-job/candidate-1.png',
        sourceImageUrl: 'https://attacker.example/image.png',
      },
      { 'x-test-session': 'account-1|owner@example.com' },
    );
    assert.equal(response.status, 200);
    assert.equal(backend.calls[0].body.action, 'getJob');
    assert.equal(backend.calls[0].body.jobId, 'source-job');
    assert.equal(backend.calls[1].body.action, 'refineImage');
    assert.equal(backend.calls[1].body.sourceImageObjectKey, 'source-job/candidate-1.png');
    assert.equal(backend.calls[1].body.sourceImageUrl, undefined);
  });
});

test('refine rejects cross-owner object keys and external URLs before dispatch', async () => {
  const backend = fakeBackend(async (body) => ({
    status: 200,
    data: { code: 0, job: { id: body.jobId, userId: 'other-account' } },
  }));
  await withApp({ backend }, async ({ baseUrl }) => {
    const crossOwner = await post(
      baseUrl,
      { action: 'refineImage', sourceImageObjectKey: 'source-job/candidate.png' },
      { 'x-test-session': 'account-1|owner@example.com' },
    );
    assert.equal(crossOwner.status, 403);
    assert.equal(backend.calls.length, 1);

    const external = await post(
      baseUrl,
      { action: 'refineImage', sourceImageUrl: 'http://169.254.169.254/latest/meta-data' },
      { 'x-test-session': 'account-1|owner@example.com' },
    );
    assert.equal(external.status, 403);
    assert.equal(backend.calls.length, 1);
  });
});

test('maintenance mode dynamically blocks the exact mutating set but preserves reads and auth', async () => {
  let maintenance = true;
  await withApp({ isMaintenance: () => maintenance }, async ({ baseUrl }) => {
    for (const action of [
      'createJob',
      'refineImage',
      'prepareReferenceUpload',
      'finalizeReferenceUpload',
      'abortReferenceUpload',
      'submitFeedback',
      'importReferences',
      'evaluateJob',
      'initDatabase',
    ]) {
      const response = await post(baseUrl, { action });
      assert.equal(response.status, 503, action);
      assert.equal(response.headers.get('retry-after'), '120');
      assert.deepEqual(await response.json(), { code: 503, error: 'MAINTENANCE_MODE' });
    }
    assert.equal((await post(baseUrl, { action: 'referenceLibrary' })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/session`)).status, 200);
    maintenance = false;
    assert.equal((await post(baseUrl, { action: 'createJob' })).status, 200);
  });
});

test('health is cached liveness, ready probes dependencies, and public routes expose the Node backend', async () => {
  const backend = fakeBackend();
  const auth = fakeAuth();
  await withApp({ backend, auth }, async ({ baseUrl }) => {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      code: 0,
      ok: true,
      runtime: 'gateway', workspaceExecutionContractVersion:1,
      executionMode: 'production', executionEnabled: false, inputOptimizationMaterialsVersion: 1, imageLibraryEnabled: false, loginRequired: false,
      auth: 'better-auth',
      authReady: true,
      backend: { mode: 'node', ok: true, checkedAt: 'cached-backend' },
      dependencies: {
        auth: { ok: true, checkedAt: 'cached-auth' },
        backend: { mode: 'node', ok: true, checkedAt: 'cached-backend' },
      },
    });
    assert.equal(backend.calls.length, 0);

    const ready = await fetch(`${baseUrl}/ready`);
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).runtime, 'gateway');
    assert.equal(backend.calls.length, 1);

    assert.equal((await fetch(`${baseUrl}/paperbanana-api`)).status, 200);
    assert.equal((await post(baseUrl, { action: 'health' })).status, 200);
  });
});

test('ready returns 503 if either auth or backend is unavailable', async () => {
  const auth = fakeAuth({ async ready() { return { ok: false, error: 'mongo down' }; } });
  await withApp({ auth }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/ready`);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).ok, false);
  });
});

test('account deletion mutates auth only after semantic backend success', async () => {
  const order = [];
  const auth = fakeAuth({
    async verifyPassword() { order.push('password'); return true; },
    async deleteUser() { order.push('delete'); },
    async clearSessionCookie(_req, res) { order.push('clear'); res.append('set-cookie', 'session=; Max-Age=0'); },
  });
  const backend = fakeBackend(async (body) => {
    order.push(body.action);
    if (body.action === 'accountDeletionCapability') {
      return { status: 200, data: { code: 0, deletionContractVersion: 3 } };
    }
    return { status: 200, data: { code: 0, ok: true, deletionContractVersion: 3, operationId: body.operationId, phase: body.action === 'completeAccountDeletion' ? 'completed' : 'awaiting_auth' } };
  });
  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'OWNER@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(order, ['password', 'accountDeletionCapability', 'accountDeletionStatus', 'accountDeletionCapability', 'deleteAccount', 'delete', 'completeAccountDeletion', 'clear']);
  });
});

test('account deletion preflights the v3 contract before any destructive backend call', async () => {
  const auth = fakeAuth({
    async verifyPassword() { return true; },
    async deleteUser() { assert.fail('Auth must remain intact when the backend lacks deletion v3'); },
  });
  const backend = fakeBackend(async (body) => {
    assert.equal(body.action, 'accountDeletionCapability');
    return { status: 400, data: { code: 400, error: 'Unknown action: accountDeletionCapability' } };
  });

  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 503, error: 'ACCOUNT_DELETION_CONTRACT_UNAVAILABLE' });
    assert.deepEqual(backend.calls.map((call) => call.body.action), ['accountDeletionCapability']);
  });
});

test('concurrent account deletion requests share one destructive operation', async () => {
  let backendDeletes = 0;
  let authDeletes = 0;
  let releaseDelete;
  const deleteGate = new Promise((resolve) => { releaseDelete = resolve; });
  let passwordCalls = 0;
  let releasePasswords;
  const passwordsReady = new Promise((resolve) => { releasePasswords = resolve; });
  const auth = fakeAuth({
    async verifyPassword() {
      passwordCalls += 1;
      if (passwordCalls === 2) releasePasswords();
      await passwordsReady;
      return true;
    },
    async deleteUser() { authDeletes += 1; },
  });
  const backend = fakeBackend(async (body) => {
    if (body.action === 'accountDeletionCapability') {
      return { status: 200, data: { code: 0, deletionContractVersion: 3 } };
    }
    if (body.action === 'deleteAccount') { backendDeletes += 1; await deleteGate; }
    return { status: 200, data: { code: 0, ok: true, deletionContractVersion: 3, operationId: body.operationId, phase: body.action === 'completeAccountDeletion' ? 'completed' : 'awaiting_auth' } };
  });

  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const request = () => fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    const first = request();
    const second = request();
    while (backendDeletes !== 1) await new Promise((resolve) => setImmediate(resolve));
    releaseDelete();
    const responses = await Promise.all([first, second]);
    assert.deepEqual(responses.map((response) => response.status), [200, 200]);
    assert.equal(backendDeletes, 1);
    assert.equal(authDeletes, 1);
  });
});

test('account deletion succeeds after commit even when cookie clearing fails', async () => {
  const order = [];
  const auth = fakeAuth({
    async verifyPassword() { order.push('password'); return true; },
    async deleteUser() { order.push('delete'); },
    async clearSessionCookie() { order.push('clear'); throw new Error('cookie secret leaked'); },
  });
  const backend = fakeBackend(async (body) => {
    order.push(body.action);
    if (body.action === 'accountDeletionCapability') {
      return { status: 200, data: { code: 0, deletionContractVersion: 3 } };
    }
    return { status: 200, data: { code: 0, ok: true, deletionContractVersion: 3, operationId: body.operationId, phase: body.action === 'completeAccountDeletion' ? 'completed' : 'awaiting_auth' } };
  });
  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, ok: true });
    assert.deepEqual(order, ['password', 'accountDeletionCapability', 'accountDeletionStatus', 'accountDeletionCapability', 'deleteAccount', 'delete', 'completeAccountDeletion', 'clear']);
  });
});

test('account deletion treats password-store failures as internal errors, not bad passwords', async () => {
  const auth = fakeAuth({
    async verifyPassword() {
      throw new Error('Mongo failed: mongodb://owner:super-secret@mongodb:27017/auth');
    },
  });
  const backend = fakeBackend();
  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { code: 500, error: 'Internal server error' });
    assert.equal(backend.calls.length, 0);
  });
});

test('unexpected internal failures return a generic 500 and log only redacted detail', async () => {
  const logEntries = [];
  const auth = fakeAuth({
    async listUsers() {
      throw new Error('Mongo failed: mongodb://owner:super-secret@mongodb:27017/auth');
    },
  });
  await withApp(
    {
      auth,
      logger: {
        info() {},
        warn() {},
        error(message, fields) { logEntries.push({ message, fields }); },
      },
    },
    async ({ baseUrl }) => {
      const response = await post(
        baseUrl,
        { action: 'adminUsers' },
        { 'x-test-session': 'admin-id|changed@example.com' },
      );
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { code: 500, error: 'Internal server error' });
      const serialized = JSON.stringify(logEntries);
      assert.match(serialized, /Mongo failed/);
      assert.match(serialized, /\[REDACTED\]/);
      assert.doesNotMatch(serialized, /super-secret/);
    },
  );
});

test('route-shaped multi-key failures keep every BYOK secret out of logs and the public 500', async () => {
  const logEntries = [];
  const backend = fakeBackend(async () => {
    throw new Error('routing failed ' + JSON.stringify({
      apiKeys: { ark: 'ark-secret', openai: 'openai-secret', bailian: 'bailian-secret' },
      modelRoutes: { image: { accessProvider: 'bailian', modelId: 'wan2.7-image-pro' } },
    }));
  });
  await withApp(
    {
      backend,
      logger: { info() {}, warn() {}, error(message, fields) { logEntries.push({ message, fields }); } },
    },
    async ({ baseUrl }) => {
      const response = await post(baseUrl, {
        action: 'createJob',
        apiKeys: { ark: 'ark-secret', openai: 'openai-secret', bailian: 'bailian-secret' },
        modelRoutes: { image: { accessProvider: 'bailian', modelId: 'wan2.7-image-pro' } },
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { code: 500, error: 'Internal server error' });
      const serialized = JSON.stringify(logEntries);
      assert.doesNotMatch(serialized, /ark-secret|openai-secret|bailian-secret/);
      assert.match(serialized, /\[REDACTED\]/);
    },
  );
});

test('account deletion persists retry on business failure or incomplete success without deleting Auth', async () => {
  for (const data of [{ code: 503, error: 'cleanup failed' }, { code: 0 }]) {
    const auth = fakeAuth();
    const backend = fakeBackend(async (body) => ['accountDeletionCapability', 'accountDeletionStatus'].includes(body.action)
      ? { status: 200, data: { code: 0, state: 'active', deletionContractVersion: 3 } } : { status: 200, data });
    await withApp({ auth, backend }, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/api/account/delete`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
        body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
      });
      assert.equal(response.status, 202);
      assert.equal((await response.json()).accepted, true);
      assert.deepEqual(auth.events, ['password']);
    });
  }
});

test('account deletion refuses a legacy cleanup response that cannot prove complete object deletion', async () => {
  const auth = fakeAuth();
  const backend = fakeBackend(async () => ({ status: 200, data: { code: 0, ok: true } }));
  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: 503, error: 'ACCOUNT_DELETION_CONTRACT_UNAVAILABLE' });
    assert.deepEqual(auth.events, ['password']);
  });
});

test('maintenance blocks account deletion before password or backend calls', async () => {
  const auth = fakeAuth();
  const backend = fakeBackend();
  await withApp({ auth, backend, isMaintenance: () => true }, async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'secret' }),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(auth.events, []);
    assert.deepEqual(backend.calls, []);
  });
});

test('returns a stable 1 MiB JSON body error envelope', async () => {
  await withApp({}, async ({ baseUrl, backend }) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'createJob', padding: 'x'.repeat(1024 * 1024) }),
    });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { code: 413, error: 'Request body too large' });
    assert.equal(backend.calls.length, 0);
  });
});

test('account status uses the session identity and internal deletion actions are not public', async () => {
  const backend = fakeBackend(async (body) => ({ status: 200, data: { code: 0, deletionContractVersion: 3, state: 'review_required', phase: 'legacy_review' } }));
  await withApp({ backend }, async ({ baseUrl }) => {
    assert.equal((await fetch(`${baseUrl}/api/account/status`)).status, 401);
    const response = await fetch(`${baseUrl}/api/account/status?userId=other-id`, { headers: { 'x-test-session': 'account-1|owner@example.com' } });
    assert.equal((await response.json()).state, 'review_required');
    assert.deepEqual(backend.calls[0].body, { action: 'accountDeletionStatus', userId: 'account-1' });
    for (const action of ['deleteAccount', 'completeAccountDeletion', 'accountDeletionStatus']) {
      assert.equal((await post(baseUrl, { action, userId: 'other-id' }, { 'x-test-session': 'account-1|owner@example.com' })).status, 400);
    }
  });
});

test('a durable deletion blocks new work even before Core first accepts the cleanup request', async () => {
  const auth = fakeAuth({ deletionStore: { async get(id) { return id === 'account-1' ? { status: 'pending' } : null; } } });
  await withApp({ auth }, async ({ baseUrl, backend }) => {
    for (const action of ['createJob', 'refineImage', 'prepareReferenceUpload', 'submitFeedback', 'benchmarkPromptSubmission']) {
      const response = await post(baseUrl, { action }, { 'x-test-session': 'account-1|owner@example.com' });
      assert.equal(response.status, 409);
    }
    assert.equal(backend.calls.length, 0);
  });
});

test('maintenance blocks Watcha mutations and OAuth callback while allowing status and email sign-in', async () => {
  const auth = fakeAuth();
  await withApp({ auth, isMaintenance: () => true }, async ({ baseUrl }) => {
    for (const path of ['google/start', 'google/complete', 'google/cancel', 'github/start', 'github/complete', 'github/cancel', 'wechat/start', 'wechat/complete', 'wechat/cancel', 'watcha/start', 'watcha/email-code', 'watcha/complete', 'watcha/link', 'watcha/unlink', 'watcha/delete-confirmation', 'watcha/mini-start', 'watcha/mini-exchange', 'watcha/mini-cancel']) {
      const response = await fetch(`${baseUrl}/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      assert.equal(response.status, 503, path);
    }
    assert.equal((await fetch(`${baseUrl}/api/auth/oauth2/callback/wechat?state=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/wechat/launch?ticket=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/github/launch?ticket=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/google/launch?ticket=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/oauth2/callback/github?state=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/oauth2/callback/google?state=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/oauth2/callback/watcha?state=fixture`)).status, 503);
    assert.equal((await fetch(`${baseUrl}/api/auth/watcha/mini-launch?state=fixture`)).status, 503);
    assert.equal(auth.webRequests.length, 0);
    assert.equal((await fetch(`${baseUrl}/api/auth/wechat/status`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/github/status`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/google/status`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/watcha/status`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 200);
  });
});

test('account deletion confirmation replaces only password reauthentication and keeps email matching', async () => {
  let confirmations = 0;
  const auth = fakeAuth({
    async verifyPassword() { assert.fail('confirmation deletion must not require password'); },
    async consumeDeletionConfirmation({ confirmationToken, session }) { confirmations += 1; assert.equal(session.user.id, 'account-1'); return confirmationToken === 'fixture-proof'; },
  });
  const backend = fakeBackend(async (body) => ({ status: 200, data: { code: 0, ok: true, deletionContractVersion: 3,
    operationId: body.operationId, phase: body.action === 'completeAccountDeletion' ? 'completed' : 'awaiting_auth' } }));
  await withApp({ auth, backend }, async ({ baseUrl }) => {
    const remove = (email, confirmationToken) => fetch(`${baseUrl}/api/account/delete`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-session': 'account-1|owner@example.com' }, body: JSON.stringify({ email, confirmationToken }) });
    assert.equal((await remove('wrong@example.com', 'fixture-proof')).status, 403); assert.equal(confirmations, 0);
    assert.equal((await remove('owner@example.com', 'wrong')).status, 401);
    assert.equal((await remove('owner@example.com', 'fixture-proof')).status, 200);
    assert.equal(confirmations, 2);
  });
});

test('metadata catalog forwards only the selected channel key and explicit directory credentials', async () => {
 await withApp({},async({baseUrl,backend})=>{
  const response=await post(baseUrl,{action:'providerAccountCatalog',mode:'catalog',provider:'openai',apiKeys:{openai:'selected',ark:'unrelated'},catalogCredentials:{secretAccessKey:'unrelated-admin'},continuation:{page:2},accessToken:'discard'})
  assert.equal(response.status,200);const body=backend.calls[0].body
  assert.deepEqual(body.apiKeys,{openai:'selected'});assert.equal(body.catalogCredentials,undefined);assert.equal(body.accessToken,undefined);assert.deepEqual(body.continuation,{page:2});assert.match(body.userId,/^guest:/)
  await post(baseUrl,{action:'providerAccountCatalog',mode:'catalog',provider:'ark',apiKeys:{ark:'inference'},catalogCredentials:{accessKeyId:'AK',secretAccessKey:'SK',sessionToken:'STS',unrelated:'discard'}})
  assert.deepEqual(backend.calls[1].body.catalogCredentials,{accessKeyId:'AK',secretAccessKey:'SK',sessionToken:'STS'})
  await post(baseUrl,{action:'providerAccountCatalog',mode:'catalog',provider:'sensenova',apiKeys:{sensenova:'current-key',openai:'unrelated'},catalogCredentials:{token:'old-jwt'}})
  assert.deepEqual(backend.calls[2].body.apiKeys,{sensenova:'current-key'});assert.equal(backend.calls[2].body.catalogCredentials,undefined)
 })
})


test('production workspace execution is advertised only with all durable stores mounted', async () => {
  for (const enabled of [true, false]) {
    const auth = fakeAuth({ workspaceStore: {}, modelLibraryStore: {}, ...(enabled ? { workspaceExecutionStore: {} } : {}) });
    await withApp({ auth }, async ({ baseUrl }) => {
      const health = await (await fetch(`${baseUrl}/paperbanana-api`)).json();
      assert.equal(health.executionMode, 'production');
      assert.equal(health.executionEnabled, enabled);
      assert.equal(health.inputOptimizationMaterialsVersion, 1);
      assert.equal(health.simulation, undefined);
    });
  }
});


test('production requires login before any task, upload, export or paid helper can be dispatched', async () => {
  const backend = fakeBackend();
  await withApp({ backend, appConfig: productionConfig() }, async ({baseUrl}) => {
    const actions = ['createJob','refineImage','getJob','optimizeInputs','providerAccountCatalog','universalApiCheck','prepareReferenceUpload','finalizeReferenceUpload','abortReferenceUpload','prepareMaterialUpload','finalizeMaterialUpload','getMaterial','listMaterialFiles','readMaterial','deleteMaterial','journalFigureExport','submitFeedback','tokenDanceResume','providerResume'];
    for (const action of actions) {
      const response = await post(baseUrl,{action,userId:'forged-user',userEmail:'forged@example.test',provider:'openai',apiKeys:{openai:'fixture-only'},workspaceExecution:{taskId:'task',runId:'run'}});
      assert.equal(response.status,401,action);
      assert.equal(response.headers.get('set-cookie'),null,action);
    }
    assert.equal(backend.calls.length,0);
    assert.equal((await post(baseUrl,{action:'health'})).status,200);
    assert.equal((await post(baseUrl,{action:'modelRegistry'})).status,200);
    const authenticated = await post(baseUrl,{action:'createJob',userId:'forged-user',provider:'bailian'},{'x-test-session':'actual-user|real@example.test'});
    assert.equal(authenticated.status,200);
    assert.equal(backend.calls.at(-1).body.userId,'actual-user');
    assert.equal(backend.calls.at(-1).options.authUserId,'actual-user');
    const expired = await post(baseUrl,{action:'createJob'},{cookie:'__Host-paperbanana_guest=old-cookie; better-auth.session_token=expired'});
    assert.equal(expired.status,401);
  });
});

test('myJobs forwards the opaque cursor and binds both owner fields to the session', async () => {
  const backend = fakeBackend(async () => ({status:200, data:{code:0,jobs:[],nextCursor:null,hasMore:false}}));
  await withApp({backend}, async ({baseUrl}) => {
    const response = await post(baseUrl, {action:'myJobs',userId:'foreign',limit:12,cursor:'opaque'}, {'x-test-session':'owner'});
    assert.equal(response.status, 200);
    assert.deepEqual(backend.calls[0].body, {action:'userJobs', userId:'owner',limit:12,offset:0,cursor:'opaque'});
    assert.deepEqual(backend.calls[0].options, {authUserId:'owner'});
    assert.equal((await response.json()).nextCursor, null);
  });
});

test('exportFigure binds sessions before large-body parsing and only forwards export fields', async () => {
  const settings = config({requireLogin:true});
  const source = {kind:'svg',svg:' '.repeat(1024*1024)};
  const body = {action:'exportFigure',format:'svg',source,userId:'other',isAdmin:true};
  const header = {'x-tuyan-figure-export':'1'};
  await withApp({appConfig:settings,auth:fakeAuth({resolveUserTier:async ()=>'plus'})}, async ({baseUrl,backend}) => {
    const denied = await post(baseUrl,body,header);
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('cache-control'),'no-store');
    assert.equal((await post(baseUrl,body,{'x-test-session':'owner'})).status,413);
    assert.equal((await post(baseUrl,{...body,action:'health'},{...header,'x-test-session':'owner'})).status,400);
    assert.equal((await post(baseUrl,body,{...header,'x-test-session':'owner','x-workspace-account':'stale'})).status,409);
    assert.equal(backend.calls.length,0);
    const account = await post(baseUrl,body,{...header,'x-test-session':'owner'});
    assert.equal(account.status,200);
    assert.equal(account.headers.get('cache-control'),'no-store');
    assert.deepEqual(backend.calls.at(-1).body,{action:'exportFigure',source,format:'svg'});
    assert.deepEqual(backend.calls.at(-1).options,{authUserId:'owner',timeoutMs:90000});
    const cookie = settings.guestCookie.name+'='+createGuestToken({random:Buffer.alloc(32,9).toString('base64url'),
      expiresAt:1_800_000_600,secret:settings.guestCookie.secret});
    const saved = {action:'exportFigure',jobId:'job',candidateId:1,format:'pdf'};
    const guestPdf = await post(baseUrl,saved,{cookie});
    assert.equal(guestPdf.status,403);
    assert.equal((await guestPdf.json()).businessCode,'TIER_ENTITLEMENT_REQUIRED');
    assert.equal((await post(baseUrl,{...saved,format:'svg'},{cookie})).status,200);
    assert.match(backend.calls.at(-1).options.guestOwner,/^guest:/);
    assert.equal(backend.calls.at(-1).options.authUserId,undefined);
    await post(baseUrl,saved,{'x-test-session':'admin-id'});
    assert.equal(backend.calls.at(-1).options.adminAction,true);
    assert.equal(backend.calls.at(-1).options.adminUserId,'admin-id');
  });
});

const figureHeaders = { origin: config().frontendOrigins[0], 'x-test-session': 'owner', 'x-tuyan-figure-export': '1' };
const figurePatch = { action: 'patchSvgElements', svg: '<svg/>', targetIds: ['label'], instruction: 'Edit label' };
const figureRgba = { action: 'decomposeImageLayers', mode: 'ai-rgba-layers', pngBase64: 'cG5n' };
const mainRef = { libraryModelId: 'main', connectionId: 'writer', accessProvider: 'minimax', modelId: 'fixture-model' };

async function figureLibrary() {
  const store = createModelLibraryStore({ db: memoryDb(), secret: 'fixture-encryption-key' });
  const saved = await store.put('owner', {
    revision: 0,
    connections: [
      { id: 'writer', provider: 'minimax', region: 'cn', scope: 'account', label: 'Writer' },
      { id: 'layers', provider: 'fal', scope: 'account', label: 'Layers' },
      { id: 'disabled', provider: 'fal', scope: 'account', disabled: true, label: 'Disabled' },
      { id: 'browser', provider: 'fal', scope: 'browser', label: 'Browser' },
      { id: 'empty', provider: 'fal', scope: 'account', label: 'No key' },
      { id: 'td', provider: 'tokendance', scope: 'authorization', label: 'TokenDance' },
    ],
    models: [
      { id: 'main', connectionId: 'writer', modelId: mainRef.modelId },
      { id: 'td-model', connectionId: 'td', modelId: 'fixture-td' },
      { id: 'retired', connectionId: 'writer', modelId: mainRef.modelId, disabled: true },
      { id: 'off-model', connectionId: 'disabled', modelId: 'fixture-off' },
      { id: 'unset-model', connectionId: 'empty', modelId: 'fixture-unset' },
      { id: 'local', connectionId: 'browser', modelId: 'fixture-local' },
    ],
    credentials: { writer: 'fixture-account-main', layers: 'fixture-account-fal', disabled: 'fixture-account-disabled' },
  });
  return { store, libraryRevision: saved.revision };
}

test('figure actions forward only the selected decrypted key and canonical main route', async () => {
  const { store, libraryRevision } = await figureLibrary();
  const resolutions = [];
  const auth = fakeAuth({ modelLibraryStore: { ...store, resolve(...args) {
    resolutions.push(args);
    return store.resolve(...args);
  } } });
  const logs = [];
  const logger = Object.fromEntries(['info','warn','error'].map(level => [level, (...args) => logs.push(args)]));
  await withApp({ auth, logger }, async ({ baseUrl, backend }) => {
    const credentialSource = { libraryRevision, main: mainRef, falConnectionId: 'layers' };
    for (const input of [figurePatch, { ...figureRgba, mode: 'text-extract' }, { ...figureRgba, mode: 'diagram-vectorize' }]) {
      const payload = { ...input, credentialSource, apiKeys: { minimax: 'obsolete' }, providerRegions: { minimax: 'global' } };
      const response = await post(baseUrl, payload, figureHeaders);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), { code: 0, ok: true });
      assert.deepEqual(backend.calls.at(-1).body, { ...input, mainRoute: { accessProvider: 'minimax', modelId: mainRef.modelId },
        apiKeys: { minimax: 'fixture-account-main' }, providerRegions: { minimax: 'cn' } });
    }
    const response = await post(baseUrl, { ...figureRgba, credentialSource, apiKeys: { other: 'browser-value' } }, figureHeaders);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, ok: true });
    assert.deepEqual(backend.calls.at(-1).body, { ...figureRgba, apiKeys: { other: 'browser-value', fal: 'fixture-account-fal' } });
    assert.deepEqual(resolutions, ['writer','writer','writer','layers'].map(id => ['owner', id, libraryRevision]));
    assert.doesNotMatch(JSON.stringify(logs), /fixture-account-|browser-value/);
  });
});

test('figure main routes bind custom keys to their endpoint and Bailian keys to their workspace', async () => {
  const store = createModelLibraryStore({ db: memoryDb(), secret: 'fixture-encryption-key' });
  const custom = { version: 1, connectionId: 'custom', protocol: 'openai-chat', baseUrl: 'https://model.example/v1', auth: 'bearer' };
  const limits = { maxBytes: 10000, maxDimension: 100, maxPixels: 10000, mimeTypes: ['image/png'] };
  const expiresAt = 1800000000000;
  const bailian = { workspaceId: 'fixture-space', region: 'cn-beijing' };
  const saved = await store.put('owner', {
    revision: 0,
    connections: [
      { id: 'custom', label: 'Custom', provider: 'custom', scope: 'account', custom, expiresAt },
      { id: 'bailian', label: 'Bailian', provider: 'bailian', scope: 'account', bailian },
    ],
    models: [
      { id: 'custom-model', connectionId: 'custom', modelId: 'fixture-model', custom: { ...custom,
        capabilities: { text: true, vision: true, imageGeneration: false, imageEditing: false },
        inputLimits: { ...limits, maxCount: 1, maxTotalBytes: 10000, requestMaxBytes: 20000 }, outputLimits: limits } },
      { id: 'bailian-model', connectionId: 'bailian', modelId: 'deepseek-v4.1-flash-1017' },
    ],
    credentials: { custom: 'fixture-custom', bailian: 'fixture-bailian' },
  });
  await withApp({ auth: fakeAuth({ modelLibraryStore: store }) }, async ({ baseUrl, backend }) => {
    for (const model of saved.models) {
      const connection = saved.connections.find(c => c.id === model.connectionId);
      const main = { libraryModelId: model.id, connectionId: connection.id, accessProvider: connection.provider, modelId: model.modelId };
      const payload = { ...figurePatch, credentialSource: { libraryRevision: saved.revision, main } };
      const mainRoute = { modelId: model.modelId, accessProvider: connection.provider, ...(model.custom ? {custom: model.custom} : {bailian}) };
      const altered = model.custom ? { custom: { ...model.custom, baseUrl: 'https://other.example/v1' } } : { bailian: { ...bailian, workspaceId: 'other' } };
      const calls = backend.calls.length;
      assert.equal((await post(baseUrl, { ...payload, mainRoute: { ...mainRoute, ...altered } }, figureHeaders)).status, 409);
      assert.equal(backend.calls.length, calls);
      assert.equal((await post(baseUrl, { ...payload, mainRoute }, figureHeaders)).status, 200);
      const {body} = backend.calls.at(-1);
      assert.deepEqual(body.mainRoute, mainRoute);
      if (model.custom) assert.deepEqual(JSON.parse(body.apiKeys.custom), {
        custom: { ...connection.custom, apiKey: 'fixture-custom', expiresAt: new Date(expiresAt).toISOString() },
      });
      else assert.deepEqual(body.apiKeys, { bailian: 'fixture-bailian' });
    }
  });
});

test('figure TokenDance uses the session identity with and without a library reference, and browser keys stay request-scoped', async () => {
  const { store, libraryRevision } = await figureLibrary();
  const auth = fakeAuth({ modelLibraryStore: { ...store, resolve: assert.fail } });
  await withApp({ auth }, async ({ baseUrl, backend }) => {
    const mainRoute = { accessProvider: 'tokendance', modelId: 'fixture-td' };
    const main = { ...mainRoute, libraryModelId: 'td-model', connectionId: 'td' };
    for (const input of [{ mainRoute }, { credentialSource: { libraryRevision, main } }]) {
      const response = await post(baseUrl, { ...figurePatch, ...input, userId: 'other', authUserId: 'other' }, figureHeaders);
      assert.equal(response.status, 200);
      assert.equal(backend.calls.at(-1).options.authUserId, 'owner');
      assert.deepEqual(backend.calls.at(-1).body, { ...figurePatch, mainRoute });
    }
    const local = { accessProvider: 'fal', modelId: 'fixture-local', libraryModelId: 'local', connectionId: 'browser' };
    const apiKeys = { fal: 'fixture-browser-only' };
    const response = await post(baseUrl, { ...figurePatch, credentialSource: { libraryRevision, main: local }, apiKeys }, figureHeaders);
    assert.equal(response.status, 200);
    assert.deepEqual(backend.calls.at(-1).body, { ...figurePatch, mainRoute: { accessProvider: 'fal', modelId: 'fixture-local' }, apiKeys });
  });
});

test('figure credential gates reject untrusted, stale, disabled and mismatched references before Core', async () => {
  const { store, libraryRevision } = await figureLibrary();
  const auth = fakeAuth({ modelLibraryStore: store });
  const main = { ...figurePatch, credentialSource: { libraryRevision, main: mainRef } };
  const settings = config();
  const guest = createGuestToken({ random: Buffer.alloc(32,9).toString('base64url'), expiresAt: 1_800_000_600, secret: settings.guestCookie.secret });
  await withApp({ auth, appConfig: settings }, async ({ baseUrl, backend }) => {
    for (const [headers, status] of [
      [{ origin: figureHeaders.origin }, 401],
      [{ origin: figureHeaders.origin, cookie: settings.guestCookie.name + '=' + guest }, 401],
      [{ 'x-test-session': 'owner' }, 403],
      [{ ...figureHeaders, origin: 'https://untrusted.example' }, 403],
      [{ ...figureHeaders, 'x-test-session': 'other' }, 409],
    ]) {
      const response = await post(baseUrl, main, headers);
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      if (status === 403) assert.equal((await response.json()).error, 'INVALID_ORIGIN');
    }
    const withMain = fields => ({ ...figurePatch, credentialSource: { libraryRevision, main: { ...mainRef, ...fields } } });
    const withFal = falConnectionId => ({ ...figureRgba, credentialSource: { libraryRevision, falConnectionId } });
    for (const [payload, status] of [
      [{ ...main, credentialSource: { libraryRevision: 0, main: mainRef } }, 409],
      [{ ...main, mainRoute: { accessProvider: 'minimax', modelId: 'different' } }, 409],
      [{ ...main, modelRoutes: { main: { accessProvider: 'custom', modelId: mainRef.modelId } } }, 409],
      [withMain({ libraryModelId: 'retired' }), 400], [withMain({ connectionId: 'td' }), 400],
      [withMain({ accessProvider: 'other' }), 400], [withMain({ modelId: 'different' }), 400],
      [withMain({ libraryModelId: 'off-model', connectionId: 'disabled', accessProvider: 'fal', modelId: 'fixture-off' }), 400],
      [withMain({ libraryModelId: 'unset-model', connectionId: 'empty', accessProvider: 'fal', modelId: 'fixture-unset' }), 400],
      ...['writer','disabled','empty','browser','unknown'].map(id => [withFal(id), 400]),
    ]) {
      const response = await post(baseUrl, payload, figureHeaders);
      assert.equal(response.status, status);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(await response.text(), /fixture-account-/);
    }
    assert.equal(backend.calls.length, 0);
  });
  await withApp({}, async ({ baseUrl, backend }) => {
    assert.equal((await post(baseUrl, main, figureHeaders)).status, 409);
    assert.equal(backend.calls.length, 0);
  });
});

test('workspace result exports use the existing account-scoped reader including legacy inline results', async () => {
  const id = 'd'.repeat(64), svg='<svg/>';
  const auth = fakeAuth({resolveUserTier:async ()=>'plus',workspaceStore:{async result(owner, resultId) {
    if (owner !== 'owner' || resultId !== id) throw Object.assign(Error('RESULT_NOT_FOUND'),{status:404});
    return {format:'svg',base64:Buffer.from(svg).toString('base64')};
  }}});
  await withApp({auth}, async ({baseUrl,backend}) => {
    const body={action:'exportFigure',resultId:id,format:'pdf',userId:'owner'};
    assert.equal((await post(baseUrl,body,{'x-test-session':'other'})).status,404);
    assert.equal(backend.calls.length,0);
    assert.equal((await post(baseUrl,body,{'x-test-session':'owner'})).status,200);
    assert.deepEqual(backend.calls.at(-1).body,{action:'exportFigure',format:'pdf',source:{kind:'svg',svg}});
  });
});

for(const managed of [false,true])test((managed?'Plus':'BYOK')+' job SSE checks the signed principal and cancels its upstream when the reader leaves', async () => {
  const backend=fakeBackend(async()=>({status:200,data:{code:0,job:{id:'stream-job',userId:'owner',...(managed?{plusUsage:{operationKey:'fixture-operation',complete:false}}:{})}}}));
  let opened=0;
  const closed=Promise.withResolvers();
  backend.stream=async(id,options,signal)=>{
    opened++;
    assert.equal(id,'stream-job');
    assert.deepEqual(options,{authUserId:'owner'});
    signal.addEventListener('abort',closed.resolve,{once:true});
    return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('event: snapshot\ndata: {"id":"stream-job"}\n\n'));}}),{headers:{'content-type':'text/event-stream'}});
  };
  await withApp({backend},async({baseUrl})=>{
    const url=baseUrl+'/api/jobs/stream-job/stream';
    assert.equal((await fetch(url,{headers:{'x-paperbanana-auth-user-id':'owner'}})).status,401);
    assert.equal((await fetch(url,{headers:{'x-test-session':'other'}})).status,403);
    assert.equal((await fetch(url,{headers:{'x-test-session':'owner','x-workspace-account':'other'}})).status,409);
    assert.equal(opened,0);
    const controller=new AbortController();
    const response=await fetch(url,{headers:{'x-test-session':'owner'},signal:controller.signal});
    assert.equal(response.headers.get('x-accel-buffering'),'no');
    const reader=response.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value),/event: snapshot/);
    controller.abort();
    await Promise.race([closed.promise,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Upstream still open')),2000);timer.unref();})]);
    assert.equal(opened,1);
  });
});

test('P2 figure actions bind account or signed guest, enforce no-store, independent rate limits and local-only bodies',async()=>{
  let now=1_800_000_000;
  const settings=config({requireLogin:true});
  const cookie=settings.guestCookie.name+'='+createGuestToken({random:Buffer.alloc(32,9).toString('base64url'),
    expiresAt:now+600,secret:settings.guestCookie.secret});
  await withApp({appConfig:settings,auth:fakeAuth({resolveUserTier:async ()=>'plus'}),nowSeconds:()=>now},async({baseUrl,backend})=>{
    const dsl={action:'compileVectorDsl',engine:'dot',content:'digraph {A -> B}'};
    const header={'x-tuyan-figure-export':'1'};
    assert.equal((await post(baseUrl,dsl,header)).status,401);
    assert.equal((await post(baseUrl,dsl,{...header,cookie:cookie+'bad'})).status,401);
    assert.equal((await post(baseUrl,dsl,{'x-test-session':'owner'})).status,400);
    assert.equal((await post(baseUrl,dsl,{...figureHeaders,'x-workspace-account':'stale'})).status,409);
    assert.equal((await post(baseUrl,{...dsl,workspaceExecution:{}},figureHeaders)).status,400);
    assert.equal(backend.calls.length,0);
    for(const [input,max] of [
      [dsl,12],
      [{action:'renderMappedPlot',mapping:{xColumn:'x',yColumn:'y',figureTypeId:'line'},table:[{x:1,y:2}]},6],
      [{action:'composeFigurePanels',layout:'1x2',panels:[{svg:'<svg/>'},{jobId:'job',candidateId:0}]},10],
      [{action:'patchSvgElements',svg:'<svg/>',operations:[]},30],
    ]){
      const before=backend.calls.length;
      for(let i=0;i<max;i++){
        const result=await post(baseUrl,{...input,userId:'spoofed',guestOwner:'guest:other',plusBilling:{},isAdmin:true},figureHeaders);
        assert.equal(result.status,200);
        assert.equal(result.headers.get('cache-control'),'no-store');
        assert.deepEqual(backend.calls.at(-1).body,input);
        assert.deepEqual(backend.calls.at(-1).options,{authUserId:'owner',timeoutMs:90000});
      }
      const blocked=await post(baseUrl,input,figureHeaders);
      assert.equal(blocked.status,429);
      assert.equal(blocked.headers.get('retry-after'),'60');
      assert.equal((await blocked.json()).businessCode,'FIGURE_RATE_LIMIT');
      assert.equal(backend.calls.length,before+max);
      if(input.action==='composeFigurePanels'){
        const denied=await post(baseUrl,input,{...header,cookie});
        assert.equal(denied.status,403);
        const rejection=await denied.json();
        assert.equal(rejection.businessCode,'TIER_ENTITLEMENT_REQUIRED');
        assert.equal(rejection.feature,'panel_composer');
        assert.equal(backend.calls.length,before+max);
        continue;
      }
      assert.equal((await post(baseUrl,input,{...header,cookie})).status,200);
      assert.match(backend.calls.at(-1).options.guestOwner,/^guest:/);
      assert.equal(backend.calls.at(-1).options.authUserId,undefined);
    }
    now+=60;
    assert.equal((await post(baseUrl,dsl,figureHeaders)).status,200);
    assert.equal((await post(baseUrl,{...dsl,code:'unexpected'},figureHeaders)).status,400);
    assert.equal((await post(baseUrl,{...figurePatch,operations:[]},figureHeaders)).status,400);
    const vision={...figurePatch,previewPngBase64:'png',neighborSummaries:[{id:'a',bbox:{x:1,y:2,width:3,height:4}}]};
    assert.equal((await post(baseUrl,vision,figureHeaders)).status,200);
    assert.deepEqual(backend.calls.at(-1).body,vision);
  });
});

test('P2 panel resolution is owner-only, replaces before lookup, and never trusts admin or nested principal fields',async()=>{
  const id='a'.repeat(64),svg='<svg/>',reads=[];
  const auth=fakeAuth({resolveUserTier:async ()=>'plus',workspaceStore:{async result(owner,resultId){
    reads.push({owner,resultId});
    if(owner!=='owner'||resultId!==id) throw Object.assign(Error('RESULT_NOT_FOUND'),{status:404});
    return {format:'svg',base64:Buffer.from(svg).toString('base64')};
  }}});
  await withApp({auth},async({baseUrl,backend})=>{
    const compose={action:'composeFigurePanels',layout:'2x1',panels:[{resultId:id},{resultId:'b'.repeat(64)}],
      replaceIndex:1,replacement:{jobId:'job',candidateId:2}};
    assert.equal((await post(baseUrl,compose,{...figureHeaders,'x-test-session':'other'})).status,404);
    assert.equal((await post(baseUrl,compose,{...figureHeaders,'x-test-session':'admin-id'})).status,404);
    assert.equal((await post(baseUrl,{...compose,panels:[{resultId:id,svg},{svg}]},figureHeaders)).status,400);
    assert.equal((await post(baseUrl,{...compose,replacement:{jobId:'job',candidateId:2,isAdmin:true}},figureHeaders)).status,400);
    assert.equal(backend.calls.length,0);
    assert.equal((await post(baseUrl,compose,figureHeaders)).status,200);
    assert.deepEqual(reads.map(item=>item.owner),['other','admin-id','owner']);
    assert.ok(reads.every(item=>item.resultId===id));
    assert.deepEqual(backend.calls[0].body,{action:compose.action,layout:compose.layout,panels:[{svg},compose.replacement]});
    assert.equal((await post(baseUrl,{...compose,panels:[{svg},{svg}]},{...figureHeaders,'x-test-session':'admin-id'})).status,200);
    assert.deepEqual(backend.calls.at(-1).options,{authUserId:'admin-id',timeoutMs:90000});
  });
});

test('P2 HTTP Gateway and Core render mapped data with the real plot worker and never dispatch a provider',async t=>{
  // The in-memory Core fixture locates packaged workers from its service root.
  const cwd=process.cwd();
  process.chdir((await import('node:url')).fileURLToPath(new URL('../../paperbanana-api/',import.meta.url)));
  t.after(()=>process.chdir(cwd));
  const {createRequire}=await import('node:module');
  const requireCore=createRequire(new URL('../../paperbanana-api/package.json',import.meta.url));
  const {tsImport}=requireCore('tsx/esm/api');
  const {createRefineRuntime}=await tsImport('../../../test-support/refine-runtime.mjs',import.meta.url);
  const {renderPlot}=await tsImport('../../paperbanana-api/tests/helpers/plot-worker.ts',import.meta.url);
  const {createBackendClient}=await import('../src/backend-client.js');
  const r=await createRefineRuntime({tokenDance:true});
  t.after(()=>r.close());
  const original=process.env.PLOT_WORKER_URL;
  process.env.PLOT_WORKER_URL='http://plot.invalid';
  t.after(()=>{if(original===undefined)delete process.env.PLOT_WORKER_URL;else process.env.PLOT_WORKER_URL=original});
  const renders=[];
  r.legacy.configureRuntimeFetch(async(url,init)=>{
    assert.equal(url,'http://plot.invalid/render');
    const wire=JSON.parse(init.body);
    assert.equal(wire.vector_output,true);
    assert.deepEqual(Object.keys(wire).sort(),['code','dpi','token','transparent','vector_output','width_mm']);
    renders.push(wire.code);
    return Response.json(await renderPlot(wire));
  });
  const backend=createBackendClient({mode:'node',url:r.baseUrl+'/core/paperbanana-api',gatewayToken:'local-refine-gateway',timeoutMs:60000});
  const settings=config({requireLogin:true});
  const guest={'x-tuyan-figure-export':'1',cookie:settings.guestCookie.name+'='+createGuestToken({
    random:Buffer.alloc(32,4).toString('base64url'),expiresAt:1_800_000_600,secret:settings.guestCookie.secret})};
  await withApp({backend,appConfig:settings,auth:fakeAuth({resolveUserTier:async ()=>'plus'})},async({baseUrl})=>{
    const send=async(body,status,headers=figureHeaders)=>{
      const response=await post(baseUrl,body,headers);
      assert.equal(response.headers.get('cache-control'),'no-store');
      const data=await response.json();
      assert.equal(response.status,status,JSON.stringify([data.code,data.businessCode,data.error]));
      return data;
    };
    const action='compileVectorDsl';
    assert.equal((await send({action,engine:'python',content:'print(1)'},400)).businessCode,'PYTHON_RECOMPILE_UNAVAILABLE');
    assert.equal((await send({action,engine:'tikz',content:'x'},400)).businessCode,'TIKZ_UNAVAILABLE');
    assert.equal((await send({action,engine:'dot',content:'digraph {\na -> ; }'},400)).line,2);
    const dag=await send({action,engine:'mermaid',content:'flowchart LR\n A --> B\n B --> A',figureTypeId:'causal_dag'},400);
    assert.equal(dag.businessCode,'CAUSAL_DAG_CYCLE');
    const compiled=await send({action,engine:'mermaid',content:'flowchart LR\n A --> B',figureTypeId:'workflow'},200,guest);
    assert.equal(compiled.layoutEvidence.measurement,'injected');
    assert.equal(compiled.vectorInputSyntax,'mermaid');
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect data-tuyan-id="item" width="60" height="90" fill="red"/></svg>';
    const patch=await send({action:'patchSvgElements',svg,operations:[{op:'setFill',targetId:'item',value:'#114488'}]},200,guest);
    assert.equal(patch.code,0);assert.equal(patch.mode,'operations');assert.match(patch.svg,/#114488/);
    const table={columns:['group','value'],rows:[['A',2],['A',4],['B',3],['B',5]]};
    const mapping={figureTypeId:'bar',xColumn:'group',yColumn:'value',errorBars:'sd',palette:'okabe_ito',showGrid:true,showValues:true,transparent:true,widthMm:85,dpi:300};
    const input={action:'renderMappedPlot',table,mapping};
    for(const extra of [{code:'print(1)'},{mapping:{...mapping,code:'run'}},{mapping:{...mapping,figureTypeId:'python'}},
      {mapping:{...mapping,xColumn:'bad'},table:{headers:['bad','bad'],rows:[[1,3]]}},{materialFileId:'duplicate'}])
      await send({...input,...extra},400);
    assert.equal(renders.length,0);
    const output=await send(input,200,guest);
    assert.equal(output.vectorEngineUsed,'plot');
    assert.match(output.svg,/<svg\b/);
    assert.doesNotMatch(output.svg,/<image\b/);
    assert.match(output.pngBase64,/^iVBORw0KGgo/);
    assert.equal(output.summary.cells[0].mean,3);
    assert.deepEqual(output.summary.cells[0].sourceRows,[1,2]);
    assert.equal(output.sourceCode.language,'python');
    assert.deepEqual(renders,[output.sourceCode.content]);
    const vectors=await send({action:'composeFigurePanels',layout:'1x2',panels:[{svg:compiled.svg},{svg:output.svg}]},200);
    assert.equal(vectors.composition.kind,'vector');
    assert.doesNotMatch(vectors.svg,/<image\b/);
    const composed=await send({action:'composeFigurePanels',layout:'1x2',panels:[{svg:compiled.svg},{pngBase64:output.pngBase64}]},200);
    assert.equal(composed.composition.kind,'mixed');
    assert.ok(composed.composition.panels[1].effectiveDpi>0);
    assert.equal(r.providerCalls.length,0);
  });
});

const plusHeaders = id => ({ 'x-test-session': id, 'X-Workspace-Account': id, 'content-type': 'application/json' });
const plusEnv = { PLUS_ENABLED: 'true', PLUS_ADMIN_ONLY: 'true', PLUS_PAYMENT_ENVIRONMENT: 'live' };

test('CN Plus beta buyers can open direct checkout without gaining admin, operations or membership privileges', async () => {
  const appConfig = productionConfig({
    ...plusEnv, NODE_ENV: 'test', PLUS_PAYMENT_ENVIRONMENT: 'sandbox', PLUS_EXECUTION_MODE: 'simulation',
    PLUS_NEW_TASKS_ENABLED: 'true', PLUS_NEW_PURCHASES_ENABLED: 'true', PLUS_BETA_USER_IDS: ' beta-A, beta-B, beta-A ',
  });
  const db = memoryDb({ user: [{ _id: 'beta-A' }, { _id: 'beta-B' }] });
  const checkouts = [];
  const providers = Object.fromEntries(['alipay', 'wechatpay'].map(provider => [provider, {
    async createCheckout(order) {
      checkouts.push([order.userId, order.provider, order.amountFen]);
      return provider === 'alipay' ? { payUrl: 'https://example.invalid/checkout' } : { codeUrl: 'weixin://fixture' };
    },
  }]));
  // Exercise the real router, ledger and order service with local payment adapters only.
  const plus = appConfig.plus;
  Object.assign(plus, { enabledProviders: Object.keys(providers), paymentConfigured: true });
  appConfig.opsAgent = { enabled: true, tokens: [] };
  const auth = fakeAuth({
    plusStore: createPlusStore({ db, siteEdition: 'cn', namespace: plusStoreNamespace(plus), assertActive: async () => {} }),
    plusOrders: createOrderService({ db, config: plus, providers, transaction: (_, work) => work(db) }),
  });
  await withApp({ appConfig, auth }, async ({ baseUrl, backend }) => {
    const request = (id, path, body) => fetch(baseUrl + '/api/plus/' + path, {
      headers: plusHeaders(id), ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    const read = async (id, path, body) => {
      const response = await request(id, path, body);
      assert.equal(response.status, 200, path);
      return response.json();
    };
    const denied = async (id, path, body) => {
      const response = await request(id, path, body);
      assert.equal(response.status, 403, path);
      assert.equal((await response.json()).code, 'PLUS_ADMIN_ONLY', path);
    };
    const beta = 'beta-A', headers = plusHeaders(beta);
    const catalog = await read(beta, 'catalog');
    assert.deepEqual(await read(beta, 'plans'), catalog);
    assert.deepEqual(catalog.tierOrder, ['free', 'plus', 'pro', 'max']);
    assert.deepEqual(Object.values(catalog.plans).filter(p => p.sellable).map(p => [p.name, p.priceFen]),
      [['Plus', 2900], ['Pro', 7900], ['Max', 19900]]);
    assert.equal(catalog.capabilities.canManage, true);
    assert.equal(catalog.capabilities.canPurchase, true);
    assert.equal(catalog.capabilities.canExecute, true);
    assert.equal(catalog.capabilities.canInspectAdmin, false);
    assert.equal(catalog.adminPilot, false);
    assert.doesNotMatch(JSON.stringify(catalog), /beta-A|beta-B|plusBetaUserIds/);
    const account = await read(beta, 'account');
    assert.equal(account.membership.status, 'inactive');
    for (const path of ['status', 'summary']) assert.deepEqual(await read(beta, path), account);
    const quote = await request(beta, 'quote', {});
    assert.equal(quote.status, 403);
    assert.equal((await quote.json()).code, 'PLUS_MEMBERSHIP_REQUIRED');

    assert.deepEqual(await (await post(baseUrl, { action: 'adminStatus' }, headers)).json(), { code: 0, isAdmin: false });
    assert.equal((await post(baseUrl, { action: 'adminOverview', isAdmin: true }, headers)).status, 403);
    assert.equal((await fetch(baseUrl + '/api/agent-ops/overview', { headers })).status, 401);
    assert.equal((await fetch(baseUrl + '/api/agent-ops/overview', { headers: { ...headers, origin: appConfig.frontendOrigins[0] } })).status, 403);
    await denied(beta, 'admin/review-queue');
    for (const path of ['admin/reconcile', 'admin/refunds/approve', 'admin/pilot/end']) {
      await denied(beta, path, { isAdmin: true, actor: 'admin-id' });
    }
    const ordinary = 'beta-a';
    const { capabilities } = await read(ordinary, 'catalog');
    for (const key of ['canManage', 'canPurchase', 'canExecute', 'canInspectAdmin']) assert.equal(capabilities[key], false, key);
    for (const path of ['plans', 'account', 'status', 'summary', 'orders', 'ledger']) await denied(ordinary, path);
    for (const path of ['orders', 'membership/check', 'jobs', 'quote', 'optimize', 'patch']) {
      await denied(ordinary, path, { userId: beta, isPlusBetaUser: true });
    }
    assert.equal((await fetch(baseUrl + '/api/plus/account', { headers: { ...headers, 'X-Workspace-Account': 'beta-B' } })).status, 409);
    assert.equal(checkouts.length, 0);
    for (const [id, provider, tradeType, planId] of [
      [beta, 'alipay', 'alipay_page', 'pro'], ['beta-B', 'wechatpay', 'wechat_native', 'max'],
    ]) {
      const order = await read(id, 'orders', { provider, tradeType, planId, userId: 'admin-id',
        acceptedTermsVersion: catalog.termsVersion, idempotencyKey: 'intent-' + planId });
      assert.equal(order.status, 'paying');
      assert.ok(order.checkoutPayload);
      assert.equal((await read(id, 'orders')).orders[0].orderId, order.orderId);
      assert.equal((await read(id, 'membership/check', {})).membership.status, 'inactive');
    }
    assert.deepEqual(checkouts, [[beta, 'alipay', 7900], ['beta-B', 'wechatpay', 19900]]);
    plus.newPurchasesEnabled = false;
    assert.equal((await read(beta, 'catalog')).capabilities.canPurchase, false);
    const paused = await request(beta, 'orders', {});
    assert.equal(paused.status, 403);
    assert.equal((await paused.json()).code, 'PLUS_PURCHASES_PAUSED');
    assert.equal(backend.calls.length, 0);
  });
});

test('unset, blank, global and admin-pilot configurations keep protected Plus routes admin-only', async () => {
  for (const settings of [{}, { PLUS_BETA_USER_IDS: ' , ' }, { SITE_EDITION: 'global', PLUS_BETA_USER_IDS: 'beta-A' },
    { PLUS_ADMIN_PILOT_PLAN: 'pro', PLUS_BETA_USER_IDS: 'beta-A' }]) {
    const appConfig = productionConfig({ ...plusEnv, ...settings });
    await withApp({ appConfig, auth: fakeAuth({ plusStore: {} }) }, async ({ baseUrl }) => {
      const request = (id, path, method = 'GET') => fetch(baseUrl + '/api/plus/' + path, { method, headers: plusHeaders(id) });
      const { capabilities, adminPilot } = await (await request('beta-A', 'catalog')).json();
      assert.equal(capabilities.canManage, false);
      assert.equal(capabilities.canPurchase, false);
      assert.equal(adminPilot, false);
      for (const [path, method] of [['account'], ['membership/check', 'POST'], ['orders', 'POST']]) {
        const response = await request('beta-A', path, method);
        assert.equal(response.status, 403);
        assert.equal((await response.json()).code, 'PLUS_ADMIN_ONLY');
      }
      const admin = await (await request('admin-id', 'catalog')).json();
      assert.equal(admin.capabilities.canManage, true);
      assert.equal(admin.capabilities.canInspectAdmin, true);
      assert.equal(admin.adminPilot, Boolean(settings.PLUS_ADMIN_PILOT_PLAN));
    });
  }
});

test('global metadata lists only enabled methods and never returns provider credentials', async () => {
  const origin = 'https://tuyanlab.com';
  const appConfig = productionConfig({
    SITE_EDITION: 'global', AUTH_BASE_URL: origin, FRONTEND_ORIGINS: '',
    GOOGLE_OAUTH_ENABLED: 'true', GOOGLE_CLIENT_ID: '123-test.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'x'.repeat(32),
    GITHUB_OAUTH_ENABLED: 'true', GITHUB_CLIENT_ID: 'example-client', GITHUB_CLIENT_SECRET: 'y'.repeat(32),
    SMS_LOGIN_ENABLED: 'false', WECHAT_OAUTH_ENABLED: 'false', PLUS_ADMIN_ONLY: 'true',
  });
  assert.deepEqual(appConfig.frontendOrigins, [origin]);
  assert.equal(appConfig.plus.adminOnly, true);
  assert.equal(appConfig.authEmail.resetPasswordUrl, origin + '/account/reset-password.html');
  assert.equal(appConfig.authEmail.verificationCallbackUrl, origin + '/account/email-verified.html');
  await withApp({ appConfig }, async ({ baseUrl }) => {
    const response = await fetch(baseUrl + '/api/site', { headers: { origin } });
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.deepEqual(await response.json(), { siteEdition: 'global', publicSiteOrigin: origin,
      authMethods: { email: true, google: true, github: true, sms: false, wechat: false, watcha: false } });
    assert.equal((await fetch(baseUrl + '/api/site', { headers: { origin: 'https://tuyansci.cn' } })).status, 403);
  });
});

test('CN exports require confirmation and acknowledged audit before sending originals; global unchanged',async()=>{
  const logs=[],headers={'x-test-session':'owner','x-forwarded-for':'192.0.2.9'};
  let failing=false;
  const auth=fakeAuth({downloadAudit:async row=>{if(failing)throw Error('offline');logs.push(row);}});
  const backend=fakeBackend(async()=>({status:200,data:{code:0,identity:{jobId:'job',produceId:'job/0',assetId:'asset'},file:{base64:'cG5n'}}}));
  const input={action:'exportFigure',jobId:'job',candidateId:0,format:'original',ip:'192.0.2.77',userId:'forged'};
  await withApp({auth,backend,appConfig:config({siteEdition:'cn',requireLogin:true})},async({baseUrl})=>{
    assert.equal((await post(baseUrl,input,headers)).status,400);
    assert.equal(backend.calls.length,0);
    const confirmed={...input,confirmedNoWatermark:true};
    const res=await post(baseUrl,confirmed,headers);
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{code:0,file:{base64:'cG5n'}});
    assert.deepEqual(logs,[{userId:'owner',assetId:'asset',jobId:'job',produceId:'job/0',ip:'192.0.2.9',watermarkMode:'none',confirmedNoWatermark:true}]);
    assert.equal(backend.calls[0].body.auditedDownload,true);
    failing=true;
    const failed=await post(baseUrl,confirmed,headers);
    assert.equal(failed.status,503);
    assert.doesNotMatch(await failed.text(),/cG5n/);
  });
  await withApp({auth,backend,appConfig:config({siteEdition:'global'})},async({baseUrl})=>{
    assert.equal((await post(baseUrl,{...input,format:'png'},headers)).status,200);
    assert.equal(backend.calls.at(-1).body.auditedDownload,undefined);
    assert.equal(logs.length,1);
  });
});

test('Global approval precedes any BYOK, workspace, edit, optimization and resume, even for fixed inputs', async () => {
  const requests=[];
  const plus={siteEdition:'global',moderatePrompt:async(owner,key,prompt)=>{
    requests.push({owner,key,prompt});
    throw Object.assign(Error('PROMPT_MODERATION_BLOCKED'),{status:400,code:'PROMPT_MODERATION_BLOCKED'});
  }};
  const headers={'x-test-session':'owner','X-Workspace-Account':'owner'};
  await withApp({appConfig:config({siteEdition:'global',plus})},async({baseUrl,backend})=>{
    for(const body of [
      {action:'createJob',methodContent:'Draw',negative_prompt:'No labels',apiKeys:{test:'not-a-prompt'},dryRun:true},
      {action:'refineImage',sourceImageUpload:{objectKey:'private-key'},editInstruction:'  '},
      {action:'patchSvgElements',instruction:'Move left',svg:'<svg/>'},
      {action:'decomposeImageLayers',source:{pngBase64:'private-image'}},
      {action:'optimizeInputs',inputs:{caption:'Label'},workspaceExecution:{version:1}},
      {action:'createJob',figureTypeId:'template'}, {action:'providerResume'}, {action:'tokenDanceResume'},
      {action:'providerAccountCatalog',probes:[{role:'image'}],confirmPaidImageProbe:true},
    ]){
      const response=await post(baseUrl,body,headers);
      assert.equal(response.status,400);
      assert.equal((await response.json()).businessCode,'PROMPT_MODERATION_BLOCKED');
    }
    assert.equal(requests.length,9);
    assert.equal(requests[0].prompt,'Draw\nNo labels');
    assert.match(requests[1].prompt,/upscale the uploaded/);
    assert.equal(requests[4].prompt,'Label');
    assert.equal(new Set(requests.map(row=>row.key)).size,9);
    assert.ok(requests.every(row=>row.owner==='owner' && row.prompt.trim()));
    assert.doesNotMatch(JSON.stringify(requests),/private-|not-a-prompt|<svg/);
    assert.equal(backend.calls.length,0);
    delete plus.moderatePrompt;
    assert.equal((await post(baseUrl,{action:'createJob'},headers)).status,503);
    assert.equal(backend.calls.length,0);
  });
});

test('authenticated Global moderation-only verification returns evidence and cannot dispatch, even without Plus',async()=>{
  const prompts=[];
  const plus={siteEdition:'global',enabled:false,moderatePrompt:async (user,key,prompt)=>{
    prompts.push({user,prompt});
    return {moderationId:'mod_test',moderationDecision:'allow'};
  }};
  const headers={'X-Workspace-Account':'owner','x-test-session':'owner','content-type':'application/json'};
  await withApp({appConfig:config({siteEdition:'global',plus})},async({baseUrl,backend})=>{
    const check=custom=>fetch(baseUrl+'/api/creem/moderation/check',{method:'POST',headers:{...headers,...custom},
      body:JSON.stringify({prompt:'Draw a graph',moderation_id:'forged'})});
    assert.equal((await check({'x-test-session':''})).status,401);
    assert.equal((await check({'X-Workspace-Account':'other'})).status,409);
    assert.deepEqual(await (await check()).json(),{decision:'allow',moderation_id:'mod_test'});
    assert.deepEqual(prompts,[{user:'owner',prompt:'Draw a graph'}]);
    assert.equal(backend.calls.length,0);
    assert.equal((await post(baseUrl,{action:'createJob',methodContent:'Draw a tree'},headers)).status,200);
    assert.equal(prompts[1].prompt,'Draw a tree');
    assert.equal(backend.calls.length,1);
  });
  await withApp({appConfig:config({siteEdition:'cn'})},async({baseUrl,backend})=>{
    assert.equal((await fetch(baseUrl+'/api/creem/moderation/check',{method:'POST',headers})).status,404);
    assert.equal((await post(baseUrl,{action:'createJob',provider:'bailian',methodContent:'Draw'},headers)).status,200);
    assert.equal(backend.calls.length,1);
    assert.equal(prompts.length,2);
  });
});

test('CN explicit image downloads bypass only confirmation, and fail closed on a stale Core',async()=>{
  const headers={'x-test-session':'owner','x-forwarded-for':'192.0.2.8'};
  const logs=[];
  const auth=fakeAuth({downloadAudit:async entry=>logs.push(entry)});
  let stale=false;
  const backend=fakeBackend(async body=>body.action==='getJob'
    ? {status:200,data:{code:0,job:{userId:'owner'}}}
    : {status:200,data:{code:0,...(!stale && {watermarkMode:body.watermarkMode}),file:{base64:'cG5n'},
      identity:{jobId:'job',produceId:'job/0',assetId:'asset'}}});
  const input={action:'exportFigure',format:'svg',jobId:'job',candidateId:0,watermarkMode:'explicit'};
  await withApp({auth,backend,appConfig:config({siteEdition:'cn',requireLogin:true})},async({baseUrl})=>{
    for (const watermarkMode of [undefined,'none','other',null]) {
      const res=await post(baseUrl,{...input,watermarkMode,confirmedNoWatermark:'true'},headers);
      assert.equal(res.status,400);
    }
    assert.equal((await post(baseUrl,{...input,format:'webp'},headers)).status,400);
    assert.equal((await post(baseUrl,{action:'exportFigure',format:'svg',svg:'<svg/>'},headers)).status,400);
    assert.equal(backend.calls.length,0);
    for (const options of [input,{...input,action:'journalFigureExport',format:'original',download:true}]) {
      const res=await post(baseUrl,options,headers);
      assert.equal(res.status,200);
      assert.deepEqual(await res.json(),{code:0,watermarkMode:'explicit',file:{base64:'cG5n'}});
      assert.equal(backend.calls.at(-1).body.confirmedNoWatermark,undefined);
    }
    assert.equal(logs.length,0);
    stale=true;
    const failed=await post(baseUrl,input,headers);
    assert.equal(failed.status,503);
    assert.doesNotMatch(await failed.text(),/cG5n/);
    const clean=await post(baseUrl,{...input,watermarkMode:'none',confirmedNoWatermark:true},headers);
    assert.equal(clean.status,200);
    assert.equal(logs.length,1);
    assert.equal(logs[0].watermarkMode,'none');
    assert.equal(backend.calls.at(-1).body.confirmedNoWatermark,true);
  });
  await withApp({auth,backend,appConfig:config({siteEdition:'global'})},async({baseUrl})=>{
    assert.equal((await post(baseUrl,input,headers)).status,200);
    assert.equal(backend.calls.at(-1).body.watermarkMode,undefined);
    assert.equal(backend.calls.at(-1).body.auditedDownload,undefined);
    assert.equal(logs.length,1);
  });
});
