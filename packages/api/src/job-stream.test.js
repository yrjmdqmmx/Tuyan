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
