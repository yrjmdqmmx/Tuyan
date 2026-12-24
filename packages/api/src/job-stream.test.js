import assert from 'node:assert/strict'
import test from 'node:test'
import { readJobStream } from './job-stream.js'
import { subscribeJobStream } from './jobs.js'

test('SDK streams fragmented UTF-8 frames and authenticates workspace requests', async (t) => {
  const events = ['snapshot', 'stage', 'done']
  const bytes = new TextEncoder().encode(
    ': keepalive\n\n' +
      events
        .map(
          (event) =>
            'event: ' +
            event +
            '\r\ndata: ' +
            JSON.stringify({
              id: '图',
              status: 'running',
              sourceCode: { language: 'dot', content: 'digraph{}' }
            }) +
            '\r\n\r\n'
        )
        .join('')
  )
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/jobs/sample/stream')
    assert.equal(init.credentials, 'include')
    assert.equal(init.headers['X-Workspace-Account'], 'owner')
    return new Response(
      new ReadableStream({
        start(controller) {
          for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
          controller.close()
        }
      }),
      { headers: { 'content-type': 'text/event-stream' } }
    )
  })
  const seen = []
  const job = await subscribeJobStream('/paperbanana-api', 'sample', {
    accountId: 'owner',
    onSnapshot: (j) => seen.push(j.id),
    onUpdate: (j) => seen.push(j.id),
    onDone: (j) => seen.push(j.id)
  })
  assert.deepEqual(seen, ['图', '图', '图'])
  assert.equal(job.sourceCode.language, 'dot')
})

test('SDK reports incomplete streams so callers can resume polling', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(': keepalive\n\n', { headers: { 'content-type': 'text/event-stream' } })
  )
  const errors = []
  await assert.rejects(
    readJobStream('', { onError: (e) => errors.push(e) }, (x) => x),
    /ended before completion/
  )
  assert.equal(errors.length, 1)
})

test('idle half-open SSE aborts the transport and signals polling fallback once', async t => {
  let signal, cancelled = false
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    signal = init.signal
    return new Response(new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(': heartbeat\n\n')) },
      cancel() { cancelled = true }
    }), { headers: { 'content-type': 'text/event-stream' } })
  })
  const errors = []
  await assert.rejects(readJobStream('', { idleTimeoutMs: 20, onError: e => errors.push(e) }), /idle timeout/)
  assert.equal(signal.aborted, true)
  assert.equal(cancelled, true)
  assert.equal(errors.length, 1)
})

test('byte limit applies before parsing, including complete multibyte frames and unterminated lines', async t => {
  const frame = 'event: done\ndata: {"id":"中文"}\n\n'
  let payload = frame
  t.mock.method(globalThis, 'fetch', async () => new Response(payload, { headers: { 'content-type': 'text/event-stream' } }))
  for (payload of [frame, '中'.repeat(12)]) {
    await assert.rejects(readJobStream('', { maxFrameBytes: frame.length }, () => assert.fail()), /too large/)
  }
  payload = ': beat\n\n'.repeat(10) + frame
  assert.deepEqual(await readJobStream('', { maxFrameBytes: Buffer.byteLength(frame) }, x => x), { id: '中文' })
})
