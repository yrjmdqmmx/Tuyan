import assert from 'node:assert/strict'
import test from 'node:test'

test('isolated benchmark image runtime supports Bailian async models without MongoDB', async t => {
  const originalFetch = globalThis.fetch
  let posts = 0, polls = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (init?.method === 'POST' && url.includes('/services/aigc/text2image/image-synthesis')) {
      posts++
      return Response.json({ output: { task_id: 'bench-bailian-task-1' } })
    }
    if (url.includes('/api/v1/tasks/bench-bailian-task-1')) {
      polls++
      return Response.json({ output: { task_status: 'FAILED', code: 'FixtureStop', message: 'fixture-stopped-after-poll' } })
    }
    throw new Error(`unexpected fetch: ${init?.method || 'GET'} ${url}`)
  }) as typeof fetch
  t.after(() => { globalThis.fetch = originalFetch })

  const runtime = await import('../src/image-runtime-entry.js')
  await assert.rejects(
    () => runtime.callImageModel('bailian', 'wan2.2-t2i-plus', 'fixture-key', 'draw a chart', '16:9'),
    /fixture-stopped-after-poll/,
  )
  assert.equal(posts, 1)
  assert.equal(polls, 1)
})
