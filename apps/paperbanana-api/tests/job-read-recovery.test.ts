import test from 'node:test'
import assert from 'node:assert/strict'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'
import {postInMemory} from './helpers/in-memory-http.js'
import {createServer} from '../src/server.js'
import {createProviderWorkflow} from '../src/provider-workflow.js'
import {createTokenDanceService} from '../src/tokendance-service.js'
import {memoryDb} from '../../../test-support/memory-db.mjs'

test('Core verifies the asserted owner before reconciliation and seven-day signing', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  const jobs = r.db.collection('paperbanana_jobs')
  const jobId = 'job-read-test'
  await jobs.insertOne({_id:jobId,user_id:'owner',status:'running',resultImages:[{objectKey:'fixture.png'}]})
  let reconciles = 0, signs = 0
  const workflow = createProviderWorkflow({db:r.db as any, service:createTokenDanceService({db:r.db as any})})
  t.mock.method(workflow,'reconcile',async () => {
    reconciles++
    await jobs.updateOne({_id:jobId}, {$set:{status:'failed'}})
  })
  r.legacy.configureProviderWorkflow(workflow)
  const bucket = (globalThis as any).__refineTestCloud.storage.bucket()
  t.mock.method(bucket,'getDownloadUrl', (_key: string, ttl:number) => { signs++; assert.equal(ttl,604800);return 'signed' })
  const gatewayToken = process.env.PAPERBANANA_GATEWAY_TOKEN!
  const server = createServer({handler:r.legacy.default, config:{gatewayToken,adminTransportToken:'test-admin',serviceName:'test',version:'test'},
    readinessProbe:async()=>({ready:true}),healthSnapshot:()=>({ready:true}),logger:{info(){},warn(){},error(){}}})
  const read = (headers:Record<string,string>) => postInMemory(server,'/paperbanana-api',
    {action:'getJob',jobId, userId:'owner',isAdmin:true,jobReadPrincipal:{isAdmin:true}}, {'x-paperbanana-gateway-token':gatewayToken,...headers})
  assert.equal((await read({})).status,403)
  assert.equal((await read({'x-paperbanana-auth-user-id':'another'})).status,403)
  assert.equal((await read({'x-paperbanana-auth-user-id':'another','x-paperbanana-admin-user-id':'another'})).status,403)
  assert.equal((await read({'x-paperbanana-guest-owner':'guest:another'})).status,403)
  assert.equal(reconciles,0);assert.equal(signs,0)
  const own = await read({'x-paperbanana-auth-user-id':'owner'})
  assert.equal(own.body.job.status,'failed')
  assert.equal(signs,1);assert.equal(reconciles,1)
  const admin = await read({'x-paperbanana-auth-user-id':'admin','x-paperbanana-admin-user-id':'admin','x-paperbanana-admin-transport-token':'test-admin'})
  assert.equal(admin.status,200);assert.equal(signs,2)
  await jobs.updateOne({_id:jobId}, {$set:{user_id:'guest:original'}})
  const guest = await read({'x-paperbanana-guest-owner':'guest:original'})
  assert.equal(guest.status,200);assert.equal(signs,3)
})

test('Bailian resumes its encrypted task after a poll interruption with exactly one paid submission', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  const task = {jobId:'bailian-restart', kind:'create', body:{userId:'owner', provider:'bailian'}, routeSecrets:{bailian:'fixture'}}
  const job = r.db.collection('paperbanana_jobs')
  await job.insertOne({_id:task.jobId,userId:'owner',status:'running'})
  const secret = Buffer.alloc(32, 17).toString('base64')
  let posts = 0, polls = 0, result
  let persisted: Record<string, any[]> = {}
  const collections = ['paperbanana_jobs', 'paperbanana_provider_steps', 'paperbanana_provider_executions']
  r.legacy.configureRuntimeFetch(async (url: string, init: RequestInit = {}) => {
    if (init.method === 'POST') { posts++;return Response.json({output:{task_id:'remote-original'}}) }
    if (url.endsWith('/tasks/remote-original')) {
      polls++
      if (polls === 1) {
        // Capture exactly what a process killed while waiting for this GET
        // leaves behind, before any graceful error handling can run.
        persisted = Object.fromEntries(await Promise.all(collections.map(async name => [name, await r.db.collection(name).find({}).toArray()])))
        return Response.json({error:'poll unavailable'}, {status:403})
      }
      return Response.json({output:{task_status:'SUCCEEDED',results:[{url:'https://fixture.example/image.png'}]}})
    }
    assert.equal(url,'https://fixture.example/image.png');return new Response(new Uint8Array(r.output))
  })
  const run = () => r.legacy.callImageModel('bailian','wan2.2-t2i-plus','fixture','drawing','1:1','','1K',true)
  const first = createProviderWorkflow({db:r.db as any, service:createTokenDanceService({db:r.db as any, secret})})
  r.legacy.configureProviderWorkflow(first)
  await first.prepare(task)
  await assert.rejects(first.run(task, async () => { await run() }), {pollOnly:true})
  const restartDb = memoryDb(persisted)
  const step = await restartDb.collection('paperbanana_provider_steps').findOne({jobId:task.jobId})
  assert.equal(step.state,'awaiting')
  assert.ok(step.pending);assert.equal(JSON.stringify(step).includes('remote-original'),false)
  const execution = await restartDb.collection('paperbanana_provider_executions').findOne({_id:task.jobId})
  assert.equal(execution.state, 'running')
  const restarted = createProviderWorkflow({db:restartDb as any, service:createTokenDanceService({db:restartDb as any, secret}), now:() => +execution.leaseUntil + 1})
  r.legacy.configureProviderWorkflow(restarted)
  await restarted.resume(task.jobId,'owner',async restored => {
    await restarted.run(restored,async () => { result = await run() })
  })
  assert.equal(result,r.output.toString('base64'))
  assert.equal(posts,1);assert.equal(polls,2)
})

test('Plot Worker responses are cancelled as soon as their streamed JSON exceeds the byte limit', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  const previousAdmin = process.env.ADMIN_TOKEN, previousWorker = process.env.PLOT_WORKER_URL
  process.env.ADMIN_TOKEN = 'fixture-admin'
  process.env.PLOT_WORKER_URL = 'http://fixture.invalid'
  try {
    let chunks = 0, cancelled = false
    const chunk = new Uint8Array(1024 * 1024)
    r.legacy.configureRuntimeFetch(async () => new Response(new ReadableStream({
      pull(controller) { chunks++; if (chunks > 55) controller.close(); else controller.enqueue(chunk) },
      cancel() { cancelled = true },
    })))
    const result = await r.invoke({action:'pingPlotWorker',adminToken:'fixture-admin'})
    assert.equal(result.ok,false);assert.match(result.error,/Plot worker response exceeds .* byte limit/)
    assert.equal(cancelled,true);assert.ok(chunks < 55)
  } finally {
    if (previousAdmin === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = previousAdmin
    if (previousWorker === undefined) delete process.env.PLOT_WORKER_URL; else process.env.PLOT_WORKER_URL = previousWorker
  }
})
