import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import test from 'node:test'

import { createBenchmarkService } from '../src/benchmark-service.js'
import { createServer, type AppConfig } from '../src/server.js'

const config = {
  gatewayToken: 'configured-service-token',
  serviceName: 'paperbanana-api',
  version: '0.1.0',
}

test('review-only commands require the dedicated authenticated admin transport', async () => {
  let calls = 0
  const server = createServer({
    handler: async () => ({ code: 0 }), readinessProbe: async () => ({ ready: true }),
    healthSnapshot: () => ({ ready: true }), logger: { info() {}, warn() {}, error() {} },
    config: { ...config, adminToken: 'server-admin', adminTransportToken: 'private-transport' },
    benchmarkService: { async handle() { calls++; return { code: 0 } } },
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    for (const extra of [
      {},
      { 'x-paperbanana-scientific-v2-admin-operation': 'rereview' },
      { 'x-paperbanana-admin-transport-token': 'private-transport', 'x-paperbanana-admin-user-id': 'admin-identity' },
    ] as Record<string, string>[]) {
      const response = await fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-paperbanana-gateway-token': config.gatewayToken, ...extra },
        body: JSON.stringify({ action: 'adminBenchmarkControl', evaluationMode: 'codex_scientific_v2', command: 'reviewOnly', reviewCommand: 'publish', sessionId: 'session-id', payload: {} }),
      })
      assert.equal(response.status, 400)
    }
    assert.equal(calls, 0)
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
})

async function withServer(
  handler: (ctx: any) => unknown | Promise<unknown>,
  run: (baseUrl: string) => Promise<void>,
  readinessProbe: () => Promise<any> = async () => ({ ready: true, dependencies: { mongodb: 'ready', oss: 'ready' } }),
  serverConfig: AppConfig = config,
  healthSnapshot: () => any = () => ({ ready: true, dependencies: { mongodb: 'ready', oss: 'ready' } }),
) {
  const server = createServer({ handler, readinessProbe, healthSnapshot, config: serverConfig, logger: { info() {}, warn() {}, error() {} } })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    await run(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
}

test('protected API calls require the internal transport header', async () => {
  await withServer(async () => ({ code: 0 }), async (baseUrl) => {
    for (const token of [undefined, 'wrong']) {
      const headers = new Headers({ 'content-type': 'application/json' })
      if (token) headers.set('x-paperbanana-gateway-token', token)
      const response = await fetch(`${baseUrl}/paperbanana-api`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'health' }),
      })
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { code: 401, error: 'Unauthorized internal transport' })
    }
  })
})

test('POST strips caller tokens, injects the service token, and preserves HTTP-200 business envelopes', async () => {
  let receivedBody: unknown
  await withServer(async (ctx) => {
    receivedBody = ctx.body
    return { code: 422, error: 'business validation failed' }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
      },
      body: JSON.stringify({ action: 'createJob', gatewayToken: 'caller-value', adminToken: 'caller-admin' }),
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { code: 422, error: 'business validation failed' })
    assert.deepEqual(receivedBody, { action: 'createJob', gatewayToken: config.gatewayToken })
  })
})

test('POST exposes only the gateway-authenticated client IP and safe user agent to the legacy handler', async () => {
  let receivedHeaders: Record<string, unknown> = {}
  await withServer(async (ctx) => {
    receivedHeaders = ctx.headers
    return { code: 0 }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-client-ip': '203.0.113.17',
        'x-forwarded-for': '198.51.100.66',
        'x-real-ip': '198.51.100.77',
        'forwarded': 'for=198.51.100.88',
        'user-agent': 'safe-client',
      },
      body: JSON.stringify({ action: 'createJob' }),
    })

    assert.equal(response.status, 200)
    assert.equal(receivedHeaders['x-paperbanana-client-ip'], '203.0.113.17')
    assert.equal(receivedHeaders['user-agent'], 'safe-client')
    assert.equal(receivedHeaders['x-forwarded-for'], undefined)
    assert.equal(receivedHeaders['x-real-ip'], undefined)
    assert.equal(receivedHeaders.forwarded, undefined)
    assert.equal(receivedHeaders['x-paperbanana-gateway-token'], undefined)
  })
})

test('activity identity comes only from the authenticated gateway assertion', async () => {
  let calls = 0
  await withServer(async (ctx) => {
    calls++
    const userId = ctx.headers['x-paperbanana-auth-user-id']
    return userId ? { code: 0, userId } : { code: 401, error: 'SIGN_IN_REQUIRED' }
  }, async (baseUrl) => {
    const request = (token: string, identity?: string) => fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-paperbanana-gateway-token': token,
        ...(identity ? { 'x-paperbanana-auth-user-id': identity } : {}) },
      body: JSON.stringify({ action: 'userDrawingActivity', userId: 'body-spoof' }),
    })
    assert.deepEqual(await (await request(config.gatewayToken, 'verified-account')).json(), { code: 0, userId: 'verified-account' })
    assert.deepEqual(await (await request(config.gatewayToken)).json(), { code: 401, error: 'SIGN_IN_REQUIRED' })
    assert.equal((await request('wrong', 'forged-account')).status, 401)
    assert.equal(calls, 2)
  })
})

test('POST accepts a JSON string request body before token sanitization', async () => {
  let receivedBody: unknown
  await withServer(async (ctx) => {
    receivedBody = ctx.body
    return { code: 0, ok: true }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
      },
      body: JSON.stringify(JSON.stringify({ action: 'modelCapability', adminToken: 'remove-me' })),
    })

    assert.equal(response.status, 200)
    assert.deepEqual(receivedBody, { action: 'modelCapability', gatewayToken: config.gatewayToken })
  })
})

test('POST rejects JSON bodies larger than 1 MiB', async () => {
  await withServer(async () => assert.fail('handler must not run for oversized JSON'), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
      },
      body: JSON.stringify({ action: 'createJob', padding: 'x'.repeat(1024 * 1024) }),
    })

    assert.equal(response.status, 413)
    assert.deepEqual(await response.json(), { code: 413, error: 'Request body too large' })
  })
})

test('protected scientific v2 freeze transport accepts its bounded production-sized JSON body', async () => {
  let receivedBody: Record<string, unknown> | undefined
  const server = createServer({
    handler: async () => ({ code: 0 }),
    readinessProbe: async () => ({ ready: true }),
    healthSnapshot: () => ({ ready: true }),
    config: {
      ...config,
      adminToken: 'configured-server-admin-token',
      adminTransportToken: 'configured-admin-transport-token',
    },
    logger: { info() {}, warn() {}, error() {} },
    benchmarkService: {
      async handle(body, isAdmin) {
        assert.equal(isAdmin, true)
        receivedBody = body
        return { code: 0, run: { batchId: 'scientific-v2-production-test' } }
      },
    },
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    const padding = 'x'.repeat(1_700_000)
    for (const [operation, command] of [['freeze', 'freezeBatch'], ['remediate-freeze', 'freezeRemediationBatch'], ['expansion-freeze', 'freezeExpansionBatch'], ['rereview', 'reviewOnly']]) {
    const response = await fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
        'x-paperbanana-scientific-v2-admin-operation': operation,
      },
      body: JSON.stringify({
        action: 'adminBenchmarkControl',
        evaluationMode: 'codex_scientific_v2',
        command,
        padding,
      }),
    })

    assert.equal(response.status, 200)
    assert.equal((await response.json()).code, 0)
    assert.equal(receivedBody?.action, 'adminBenchmarkControl')
    assert.equal(receivedBody?.command, command)
    assert.equal(receivedBody?.padding, padding)
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('scientific v2 freeze body allowance cannot be reused by a different admin command', async () => {
  let called = false
  const server = createServer({
    handler: async () => ({ code: 0 }),
    readinessProbe: async () => ({ ready: true }),
    healthSnapshot: () => ({ ready: true }),
    config: {
      ...config,
      adminToken: 'configured-server-admin-token',
      adminTransportToken: 'configured-admin-transport-token',
    },
    logger: { info() {}, warn() {}, error() {} },
    benchmarkService: { async handle() { called = true; return { code: 0 } } },
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    for (const [operation, command] of [['freeze', 'operatorAttestation'], ['freeze', 'freezeExpansionBatch'], ['expansion-freeze', 'freezeBatch'], ['rereview', 'freezeBatch'], ['freeze', 'reviewOnly']]) {
    const response = await fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
        'x-paperbanana-scientific-v2-admin-operation': operation,
      },
      body: JSON.stringify({
        action: 'adminBenchmarkControl',
        evaluationMode: 'codex_scientific_v2',
        command,
        padding: 'x'.repeat(1_700_000),
      }),
    })

    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { code: 400, error: 'Scientific V2 admin transport rejected' })
    assert.equal(called, false)
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('scientific v2 operator diagnostic reaches control with only trusted transport fields', async () => {
  let received: Record<string, unknown> | undefined
  const allowedKeys = new Set(['action', 'evaluationMode', 'command', 'batchId', 'manifestHash', 'gatewayToken', 'adminToken', 'adminUserId'])
  const benchmarkService = createBenchmarkService({
    repository: {
      async control(input: Record<string, unknown>) {
        if (Reflect.ownKeys(input).some((key) => typeof key !== 'string' || !allowedKeys.has(key))) {
          throw new Error('SCIENTIFIC_V2_OPERATOR_DIAGNOSTIC_SCHEMA_INVALID')
        }
        received = input
        return { diagnosticHash: 'a'.repeat(64) }
      },
    } as any,
    signEvidence: async () => 'https://signed.example/evidence.webp',
  })
  const server = createServer({
    handler: async () => ({ code: 0 }), readinessProbe: async () => ({ ready: true }), healthSnapshot: () => ({ ready: true }),
    config: { ...config, adminToken: 'configured-server-admin-token', adminTransportToken: 'configured-admin-transport-token' },
    logger: { info() {}, warn() {}, error() {} }, benchmarkService,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const request = (extra: Record<string, unknown> = {}) => fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-paperbanana-gateway-token': config.gatewayToken,
      'x-paperbanana-admin-transport-token': 'configured-admin-transport-token', 'x-paperbanana-admin-user-id': 'immutable-admin-id',
    },
    body: JSON.stringify({
      action: 'adminBenchmarkControl', evaluationMode: 'codex_scientific_v2', command: 'operatorDiagnostic',
      batchId: 'scientific-v2-server-control', manifestHash: 'a'.repeat(64), ...extra,
    }),
  })
  try {
    const success = await request()
    assert.equal(success.status, 200)
    assert.deepEqual(await success.json(), { code: 0, run: { diagnosticHash: 'a'.repeat(64) } })
    assert.deepEqual(received, {
      action: 'adminBenchmarkControl', evaluationMode: 'codex_scientific_v2', command: 'operatorDiagnostic',
      batchId: 'scientific-v2-server-control', manifestHash: 'a'.repeat(64), gatewayToken: config.gatewayToken,
      adminToken: 'configured-server-admin-token', adminUserId: 'immutable-admin-id',
    })
    const rejected = await request({ arbitraryUserField: true })
    assert.equal(rejected.status, 200)
    assert.deepEqual(await rejected.json(), {
      code: 400, error: 'Benchmark request rejected',
      diagnosticCode: 'SCIENTIFIC_V2_OPERATOR_DIAGNOSTIC_SCHEMA_INVALID',
    })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('scientific v2 admin transport exposes only a bounded diagnostic code on rejected operations', async () => {
  const mongoFailure = Object.assign(new Error('private duplicate key detail must stay hidden'), {
    code: 11000,
    codeName: 'DuplicateKey',
    keyValue: { privateObjectKey: 'must-not-leak' },
  })
  const benchmarkService = { async handle() { throw mongoFailure } }
  const server = createServer({
    handler: async () => ({ code: 0 }), readinessProbe: async () => ({ ready: true }), healthSnapshot: () => ({ ready: true }),
    config: { ...config, adminToken: 'configured-server-admin-token', adminTransportToken: 'configured-admin-transport-token' },
    logger: { info() {}, warn() {}, error() {} }, benchmarkService,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const request = (trusted: boolean) => fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-paperbanana-gateway-token': config.gatewayToken,
      ...(trusted ? {
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
      } : {}),
    },
    body: JSON.stringify({ action: 'adminBenchmarkPublish', evaluationMode: 'codex_scientific_v2' }),
  })
  try {
    const trusted = await request(true)
    assert.deepEqual(await trusted.json(), {
      code: 400, error: 'Benchmark request rejected', diagnosticCode: 'MONGO_11000_DUPLICATE_KEY',
    })
    const untrusted = await request(false)
    assert.deepEqual(await untrusted.json(), { code: 400, error: 'Benchmark request rejected' })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('admin actions replace caller adminToken with the server-side admin token', async () => {
  let receivedBody: unknown
  await withServer(async (ctx) => {
    receivedBody = ctx.body
    return { code: 0, jobs: [] }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-paperbanana-gateway-token': config.gatewayToken,
        'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
        'x-paperbanana-admin-user-id': 'immutable-admin-id',
      },
      body: JSON.stringify({ action: 'adminJobs', adminToken: 'caller-admin-token' }),
    })

    assert.equal(response.status, 200)
    assert.deepEqual(receivedBody, {
      action: 'adminJobs',
      gatewayToken: config.gatewayToken,
      adminToken: 'configured-server-admin-token',
      adminUserId: 'immutable-admin-id',
    })
  }, async () => ({ ready: true }), {
    ...config,
    adminToken: 'configured-server-admin-token',
    adminTransportToken: 'configured-admin-transport-token',
  })
})

test('every benchmark admin action receives only the server-side admin token', async () => {
  const received: any[] = []
  await withServer(async (ctx) => {
    received.push(ctx.body)
    return { code: 0 }
  }, async (baseUrl) => {
    for (const action of [
      'adminBenchmarkCandidates',
      'adminBenchmarkApprove',
      'adminBenchmarkControl',
      'adminBenchmarkReviewExport',
      'adminBenchmarkReviewImport',
      'adminBenchmarkPublish',
    ]) {
      const response = await fetch(`${baseUrl}/paperbanana-api`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-paperbanana-gateway-token': config.gatewayToken,
          'x-paperbanana-admin-transport-token': 'configured-admin-transport-token',
          'x-paperbanana-admin-user-id': 'immutable-admin-id',
        },
        body: JSON.stringify({ action, adminToken: 'caller-token' }),
      })
      assert.equal(response.status, 200)
    }
    assert.equal(received.length, 6)
    assert.ok(received.every((body) => body.adminToken === 'configured-server-admin-token'))
  }, async () => ({ ready: true }), { ...config, adminToken: 'configured-server-admin-token', adminTransportToken: 'configured-admin-transport-token' })
})

test('shared gateway token alone cannot authorize benchmark admin actions', async () => {
  let called = false
  const benchmarkService = { async handle(_body: any, isAdmin: boolean) { called = isAdmin; if (!isAdmin) throw new Error('BENCHMARK_ADMIN_REQUIRED'); return { code: 0 } } }
  const server = createServer({
    handler: async () => ({ code: 0 }), readinessProbe: async () => ({ ready: true }), healthSnapshot: () => ({ ready: true }),
    config: { ...config, adminToken: 'admin', adminTransportToken: 'transport' }, logger: { info() {}, warn() {}, error() {} }, benchmarkService,
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    const response = await fetch(`http://127.0.0.1:${port}/paperbanana-api`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-paperbanana-gateway-token': config.gatewayToken }, body: JSON.stringify({ action: 'adminBenchmarkPublish' }) })
    assert.equal((await response.json()).code, 401)
    assert.equal(called, false)
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
})

test('benchmark prompt submission errors preserve login, rate-limit, and validation response codes', async () => {
  const messages = [
    ['BENCHMARK_PROMPT_LOGIN_REQUIRED', 401],
    ['BENCHMARK_PROMPT_RATE_LIMIT_ACCOUNT', 429],
    ['BENCHMARK_PROMPT_INVALID', 400],
  ] as const
  for (const [message, expectedCode] of messages) {
    const benchmarkService = { async handle() { throw new Error(message) } }
    const server = createServer({
      handler: async () => ({ code: 0 }), readinessProbe: async () => ({ ready: true }), healthSnapshot: () => ({ ready: true }),
      config, logger: { info() {}, warn() {}, error() {} }, benchmarkService,
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    try {
      const response = await fetch(`http://127.0.0.1:${port}/paperbanana-api`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-paperbanana-gateway-token': config.gatewayToken },
        body: JSON.stringify({ action: 'benchmarkPromptSubmission' }),
      })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).code, expectedCode)
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())) }
  }
})

test('benchmark discovery token can read only modelRegistry', async () => {
  const received: string[] = []
  await withServer(async (ctx) => { received.push(ctx.body.action); return { code: 0 } }, async (baseUrl) => {
    const headers = { 'content-type': 'application/json', 'x-paperbanana-gateway-token': 'discovery-only' }
    const allowed = await fetch(`${baseUrl}/paperbanana-api`, { method: 'POST', headers, body: JSON.stringify({ action: 'modelRegistry' }) })
    assert.equal(allowed.status, 200)
    const denied = await fetch(`${baseUrl}/paperbanana-api`, { method: 'POST', headers, body: JSON.stringify({ action: 'adminBenchmarkPublish' }) })
    assert.equal(denied.status, 403)
    assert.deepEqual(received, ['modelRegistry'])
  }, async () => ({ ready: true }), { ...config, benchmarkDiscoveryToken: 'discovery-only' })
})

test('GET forwards query fields through the protected legacy envelope', async () => {
  let receivedBody: unknown
  await withServer(async (ctx) => {
    receivedBody = ctx.body
    return { code: 0, status: 'supported' }
  }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api?action=modelCapability&provider=gemini`, {
      headers: { 'x-paperbanana-gateway-token': config.gatewayToken },
    })

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { code: 0, status: 'supported' })
    assert.deepEqual(receivedBody, {
      action: 'modelCapability',
      provider: 'gemini',
      gatewayToken: config.gatewayToken,
    })
  })
})

test('OPTIONS disallows cross-origin access and returns 204 without transport authentication', async () => {
  await withServer(async () => assert.fail('handler must not run for OPTIONS'), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/paperbanana-api`, { method: 'OPTIONS' })

    assert.equal(response.status, 204)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.equal(response.headers.get('access-control-allow-methods'), 'GET,POST,OPTIONS')
    assert.match(response.headers.get('access-control-allow-headers') || '', /X-Paperbanana-Gateway-Token/i)
    assert.doesNotMatch(response.headers.get('access-control-allow-headers') || '', /X-Admin-Token/i)
  })
})

test('health identifies the Node service and reports dependency readiness', async () => {
  await withServer(async () => assert.fail('handler must not run for health'), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`)

    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      ok: true,
      service: 'paperbanana-api',
      runtime: 'node',
      version: '0.1.0',
      ready: true,
      dependencies: { mongodb: 'ready', oss: 'ready' },
    })
  })
})

test('ready returns 503 until every startup dependency is ready', async () => {
  await withServer(
    async () => assert.fail('handler must not run for ready'),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/ready`)
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), {
        ok: false,
        service: 'paperbanana-api',
        runtime: 'node',
        version: '0.1.0',
        ready: false,
        dependencies: { mongodb: 'ready', oss: 'unavailable' },
      })
    },
    async () => ({ ready: false, dependencies: { mongodb: 'ready', oss: 'unavailable' } }),
  )
})

test('provider egress degradation is visible while ready remains authoritative for Mongo and OSS', async () => {
  const snapshot = {
    ready: true,
    dependencies: { mongodb: 'ready', oss: 'ready', providerEgress: 'degraded' },
  }
  await withServer(
    async () => assert.fail('handler must not run for health endpoints'),
    async (baseUrl) => {
      const ready = await fetch(`${baseUrl}/ready`)
      assert.equal(ready.status, 200)
      assert.deepEqual(await ready.json(), {
        ok: true,
        service: 'paperbanana-api',
        runtime: 'node',
        version: '0.1.0',
        ...snapshot,
      })

      const health = await fetch(`${baseUrl}/health`)
      assert.equal(health.status, 200)
      assert.deepEqual((await health.json()).dependencies, snapshot.dependencies)
    },
    async () => snapshot,
    config,
    () => snapshot,
  )
})

test('health remains a liveness success while reporting dependencies as not ready', async () => {
  await withServer(
    async () => assert.fail('handler must not run for health'),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/health`)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), {
        ok: true,
        service: 'paperbanana-api',
        runtime: 'node',
        version: '0.1.0',
        ready: false,
        dependencies: { mongodb: 'unavailable', oss: 'ready' },
      })
    },
    async () => ({ ready: false, dependencies: { mongodb: 'unavailable', oss: 'ready' } }),
    config,
    () => ({ ready: false, dependencies: { mongodb: 'unavailable', oss: 'ready' } }),
  )
})

test('health is process-local and does not invoke a stalled readiness probe', async () => {
  let probeCalls = 0
  await withServer(
    async () => assert.fail('handler must not run for health'),
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/health`)
      assert.equal(response.status, 200)
      assert.equal(probeCalls, 0)
      assert.deepEqual(await response.json(), {
        ok: true,
        service: 'paperbanana-api',
        runtime: 'node',
        version: '0.1.0',
        ready: false,
        dependencies: { mongodb: 'unavailable', oss: 'unavailable' },
      })
    },
    async () => {
      probeCalls += 1
      return await new Promise(() => {})
    },
    config,
    () => ({ ready: false, dependencies: { mongodb: 'unavailable', oss: 'unavailable' } }),
  )
})

test('health remains responsive while a readiness request is actively stalled', async () => {
  let probeCalls = 0
  let releaseProbe!: () => void
  await withServer(
    async () => assert.fail('handler must not run for health'),
    async (baseUrl) => {
      const readyRequest = fetch(`${baseUrl}/ready`)
      while (!probeCalls) await new Promise((resolve) => setImmediate(resolve))

      const health = await fetch(`${baseUrl}/health`)
      assert.equal(health.status, 200)
      assert.equal((await health.json()).ready, false)
      assert.equal(probeCalls, 1)

      releaseProbe()
      assert.equal((await readyRequest).status, 503)
    },
    async () => {
      probeCalls += 1
      await new Promise<void>((resolve) => { releaseProbe = resolve })
      return { ready: false, dependencies: { mongodb: 'unavailable', oss: 'unavailable' } }
    },
    config,
    () => ({ ready: false, dependencies: { mongodb: 'unavailable', oss: 'unavailable' } }),
  )
})


test('large image bodies require the authenticated internal image transport',async()=>{
  let calls=0
  await withServer(async()=>{calls++;return {code:0}},async base=>{
    const body=JSON.stringify({action:'imageLibrarySave',format:'svg',base64:'A'.repeat(1_200_000)})
    const send=(headers:any)=>fetch(base+'/paperbanana-api',{method:'POST',headers:{'content-type':'application/json',...headers},body})
    assert.equal((await send({'x-paperbanana-image-storage':'1'})).status,413)
    assert.equal((await send({'x-paperbanana-gateway-token':config.gatewayToken})).status,413)
    assert.equal((await send({'x-paperbanana-gateway-token':config.gatewayToken,'x-paperbanana-image-storage':'1'})).status,200)
    assert.equal(calls,1)
  })
})

test('invalid history cursors return HTTP 400 before the business handler', async () => {
  let calls = 0
  await withServer(async () => { calls++; return {code:0} }, async base => {
    const response = await fetch(base + '/paperbanana-api', {
      method: 'POST', headers: {'content-type':'application/json','x-paperbanana-gateway-token':config.gatewayToken},
      body: JSON.stringify({action:'userJobs',userId:'fixture',cursor:{unexpected:true}}),
    })
    assert.equal(response.status,400)
    assert.deepEqual(await response.json(),{code:400,error:'Invalid history cursor'})
    assert.equal(calls,0)
  })
})
