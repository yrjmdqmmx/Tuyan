import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { memoryDb } from '../../../test-support/memory-db.mjs'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { assertRemoved } from './helpers/catalog-retirements.js'
import { createTokenDanceService, tokenDanceCipher } from '../src/tokendance-service.js'
import { createProviderWorkflow } from '../src/provider-workflow.js'
import { TOKENDANCE_APP_URL, TokenDanceError, tokenDanceAmount, tokenDanceBalance, tokenDanceChat, tokenDanceChatBody, tokenDanceImageBody, tokenDanceResponse, tokenDanceFailure } from '../../../packages/api/src/tokendance.js'
import { resolveImageSize } from '../../../packages/types/src/image-size-contract.js'
import { TOKENDANCE_MODELS } from '../../../packages/api/src/tokendance-models.js'
import { compareTokenDanceCatalog } from '../../../scripts/check-tokendance-catalog.mjs'
const catalog = JSON.parse(readFileSync(new URL('../../../config/tokendance/catalog.json', import.meta.url), 'utf8'))
const { STATIC_MODEL_REGISTRY: web } = createRequire(import.meta.url)('../../web/src/lib/staticModelCatalog.js')
const sizes = JSON.parse(readFileSync(new URL('../../../config/image-size-contracts.json', import.meta.url), 'utf8'))
const secret = Buffer.alloc(32, 37).toString('base64')

test('all 115 retained reviewed IDs are accounted for, all eligible roles agree across Web and Core, and discovery reports changes', () => {
  assert.equal(catalog.models.length, 115)
  assert.equal(new Set(catalog.models.map((m: any) => m.id)).size, 115)
  const included = catalog.models.filter((m: any) => m.roles.length)
  assert.equal(included.length, 84)
  for (const [role, count] of Object.entries({ main: 80, vision: 36, image: 4, optimize: 80, refine: 2 })) assert.equal(included.filter((m: any) => m.roles.includes(role)).length, count)
  // Mini Program synchronization and verification are explicitly deferred this round.
  assert.deepEqual(TOKENDANCE_MODELS.filter(m => m.roles.length).map(m => m.id).sort(), included.map((m: any) => m.id).sort())
  for (const model of catalog.models) {
    const entry = web.tokendance.models.find((m: any) => m.id === model.id)
    if (!model.roles.length) { assert.ok(model.excludedReason); assert.equal(entry, undefined); continue }
    assert.deepEqual(entry.roles, model.roles.filter((role: string) => ['main', 'vision', 'image'].includes(role)))
    assert.equal(entry.verified, false)
    assert.notEqual(entry.vendorId, 'unconfirmed')
    if (model.roles.includes('main')) assert.deepEqual(Object.keys(tokenDanceChatBody(model.id, 'system', 'user')).sort(), ['messages', 'model', 'stream'])
    if (model.roles.includes('vision')) assert.ok(tokenDanceChatBody(model.id, 'system', 'user', [{ url: 'https://example.org/image.png' }]).messages[1].content)
    else if (model.roles.includes('main')) assert.throws(() => tokenDanceChatBody(model.id, 's', 'u', [{ url: 'https://example.org/image.png' }]))
  }
  for (const id of ['spark-x2.5-4b', 'dots-3-note-preview', 'qwen3.8-max-0902', 'glm-5.4', 'minimax-m4', 'kimi-k3.1-pro-highspeed']) assert.ok(web.tokendance.models.some((m: any) => m.id === id))
  const live = { data: catalog.models.map((m: any) => ({ ...m })) }
  assert.deepEqual(compareTokenDanceCatalog(catalog, live).newModels, [])
  live.data[0].supported_protocols = ['fixture:changed-protocol']
  live.data.push({ id: 'new-unreviewed', supported_protocols: ['openai:chat-completions'] })
  const drift = compareTokenDanceCatalog(catalog, live)
  assert.deepEqual(drift.newModels, ['new-unreviewed']); assert.equal(drift.protocolChanges.length, 1)
  assert.throws(() => compareTokenDanceCatalog(catalog, { data: [...live.data, live.data[0]] }), /Duplicate/)
})

test('every displayed Seedream generation/edit ratio and resolution forms a legal isolated request', () => {
  for (const model of web.tokendance.models.filter((m: any) => m.protocol === 'ark-images')) {
    for (const operation of ['generation', 'editing']) {
      const profile = sizes.profiles[sizes.routes['tokendance/' + model.id][operation]]
      const map = model.capabilities[operation === 'generation' ? 'aspectRatiosByResolution' : 'refineAspectRatiosByResolution']
      for (const [tier, ratios] of Object.entries(map)) for (const ratio of ['auto', ...(ratios as string[])]) {
        const value = resolveImageSize(profile, ratio, tier)
        const body = tokenDanceImageBody(model.id, 'research figure', value.size!, operation === 'editing' ? ['data:image/png;base64,fixture'] : [])
        assert.equal(body.output_format, 'png'); assert.equal(body.response_format, 'b64_json')
        assert.equal('n' in body, false); assert.equal('quality' in body, false)
        assert.equal('stream' in body, model.id.endsWith('lite'))
      }
    }
  }
  assert.throws(() => tokenDanceImageBody('seedream-5.0-lite', 'x', '1024x1024'))
  assert.throws(() => tokenDanceImageBody('seedream-5.0-pro', 'x', '4K'))
  assert.throws(() => tokenDanceImageBody('seedream-5.0-pro', 'x', '2K', Array(11).fill('image')))
})

test('streaming decodes split Chinese text, records actual model, never retries partial output or exposes upstream secrets', async () => {
  const body = 'data: {"model":"qwen3.8-flash","id":"req-123","choices":[{"delta":{"reasoning_content":"not user output","content":"科研"}}]}\n\ndata: [DONE]\n\n'
  const bytes = new TextEncoder().encode(body)
  const fetcher = async (_url: any, init: any) => {
    assert.equal(init.headers['X-App-URL'], TOKENDANCE_APP_URL)
    assert.equal(JSON.parse(init.body).model, 'qwen3.8-flash')
    return new Response(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close() } }), { headers: { 'content-type': 'text/event-stream' } })
  }
  const result = await tokenDanceChat(fetcher as any, 'qwen3.8-flash', 'fixture-key', 's', 'u', [])
  assert.equal(result.text, '科研'); assert.equal(result.call.actualModel, 'qwen3.8-flash')
  let calls = 0
  await assert.rejects(tokenDanceChat((async () => { calls++; return new Response(body.replace('data: [DONE]\n\n', ''), { headers: { 'content-type': 'text/event-stream' } }) }) as any, 'qwen3.8-flash', 'fixture-key', 's', 'u', []), (error: any) => error.uncertain)
  assert.equal(calls, 1)
})

function fixture(statusResponse?: (authorization: string) => Response | Promise<Response> | undefined) {
  const db = memoryDb(), calls: any[] = []
  // The in-memory collection has no Mongo TTL monitor.
  Object.assign(db.collection('paperbanana_tokendance_payments'), { async dropIndex() {} })
  let time = Date.now(), paid = false, lostPayment = false, nextKey = 'fixture-user-key'
  const service = createTokenDanceService({ db: db as any, secret, now: () => time, fetcher: (async (url: any, init: any) => {
    calls.push({ url: String(url), init })
    assert.equal(init.headers['X-App-URL'], TOKENDANCE_APP_URL)
    if (String(url).endsWith('/auth/keys')) return Response.json({ key: nextKey })
    if (String(url).endsWith('/user/balance')) return Response.json({ balance: { credits: 12_000_000, credits_used: 500_001, balance: 11_499_999 } })
    if (String(url).includes('/payment/sessions')) {
      if (init.method === 'GET') { const response = statusResponse?.(init.headers.Authorization); if (response) return response }
      if (lostPayment && init.method === 'POST') throw new Error('fixture dropped reply')
      return Response.json({ session: { id: 'order-fixture', amount: 10, status: paid ? 'paid' : 'pending', payment_url: 'https://pay.example.com/fixture', alipay_url: 'alipays://platformapi/startapp?appId=fixture', status_url: 'https://tokendance.space/portal/api/v1/payment/sessions/order-fixture', created_at: Math.floor(time / 1000), expired_at: Math.floor(time / 1000) + 600, ...(paid ? { paid_at: Math.floor(time / 1000) } : {}) } }, { status: init.method === 'POST' ? 201 : 200 })
    }
    throw new Error('unexpected fixture endpoint')
  }) as any })
  const request = (action: string, body = {}, user = 'user-one') => service.handle({ action, ...body }, user)
  return { db, calls, service, request, now: () => time, advance(ms: number) { time += ms }, pay() { paid = true }, losePayment() { lostPayment = true }, rotateKey() { nextKey = 'fixture-rotated-key' } }
}

test('S256 binds callback to immutable user, consumes once, encrypts at rest, supports cancellation and rejects expiration', async () => {
  const f = fixture()
  const start = await f.request('tokenDanceAuthorize')
  const auth = new URL(start.authorizationUrl)
  assert.equal(auth.searchParams.get('app_url'), TOKENDANCE_APP_URL)
  assert.equal(new URL(auth.searchParams.get('callback_url')!).searchParams.get('state'), start.state)
  await assert.rejects(f.request('tokenDanceExchange', { state: start.state, code: 'fixture-code' }, 'user-other'))
  await f.request('tokenDanceExchange', { state: start.state, code: 'fixture-code' })
  const exchange = JSON.parse(f.calls[0].init.body)
  assert.equal(createHash('sha256').update(exchange.code_verifier).digest('base64url'), auth.searchParams.get('code_challenge'))
  await assert.rejects(f.request('tokenDanceExchange', { state: start.state, code: 'fixture-code' }))
  assert.equal(f.calls.length, 1)
  const row = await f.db.collection('paperbanana_tokendance_connections').findOne({ _id: 'user-one' })
  assert.ok(!JSON.stringify(row).includes('fixture-user-key'))
  assert.throws(() => tokenDanceCipher(secret).open(row.secret, 'user-other'))
  const wallet = await f.request('tokenDanceBalance'); assert.equal(wallet.wallet.balance, 11_499_999); assert.equal(wallet.wallet.keyLimit, null)
  const cancel = await f.request('tokenDanceAuthorize'); await f.request('tokenDanceCancel', { state: cancel.state })
  await assert.rejects(f.request('tokenDanceExchange', { state: cancel.state, code: 'fixture-code' }))
  const expired = await f.request('tokenDanceAuthorize'); f.advance(601000)
  await assert.rejects(f.request('tokenDanceExchange', { state: expired.state, code: 'fixture-code' }))
  await f.request('tokenDanceDisconnect'); assert.equal((await f.request('tokenDanceStatus')).connected, false)
})

test('payment units, local idempotency, owner isolation, authoritative paid status and unknown creation are independent', async () => {
  for (const value of [0, -1, 1.5, '10', 100001, Infinity]) assert.throws(() => tokenDanceAmount(value))
  assert.equal(tokenDanceAmount(100000), 100000)
  assert.throws(() => tokenDanceBalance({ balance: { credits: '10', credits_used: 0, balance: 10 } }))
  const f = fixture(), flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  const body = { amount: 10, attemptId: 'attempt-fixture-0001' }
  assert.equal((await f.request('tokenDancePaymentCreate', body)).session.status, 'pending')
  await f.request('tokenDancePaymentCreate', body)
  assert.equal(f.calls.filter(call => call.url.endsWith('/payment/sessions')).length, 1)
  await assert.rejects(f.request('tokenDancePaymentStatus', body, 'other-user'))
  assert.equal((await f.request('tokenDancePaymentStatus', body)).session.status, 'pending')
  f.pay(); f.advance(3001)
  assert.equal((await f.request('tokenDancePaymentStatus', body)).session.status, 'paid')
  const history = (await f.request('tokenDancePayments')).payments
  assert.equal(history.length, 1)
  assert.equal(history[0].session.status, 'paid')
  assert.equal(new Date(history[0].createdAt).toISOString(), history[0].createdAt)
  assert.ok(Date.parse(history[0].checkedAt) > Date.parse(history[0].createdAt))
  assert.deepEqual((await f.request('tokenDancePayments', {}, 'other-user')).payments, [])
  f.losePayment()
  await assert.rejects(f.request('tokenDancePaymentCreate', { ...body, attemptId: 'attempt-fixture-0002' }), (e: any) => e.uncertain)
  const count = f.calls.length
  await assert.rejects(f.request('tokenDancePaymentCreate', { ...body, attemptId: 'attempt-fixture-0002' }))
  assert.equal(f.calls.length, count)
})

test('late polls and later stale upstream observations cannot roll back a settled order', async () => {
  const started = Promise.withResolvers<void>(), delayed = Promise.withResolvers<Response>()
  let polls = 0
  const f = fixture(() => {
    if (++polls === 1) { started.resolve(); return delayed.promise }
    return Response.json({session: {id:'order-fixture',status:polls === 2 ? 'paid' : polls === 3 ? 'refunded' : 'pending',paid_at:100}})
  })
  const flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', {state:flow.state, code:'fixture'})
  const body = {amount:10, attemptId:'delayed-order-0001'}
  await f.request('tokenDancePaymentCreate', body)
  const slow = f.request('tokenDancePaymentStatus', body)
  await started.promise
  f.advance(3001)
  assert.equal((await f.request('tokenDancePaymentStatus', body)).session.status, 'paid')
  delayed.resolve(Response.json({session:{id:'order-fixture',status:'pending'}}))
  assert.equal((await slow).session.status, 'paid')
  f.advance(3001)
  assert.equal((await f.request('tokenDancePaymentStatus', body)).session.status, 'refunded')
  f.advance(3001)
  assert.equal((await f.request('tokenDancePaymentStatus', body)).session.status, 'refunded')
})

test('confirmed settlement from an earlier poll is preserved even when a newer overlapping poll fails', async () => {
  let releaseFirst!: () => void
  let polls = 0
  const f = fixture(async () => {
    polls++
    if (polls === 1) {
      await new Promise<void>(resolve => { releaseFirst = resolve })
      return Response.json({session:{id:'order-fixture', status:'paid', paid_at:1770000100}})
    }
    return new Response('upstream unavailable', {status:503})
  })
  const flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', {state:flow.state, code:'fixture'})
  const body = {amount:10, attemptId:'overlap-fail-0001'}
  await f.request('tokenDancePaymentCreate', body)
  const first = f.request('tokenDancePaymentStatus', body)
  await new Promise(resolve => setTimeout(resolve, 10))
  f.advance(3001)
  await assert.rejects(f.request('tokenDancePaymentStatus', body))
  releaseFirst()
  const settled = await first
  assert.equal(settled.session.status, 'paid')
  const stored = await f.db.collection('paperbanana_tokendance_payments').findOne({userId:'user-one'})
  assert.equal(stored.state, 'paid')
  assert.equal(stored.active, false)
})

test('refreshed checkout links remain available only through the short-lived snapshot', async () => {
  const paymentUrl = 'https://pay.example.com/refreshed'
  const f = fixture(() => Response.json({session:{id:'order-fixture', status:'pending', payment_url:paymentUrl}}))
  const flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', {state:flow.state, code:'fixture'})
  const body = {amount:10, attemptId:'refresh-links-0001'}
  await f.request('tokenDancePaymentCreate', body)
  await f.request('tokenDancePaymentStatus', body)
  assert.equal((await f.request('tokenDancePayments')).payments[0].session.payment_url, paymentUrl)
  const order = await f.db.collection('paperbanana_tokendance_payments').findOne({userId:'user-one'})
  assert.equal(order.session.payment_url, undefined)
  await f.service.remove('user-one')
  assert.equal((await f.request('tokenDancePayments')).payments[0].session.payment_url, undefined)
})

test('unknown attempts survive credential TTL, legacy migration and disconnect until account erasure', async () => {
  const f = fixture(), userId = 'user-one'
  const flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', {state:flow.state, code:'fixture'})
  f.losePayment()
  const body = {amount:10, attemptId:'unknown-order-0001'}
  await assert.rejects(f.request('tokenDancePaymentCreate', body))
  const orders = f.db.collection('paperbanana_tokendance_payments')
  await orders.updateOne({userId}, {$set:{active:false, expiresAt:new Date(f.now()+86400000), secret:'legacy-ciphertext'}})
  await f.service.ensureIndexes()
  f.advance(86400001)
  assert.equal((await orders.deleteMany({expiresAt:{$lte:new Date(f.now())}})).deletedCount, 0)
  const row = await orders.findOne({userId})
  assert.equal(row.state,'unknown')
  assert.equal(row.secret, undefined)
  await assert.rejects(f.request('tokenDancePaymentCreate', {...body, attemptId:'unknown-order-0002'}))
  assert.equal(f.calls.filter(call => call.url.endsWith('/payment/sessions')).length, 1)
  await f.service.remove(userId)
  assert.equal((await f.request('tokenDancePayments')).payments[0].state,'unknown')
  await f.service.eraseUserData(userId)
  assert.equal(await orders.countDocuments({userId}),0)
  assert.equal(await f.db.collection('paperbanana_tokendance_payment_keys').countDocuments({userId}),0)
})

test('task recovery reuses paid steps across service restart and rejects foreign resume and ambiguous calls', async () => {
  const f = fixture(), flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  const task = { jobId: 'job-recovery', kind: 'create', body: { userId: 'user-one', modelRoutes: { main: { accessProvider: 'tokendance', modelId: 'qwen3.8-flash' } } }, routeSecrets: { tokendance: 'fixture-user-key', openai: 'fixture-other-key' } }
  await f.db.collection('paperbanana_jobs').insertOne({ _id: task.jobId })
  let workflow = createProviderWorkflow({ db: f.db as any, service: f.service }), planned = 0, rendered = 0
  const run = () => workflow.run(task, async () => {
    const text = await workflow.call(['planner'], async () => { planned++; return 'planned result' }); assert.equal(text, 'planned result')
    await workflow.call(['image'], async () => { rendered++; if (rendered === 1) throw new TokenDanceError(402, 'balance', 'top_up_balance'); return 'image bytes' })
  })
  await assert.rejects(run())
  workflow = createProviderWorkflow({ db: f.db as any, service: f.service })
  await assert.rejects(workflow.resume(task.jobId, 'another-user', run))
  await workflow.resume(task.jobId, 'user-one', run)
  assert.equal(planned, 1); assert.equal(rendered, 2)
  await assert.rejects(workflow.resume(task.jobId, 'user-one', run))
  const ambiguous = { ...task, jobId: 'job-ambiguous' }
  await assert.rejects(workflow.run(ambiguous, () => workflow.call(['image'], async () => { throw new Error('reply lost') })))
  await assert.rejects(workflow.resume(ambiguous.jobId, 'user-one', async () => {}))
  assert.equal(JSON.stringify(f.db.collection('paperbanana_provider_executions').rows).includes('fixture-other-key'), false)
})

test('history reconciles abandoned resumed queues after restart without interrupting this process queue or replaying saved calls', async () => {
  const f = fixture(), flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  const task = { jobId: 'history-restart', kind: 'create', body: { userId: 'user-one' }, routeSecrets: { tokendance: 'fixture-user-key' } }
  const jobs = f.db.collection('paperbanana_jobs'), executions = f.db.collection('paperbanana_provider_executions')
  await jobs.insertOne({ _id: task.jobId, status: 'failed' })
  let workflow = createProviderWorkflow({ db: f.db as any, service: f.service }), planned = 0, available = false
  const run = () => workflow.run(task, async () => {
    await workflow.call('plan', async () => { planned++; return 'plan' })
    await workflow.call('image', async () => { if (!available) throw new TokenDanceError(402, 'balance', 'top_up_balance'); return 'image' })
  })
  await assert.rejects(run())
  await workflow.resume(task.jobId, 'user-one', async () => {})
  await workflow.reconcileUser('user-one')
  assert.equal((await executions.findOne({ _id: task.jobId }))?.state, 'queued')
  let time = Date.now()
  workflow = createProviderWorkflow({ db: f.db as any, service: f.service, now: () => time })
  await workflow.reconcileUser('user-one')
  assert.equal((await executions.findOne({ _id: task.jobId }))?.state, 'queued', 'a live lease survives overlapping instances')
  time += 46_000
  await workflow.reconcileUser('another-user')
  assert.equal((await executions.findOne({ _id: task.jobId }))?.state, 'queued')
  await workflow.reconcileUser('user-one')
  assert.equal((await executions.findOne({ _id: task.jobId }))?.state, 'blocked')
  assert.equal((await jobs.findOne({ _id: task.jobId }))?.recovery.canResume, true)
  available = true
  await workflow.resume(task.jobId, 'user-one', run)
  assert.equal(planned, 1)
})

test('disconnect during an in-flight exchange cannot reinstall a Key, and simultaneous code exchange is single-use', async () => {
  const db = memoryDb(); let complete: any, entered: any, calls = 0
  const started = new Promise(resolve => { entered = resolve })
  const service = createTokenDanceService({ db: db as any, secret, fetcher: (async () => { calls++; entered(); return new Promise(resolve => { complete = resolve }) }) as any })
  const flow = await service.handle({ action: 'tokenDanceAuthorize' }, 'user-race')
  const body = { action: 'tokenDanceExchange', state: flow.state, code: 'fixture-code' }
  const exchange = service.handle(body, 'user-race')
  await started
  await assert.rejects(service.handle(body, 'user-race'))
  await service.remove('user-race')
  complete(Response.json({ key: 'fixture-key' }))
  await assert.rejects(exchange)
  assert.equal(calls, 1)
  assert.equal((await service.handle({ action: 'tokenDanceStatus' }, 'user-race')).connected, false)
})

test('simultaneous payment creation is claimed once per owner, and status polling respects the 3-second interval', async () => {
  const f = fixture(); await f.service.ensureIndexes()
  const flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  const attempts = await Promise.allSettled(['concurrent-order-0001', 'concurrent-order-0002'].map(attemptId => f.request('tokenDancePaymentCreate', { amount: 10, attemptId })))
  assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1)
  assert.equal(f.calls.filter(call => call.url.endsWith('/payment/sessions')).length, 1)
  const result: any = attempts.find(row => row.status === 'fulfilled')
  const before = f.calls.length
  await Promise.all(Array.from({ length: 3 }, () => f.request('tokenDancePaymentStatus', { attemptId: result.value.attemptId })))
  assert.equal(f.calls.length, before + 1)
})

test('recovery preserves nested paid results and isolates identical prompts across candidates during concurrent resume', async () => {
  const f = fixture(), flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  const workflow = createProviderWorkflow({ db: f.db as any, service: f.service })
  const task = { jobId: 'nested-candidates', kind: 'create', body: { userId: 'user-one', prompt: 'private fixture content' }, routeSecrets: { tokendance: 'fixture' } }
  let blocked = true
  const counts = { planner: [0, 0], image: [0, 0] }
  const run = () => workflow.run(task, async () => {
    for (let i = 0; i < 2; i++) await workflow.scope('candidate-' + i, () => workflow.call(['composite'], async () => {
      await workflow.call(['same planner'], async () => { counts.planner[i]++; return 'planned' })
      return workflow.call(['same image'], async () => { counts.image[i]++; if (i === 1 && blocked) throw new TokenDanceError(402, 'balance', 'top_up_balance'); return 'image' })
    }))
  })
  await assert.rejects(run()); blocked = false
  const attempts = await Promise.allSettled([workflow.resume(task.jobId, 'user-one', run), workflow.resume(task.jobId, 'user-one', run)])
  assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1)
  assert.deepEqual(counts, { planner: [1, 1], image: [1, 2] })
  assert.equal(JSON.stringify(f.db.collection('paperbanana_provider_executions').rows).includes('private fixture content'), false)
})

test('key recovery, wallet recovery and rate limiting remain distinct and upstream error bodies never escape', async () => {
  for (const action of ['top_up_balance', 'reauthorize_api_key', 'api_key_quota']) {
    const error = tokenDanceFailure(403, action)
    assert.equal(error.recoveryAction, action); assert.equal(error.uncertain, false)
  }
  assert.equal(tokenDanceFailure(429, '', '17').retryAfterSeconds, 17)
  assert.equal(tokenDanceFailure(503, 'top_up_balance').uncertain, true)
  await assert.rejects(tokenDanceResponse((async () => new Response('secret fixture-do-not-echo', { status: 401 })) as any, '/gateway/v1/chat/completions', 'fixture-key', {}), (error: any) => error.recoveryAction === 'reauthorize_api_key' && !error.message.includes('fixture'))
})

test('an account deletion barrier prevents an in-flight model result from recreating encrypted recovery data', async () => {
  const f = fixture(), workflow = createProviderWorkflow({ db: f.db as any, service: f.service })
  const task = { jobId: 'deletion-race', kind: 'create', body: { userId: 'user-one' }, routeSecrets: { tokendance: 'fixture' } }
  await assert.rejects(workflow.run(task, async () => { await workflow.call(['paid model'], async () => {
    await f.db.collection('paperbanana_account_deletions').insertOne({ _id: 'user:user-one', contractVersion: 3, status: 'deleting' })
    await workflow.remove('user-one')
    return 'private image result after deletion started'
  }) }))
  for (const name of ['executions', 'steps', 'step_chunks']) assert.equal(await f.db.collection('paperbanana_provider_' + name).countDocuments({ userId: 'user-one' }), 0)
})

test('headless authorization, reconnecting a pending order, complete erasure and admin-only pricing keep credentials separated', async () => {
  const f = fixture(), flow = await f.request('tokenDanceAuthorize', { platform: 'miniprogram' })
  assert.equal(new URL(flow.authorizationUrl).searchParams.has('callback_url'), false)
  await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
  await f.request('tokenDancePaymentCreate', { amount: 10, attemptId: 'reconnect-order-0001' })
  await f.request('tokenDanceDisconnect')
  assert.equal(f.db.collection('paperbanana_tokendance_payments').rows[0].secret, undefined)
  const next = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange', { state: next.state, code: 'fixture-code' })
  f.pay()
  assert.equal((await f.request('tokenDancePaymentStatus', { attemptId: 'reconnect-order-0001' })).session.status, 'paid')
  await assert.rejects(f.request('adminTokenDancePricing'), (error: any) => error.status === 403)
  assert.equal((await f.service.handle({ action: 'adminTokenDancePricing' }, 'user-one', true)).available, false)
  await f.service.eraseUserData('user-one')
  for (const name of ['connections', 'flows', 'payments']) assert.equal(f.db.collection('paperbanana_tokendance_' + name).rows.length, 0)
})

test('real legacy adapters dispatch every eligible text and vision ID and every reviewed image operation', async (t) => {
  // Wire coverage at the audit date; retirement boundaries have separate tests.
  t.mock.method(Date, 'now', () => Date.parse('2026-10-09T00:00:00Z'))
  const runtime = await createRefineRuntime({ startServer: false })
  let checkpoint: any
  runtime.legacy.configureProviderWorkflow({...runtime.workflow!, active:()=>true, key:async(key:string)=>key,
    call:async(_descriptor:any, operation:any)=>{checkpoint=undefined;return operation()}, record:async()=>{},
    pending:async()=>checkpoint, checkpoint:async(value:any)=>{checkpoint=value},
  })
  const asset = 'https://result.invalid/kling.png'
  const requests: any[] = []
  try {
    runtime.legacy.configureRuntimeFetch(async (url: any, init: any = {}) => {
      if (String(url).endsWith('/gateway/v1/models')) return Response.json({ data: catalog.models })
      if (url === asset) {
        assert.equal(new Headers(init.headers).has('authorization'),false)
        return new Response(new Uint8Array(runtime.output),{headers:{'Content-Type':'image/png'}})
      }
      if (String(url).includes('/gateway/kling/v2/') && init.method==='GET') {
        assert.ok(String(url).endsWith('/fixture-task'))
        return Response.json({data:[{status:'succeeded',outputs:[{url:asset}]}]})
      }
      requests.push({ url: String(url), init })
      const body = JSON.parse(init.body)
      if (String(url).endsWith('/chat/completions')) return Response.json({ model: body.model, id: 'request-fixture', choices: [{ message: { content: 'scientific text' } }] })
      if (String(url).endsWith('/images/generations')) return Response.json({ model: body.model, data: [{ b64_json: runtime.output.toString('base64') }] })
      if (String(url).includes('/gateway/kling/v2/')) return Response.json({data:{id:'fixture-task'}})
      throw new Error('Unexpected endpoint')
    })
    for (const model of catalog.models) {
      if (model.roles.includes('main')) assert.equal(await runtime.legacy.callTextModel('tokendance', model.id, 'fixture', 's', 'u'), 'scientific text')
      if (model.roles.includes('vision')) assert.equal(await runtime.legacy.callVisionModel('tokendance', model.id, 'fixture', 'm', 'c', [{ url: 'https://example.com/figure.png' }]), 'scientific text')
      if (model.roles.includes('image')) {
        const sources = model.roles.includes('refine') ? ['', 'data:image/png;base64,' + runtime.image.toString('base64')] : ['']
        const ratio = model.selectedProtocol === 'kling:long-image-generation' ? 'auto' : '16:9'
        for (const source of sources) assert.ok(await runtime.legacy.callImageModel('tokendance', model.id, 'fixture', 'figure', ratio, source, '2K', true))
      }
    }
    assertRemoved('tokendance', 'deepseek-v4-flash')
    assert.equal(requests.length, 122, '80 text, 36 vision, 4 Seedream generation/edit and 2 Kling generation submissions')
    for (const { url, init } of requests) { assert.equal(init.headers['X-App-URL'], TOKENDANCE_APP_URL); assert.ok(url.startsWith('https://tokendance.space/gateway/')); assert.equal('models' in JSON.parse(init.body), false) }
  } finally { await runtime.close() }
})

test('real Gateway/Core compose login, authorization, generation, balance failure, payment and same-job recovery without recharging the planner', async () => {
  const runtime = await createRefineRuntime({ tokenDance: true })
  try {
    assert.equal((await runtime.post({ action: 'tokenDanceAuthorize' }, 'anonymous')).status, 401)
    const start = await runtime.post({ action: 'tokenDanceAuthorize', platform: 'web', callbackOrigin: 'https://tuyansci.cn' })
    assert.equal(start.data.code, 0, JSON.stringify(start))
    const authUrl = new URL(start.data.authorizationUrl)
    // The fixture wraps the real provider URL in a local consent page.
    assert.equal(new URL(authUrl.searchParams.get('target')!).origin, 'https://tuyansci.cn')
    assert.equal(start.data.code, 0)
    assert.equal((await runtime.post({ action: 'tokenDanceExchange', state: start.data.state, code: 'fixture-code' }, 'other-owner')).status, 409)
    assert.equal((await runtime.post({ action: 'tokenDanceExchange', state: start.data.state, code: 'fixture-code' })).data.connected, true)
    const routes = { main: { accessProvider: 'tokendance', modelId: 'qwen3.8-flash' }, image: { accessProvider: 'tokendance', modelId: 'seedream-5.0-pro' }, vision: { accessProvider: 'tokendance', modelId: 'qwen3.8-flash' } }
    runtime.setTokenDanceFailure('top_up_balance')
    const submission = await runtime.post({ action: 'createJob', provider: 'tokendance', modelRoutes: routes, apiKeys: { tokendance: 'must-not-trust-client' }, methodContent: '研究一种通过输入、处理和输出三个阶段生成学术图示的方法。', caption: '图一：方法流程。', outputFormat: 'png', pipelineMode: 'planner_critic', retrievalSetting: 'none', imageSize: '2K', aspectRatio: '16:9', numCandidates: 1, maxCriticRounds: 0 })
    assert.equal(submission.data.code, 0, JSON.stringify(submission))
    await runtime.legacy.drainJobAdmission()
    const before = await runtime.post({ action: 'getJob', jobId: submission.data.jobId })
    assert.equal(before.data.job.status, 'failed', JSON.stringify(before.data))
    assert.equal(before.data.job.recovery.action, 'top_up_balance')
    const completedStageIds = before.data.job.stages.map((stage: any) => stage.id)
    const plannerCalls = runtime.tokenDanceCalls.filter((call: any) => call.url.endsWith('/chat/completions')).length
    assert.ok(plannerCalls > 0)
    for (const call of runtime.tokenDanceCalls.filter((call: any) => call.url.includes('/gateway/'))) assert.equal(call.options.headers.Authorization, 'Bearer fixture-tokendance-user-key')
    const payment = await runtime.post({ action: 'tokenDancePaymentCreate', amount: 10, attemptId: 'integration-payment-01' })
    assert.equal(payment.data.session.status, 'pending')
    runtime.payTokenDance()
    const status = await runtime.post({ action: 'tokenDancePaymentStatus', attemptId: 'integration-payment-01' })
    assert.equal(status.data.session.status, 'paid')
    await new Promise(resolve => setTimeout(resolve, 1010))
    assert.equal((await runtime.post({ action: 'tokenDanceResume', jobId: submission.data.jobId }, 'other-owner')).status, 401)
    const resumed = await runtime.post({ action: 'tokenDanceResume', jobId: submission.data.jobId, domesticByok: true })
    assert.equal(resumed.data.jobId, submission.data.jobId, JSON.stringify(resumed))
    await runtime.legacy.drainJobAdmission()
    const after = await runtime.post({ action: 'getJob', jobId: submission.data.jobId })
    assert.equal(after.data.job.status, 'succeeded', JSON.stringify(after.data))
    assert.ok(completedStageIds.length > 0)
    assert.ok(completedStageIds.every((id: string) => after.data.job.stages.some((stage: any) => stage.id === id)))
    assert.equal(new Set(after.data.job.stages.map((stage: any) => stage.id)).size, after.data.job.stages.length)
    assert.equal(runtime.tokenDanceCalls.filter((call: any) => call.url.endsWith('/chat/completions')).length, plannerCalls)
    assert.ok(after.data.job.providerCalls.length >= 2)
    assert.equal(JSON.stringify(after).includes('fixture-tokendance-user-key'), false)
    const source = after.data.job.resultImages[0].objectKey
    const refined = await runtime.post({ action: 'refineImage', provider: 'tokendance', modelRoutes: routes, sourceImageObjectKey: source, editInstruction: '放大标签并保留布局。', imageSize: '2K', aspectRatio: '16:9' })
    assert.equal(refined.data.code, 0, JSON.stringify(refined))
    await runtime.legacy.drainJobAdmission()
    const edited = await runtime.post({ action: 'getJob', jobId: refined.data.jobId })
    assert.equal(edited.data.job.status, 'succeeded', JSON.stringify(edited))
    const lastImage = runtime.tokenDanceCalls.filter((call: any) => call.url.endsWith('/images/generations')).at(-1)
    assert.ok(lastImage)
    assert.ok(JSON.parse(lastImage.options.body).image[0].startsWith('data:image/png;base64,'))
    await runtime.post({ action: 'tokenDanceDisconnect' })
    const needsMain = await runtime.post({ action: 'refineImage', configurationMode: 'advanced', provider: 'tokendance', modelRoutes: { ...routes, image: { accessProvider: 'openai', modelId: 'gpt-image-2' } }, apiKeys: { openai: 'fixture-openai' }, sourceImageObjectKey: source, editInstruction: '保留布局。', imageSize: '2K', aspectRatio: '16:9' })
    assert.equal(needsMain.data.code, 401, 'refinement always requires its configured main model connection')
    const beforeUnused = runtime.tokenDanceCalls.length
    const unused = await runtime.post({ action: 'refineImage', configurationMode: 'advanced', provider: 'openai', visionMode: 'none', modelRoutes: { ...routes, main: { accessProvider: 'openai', modelId: 'gpt-4.1' }, image: { accessProvider: 'openai', modelId: 'gpt-image-2' } }, apiKeys: { openai: 'fixture-openai' }, sourceImageObjectKey: source, editInstruction: '保留布局。', imageSize: '2K', aspectRatio: '16:9' })
    assert.equal(unused.data.code, 0, 'disabled TD vision draft must not require a connection: ' + JSON.stringify(unused))
    await runtime.legacy.drainJobAdmission()
    const unusedResult = await runtime.post({ action: 'getJob', jobId: unused.data.jobId })
    assert.ok(unusedResult.data.job, JSON.stringify(unusedResult))
    assert.equal(unusedResult.data.job.status, 'succeeded')
    assert.equal(runtime.tokenDanceCalls.length, beforeUnused)
  } finally { await runtime.close() }
})

test('a revoked order key retries status once with the current owner key, never retries creation or uncertain reads', async () => {
  for (const scenario of ['401', '403', 'same-key', '503', 'network', 'both-rejected']) {
    const reads: string[] = []
    const f = fixture(authorization => {
      reads.push(authorization)
      if (scenario === 'network') throw new Error('fixture read interrupted')
      if (scenario === '503') return new Response('', { status: 503 })
      if (authorization === 'Bearer fixture-user-key' || scenario === 'both-rejected') return new Response('', { status: scenario === '403' ? 403 : 401, headers: { 'TokenDance-Recovery-Action': 'reauthorize_api_key' } })
    })
    const connect = async () => { const flow = await f.request('tokenDanceAuthorize'); await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' }) }
    await connect()
    const order = { amount: 10, attemptId: 'rotated-order-0001' }
    await f.request('tokenDancePaymentCreate', order)
    if (scenario !== 'same-key') { f.rotateKey(); await connect() }
    f.pay()
    await assert.rejects(f.request('tokenDancePaymentStatus', order, 'another-owner'))
    assert.equal(reads.length, 0)
    if (scenario === '401' || scenario === '403') {
      assert.equal((await f.request('tokenDancePaymentStatus', order)).session.status, 'paid')
      assert.equal((await f.request('tokenDancePayments')).payments[0].state, 'paid')
    } else await assert.rejects(f.request('tokenDancePaymentStatus', order))
    assert.deepEqual(reads, ['401', '403', 'both-rejected'].includes(scenario) ? ['Bearer fixture-user-key', 'Bearer fixture-rotated-key'] : ['Bearer fixture-user-key'])
    assert.equal(f.calls.filter(call => call.init.method === 'POST' && call.url.endsWith('/payment/sessions')).length, 1)
  }
})

test('catalog preflight failures resume the original workflow after retryAt without repeating completed steps or ambiguous paid transport', async (t) => {
  for (const failure of ['503', 'network', 'malformed', 'null-protocol', 'protocol-changed']) {
    t.mock.restoreAll()
    const f = fixture(), flow = await f.request('tokenDanceAuthorize')
    await f.request('tokenDanceExchange', { state: flow.state, code: 'fixture-code' })
    t.mock.method(Date, 'now', f.now)
    const runtime = await createRefineRuntime()
    const workflow = createProviderWorkflow({ db: f.db as any, service: f.service, now: f.now })
    let catalogs = 0, paid = 0, previous = 0, losePaidReply = false, enqueued = 0
    try {
      runtime.legacy.configureProviderWorkflow(workflow)
      runtime.legacy.configureRuntimeFetch(async (url: any, init: any = {}) => {
        if (String(url).endsWith('/gateway/v1/models')) {
          catalogs++
          if (catalogs === 1) {
            if (failure === 'null-protocol' || failure === 'protocol-changed') return Response.json({ data: catalog.models.map((model: any) => model.id === 'qwen3.8-flash' ? { ...model, supported_protocols: failure === 'null-protocol' ? null : ['other:protocol'] } : model) })
            if (failure === 'network') throw new Error('fixture catalog timeout')
            return new Response(failure === 'malformed' ? '{' : '', { status: failure === '503' ? 503 : 200 })
          }
          return Response.json({ data: catalog.models })
        }
        paid++
        if (losePaidReply) throw new Error('fixture paid reply lost')
        return Response.json({ model: JSON.parse(init.body).model, choices: [{ message: { content: 'saved output' } }] })
      })
      const task = { jobId: 'catalog-' + failure, kind: 'create', body: { userId: 'user-one' }, routeSecrets: { tokendance: 'fixture-user-key' } }
      await f.db.collection('paperbanana_jobs').insertOne({ _id: task.jobId })
      const run = () => workflow.run(task, async () => {
        assert.equal(await workflow.call(['previous step'], async () => { previous++; return 'saved previous' }), 'saved previous')
        assert.equal(await runtime.legacy.callTextModel('tokendance', 'qwen3.8-flash', 'fixture-user-key', 'system', 'input'), 'saved output')
      })
      await assert.rejects(run(), (error: any) => error.recoveryAction === 'retry_request' && !error.uncertain)
      assert.equal(paid, 0)
      const recovery = (await f.db.collection('paperbanana_jobs').findOne({ _id: task.jobId })).recovery
      assert.equal(recovery.canResume, true)
      assert.equal(recovery.retryAt.getTime(), f.now() + 10000)
      const enqueue = async (restored: any) => { enqueued++; assert.equal(restored.jobId, task.jobId); return run() }
      await assert.rejects(workflow.resume(task.jobId, 'user-one', enqueue), (error: any) => error.status === 429 && error.retryAfterSeconds === 10)
      assert.equal(enqueued, 0)
      assert.equal((await f.db.collection('paperbanana_provider_executions').findOne({ _id: task.jobId })).state, 'blocked')
      f.advance(10000)
      await workflow.resume(task.jobId, 'user-one', enqueue)
      assert.equal(previous, 1); assert.equal(paid, 1); assert.equal(catalogs, 2); assert.equal(enqueued, 1)
      losePaidReply = true
      const ambiguous = { ...task, jobId: task.jobId + '-uncertain' }
      await assert.rejects(workflow.run(ambiguous, async () => { await runtime.legacy.callTextModel('tokendance', 'qwen3.8-flash', 'fixture-user-key', 'system', 'new input') }), (error: any) => error.uncertain)
      await assert.rejects(workflow.resume(ambiguous.jobId, 'user-one', async () => { enqueued++ }))
      assert.equal(paid, 2); assert.equal(enqueued, 1)
    } finally { await runtime.close() }
  }
})

test('deterministic reference validation never hides an earlier uncertain provider call', async () => {
  const f = fixture(), flow = await f.request('tokenDanceAuthorize')
  await f.request('tokenDanceExchange',{state:flow.state,code:'fixture-code'})
  const workflow = createProviderWorkflow({db:f.db as any,service:f.service})
  const task = {jobId:'invalid-after-unknown',kind:'create',body:{userId:'user-one'},routeSecrets:{tokendance:'fixture-key'}}
  await f.db.collection('paperbanana_jobs').insertOne({_id:task.jobId})
  await assert.rejects(workflow.run(task,async()=>{
    await workflow.call('uncertain-call',async()=>{throw new Error('reply lost')}).catch(()=>{})
    await workflow.call('input-check',async()=>{const error=new Error('invalid reference');error.name='ReferenceUploadValidationError';throw error})
  }))
  const job = await f.db.collection('paperbanana_jobs').findOne({_id:task.jobId})
  assert.equal(job.recovery.action,'review_request');assert.equal(job.recovery.canResume,false)
})


test('production callback can move independently of registered TokenDance attribution', () => {
  for (const callbackUrl of ['https://tuyansci.cn/', TOKENDANCE_APP_URL]) {
    assert.doesNotThrow(() => createTokenDanceService({ db: memoryDb() as any, callbackUrl }))
  }
  for (const callbackUrl of ['https://tuyansci.cn.evil.test/', 'https://tuyansci.cn:444/', 'http://tuyansci.cn/']) {
    assert.throws(() => createTokenDanceService({ db: memoryDb() as any, callbackUrl }), /callback/)
  }
})

test('dual-site callbacks preserve stable attribution, canonical fallback, PKCE and manual-code mode', async () => {
  for (const origin of [undefined, 'https://tuyansci.cn', 'https://www.paperbanana.asia', 'https://paperbanana.asia']) {
    const f = fixture(), result = await f.request('tokenDanceAuthorize', { platform: 'web', ...(origin ? { callbackOrigin: origin } : {}) })
    const url = new URL(result.authorizationUrl), target = new URL(url.searchParams.get('callback_url')!)
    assert.equal(target.origin, !origin || origin === 'https://tuyansci.cn' ? 'https://tuyansci.cn' : 'https://www.paperbanana.asia')
    assert.equal(target.searchParams.get('tokendance_callback'), '1')
    assert.equal(target.searchParams.get('state'), result.state)
    assert.equal(url.searchParams.get('app_url'), TOKENDANCE_APP_URL)
    await f.request('tokenDanceExchange', { state: result.state, code: 'fixture' })
    assert.equal(createHash('sha256').update(JSON.parse(f.calls[0].init.body).code_verifier).digest('base64url'), url.searchParams.get('code_challenge'))
    assert.equal((await f.request('tokenDanceStatus')).connected, true)
  }
  for (const origin of ['https://evil.test', 'https://tuyansci.cn.evil.test', 'http://tuyansci.cn', 'https://tuyansci.cn:444', 'https://tuyansci.cn/', 'https://tuyansci.cn/path', 'https://u:p@tuyansci.cn', null, 1]) {
    const f = fixture()
    await assert.rejects(f.request('tokenDanceAuthorize', { callbackOrigin: origin }), (error: any) => error.status === 400)
    assert.equal(await f.db.collection('paperbanana_tokendance_flows').countDocuments({}), 0)
    assert.equal(f.calls.length, 0)
  }
  const flow = await fixture().request('tokenDanceAuthorize', { platform: 'miniprogram' })
  assert.equal(flow.mode, 'manual-code')
  assert.equal(new URL(flow.authorizationUrl).searchParams.has('callback_url'), false)
})

test('SVG chat keeps reasoning separate, honors terminal stop and bounds only Qwen render requests',async()=>{
  for(const model of ['qwen3.8-flash','qwen3.8-max']) {
    const fetcher=async (_url:any,init:any)=>{
      const body=JSON.parse(init.body)
      assert.equal(body.max_tokens,8192)
      assert.equal(body.enable_thinking,undefined)
      assert.equal(body.stream,true)
      const frames=[{delta:{reasoning_content:'private'}},{delta:{content:'<svg/> '}},
        {delta:{},finish_reason:'stop'}]
      return new Response(frames.map(choice=>'data: '+JSON.stringify({choices:[choice]})+'\r\n\r\n').join(''),{headers:{'content-type':'text/event-stream'}})
    }
    const result=await tokenDanceChat(fetcher,model,'fixture','s','u',[],undefined,true)
    assert.equal(result.text,'<svg/> ')
  }
})

test('SVG stream inactivity and continuous hidden reasoning time out once without replay',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for(const reasoning of [false,true]) {
    let calls=0,stream!:ReadableStreamDefaultController
    const fetcher=async()=>{
      calls++
      return new Response(new ReadableStream({start(controller){stream=controller}}),{headers:{'content-type':'text/event-stream'}})
    }
    const pending=tokenDanceChat(fetcher,'qwen3.8-max','fixture','s','u',[],undefined,true)
    const check=assert.rejects(pending,(e:any)=>e.status===504 && e.uncertain && e.requestState==='unknown')
    const flush=()=>new Promise<void>(resolve=>setImmediate(resolve))
    await flush()
    t.mock.timers.tick(80_000)
    stream.enqueue(new TextEncoder().encode(reasoning?'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\n':': ping\n\n'))
    await flush()
    t.mock.timers.tick(11_000)
    await flush()
    if(reasoning) {
      assert.notEqual(stream.desiredSize,0)
      t.mock.timers.tick(60_000)
    }
    await check
    assert.equal(calls,1)
  }
})

test('SVG visible deltas keep a slow stream alive after first content but cannot bypass its total deadline',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const finish of [true,false]) {
    let stream!:ReadableStreamDefaultController
    const fetcher=async()=>new Response(new ReadableStream({start(controller){stream=controller}}),{headers:{'content-type':'text/event-stream'}})
    const pending=tokenDanceChat(fetcher,'qwen3.8-flash','fixture','s','u',[],undefined,true)
    const check=finish ? pending.then(value=>assert.equal(value.text,'<svg><g/></svg>'))
      : assert.rejects(pending,(e:any)=>e.status===504 && e.uncertain)
    const flush=()=>new Promise<void>(resolve=>setImmediate(resolve))
    await flush()
    for(const content of ['<svg>','<g','/>','</svg>']) {
      t.mock.timers.tick(80_000)
      stream.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n'))
      await flush()
    }
    if (finish) stream.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
    else t.mock.timers.tick(40_001)
    await check
  }
})
