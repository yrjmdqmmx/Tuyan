import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileThinkingSelection, thinkingProfile } from '../../../packages/api/src/thinking.js'
import sharp from 'sharp'
import { BAILIAN_ASYNC_IMAGE_URL, BAILIAN_TASK_PREFIX } from '../src/bailian-image-task.js'
import { assertImageWireSize } from '../../../packages/api/src/image-wire-sizes.js'
import { assertChannelRequest, auditedChannelContract } from '../../../packages/api/src/audited-channel-contracts.js'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261231.json', import.meta.url), 'utf8'))
const tokenDance = JSON.parse(readFileSync(new URL('../../../config/tokendance/catalog.json', import.meta.url), 'utf8'))
const endpoints: Record<string, string> = {
  kimi: 'https://api.moonshot.cn/v1/chat/completions',
  tokenhub: 'https://tokenhub.tencentmaas.com/v1/chat/completions',
  ark: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
  iflytek: 'https://maas-api.cn-huabei-1.xf-yun.com/v2/chat/completions',
  siliconflow: 'https://api.siliconflow.cn/v1/chat/completions',
  novita: 'https://api.novita.ai/v3/openai/chat/completions',
  runware: 'https://api.runware.ai/v1/chat/completions',
  fireworks: 'https://api.fireworks.ai/inference/v1/chat/completions',
  tokendance: 'https://tokendance.space/gateway/v1/chat/completions',
}

test('December 31 chat and vision submit each exact ID once and preserve image blocks without reasoning overrides', async t => {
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
  const objectKey = 'private-image.png'
  runtime.objects.set(objectKey, {bytes:runtime.image, mimeType:'image/png'})
  const stored = {...image, objectKey, url:'https://private.invalid/never-send'}
  for (const { provider, id, protocol } of batch.models.slice(0,12)) for (const role of ['main', 'vision'] as const) {
    if (id === 'amazon:ergo@0' && role === 'vision') continue
    const identity = { provider, modelId: id, protocol }
    const profile = thinkingProfile(provider, id, role, protocol)
    assert.equal(profile?.status, provider === 'siliconflow' ? 'unsupported' : 'unconfirmed', id)
    assert.deepEqual(profile.controls, [], id)
    if (provider === 'siliconflow') for (const mode of ['enabled', 'disabled']) {
      assert.throws(() => compileThinkingSelection({ ...identity, options: { mode } }, role), { requestState: 'not_sent' })
    }
    selection = compileThinkingSelection({ ...identity, options: {} }, role)
    const before = calls.length
    const inline = id === 'kimi-k3.2-flash' && (provider === 'kimi' || provider === 'tokenhub')
    const result = role === 'main'
      ? await runtime.legacy.callTextModel(provider, id, 'fixture', 'system', 'user', inline ? [stored] : [])
      : await runtime.legacy.callVisionModel(provider, id, 'fixture', 'method', 'caption', [inline ? stored : image])
    assert.equal(result, 'answer', id)
    assert.equal(calls.length, before + 1, id)
    const { url, body } = calls[before]
    assert.equal(url, endpoints[provider], id)
    assert.equal(body.model, id)
    for (const key of ['thinking', 'reasoning_effort', 'enable_thinking']) assert.ok(!Object.hasOwn(body, key), id)
    const content = body.messages.find((message: any) => message.role === 'user').content
    assert.doesNotMatch(JSON.stringify(body), /private\.invalid|private-image\.png/)
    if (provider === 'kimi') assert.deepEqual([body.temperature,body.top_p], [undefined,undefined])
    if (role === 'main' && !inline) assert.equal(content, 'user', id)
    else {
      const images = content.filter((part: any) => part.type === 'image_url')
      assert.equal(images.length, 1, id)
      assert.equal(images[0].image_url.url, image.url, id)
      assert.ok(content.some((part: any) => part.type === 'text' && part.text.length > 0), id)
    }
  }
  assert.equal(calls.length, 23)
})

test('nine retired selections fail before discovery or submission and leave saved IDs intact', async t => {
  const r = await createRefineRuntime({ startServer: false })
  t.after(() => r.close())
  let requests = 0
  r.legacy.configureRuntimeFetch(async () => { requests++; throw new Error('network forbidden') })
  for (const { key, image } of batch.removed) {
    const [provider, modelId] = key.split('/')
    assert.equal(auditedChannelContract(provider, modelId), undefined, key)
    assert.equal(thinkingProfile(provider, modelId, image ? 'image' : 'main', image ? 'novita-images-json' : 'openai-chat-completions'), undefined, key)
    const run = () => image
      ? r.legacy.callImageModel(provider, modelId, 'fixture', 'diagram', '1:1')
      : r.legacy.callTextModel(provider, modelId, 'fixture', 'system', 'user')
    await assert.rejects(run, {businessCode:'MODEL_UNAVAILABLE', message:/原型号已不可用，请重新选择/}, key)
    assert.equal(r.legacy.normalizeModelName(provider, modelId), modelId)
  }
  assert.equal(requests, 0)
})

test('December 31 image routes preserve operation, dimensions and reference count with a single offline submission', async t => {
  const r = await createRefineRuntime({ startServer:false })
  t.after(() => r.close())
  const url = 'https://generated.invalid/offline.png'
  const base64 = (await sharp(r.image).resize(512,512).png().toBuffer()).toString('base64')
  const source = 'data:image/png;base64,' + base64
  const posts: {url:string, body:any}[] = []
  const checkpoints: any[] = []
  r.legacy.configureProviderWorkflow({...r.workflow!, active:()=>true, call:async(_,fn)=>fn(),
    pending:async()=>undefined, checkpoint:async value=>{checkpoints.push(value)}, record:async()=>{}})
  r.legacy.configureRuntimeFetch(async (endpoint:string, init:RequestInit={}) => {
    if (endpoint === url) return new Response(new Uint8Array(r.output), {headers:{'Content-Type':'image/png'}})
    if (endpoint === BAILIAN_TASK_PREFIX + 'task-fixture') {
      assert.equal(init.method, 'GET')
      assert.deepEqual(checkpoints.at(-1), {provider:'bailian',model:'qwen-image-3.5',taskId:'task-fixture'})
      return Response.json({output:{task_id:'task-fixture',task_status:'SUCCEEDED',choices:[{message:{content:[{image:url}]}}]}})
    }
    if (endpoint === 'https://queue.fal.run/alibaba/qwen-image-3.5/requests/fixture') return Response.json({images:[{url}]})
    assert.equal(init.method, 'POST', endpoint)
    const body = JSON.parse(String(init.body))
    posts.push({url:endpoint, body})
    if (endpoint === BAILIAN_ASYNC_IMAGE_URL) {
      assert.equal(new Headers(init.headers).get('x-dashscope-async'), 'enable')
      return Response.json({output:{task_id:'task-fixture'}})
    }
    if (endpoint.startsWith('https://queue.fal.run/')) return Response.json({request_id:'fixture',status:'COMPLETED'})
    assert.equal(endpoint, 'https://api.runware.ai/v1')
    return Response.json({data:[{taskUUID:body[0].taskUUID,imageURL:url}]})
  })
  const draw = (provider:string, id:string, count:number) => {
    const references = Array.from({length:count-1},()=>({mimeType:'image/png',dataUrl:source,base64}))
    const edit = count > 1 ? {references,inputs:{version:1,references:references.map((_,i)=>({objectKey:'ref'+i,purpose:'style'}))}} : undefined
    return r.legacy.callImageModel(provider,id,'fixture','draw','1:1',count ? source : '','1K',true,undefined,undefined,edit)
  }
  for (const {provider, id} of batch.models.slice(12)) {
    const limit = provider === 'bailian' ? 1 : id.endsWith('text-to-image') ? 0 : id.startsWith('tencent:') ? 5 : 10
    const counts = new Set([...(id.endsWith('/edit') ? [] : [0]), ...(limit ? [1,limit] : [])])
    for (const count of counts) {
      const before = posts.length
      await draw(provider, id, count)
      assert.equal(posts.length, before + 1, id)
      const {url:endpoint,body} = posts[before]
      if (provider === 'bailian') {
        assert.equal(endpoint, BAILIAN_ASYNC_IMAGE_URL)
        assert.equal(body.model, id)
        assert.deepEqual(body.parameters, {size:'1024*1024',n:1,watermark:false})
        assert.equal(JSON.stringify(body).includes('negative_prompt'), false)
        assert.deepEqual(body.input.messages[0].content.filter((v:any)=>v.image),count ? [{image:source}] : [])
      } else if (provider === 'fal') {
        assert.equal(endpoint, 'https://queue.fal.run/' + id)
        assert.deepEqual(body, {prompt:body.prompt, image_size:{width:1024,height:1024}, output_format:'png',num_images:1,
          ...(count ? {image_urls:Array(count).fill(source)} : {})})
        assert.match(body.prompt, /draw/)
      } else {
        assert.equal(endpoint, 'https://api.runware.ai/v1')
        assert.equal(body.length, 1)
        const [task] = body
        assert.deepEqual([task.taskType,task.model,task.width,task.height], ['imageInference',id,1024,1024])
        assert.deepEqual(task.inputs?.referenceImages, count ? Array(count).fill(source) : undefined)
        const contract = auditedChannelContract(provider,id)
        for (const [width,height] of [[4096,4096],[256,2560],[128,512],[1025,1024]]) {
          if (width === 1025 && limit === 10) continue
          assert.throws(()=>assertChannelRequest(contract,{...task,width,height}), {requestState:'not_sent'})
        }
      }
    }
    const before = posts.length
    if (id.endsWith('/edit')) await assert.rejects(draw(provider,id,0))
    if (limit > 1) await assert.rejects(draw(provider,id,limit+1))
    assert.equal(posts.length,before,id)
  }
})

test('fal Qwen 3.5 boundaries are pixel area and ratio, not independent side lengths', () => {
  for (const id of ['alibaba/qwen-image-3.5/edit','alibaba/qwen-image-3.5/text-to-image']) {
    const check = (width:number,height:number) => assertImageWireSize('fal',id,{image_size:{width,height}})
    for (const [w,h] of [[512,512],[2048,2048],[2048,256],[256,2048]]) check(w,h)
    for (const [w,h] of [[511,512],[2048,2049],[2049,256],[256,2049],[0,512]]) assert.throws(()=>check(w,h))
  }
})
