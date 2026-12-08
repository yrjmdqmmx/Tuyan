import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { MongoClient } from 'mongodb'
import { createTokenDanceService } from '../../src/tokendance-service.ts'
import { createProviderWorkflow } from '../../src/provider-workflow.ts'
import { TokenDanceError, tokenDanceInputError, TOKENDANCE_APP_URL } from '../../../../packages/api/src/tokendance.ts'

const uri = process.env.TOKENDANCE_TEST_MONGO_URI
if (!uri || new URL(uri).hostname !== '127.0.0.1') throw new Error('A dedicated loopback Mongo test instance is required')
const database = 'tokendance_test_' + randomBytes(8).toString('hex')
const secret = randomBytes(32).toString('base64')
let client = new MongoClient(uri), paymentPosts = 0
const fetcher = async (url, init) => {
  assert.equal(init.headers['X-App-URL'], TOKENDANCE_APP_URL)
  if (url.endsWith('/auth/keys')) return Response.json({ key: 'fixture-user-key' })
  if (url.endsWith('/payment/sessions/legacy-order') && init.method === 'GET') {
    assert.equal(init.headers.Authorization, 'Bearer fixture-original-order-key')
    return Response.json({ session: { id: 'legacy-order', status: 'paid', paid_at: Math.floor(Date.now() / 1000) } })
  }
  if (url.endsWith('/payment/sessions') && init.method === 'POST') {
    paymentPosts++
    return Response.json({ session: { id: 'fixture-order', amount: 10, status: 'pending', created_at: Math.floor(Date.now() / 1000), expired_at: Math.floor(Date.now() / 1000) + 600, status_url: 'https://tokendance.space/portal/api/v1/payment/sessions/fixture-order', payment_url: 'https://pay.example.com/fixture', alipay_url: 'alipays://platformapi/startapp?appId=fixture' } })
  }
  throw new Error('Unexpected fixture endpoint')
}
try {
  await client.connect()
  let db = client.db(database)
  let service = createTokenDanceService({ db, secret, fetcher })
  let workflow = createProviderWorkflow({ db, service })
  const orders = db.collection('paperbanana_tokendance_payments')
  const keys = db.collection('paperbanana_tokendance_payment_keys')
  const legacyId = 'legacy-owner:legacy-attempt-001'
  const expiry = new Date(Date.now() + 3_600_000)
  const legacySession = { id: 'legacy-order', amount: 10, status: 'pending', created_at: Math.floor(Date.now() / 1000),
    expired_at: Math.floor(expiry.getTime() / 1000), payment_url: 'https://pay.example.com/legacy',
    status_url: 'https://tokendance.space/portal/api/v1/payment/sessions/legacy-order', unused_upstream_field:'not-order-evidence' }
  await orders.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  await orders.insertOne({ _id: legacyId, userId: 'legacy-owner', amount: 10, state: 'pending', active: true,
    session: legacySession, expiresAt: expiry, secret: service.cipher.seal({ key: 'fixture-original-order-key' }, legacyId) })
  await service.ensureIndexes(); await workflow.ensureIndexes()
  assert.equal((await orders.indexes()).some(index => index.expireAfterSeconds !== undefined), false)
  const migrated = await orders.findOne({ _id: legacyId })
  assert.equal(migrated.secret, undefined); assert.equal(migrated.expiresAt, undefined)
  assert.equal(migrated.session.payment_url, undefined)
  assert.equal(migrated.session.unused_upstream_field, undefined)
  assert.deepEqual((await keys.findOne({ _id: legacyId })).expiresAt, expiry)
  const history = await service.handle({action:'tokenDancePayments'}, 'legacy-owner')
  assert.equal(history.payments[0].session.payment_url, legacySession.payment_url)
  const settled = await service.handle({action:'tokenDancePaymentStatus', attemptId:'legacy-attempt-001'}, 'legacy-owner')
  assert.equal(settled.session.status, 'paid')
  await service.eraseUserData('legacy-owner')
  const flow = await service.handle({ action: 'tokenDanceAuthorize' }, 'test-owner')
  await service.handle({ action: 'tokenDanceExchange', state: flow.state, code: 'fixture-code' }, 'test-owner')
  await assert.rejects(service.handle({ action: 'tokenDanceExchange', state: flow.state, code: 'fixture-code' }, 'test-owner'))
  const owner = await db.collection('paperbanana_tokendance_connections').findOne({ _id: 'test-owner' })
  assert.equal(JSON.stringify(owner).includes('fixture-user-key'), false)
  const attempts = await Promise.allSettled(['mongo-order-00001', 'mongo-order-00002'].map(attemptId => service.handle({ action: 'tokenDancePaymentCreate', amount: 10, attemptId }, 'test-owner')))
  assert.equal(attempts.filter(row => row.status === 'fulfilled').length, 1); assert.equal(paymentPosts, 1)
  const indexes = await db.collection('paperbanana_tokendance_payments').listIndexes().toArray()
  assert.ok(indexes.some(row => row.unique && row.partialFilterExpression?.active === true))
  const keyIndexes = await db.collection('paperbanana_tokendance_payment_keys').indexes()
  assert.ok(keyIndexes.some(row => row.expireAfterSeconds === 0))
  assert.equal(await db.collection('paperbanana_tokendance_payments').countDocuments({expiresAt: {$exists:true}}), 0)

  const task = { jobId: 'mongo-recovery', kind: 'create', body: { userId: 'test-owner', prompt: 'private-test-prompt' }, routeSecrets: { tokendance: 'fixture-user-key', openai: 'fixture-other-key' } }
  await db.collection('paperbanana_jobs').insertOne({ _id: task.jobId, userId: 'test-owner' })
  let planned = 0, rendered = 0, blocked = true
  const execute = currentTask => workflow.run(currentTask, async () => {
    await workflow.call(['composite'], async () => {
      await workflow.call(['planner'], async () => { planned++; return 'stored planned result' })
      return workflow.call(['image'], async () => { rendered++; if (blocked) throw new TokenDanceError(402, 'balance', 'top_up_balance'); return 'fixture result' })
    })
  })
  await assert.rejects(execute(task))
  const snapshot = await db.collection('paperbanana_provider_executions').findOne({ _id: task.jobId })
  for (const value of ['private-test-prompt', 'fixture-user-key', 'fixture-other-key']) assert.equal(JSON.stringify(snapshot).includes(value), false)
  await client.close()
  // Fresh client, service and execution context: results must come from Mongo.
  client = new MongoClient(uri); await client.connect(); db = client.db(database)
  service = createTokenDanceService({ db, secret, fetcher }); workflow = createProviderWorkflow({ db, service }); blocked = false
  const resumes = await Promise.allSettled([workflow.resume(task.jobId, 'test-owner', execute), workflow.resume(task.jobId, 'test-owner', execute)])
  assert.equal(resumes.filter(row => row.status === 'fulfilled').length, 1)
  assert.equal(planned, 1); assert.equal(rendered, 2)
  assert.equal((await db.collection('paperbanana_provider_executions').findOne({ _id: task.jobId })).state, 'complete')
  let retryTime = Date.now(), queued = 0
  workflow = createProviderWorkflow({ db, service, now: () => retryTime })
  const limited = { ...task, jobId: 'mongo-rate-limit' }
  await assert.rejects(workflow.run(limited, () => workflow.call(['rate-limited'], async () => { throw new TokenDanceError(429, 'wait', 'rate_limit', 30) })))
  const enqueue = async restored => { queued++; assert.equal(restored.jobId, limited.jobId) }
  await assert.rejects(workflow.resume(limited.jobId, 'test-owner', enqueue), error => error.status === 429 && error.retryAfterSeconds === 30)
  assert.equal(queued, 0)
  assert.equal((await db.collection('paperbanana_provider_executions').findOne({ _id: limited.jobId })).state, 'blocked')
  retryTime += 30000
  const retries = await Promise.allSettled([workflow.resume(limited.jobId, 'test-owner', enqueue), workflow.resume(limited.jobId, 'test-owner', enqueue)])
  assert.equal(retries.filter(row => row.status === 'fulfilled').length, 1); assert.equal(queued, 1)
  const local = { ...task, jobId: 'mongo-local-preflight' }
  await db.collection('paperbanana_jobs').insertOne({ _id: local.jobId, userId: 'test-owner', providerCalls: [{ requestedModel: 'fixture' }] })
  await assert.rejects(workflow.run(local, async () => {
    await workflow.call(['saved-selection'], async () => ['reference-1'])
    await workflow.call(['planner'], async () => { throw tokenDanceInputError('图片数量超过当前模型限制。') })
  }))
  const localJob = await db.collection('paperbanana_jobs').findOne({ _id: local.jobId })
  assert.equal(localJob.recovery.requestState, 'not_sent'); assert.equal(localJob.recovery.billingStatus, 'prior_calls')
  assert.equal(localJob.recovery.canResume, false)
  assert.equal(await db.collection('paperbanana_provider_steps').countDocuments({ jobId: local.jobId, state: 'complete' }), 1)
  assert.equal(await db.collection('paperbanana_provider_steps').countDocuments({ jobId: local.jobId, state: 'unknown' }), 0)
  await assert.rejects(workflow.resume(local.jobId, 'test-owner', () => assert.fail('invalid inputs must not be replayed')))
  await service.eraseUserData('test-owner'); await workflow.remove('test-owner')
  for (const name of ['paperbanana_tokendance_connections', 'paperbanana_tokendance_flows', 'paperbanana_tokendance_payments', 'paperbanana_tokendance_payment_keys', 'paperbanana_provider_executions', 'paperbanana_provider_steps', 'paperbanana_provider_step_chunks']) assert.equal(await db.collection(name).countDocuments({}), 0)
  console.log(JSON.stringify({ mongo: 'real isolated MongoDB', provider: 'fixtures only', passed: ['one-use exchange', 'encrypted storage', 'unique active order', 'TTL indexes', 'fresh-client nested-step recovery', 'concurrent resume CAS', 'retryAt gate before enqueue', 'local validation preserves checkpoints without unknown charge or replay', 'account erasure'], planned, rendered, paymentPosts }))
} finally {
  await client.db(database).dropDatabase().catch(() => {})
  await client.close()
}
