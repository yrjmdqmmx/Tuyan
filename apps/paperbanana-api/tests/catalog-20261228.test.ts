import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileThinkingSelection, thinkingProfile } from '../../../packages/api/src/thinking.js'
import { referenceSubmissionPolicy } from '../../../packages/api/src/reference-upload.js'
import { buildAuditedTextBody } from '../../../packages/api/src/text-channel-adapters.js'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261228.json', import.meta.url), 'utf8'))
const tokenDance = JSON.parse(readFileSync(new URL('../../../config/tokendance/catalog.json', import.meta.url), 'utf8'))
const endpoints: Record<string, string> = {
  antling: 'https://api.ant-ling.com/v1/chat/completions',
  fireworks: 'https://api.fireworks.ai/inference/v1/chat/completions',
  tokendance: 'https://tokendance.space/gateway/v1/chat/completions',
}

test('December 28 chat and vision submit each exact ID once and preserve image blocks without reasoning overrides', async t => {
  const runtime = await createRefineRuntime({ startServer: false })
  t.after(() => runtime.close())
  const calls: { url: string, body: any }[] = []
  let selection: ReturnType<typeof compileThinkingSelection> | undefined
  runtime.legacy.configureProviderWorkflow({
    ...runtime.workflow!, active: () => true, key: async () => 'fixture', thinking: () => selection,
    call: async (_, execute) => execute(), pending: async () => undefined, checkpoint: async () => {}, record: async () => {},
  })
  runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
    if (url === tokenDance.apiSource) {
      assert.equal(init?.method || 'GET', 'GET')
      return Response.json({ data: tokenDance.models })
    }
    assert.equal(init.method, 'POST')
    const body = JSON.parse(String(init.body))
    calls.push({ url, body })
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } })
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'answer' } }] })
  })
  const image = { url: 'data:image/png;base64,' + runtime.image.toString('base64'), mimeType: 'image/png',
    width: 120, height: 80, size: runtime.image.length }
  for (const { provider, id, protocol } of batch.models) for (const role of ['main', 'vision'] as const) {
    const identity = { provider, modelId: id, protocol }
    const profile = thinkingProfile(provider, id, role, protocol)
    assert.equal(profile.status, 'unconfirmed', id)
    assert.deepEqual(profile.controls, [], id)
    if (provider === 'antling') for (const mode of ['enabled', 'disabled']) {
      assert.throws(() => compileThinkingSelection({ ...identity, options: { mode } }, role), { requestState: 'not_sent' })
    }
    selection = compileThinkingSelection({ ...identity, options: {} }, role)
    const before = calls.length
    const result = role === 'main'
      ? await runtime.legacy.callTextModel(provider, id, 'fixture', 'system', 'user')
      : await runtime.legacy.callVisionModel(provider, id, 'fixture', 'method', 'caption', [image])
    assert.equal(result, 'answer', id)
    assert.equal(calls.length, before + 1, id)
    const { url, body } = calls[before]
    assert.equal(url, endpoints[provider], id)
    assert.equal(body.model, id)
    for (const key of ['thinking', 'reasoning_effort', 'enable_thinking']) assert.ok(!Object.hasOwn(body, key), id)
    const content = body.messages.find((message: any) => message.role === 'user').content
    if (role === 'main') assert.equal(content, 'user', id)
    else {
      const images = content.filter((part: any) => part.type === 'image_url')
      assert.equal(images.length, 1, id)
      assert.equal(images[0].image_url.url, image.url, id)
      assert.ok(content.some((part: any) => part.type === 'text' && part.text.length > 0), id)
    }
  }
  assert.equal(calls.length, 8)
})

test('Ling 3.3 accepts at most three JPEG or PNG references and rejects unsupported inputs locally', () => {
  const provider = 'antling', model = 'Ling-3.3-flash'
  const policy = referenceSubmissionPolicy(provider, model)
  assert.deepEqual(policy.mimeTypes, ['image/png', 'image/jpeg'])
  assert.equal(policy.maxCount, 3)
  const build = (urls: string[]) => buildAuditedTextBody({ provider, model, apiKey: 'fixture', system: 's', user: 'u', images: urls.map(url => ({ url })) })
  const png = 'data:image/png;base64,cG5n'
  assert.equal(build([png, png, png]).model, model)
  for (const urls of [[png, png, png, png], ['data:video/mp4;base64,eA=='], ['data:image/webp;base64,eA=='], ['https://example.invalid/image.png']]) {
    assert.throws(() => build(urls), { requestState: 'not_sent', localInputFailure: true })
  }
})
