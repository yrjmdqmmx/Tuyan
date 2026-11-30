import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {readFileSync} from 'node:fs'
import {tokenDanceCatalogResponse} from '../../../test-support/tokendance-catalog.mjs'
import {createRefineRuntime} from '../../../test-support/refine-runtime.mjs'

const cases = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/new-models-20261130.json',import.meta.url),'utf8'))
const workspace = {workspaceId:'offline',region:'cn-beijing'}

test('November 30 admission dispatches every reviewed text role through its exact channel', async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  const runtime = await createRefineRuntime({startServer:false})
  t.after(()=>runtime.close())
  const calls: {url:string; body:any}[] = []
  runtime.legacy.configureRuntimeFetch(async (url:any, options:any) => {
    if (url === 'https://tokendance.space/gateway/v1/models') return tokenDanceCatalogResponse('2026-11-30')
    assert.equal(options.method,'POST')
    const body = JSON.parse(options.body)
    calls.push({url:String(url),body})
    if (String(url).endsWith('/responses')) return Response.json({output:[{type:'message',content:[{type:'output_text',text:'visible'}]}]})
    if (String(url).endsWith('/messages')) return Response.json({content:[{type:'text',text:'visible'}]})
    if (new URL(String(url)).pathname.endsWith(':generateContent')) return Response.json({candidates:[{content:{parts:[{text:'visible'}]}}]})
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
  })
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+runtime.image.toString('base64'),width:120,height:80,size:runtime.image.length}
  for (const row of cases.filter((row:any) => !row.output.includes('image'))) {
    const {provider,id} = row
    calls.length = 0
    const roles = provider !== 'tokenhub' && row.input.includes('image') ? ['main','vision'] : ['main']
    for (const role of roles) {
      const result = role === 'main'
        ? await runtime.legacy.callTextModel(provider,id,'fixture','system','user',[],{bailian:workspace})
        : await runtime.legacy.callVisionModel(provider,id,'fixture','method','caption',[image],undefined,undefined,undefined,workspace)
      assert.equal(result,'visible',id)
      const {url,body} = calls.at(-1)!
      if (provider === 'gemini') {
        assert.ok(url.includes('/models/'+id+':generateContent'))
        assert.equal(body.generationConfig?.temperature,undefined)
        assert.ok(body.contents[0].parts.some((p:any)=>role==='main' ? p.text : p.inlineData))
      } else {
        if (provider === 'bailian' && id !== 'qwen4-max') assert.equal(url,'https://offline.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions')
        if (provider === 'runware') {assert.equal(url,'https://api.runware.ai/v1/chat/completions');assert.equal(body.stream,true)}
        assert.equal(body.model,id)
        assert.ok(url.endsWith(provider==='openai' ? '/responses' : provider==='anthropic' ? '/messages' : '/chat/completions'))
        if (role==='vision') assert.match(JSON.stringify(body),/input_image|image_url|"type":"image"/)
      }
    }
    assert.equal(calls.length,roles.length,id)
  }
})

test('November 30 image choices produce legal wire sizes and one submission per drawing', async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T14:00:00+08:00'))
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  let checkpoint:any
  r.legacy.configureProviderWorkflow({...r.workflow!, active:()=>true, key:async()=>'fixture',
    call:async(_descriptor:any, execute:any)=>execute(), record:async()=>{},
    pending:async()=>checkpoint, checkpoint:async(value:any)=>{checkpoint=value},
  })
  const resultUrl = 'https://fixture.invalid/drawing.png'
  const workspace = {workspaceId:'offline',region:'cn-beijing'}
  const viduOrigin = 'https://offline.cn-beijing.maas.aliyuncs.com'
  const posts: any[] = []
  let taskPath = ''
  r.legacy.configureRuntimeFetch(async (url:string, init:RequestInit) => {
    if (url === 'https://tokendance.space/gateway/v1/models') return tokenDanceCatalogResponse('2026-11-30')
    if (url === resultUrl) return new Response(new Uint8Array(r.output), {headers:{'Content-Type':'image/png'}})
    if (init.method === 'GET') {
      assert.equal(url, taskPath)
      if (url.startsWith(viduOrigin)) return Response.json({output:{task_status:'SUCCEEDED', choices:[{message:{content:[{image:resultUrl}]}}]}})
      return Response.json({data:[{status:'succeeded',outputs:[{type:'image',url:resultUrl}]}]})
    }
    const body = JSON.parse(String(init.body))
    posts.push(body)
    if (url === 'https://api.runware.ai/v1') return Response.json({data:[{taskUUID:body[0].taskUUID,imageURL:resultUrl}]})
    if (url === viduOrigin + '/api/v1/services/aigc/image-generation/generation') {
      assert.equal(new Headers(init.headers).get('X-DashScope-Async'),'enable')
      taskPath = viduOrigin + '/api/v1/tasks/test-id'
      return Response.json({output:{task_id:'test-id'}})
    }
    if (url === 'https://tokendance.space/gateway/ark/v3/images/generations') return Response.json({data:[{b64_json:r.output.toString('base64')}]})
    assert.match(url,/^https:\/\/tokendance\.space\/gateway\/kling\/v2\/(long-)?image-generation$/)
    taskPath = url + '/test-id'
    return Response.json({data:{id:'test-id'}})
  })
  const source = 'data:image/png;base64,' + r.image.toString('base64')
  for (const row of cases.filter((row:any) => row.output.includes('image'))) {
    const {provider,id} = row
    const precise = id === 'ideogram:4.6@precise-edit'
    const long = id.endsWith('long-image')
    const choices = precise ? [['auto','auto']] : long ? [['auto','1K'],['auto','2K']] :
      id.includes('kling') ? [['1:1','2K'],['16:9','4K'],['3:4','2K']] : [['1:1','1K'],['16:9','2K'],['3:4','2K']]
    if (precise) {
      await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','edit','auto','','auto',true), /source image|原图/)
      assert.equal(posts.length,0)
    }
    for (const [ratio,tier] of choices) {
      posts.length = 0
      checkpoint = undefined
      const output = await r.legacy.callImageModel(provider,id,'fixture','drawing',ratio,precise ? source : '',tier,true,undefined,undefined,undefined,workspace)
      assert.ok(output, id)
      assert.equal(posts.length,1,id)
      const body = posts[0]
      if (provider === 'runware') {
        const [task] = body
        assert.equal(task.model,id); assert.equal(task.taskType,'imageInference')
        if (precise) {
          assert.ok(task.inputs.seedImage.startsWith('data:image/png;'))
          assert.equal(task.width,undefined); assert.equal(task.height,undefined)
        } else if (id.startsWith('ideogram')) {
          for (const n of [task.width,task.height]) assert.ok(n >= 256 && n <= 4096 && n % 32 === 0)
          assert.ok(Math.max(task.width / task.height,task.height / task.width) <= 6)
        } else {
          const dimensions:Record<string,number[]> = {'1:1':[2048,2048],'16:9':[5440,3072],'3:4':[1760,2336]}
          assert.deepEqual([task.width,task.height],dimensions[ratio])
        }
      } else if (provider === 'bailian') {
        assert.equal(body.model,id);assert.equal(body.parameters.size,undefined)
        assert.equal(body.parameters.resolution,tier);assert.equal(body.parameters.aspect_ratio,ratio)
      } else if (id.startsWith('kling')) {
        assert.equal(body.model_name,id);assert.deepEqual(body.contents,[{type:'prompt',text:'drawing'}])
        assert.deepEqual(body.settings,long ? {skill:'webpage',resolution:tier.toLowerCase()} : {n:1,resolution:tier.toLowerCase(),aspect_ratio:ratio})
      } else {
        assert.equal(body.model,id); assert.equal(body.output_format,'png')
        const [w,h] = body.size.split('x').map(Number)
        assert.ok(w*h >= 921600 && w*h <= 8294400); assert.ok(Math.max(w/h,h/w) <= 16)
      }
      if (provider === 'tokendance' && id.startsWith('kling')) {
        // A resumed task reads its previous ID without submitting a second drawing.
        assert.equal(checkpoint.taskId,'test-id')
        const resumed = await r.legacy.callImageModel(provider,id,'fixture','drawing',ratio,'',tier,true)
        assert.ok(resumed)
        assert.equal(posts.length,1)
        checkpoint = {provider, model:id, state:{submitting:true}}
        await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','drawing',ratio,'',tier,true), /核对原可灵任务/)
        assert.equal(posts.length,1)
      }
      posts.length = 0
    }
  }
  const preciseId = 'ideogram:4.6@precise-edit'
  const wide = await sharp({create:{width:8193,height:128,channels:3,background:'#fff'}}).jpeg().toBuffer()
  await assert.rejects(r.legacy.callImageModel('runware',preciseId,'fixture','edit','auto',
    'data:image/jpeg;base64,' + wide.toString('base64'),'auto',true), /8192/)
  assert.equal(posts.length,0)
  const longId = 'kling-image-4.0-long-image'
  for (const [provider,id,ratio,tier,original] of [
    ['runware',preciseId,'16:9','auto',source], ['runware','klingai:kling-image@4.0','1:1','8K',''],
    ['tokendance',longId,'16:9','1K',''], ['tokendance','seedream-5.5','1:1','4K',''],
    ['bailian','vidu/viduq3.1-fast_reference2image','1:1','512',''],
  ]) {
    await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','drawing',ratio,original,tier,true,undefined,undefined,undefined,workspace), /size|support|inherits the source aspect ratio|尺寸|继承/)
    assert.equal(posts.length,0,id)
  }

})
