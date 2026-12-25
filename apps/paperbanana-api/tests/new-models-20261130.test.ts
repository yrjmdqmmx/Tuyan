import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {pngFixtureDecision} from './helpers/png-review-fixture.js'
import {readFileSync} from 'node:fs'
import {tokenDanceCatalogResponse} from '../../../test-support/tokendance-catalog.mjs'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'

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
      id.includes('kling') ? [['1:1','2K'],['16:9','4K'],['3:4','2K'],['21:9','8K']] : [['1:1','1K'],['16:9','2K'],['3:4','2K']]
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
          const dimensions:Record<string,number[]> = {'1:1':[2048,2048],'16:9':[5440,3072],'3:4':[1760,2336],'21:9':[12544,5302]}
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
    ['runware',preciseId,'16:9','auto',source], ['runware','ideogram:4.6@0','1:1','8K',''],
    ['runware','ideogram:4.6@0','1:1','8K',source],
    ['tokendance','kling-image-4.0','1:1','8K',source], ['tokendance',longId,'auto','8K',''],
    ['tokendance',longId,'16:9','1K',''], ['tokendance','seedream-5.5','1:1','4K',''],
    ['bailian','vidu/viduq3.1-fast_reference2image','1:1','512',''],
  ]) {
    await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','drawing',ratio,original,tier,true,undefined,undefined,undefined,workspace), /size|support|inherits the source aspect ratio|尺寸|继承/)
    assert.equal(posts.length,0,id)
  }

})

test('Kling 8K returns full-size output and keeps reference limits and BYOK usage', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-30T14:00:00+08:00'))
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  const posts: any[] = []
  const records: any[] = []
  let checkpoint: any
  r.legacy.configureProviderWorkflow({...r.workflow!, active:() => true, key:async () => 'fixture',
    call:async (_:any, execute:any) => execute(), record:async (usage:any) => { records.push(usage) },
    pending:async () => checkpoint, checkpoint:async (value:any) => { checkpoint = value },
  })
  const resultUrl = 'https://fixture.invalid/kling-output'
  const raster = (width:number, height:number) => sharp({create:{width,height,channels:3,background:'#eee'}})
  let result: Buffer
  r.legacy.configureRuntimeFetch(async (url:string, init:RequestInit) => {
    if (url === resultUrl) return new Response(new Uint8Array(result))
    if (url.endsWith('/gateway/v1/models')) return tokenDanceCatalogResponse('2026-11-30')
    if (url.endsWith('/image-generation/mock')) return Response.json({data:[{status:'succeeded',outputs:[{type:'image',url:resultUrl}]}]})
    const body = JSON.parse(String(init.body))
    posts.push(body)
    if (url === 'https://api.runware.ai/v1') return Response.json({data:[{taskUUID:body[0].taskUUID,imageURL:resultUrl,cost:0.16}]})
    assert.equal(url,'https://tokendance.space/gateway/kling/v2/image-generation')
    return Response.json({data:{id:'mock'}})
  })
  const runware = 'klingai:kling-image@4.0'
  const source = 'data:image/png;base64,' + (await raster(300,300).png().toBuffer()).toString('base64')
  const wireSizes: Record<string, number[]> = {
    '1:1':[8192,8192], '3:2':[9984,6656], '2:3':[6656,9984], '4:3':[9344,7040],
    '3:4':[7040,9344], '9:16':[6144,10880], '16:9':[10880,6144], '21:9':[12544,5302],
  }
  for (const [ratio, dimensions] of Object.entries(wireSizes)) {
    result = await raster(dimensions[0],dimensions[1]).png().toBuffer()
    for (const original of ['',source]) {
      checkpoint = undefined
      const output = await r.legacy.callImageModel('runware',runware,'fixture','drawing',ratio,original,'8K')
      assert.equal(output, result.toString('base64'))
      const [task] = posts.at(-1)
      assert.deepEqual([task.width,task.height],dimensions)
      assert.deepEqual(task.inputs?.referenceImages, original ? [source] : undefined)
      assert.equal(task.includeCost,true)
    }
  }
  assert.equal(posts.length,16)
  const usage = records.at(-1)
  assert.deepEqual(usage.reportedCost,{amount:0.16,currency:'USD',source:'provider-response'})
  assert.equal(usage.estimatedCost,null)
  assert.deepEqual(usage.publicPrice.quote.rates.filter((r:any) => r.unit === 'output').map((r:any) => r.amount),[0.063,0.094,0.157])

  result = await raster(10880,6144).jpeg().toBuffer()
  checkpoint = undefined
  const output = await r.legacy.callImageModel('tokendance','kling-image-4.0','fixture','drawing','16:9','','8K')
  const {format,width,height} = await sharp(Buffer.from(output,'base64')).metadata()
  assert.deepEqual([format,width,height],['png',10880,6144])
  assert.deepEqual(posts.at(-1).settings,{resolution:'8k',aspect_ratio:'16:9',n:1})

  checkpoint = undefined
  for (const [w,h] of [[299,300],[300,751],[751,300]]) {
    const invalid = 'data:image/png;base64,' + (await raster(w,h).png().toBuffer()).toString('base64')
    await assert.rejects(r.legacy.callImageModel('runware',runware,'fixture','drawing','1:1',invalid,'8K'),/像素、比例或大小限制/)
  }
  const tooManyRefs = Array.from({length:3}, (_,i) => ({objectKey:`ref-${i}`,purpose:'style'}))
  const edit = {inputs:{version:1,references:tooManyRefs},references:tooManyRefs.map(() => ({
    mimeType:'image/png',dataUrl:source,base64:source.split(',')[1],
  }))}
  await assert.rejects(r.legacy.callImageModel('runware',runware,'fixture','drawing','1:1',source,'8K',true,undefined,undefined,edit),/最多接收 2 张辅助参考图/)
  for (const [provider,id] of [['tokendance','kling-image-4.0-long-image'],['runware','klingai:kling-image@3'],
    ['openrouter','fixture/image'],['custom','kling-image-4.0'],['openai','gpt-image-2']]) {
    await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','drawing','1:1','','8K'), /size contract|resolution/)
  }
  assert.equal(posts.length,17)
})

test('an admitted 8K PNG job delivers the original and reviews an observer-sized copy', async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T14:00:00+08:00'))
  const r = await createRefineRuntime({startServer:false})
  t.after(() => r.close())
  let checkpoint: any
  r.legacy.configureProviderWorkflow({...r.workflow!, active:() => true, key:async () => 'fixture',
    run:async (_:any, execute:any) => execute(), scope:async (_:string, execute:any) => execute(),
    call:async (_:any, execute:any) => execute(), record:async () => {},
    pending:async () => checkpoint, checkpoint:async (value:any) => { checkpoint = value },
  })
  const original = await sharp({create:{width:8192,height:8192,channels:3,background:'#fff'}}).png().toBuffer()
  const resultUrl = 'https://fixture.invalid/review.png'
  const calls: string[] = []
  r.legacy.configureRuntimeFetch(async (url:string, init:RequestInit) => {
    if (url === resultUrl) return new Response(new Uint8Array(original))
    if (url.endsWith('/models')) return Response.json({data:[]})
    const wire = JSON.parse(String(init.body))
    if (url === 'https://api.runware.ai/v1') {
      calls.push('image')
      return Response.json({data:[{taskUUID:wire[0].taskUUID,imageURL:resultUrl}]})
    }
    const review = JSON.stringify(wire).includes('PNG visual review')
    calls.push(review ? 'review' : 'plan')
    const content = review ? pngFixtureDecision(wire) : 'Draw a scientific workflow with clear labels for input, analysis and output.'
    return Response.json({output_text:content,choices:[{message:{content}}]})
  })
  // This Runware scenario is international. Keep the exact 8K original.
  const screens: string[] = []
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'https://fixture.invalid/v1/moderation/prompt')
    const body=JSON.parse(String(init.body))
    screens.push(body.prompt)
    return Response.json({...body,object:'moderation_result',id:'mod-'+screens.length,decision:'allow'})
  })
  for (const [key,value] of Object.entries({CREEM_API_BASE_URL:'https://fixture.invalid',CREEM_API_KEY:'fixture',CREEM_MODERATION_ENABLED:'true'})) {
    const old = process.env[key]
    process.env[key]=value
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old})
  }
  const edition=process.env.SITE_EDITION
  process.env.SITE_EDITION='global'
  t.after(()=>{ if(edition===undefined) delete process.env.SITE_EDITION; else process.env.SITE_EDITION=edition })
  const created = await r.invoke({action:'createJob',provider:'openai',configurationMode:'advanced',
    apiKeys:{openai:'fixture',runware:'fixture'},modelRoutes:{main:{accessProvider:'openai',modelId:'gpt-5.6-sol'},
      image:{accessProvider:'runware',modelId:'klingai:kling-image@4.0'}},visionMode:'none',
    methodContent:'Input connects to analysis and output.',caption:'Workflow',outputFormat:'png',imageSize:'8K',
    aspectRatio:'1:1',pipelineMode:'planner_critic',retrievalSetting:'none',numCandidates:1,maxCriticRounds:1})
  assert.equal(created.code,0,created.error)
  await r.legacy.drainJobAdmission()
  const {job} = await r.invoke({action:'getJob',jobId:created.jobId})
  assert.equal(job.status,'succeeded',job.error)
  assert.deepEqual(calls,['plan','image','review'])
  assert.equal(screens.length, 3)
  assert.match(screens[1],/scientific workflow/)
  const [delivered] = job.resultImages
  assert.equal(delivered.review.status,'passed')
  assert.deepEqual(r.objects.get(delivered.objectKey)?.bytes,original)
})
