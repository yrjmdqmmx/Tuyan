import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import express from 'express';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs';
import { createCreemModerator } from '../src/creem-moderation.js';
import { loadPlusConfig } from '../src/plus-config.js';
import { createPlusRouter } from '../src/plus-router.js';
import { createPlusService } from '../src/plus-service.js';
import { createPlusStore } from '../src/plus-store.js';

const enabled = { SITE_EDITION:'global', CREEM_MODERATION_ENABLED: 'true', CREEM_API_KEY: 'fixture-only' };
const pricing = JSON.parse(readFileSync(new URL('../billing/plus-20261225-v6.json', import.meta.url)));
const now = () => 2000000;
const user = 'owner';
const result = (body, overrides) => Response.json({
  ...body, object: 'moderation_result', id: 'mod-test', decision: 'allow', usage: { units: 1 }, ...overrides,
});

test('disabled by default, validates credentials, HTTPS and timeout only when enabled', () => {
  assert.equal(loadPlusConfig({ SITE_EDITION: 'cn' }).moderatePrompt, undefined);
  for (const SITE_EDITION of ['cn',undefined]) {
    assert.throws(()=>loadPlusConfig({...enabled,SITE_EDITION}),/CREEM_MODERATION_GLOBAL_ONLY/);
  }
  assert.equal(typeof loadPlusConfig(enabled).moderatePrompt,'function');
  assert.equal(loadPlusConfig({ CREEM_MODERATION_ENABLED: 'false', CREEM_API_BASE_URL: 'invalid' }).moderatePrompt, undefined);
  assert.throws(() => loadPlusConfig({ ...enabled, CREEM_API_KEY: ' ' }), /CREEM_API_KEY_REQUIRED/);
  for (const value of ['invalid', 'http://example.org', 'https:example.org', 'https://user@example.org', 'https://example.org/?a=b', 'https://example.org/#v1']) {
    assert.throws(() => loadPlusConfig({ ...enabled, CREEM_API_BASE_URL: value }), /CREEM_API_BASE_URL_INVALID/);
  }
  for (const value of ['0', '-1', '3.5', '8000ms', '30001']) {
    assert.throws(() => loadPlusConfig({ ...enabled, CREEM_MODERATION_TIMEOUT_MS: value }), /CREEM_MODERATION_TIMEOUT_INVALID/);
  }
  assert.doesNotMatch(JSON.stringify(loadPlusConfig(enabled)), /fixture-only/);
});

test('POST uses Creem v1, prevents redirects and returns only the allow evidence', async () => {
  for (const base of [undefined, 'https://test-api.creem.io/v1/']) {
    let sent;
    const screen = createCreemModerator({ ...enabled, CREEM_API_BASE_URL: base }, async (url, options) => {
      sent = { url, ...options };
      return result(JSON.parse(options.body), { extra: true, external_id: null });
    });
    assert.deepEqual(await screen(user, 'run', 'A diagram'), { moderationId: 'mod-test', moderationDecision: 'allow' });
    assert.equal(sent.url, (base || 'https://api.creem.io/v1/') + 'moderation/prompt');
    assert.equal(sent.method, 'POST');
    assert.equal(sent.redirect, 'error');
    assert.ok(sent.signal instanceof AbortSignal);
    assert.deepEqual(sent.headers, { 'Content-Type': 'application/json', 'x-api-key': 'fixture-only' });
    assert.deepEqual(JSON.parse(sent.body), { prompt: 'A diagram', external_id: 'owner:run' });
  }
});

test('unrecognized, missing or mismatched allow evidence never authorizes generation', async () => {
  for (const fields of [
    { decision: 'ALLOW' }, { decision: null }, { id: ' ' }, { id: 123 }, { id: undefined },
    { prompt: 'other' }, { external_id: 'another:run' }, { object: 'other' }, { usage: [] },
  ]) {
    const screen = createCreemModerator(enabled, async (_, init) => result(JSON.parse(init.body), fields));
    await assert.rejects(screen(user, 'run', 'A diagram'), { status: 503, code: 'PROMPT_MODERATION_UNAVAILABLE' });
  }
});

async function setup(t, respond, planId = 'plus') {
  const events = [];
  const db = memoryDb();
  const store = createPlusStore({ db, now, assertActive: async () => {} });
  const config = {
    enabled: true, newTasksEnabled: true, modelExecutionEnabled: true, executionMode: 'managed', pricing,
    providerApiKeys: { ark: 'fixture', bailian: 'fixture', zenmux: 'fixture', runware: 'fixture' },
    moderatePrompt: respond && createCreemModerator({ ...enabled, CREEM_MODERATION_TIMEOUT_MS: '100' }, async (_, init) => {
      const body = JSON.parse(init.body);
      events.push(body);
      return respond(body, init.signal);
    }),
  };
  const payment = { access: async () => ({ access: 'granted', startsAt: 1000, expiresAt: 2600000, planId }) };
  const executor = {
    async preflight() {},
    async submit({ operationKey }) {
      const record = await store.execution(user, operationKey);
      events.push({ dispatch: operationKey, moderationId: record.moderationId });
      return { id: 'test-job' };
    },
    async optimize() { events.push('patch'); throw Error('unexpected dispatch'); },
    async recover({ finalize }) { events.push(finalize ? 'finalize' : 'resume'); },
    async get() { return { status: 'completed', billing: 'confirmed_usage', actualCredits: 7 }; },
  };
  const service = createPlusService({ config, store, executor, payment, now, secret: 'test' });
  const app = express();
  app.use(createPlusRouter({ config, service, auth: { optionalSession: async () => ({ user: { id: user } }) } }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = async (path, body) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workspace-Account': user }, body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const prepare = async (kind = 'generate', path = 'png', fields = {}) => {
    const workspace = fixturePlusWorkspace(path, kind);
    Object.assign(workspace.request, fields);
    const quote = await service.quote(user, { path, kind, workspace });
    return { key: workspace.runId, quote: quote.token, spec: quote.spec, workspace };
  };
  return { config, db, events, post, prepare, service, store };
}

for (const [plan, kind, path] of [
  ['plus', 'generate', 'png'], ['pro', 'edit', 'png'], ['max', 'generate', 'svg'], ['ultra', 'generate', 'png'],
]) {
  test(plan + ' screens the bound prompt once, persists evidence before dispatch and binds the final debit', async t => {
    const { db, events, post, prepare, service, store } = await setup(t, body => result(body), plan);
    const request = await prepare(kind, path);
    assert.deepEqual(events, []);
    const { key, workspace } = request;
    const prompt = kind === 'edit' ? workspace.request.editInstruction : workspace.request.requirements;
    for (let i = 0; i < 2; i++) {
      const { status, data } = await post('/jobs', request);
      assert.equal(status, 200, JSON.stringify(data));
      assert.equal(data.status, 'running');
      assert.equal(data.moderationId, undefined);
    }
    assert.deepEqual(events, [{ prompt, external_id: user + ':' + key }, { dispatch: key, moderationId: 'mod-test' }]);
    await service.poll(user, key);
    const op = await store.execution(user, key);
    assert.equal(op.moderationId, 'mod-test');
    assert.equal(op.moderationDecision, 'allow');
    assert.equal(op.settlement.actualCredits, 7);
    assert.ok(!JSON.stringify(op).includes(prompt));
    assert.equal((await db.collection('plusLedger').findOne({ operationKey: key, kind: 'settle' })).moderationId, 'mod-test');
    assert.equal((await store.summary(user)).spent, 7);
  });
}

for (const [name, respond, status] of [
  ['flag', body => result(body, { decision: 'flag' }), 400],
  ['deny', body => result(body, { decision: 'deny' }), 400],
  ['timeout', (_, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))), 503],
  ['offline', () => { throw Error('private transport detail'); }, 503],
  ['HTTP 500', () => new Response('private response', { status: 500 }), 503],
  ['invalid JSON', () => new Response('{'), 503],
  ['missing id', body => result(body, { id: '' }), 503],
]) {
  test(name + ' returns a safe HTTP error with no dispatch, reservation or debit', async t => {
    const { events, post, prepare, store } = await setup(t, respond);
    const request = await prepare('edit');
    const initial = await store.summary(user);
    const response = await post('/jobs', request);
    assert.equal(response.status, status);
    assert.equal(response.data.code, status === 400 ? 'PROMPT_MODERATION_BLOCKED' : 'PROMPT_MODERATION_UNAVAILABLE');
    assert.match(response.data.error, /No credits were charged/);
    assert.doesNotMatch(JSON.stringify(response.data), /private|fixture|Move the first|\p{Script=Han}/u);
    assert.deepEqual(events, [{ prompt: request.workspace.request.editInstruction, external_id: user + ':' + request.key }]);
    assert.deepEqual(await store.summary(user), initial);
    assert.equal(await store.operation(user, request.key), null);
  });
}

test('hosted SVG patch screens its instruction without disclosing artwork', async t => {
  const { events, post, store } = await setup(t, body => result(body, { decision: 'deny' }));
  const response = await post('/patch', { key: 'patch', svg: '<svg/>', targetIds: ['box'], instruction: 'Rotate' });
  assert.equal(response.data.code, 'PROMPT_MODERATION_BLOCKED');
  assert.deepEqual(events, [{ prompt: 'Rotate', external_id: 'owner:patch' }]);
  assert.equal((await store.summary(user)).held, 0);
});

test('only the signed request can be screened, including caption and negative prompt', async t => {
  const { events, post, prepare } = await setup(t, body => result(body));
  const request = await prepare('generate', 'png', { caption: 'A process', negativePrompt: 'No arrows' });
  const changed = structuredClone(request);
  changed.workspace.request.caption = 'Different caption';
  assert.equal((await post('/jobs', changed)).data.code, 'PLUS_QUOTE_MISMATCH');
  assert.deepEqual(events, []);
  assert.equal((await post('/jobs', request)).status, 200);
  assert.equal(events[0].prompt, request.workspace.request.requirements + '\nA process\nNo arrows');
});

test('enabling moderation blocks unscreened legacy resumes while preserving finalization', async t => {
  const { config, events, post, prepare } = await setup(t);
  const request = await prepare();
  assert.equal((await post('/jobs', request)).status, 200);
  config.moderatePrompt = createCreemModerator(enabled, async () => { throw Error('no stored prompt'); });
  const path = '/jobs/' + request.key;
  assert.equal((await post(path + '/resume', {})).data.code, 'PROMPT_MODERATION_UNAVAILABLE');
  assert.equal((await post(path + '/finalize', {})).status, 200);
  assert.deepEqual(events, [{ dispatch: request.key, moderationId: undefined }, 'finalize']);
});

test('disabled domestic execution reaches dispatch directly without moderation metadata', async t => {
  const { events, post, prepare, store } = await setup(t);
  const request = await prepare();
  assert.equal((await post('/jobs', request)).status, 200);
  assert.deepEqual(events, [{ dispatch: request.key, moderationId: undefined }]);
  assert.equal(Object.hasOwn(await store.execution(user, request.key), 'moderationId'), false);
});
