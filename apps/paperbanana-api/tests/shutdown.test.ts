import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { createGracefulShutdown } from '../src/shutdown.js'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('graceful shutdown stops admission and drains tracked jobs before closing runtime resources', async () => {
  const calls: string[] = []
  let releaseDrain!: () => void
  const drain = new Promise<void>((resolve) => { releaseDrain = resolve })
  const shutdown = createGracefulShutdown({
    server: {
      close(callback: (error?: Error) => void) {
        calls.push('server.close')
        callback()
      },
    },
    stopAdmission() { calls.push('admission.stop') },
    async drainJobs() { calls.push('jobs.drain'); await drain },
    async closeRuntime() { calls.push('runtime.close') },
    logger: { info() {}, warn() {}, error() {} },
    forceExit() { assert.fail('force exit must not run on first signal') },
  })

  const completion = shutdown('SIGTERM')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, ['admission.stop', 'server.close', 'jobs.drain'])

  releaseDrain()
  await completion
  assert.deepEqual(calls, ['admission.stop', 'server.close', 'jobs.drain', 'runtime.close'])
})

test('SIGTERM closes idle HTTP/1.1 sockets and waits for the in-flight response', {timeout:5000}, async t => {
  const active = Promise.withResolvers<http.ServerResponse>()
  const server = http.createServer((req, res) => {
    if (req.url === '/active') active.resolve(res)
    else res.end('ready')
  })
  server.keepAliveTimeout = 60000
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const {port} = server.address() as import('node:net').AddressInfo
  const agent = new http.Agent({keepAlive:true})
  t.after(() => { agent.destroy(); server.closeAllConnections(); server.close() })
  function get(path:string) {
    return new Promise<string>((resolve,reject) => {
      const req = http.get({host:'127.0.0.1',port,path,agent}, res => {
        let data=''
        res.setEncoding('utf8').on('data',chunk=>{data+=chunk}).on('end',()=>resolve(data)).on('error',reject)
      })
      req.on('error',reject)
    })
  }
  const inFlight = get('/active'), response = await active.promise
  assert.equal(await get('/ready'), 'ready')
  const idleSocket = Object.values(agent.freeSockets).flat()[0]!
  const idleClosed = once(idleSocket,'close')
  const calls:string[]=[]
  const shutdown = createGracefulShutdown({
    server:{close(cb){calls.push('close');server.close(cb)},closeIdleConnections(){calls.push('idle');server.closeIdleConnections()}},
    stopAdmission(){}, async drainJobs(){calls.push('drain')}, async closeRuntime(){calls.push('runtime')},
    logger:{info(){},warn(){},error(){}},forceExit(){assert.fail('unexpected forced exit')},
  })
  const done = shutdown('SIGTERM')
  await idleClosed
  assert.deepEqual(calls,['close','idle'])
  response.end('complete')
  assert.equal(await inFlight,'complete')
  await done
  assert.deepEqual(calls.slice(-2),['drain','runtime'])
})

test('a second termination signal requests a force exit without closing Mongo under the first drain', async () => {
  let releaseDrain!: () => void
  const forced: number[] = []
  const shutdown = createGracefulShutdown({
    server: { close(callback: (error?: Error) => void) { callback() } },
    stopAdmission() {},
    async drainJobs() { await new Promise<void>((resolve) => { releaseDrain = resolve }) },
    async closeRuntime() {},
    logger: { info() {}, warn() {}, error() {} },
    forceExit(code) { forced.push(code) },
  })

  const completion = shutdown('SIGTERM')
  await new Promise((resolve) => setImmediate(resolve))
  void shutdown('SIGINT')
  assert.deepEqual(forced, [1])
  releaseDrain()
  await completion
})

test('shutdown still drains jobs and closes runtime if listener close reports an error', async () => {
  const calls: string[] = []
  const shutdown = createGracefulShutdown({
    server: { close(callback: (error?: Error) => void) { calls.push('server.close'); callback(new Error('close failed')) } },
    stopAdmission() { calls.push('admission.stop') },
    async drainJobs() { calls.push('jobs.drain') },
    async closeRuntime() { calls.push('runtime.close') },
    logger: { info() {}, warn() {}, error() {} },
    forceExit() {},
  })

  await assert.rejects(shutdown('SIGTERM'), /close failed/)
  assert.deepEqual(calls, ['admission.stop', 'server.close', 'jobs.drain', 'runtime.close'])
})

test('service composition configures Core admission, cached health, and tracked shutdown hooks', () => {
  const source = fs.readFileSync(path.join(packageRoot, 'src/main.ts'), 'utf8')
  assert.match(source, /core\.configureJobAdmission\(config\.admission\)/)
  assert.match(source, /createProviderEgress\(config\.providerEgress\)/)
  assert.match(source, /core\.configureRuntimeFetch\(providerEgress\.fetch\)/)
  assert.match(source, /providerEgress,/)
  assert.match(source, /readinessProbeTimeoutMs: config\.readinessProbeTimeoutMs/)
  assert.match(source, /healthSnapshot,/)
  assert.match(source, /closeRuntime: closeAll/)
  assert.match(source, /stopAdmission: coreLifecycle\.stop/)
  assert.match(source, /drainJobs: coreLifecycle\.drain/)
  assert.match(source, /createGracefulShutdown\(/)
})
