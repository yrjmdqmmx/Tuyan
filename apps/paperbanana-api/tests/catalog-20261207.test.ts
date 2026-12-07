import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { callExtendedImageChannel, type ImageChannelCheckpoint, type ImageChannelTransport } from '../../../packages/api/src/image-channel-adapters.js'
import { resolveImageSize } from '../../../packages/types/src/image-size-contract.js'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'

const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const { models } = read('../../../test-support/fixtures/catalog-20261207.json')
const tokenDance = read('../../../config/tokendance/catalog.json').models
const imageSizes = read('../../../config/image-size-contracts.json')
const noon = Date.parse('2026-12-07T12:00:00+08:00')
const workspace = {workspaceId:'offline',region:'cn-beijing'}

test('December 7 text and vision admissions use exact API IDs without Together retention or sharing controls', async context => {
  context.mock.method(Date, 'now', () => noon)
  const runtime = await createRefineRuntime({startServer:false})
  context.after(() => runtime.close())
  const calls: {url:string; body:any; headers:Headers}[] = []
  runtime.legacy.configureRuntimeFetch(async (url:string, options:RequestInit) => {
    if (url === 'https://tokendance.space/gateway/v1/models') return Response.json({data:tokenDance})
    assert.equal(options.method,'POST')
    const body = JSON.parse(String(options.body))
    calls.push({url,body,headers:new Headers(options.headers)})
    if (url.endsWith('/messages')) return Response.json({content:[{type:'text',text:'visible'}]})
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
  })
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+runtime.image.toString('base64'),width:120,height:80,size:runtime.image.length}
  for (const {provider,id,input,output} of models) {
    if (output.includes('image')) continue
    for (const vision of input.includes('image') ? [false,true] : [false]) {
      const count = calls.length
      const result = vision
        ? await runtime.legacy.callVisionModel(provider,id,'fixture','method','caption',[image],undefined,undefined,undefined,workspace)
        : await runtime.legacy.callTextModel(provider,id,'fixture','system','user',[],{bailian:workspace})
      assert.equal(result,'visible',provider+'/'+id)
      assert.equal(calls.length,count+1,id)
      const {url,body,headers} = calls[count]
      assert.equal(body.model,id,provider)
      assert.ok(url.endsWith('/chat/completions'),url)
      if (vision) assert.match(JSON.stringify(body),/image_url|"type":"image"/)
      if (provider==='together') {
        assert.equal(url,'https://api.together.ai/v1/chat/completions')
        assert.notEqual(body.stream,true)
        assert.doesNotMatch(JSON.stringify([body,[...headers.keys()]]),/retention|zdr|data[_-]?sharing/i)
        assert.deepEqual(Object.keys(body).sort(),['messages','model'])
        if (!vision) assert.deepEqual(body.messages,[{role:'system',content:'system'},{role:'user',content:'user'}])
        else {
          assert.deepEqual(body.messages.map((message:any)=>message.role),['system','user'])
          assert.match(body.messages[0].content,/^You are the Reference Image Analyst for 图研\./)
          const [prompt] = body.messages[1].content
          assert.match(prompt.text,/Methodology Section:\nmethod[\s\S]*Figure Caption:\ncaption/)
          assert.deepEqual(body.messages[1].content,[{type:'text',text:prompt.text},{type:'image_url',image_url:{url:image.url}}])
        }
      }
    }
  }
})

test('December 7 image admissions use exact operation URLs, sizes and single-submission recovery', async context => {
  context.mock.method(Date,'now',()=>noon)
  const runtime = await createRefineRuntime({startServer:false})
  context.after(()=>runtime.close())
  const base64 = runtime.image.toString('base64')
  const source = {base64,dataUrl:'data:image/png;base64,'+base64,mimeType:'image/png'}
  for (const {provider,id,output} of models) {
    if (!output.includes('image')) continue
    for (const editing of [false,true]) {
      let pending:ImageChannelCheckpoint|undefined, now=noon, posts=0
      const resultUrl='https://fixture.invalid/output.png', polling='https://api.bfl.ai/v1/get_result?id=offline'
      const resolution = editing && provider==='ideogram' ? 'auto' : '2K'
      const ratio = editing && provider==='ideogram' ? 'auto' : '1:1'
      const operation = editing ? 'editing' : 'generation'
      const profile = imageSizes.routes[`${provider}/${id}`]?.[operation]
      assert.ok(imageSizes.profiles[profile], `Missing ${operation} size contract for ${provider}/${id}`)
      const size = resolveImageSize(imageSizes.profiles[profile], ratio, resolution)
      const io:ImageChannelTransport = {pending:async()=>pending,checkpoint:async value=>{pending=value},now:()=>now,sleep:async ms=>{now+=ms},pollIntervalMs:1,pollTimeoutMs:500,
        publicSource:async()=>{throw Error('Unexpected upload')}, json:response=>response.json(),validate:value=>value,
        download:async url=>{assert.equal(url,resultUrl);return base64},request:async(url,init,_label,attempts)=>{
          if ((init.method ?? 'GET')==='GET') {assert.equal(url,polling);return Response.json({status:'Ready',result:{sample:resultUrl}})}
          assert.equal(init.method,'POST'); assert.equal(attempts,1); posts++
          if (provider==='bfl') {
            assert.equal(url,'https://api.bfl.ai/v1/flux-3.1-image')
            assert.deepEqual(JSON.parse(String(init.body)),{prompt:'figure',aspect_ratio:'1:1',resolution:'2k',...(editing?{images:[base64]}:{})})
            return Response.json({id:'offline',polling_url:polling})
          }
          assert.equal(url,`https://api.ideogram.ai/v2/image/${editing?'precise-edit':'generate'}/ideogram-4-6`)
          const form = init.body as FormData
          assert.equal(form.get('prompt'),'figure'); assert.equal(form.get('num_images'),'1'); assert.equal(form.get('async'),'false')
          assert.equal(form.get('size'),editing?null:'2048x2048'); assert.equal(form.has('image'),editing)
          if (editing) assert.equal(Buffer.from(await (form.get('image') as Blob).arrayBuffer()).toString('base64'),base64)
          return Response.json({data:[{url:resultUrl}]})
        }}
      const request = {provider,model:id,apiKey:'fixture',prompt:'figure',aspectRatio:ratio,resolution,size,source:editing?source:null}
      assert.equal(await callExtendedImageChannel(request,io),base64)
      assert.equal(await callExtendedImageChannel(request,io),base64)
      assert.equal(posts,1,id)
    }
  }
})
