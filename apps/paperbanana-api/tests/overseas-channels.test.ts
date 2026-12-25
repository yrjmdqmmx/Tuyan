import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'
import { OVERSEAS_TEXT_ENDPOINT, OVERSEAS_IMAGE_ENDPOINT, type RunwareReceipt, type ZenMuxReceipt } from '../../../packages/api/src/overseas-channels.mjs'
import { callZenMuxChat, callRunwareOverseasImage } from '../src/overseas-channels.js'
import { DIRECT_ELIGIBLE_HOSTS, HONG_KONG_ELIGIBLE_HOSTS, isOfficialEgressHost } from '../src/provider-route-policy.js'

const opus = 'anthropic/claude-opus-5.6'
const nano = 'google:gemini-nano-banana@3'
const flare = 'openai:gpt-image@2.6-flare'
const assetURL = 'https://images.example.org/result.png'
const inline = 'data:image/png;base64,iVBORw0KGgo='
const apiKey = randomUUID()
const textRequest = {model:opus, apiKey, prompt:'Describe the diagram.'}
const imageRequest = {model:nano, apiKey, prompt:'Draw a diagram.'}
const chatResponse = {
  id:'fixture-chat', model:opus, choices:[{finish_reason:'stop', message:{content:'Figure A', reasoning_content:'Analysis'}}],
  usage:{prompt_tokens:10, completion_tokens:40, total_tokens:50, cost:'0.000152'},
}

test('ZenMux uses the Singapore policy and Runware retains its existing eligibility', () => {
  assert.equal(isOfficialEgressHost('zenmux.ai'),true)
  assert.equal(isOfficialEgressHost('www.zenmux.ai'),false)
  assert.equal(DIRECT_ELIGIBLE_HOSTS.includes('zenmux.ai'),false)
  assert.equal(HONG_KONG_ELIGIBLE_HOSTS.includes('zenmux.ai'),false)
  assert.equal(isOfficialEgressHost('runware.ai'),true)
  assert.equal(isOfficialEgressHost('api.runware.ai'),true)
  assert.equal(HONG_KONG_ELIGIBLE_HOSTS.includes('api.runware.ai'),true)
})

test('ZenMux posts once to the fixed endpoint, with inline vision, bounded output and exact receipts', async () => {
  for (const [model,maxTokens,probe,expected] of [
    [opus,undefined,false,8192], ['openai/gpt-6.3-astra',50000,false,32768], ['openai/gpt-6.2-astra',50000,false,32768],
    ['openai/gpt-6-luna',512,false,512],
    ['google/gemini-helium',24,false,2048], ['anthropic/claude-sonnet-5.6',24,false,4096],
    [opus,24,false,4096], ['anthropic/claude-opus-5.5',24,false,24],
    ['google/gemini-4-carbon',24,false,2048], ['google/gemini-4-neon',24,false,2048],
    ['google/gemini-4-hydrogen',24,false,2048], ['google/gemini-4-neon',24,true,24],
  ] as const) {
    const records:ZenMuxReceipt[] = []
    let calls = 0
    const result = await callZenMuxChat({...textRequest, model:'zenmux:' + model, maxTokens, allowSmallMaxTokensForProbe:probe, system:'Inspect', images:[inline]}, {
      fetch:async (url,init) => {
        calls++
        assert.equal(url,OVERSEAS_TEXT_ENDPOINT)
        assert.equal(init.method,'POST')
        assert.equal(init.redirect,'error')
        const body = JSON.parse(String(init.body))
        assert.deepEqual(body,{model,stream:false,max_tokens:expected,messages:[
          {role:'system',content:'Inspect'}, {role:'user',content:[{type:'text',text:textRequest.prompt},{type:'image_url',image_url:{url:inline}}]},
        ]})
        return Response.json({...chatResponse, model})
      },
      record:async r => { records.push(r) },
    })
    assert.equal(calls,1)
    assert.deepEqual([result.text,result.reasoning,result.rawModel],['Figure A','Analysis',model])
    assert.deepEqual(records,[result.receipt])
    assert.equal(result.receipt.modelId,model)
    assert.deepEqual(result.receipt.reportedCost,{costUsd:'0.000152',costNanoUsd:152000,costMicroUsdCeil:152})
  }
})

test('ZenMux rejects unsupported models, invalid bearer or prompt, and remote or malformed images before transport', async () => {
  for (const values of [{model:'unsupported'}, {prompt:'  '}, {apiKey:'bad\r\nvalue'}, {apiKey:' '}, {maxTokens:-1},
    {images:[assetURL]}, {images:['data:text/html;base64,QQ==']}, {images:['data:image/png;base64,Y!']}, {images:['data:image/png;base64,A']}]) {
    await assert.rejects(callZenMuxChat({...textRequest,...values},{fetch:async()=>assert.fail('unexpected POST'), record:async()=>assert.fail('unexpected receipt')}),
      {requestState:'not_sent'})
  }
})

test('ZenMux records inline usage before reporting truncated, empty, or unsuccessful responses', async () => {
  for (const [reason,content,status] of [['length','',200], ['content_filter','incomplete',200], ['stop','  ',200], ['stop','',403], ['stop','',500]] as const) {
    let calls = 0
    const receipts:ZenMuxReceipt[] = []
    await assert.rejects(callZenMuxChat(textRequest,{
      fetch:async () => { calls++; return Response.json({...chatResponse,choices:[{finish_reason:reason,message:{content}}]}, {status}) },
      record:async receipt => { receipts.push(receipt) },
    }),status === 200 ? /INCOMPLETE_OUTPUT/ : new RegExp('HTTP ' + status))
    assert.equal(calls,1)
    assert.equal(receipts.length,1)
    assert.equal(receipts[0].reportedCost?.costMicroUsdCeil,152)
  }
  let calls = 0
  await assert.rejects(callZenMuxChat(textRequest,{
    fetch:async()=>{calls++; throw new DOMException('timed out','TimeoutError')}, record:async()=>assert.fail(),
  }),{name:'TimeoutError'})
  assert.equal(calls,1)
})

type ImageIO = Parameters<typeof callRunwareOverseasImage>[1]
type Task = {taskUUID:string; taskType:string; [field:string]:any}
const usage = {promptTokens:11,completionTokens:42,totalTokens:53,promptTokensDetails:{textTokens:6,imageTokens:5},
  completionTokensDetails:{imageTokens:35,reasoningTokens:7,textTokens:0}}
const output = (taskUUID:string, overrides:Record<string,unknown> = {}) =>
  Response.json({data:[{taskUUID,imageUUID:'output-id',imageURL:assetURL,seed:12,usage,cost:0.0413235,...overrides}]})
function runwareFixture(respond:(task:Task)=>Response) {
  let saved:Awaited<ReturnType<ImageIO['pending']>>
  const tasks:Task[] = [], events:string[] = [], receipts:RunwareReceipt[] = []
  const io:ImageIO = {
    pending:async()=>saved,
    checkpoint:async value=>{ assert.equal(saved,undefined); saved=structuredClone(value); events.push('checkpoint') },
    fetch:async(url,init)=>{
      assert.equal(url,OVERSEAS_IMAGE_ENDPOINT)
      assert.equal(init.redirect,'error')
      assert.equal(init.method,'POST')
      assert.equal(new Headers(init.headers).get('authorization') === 'Bearer ' + apiKey,true)
      const batch = JSON.parse(String(init.body))
      assert.equal(batch.length,1)
      const task = batch[0]
      assert.equal(task.taskUUID,saved?.taskUUID,'UUID must already be durable')
      if (task.taskType === 'getResponse') assert.deepEqual(task,{taskUUID:saved?.taskUUID,taskType:'getResponse'})
      events.push(task.taskType)
      tasks.push(task)
      return respond(task)
    },
    record:async receipt=>{receipts.push(receipt); events.push('record')},
    assets:{request:async input=>{
      events.push('asset')
      assert.equal(input.url,assetURL)
      assert.equal(input.method,'GET')
      assert.equal(input.kind,'asset')
      assert.equal(input.headers,undefined)
      return {status:200,headers:new Headers({'content-type':'image/png'}),bytes:new Uint8Array([1,2,3])}
    }},
    pollIntervalMs:0,
  }
  return {io,tasks,events,receipts}
}

test('Runware Nano Banana 3 generates and edits in 1K, 2K and 4K with inline cost and usage', async () => {
  for (const imageSize of ['1K','2K','4K']) for (const kind of ['generate','edit'] as const) {
    const f = runwareFixture(task=>output(task.taskUUID))
    const result = await callRunwareOverseasImage({...imageRequest, kind, imageSize,
      ...(kind === 'edit' ? {referenceImages:[inline],maskImage:inline} : {})},f.io)
    assert.deepEqual(f.events,['checkpoint','imageInference','record','asset'])
    const [task] = f.tasks
    assert.deepEqual(task,{taskUUID:result.receipt.requestId,taskType:'imageInference',model:nano,positivePrompt:imageRequest.prompt,
      deliveryMethod:'async',outputType:'URL',outputFormat:'PNG',numberResults:1,includeCost:true,includeUsage:true,resolution:imageSize,
      ...(kind === 'edit' ? {inputs:{referenceImages:[inline],maskImage:inline}} : {})})
    assert.equal(result.mimeType,'image/png')
    assert.equal(result.imageURL,assetURL)
    assert.deepEqual(result.bytes,Buffer.from([1,2,3]))
    assert.equal(result.receipt.usage?.reasoningTokens,7)
    assert.equal(result.receipt.reportedCost?.costNanoUsd,41323500)
  }
  const sized = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest, imageSize:'1K', aspectRatio:'16:9'},sized.io)
  assert.deepEqual([sized.tasks[0].width,sized.tasks[0].height,sized.tasks[0].resolution],[1344,756,undefined])
})

test('Runware GPT-Image Flare edit uses dimensions and sync falls back to polling its original UUID', async () => {
  for (const ack of [{status:'processing'},{}]) {
    const f = runwareFixture(task=>task.taskType === 'imageInference' ? Response.json({data:[{taskUUID:task.taskUUID,...ack}]}) : output(task.taskUUID))
    const result = await callRunwareOverseasImage({...imageRequest, deliveryMethod:'sync',model:flare,kind:'edit',imageSize:'2K',
      aspectRatio:'16:9',referenceImages:[inline],maskImage:inline},f.io)
    assert.deepEqual(f.events,['checkpoint','imageInference','getResponse','record','asset'])
    assert.equal(f.tasks[0].deliveryMethod,'sync')
    assert.deepEqual([f.tasks[0].width,f.tasks[0].height,f.tasks[0].resolution],[2048,1152,undefined])
    assert.equal(result.receipt.requestId,f.tasks[0].taskUUID)
  }
})

test('Runware resumes a lost acknowledgement exclusively by querying the checkpoint', async () => {
  let polls = 0
  const f = runwareFixture(task=>{
    if (task.taskType === 'imageInference') throw new TypeError('acknowledgement lost')
    if (++polls === 1) return Response.json({data:[{taskUUID:task.taskUUID,status:'processing'}]})
    return output(task.taskUUID)
  })
  await assert.rejects(callRunwareOverseasImage(imageRequest,f.io),{pollOnly:true})
  await assert.rejects(callRunwareOverseasImage({...imageRequest,model:flare},f.io),/CHECKPOINT_MISMATCH/)
  assert.deepEqual(f.events,['checkpoint','imageInference'])
  await callRunwareOverseasImage(imageRequest,f.io)
  assert.deepEqual(f.events,['checkpoint','imageInference','getResponse','getResponse','record','asset'])
  assert.equal(new Set(f.tasks.map(task=>task.taskUUID)).size,1)
})

test('a rejected status query can resume without reclassifying or repeating the paid call',async()=>{
  let firstPoll = true
  const f=runwareFixture(task=>{
    if (task.taskType === 'imageInference') return Response.json({data:[{status:'processing'}]})
    if (firstPoll) { firstPoll=false; return new Response(null,{status:429}) }
    return output(task.taskUUID)
  })
  await assert.rejects(callRunwareOverseasImage(imageRequest,f.io),{pollOnly:true,requestState:'unknown'})
  await callRunwareOverseasImage(imageRequest,f.io)
  assert.deepEqual(f.events,['checkpoint','imageInference','getResponse','getResponse','record','asset'])
})

test('Runware enforces expanded model constraints for FLUX 3.1, Kling 4.0, Grok Imagine 2.0 and GPT-Image 2.5', async () => {
  const fluxMasked = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'bfl:flux@3.1-image',referenceImages:Array(9).fill(inline),maskImage:inline},fluxMasked.io)
  assert.equal(fluxMasked.tasks[0].resolution,'1K')
  assert.equal(Object.hasOwn(fluxMasked.tasks[0],'includeUsage'),false)
  assert.equal(fluxMasked.tasks[0].inputs.referenceImages.length,9)

  const fluxUnmasked = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'bfl:flux@3.1-image',referenceImages:Array(10).fill(inline)},fluxUnmasked.io)
  assert.equal(fluxUnmasked.tasks[0].inputs.referenceImages.length,10)

  const klingDefault = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'klingai:kling-image@4.0'},klingDefault.io)
  assert.equal(klingDefault.tasks[0].resolution,'2K')
  assert.equal(Object.hasOwn(klingDefault.tasks[0],'settings'),false)
  assert.equal(Object.hasOwn(klingDefault.tasks[0],'includeUsage'),false)

  const klingRatio = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'klingai:kling-image@4.0',imageSize:'2K',aspectRatio:'16:9'},klingRatio.io)
  assert.deepEqual([klingRatio.tasks[0].width,klingRatio.tasks[0].height,klingRatio.tasks[0].resolution],[2720,1536,undefined])

  const grokDefault = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'xai:grok-imagine@image-2.0'},grokDefault.io)
  assert.deepEqual([grokDefault.tasks[0].width,grokDefault.tasks[0].height,grokDefault.tasks[0].resolution],[1024,1024,undefined])

  const gpt25 = runwareFixture(task=>output(task.taskUUID))
  await callRunwareOverseasImage({...imageRequest,model:'openai:gpt-image@2.5-flare',imageSize:'1K',aspectRatio:'16:9'},gpt25.io)
  assert.equal(gpt25.tasks[0].includeUsage,true)
  assert.deepEqual([gpt25.tasks[0].width,gpt25.tasks[0].height],[1088,608])
})

test('Runware rejects unsupported edit, size, mask and source inputs before checkpointing',async()=>{
  for (const values of [{model:'unknown'}, {kind:'edit' as const}, {model:'recraft:v4.1-pro@0',kind:'edit' as const,referenceImages:[inline]},
    {referenceImages:Array(15).fill(inline)}, {model:flare,imageSize:'4K'}, {model:'ideogram:4.6@0',imageSize:'4K',referenceImages:[inline]},
    {model:'google:nano-banana@2.1',maskImage:inline,referenceImages:[inline]}, {maskImage:inline},
    {model:'bfl:flux@3.1-image',referenceImages:Array(10).fill(inline),maskImage:inline},
    {model:'klingai:kling-image@4.0',imageSize:'1K'}, {model:'klingai:kling-image@4.0',referenceImages:[inline],maskImage:inline},
    {model:'xai:grok-imagine@image-2.0',imageSize:'4K'}, {model:'xai:grok-imagine@image-2.0',referenceImages:Array(6).fill(inline)},
    {model:'openai:gpt-image@2.5-flare',outputFormat:'SVG'},
    {referenceImages:['http://invalid.example.org/src']}, {outputFormat:'PDF'}, {aspectRatio:'21:0'}]) {
    const f = runwareFixture(()=>assert.fail())
    await assert.rejects(callRunwareOverseasImage({...imageRequest,...values},f.io),{requestState:'not_sent'})
    assert.deepEqual(f.events,[])
  }
  const f = runwareFixture(()=>assert.fail())
  f.io.checkpoint=async()=>{throw new Error('storage unavailable')}
  await assert.rejects(callRunwareOverseasImage(imageRequest,f.io),/storage unavailable/)
  assert.deepEqual(f.tasks,[])
})

test('Runware validates strict HTTPS result URLs and never downloads failed or mismatched tasks', async () => {
  for (const url of ['http://images.example.org/a','https://name@images.example.org/a','https:images.example.org/a','data:text/plain,invalid']) {
    const f = runwareFixture(task=>output(task.taskUUID,{imageURL:url}))
    await assert.rejects(callRunwareOverseasImage(imageRequest,f.io),/INVALID_IMAGE_URL/)
    assert.deepEqual(f.events,['checkpoint','imageInference','record'])
    assert.equal(f.receipts[0].imageURL,null)
    assert.equal(f.receipts[0].reportedCost?.costNanoUsd,41323500)
  }
  for (const response of [Response.json({errors:[{code:'invalidTask'}]}),output(randomUUID()),new Response('',{status:403})]) {
    const f = runwareFixture(()=>response)
    await assert.rejects(callRunwareOverseasImage(imageRequest,f.io),/TASK_FAILED|MISMATCH|HTTP 403/)
    assert.deepEqual(f.events,['checkpoint','imageInference'])
  }
})

test('Runware preserves literal numeric USD before JSON rounding and records it before download failure', async () => {
  const f=runwareFixture(task=>new Response('{"data":[{"taskUUID":' + JSON.stringify(task.taskUUID) +
    ',"imageURL":' + JSON.stringify(assetURL) + ',"cost":9007199.254740991}]}'))
  f.io.assets.request = async () => { assert.equal(f.receipts.length,1); throw new Error('unavailable asset') }
  await assert.rejects(callRunwareOverseasImage({...imageRequest,model:'recraft:v4-pro@vector'},f.io),{message:'RUNWARE_IMAGE_DOWNLOAD_FAILED',pollOnly:true})
  assert.equal(f.tasks[0].outputFormat,'SVG')
  assert.equal(Object.hasOwn(f.tasks[0],'includeUsage'),false)
  assert.equal(f.receipts[0].reportedCost?.costNanoUsd,Number.MAX_SAFE_INTEGER)
})

test('Core dispatches both text and reference vision with inline bytes while keeping ZenMux out of the public registry', async t => {
  const runtime = await createRefineRuntime({startServer:false})
  t.after(()=>runtime.close())
  runtime.legacy.configureRuntimeFetch(async()=>Response.json({data:[]}))
  const registry = await runtime.invoke({action:'modelRegistry'})
  assert.equal(registry.code,0)
  assert.ok(registry.providers.bailian)
  assert.equal(Object.hasOwn(registry.providers,'zenmux'),false)
  assert.ok(!registry.providers.runware.models.some((entry:{id:string})=>entry.id===flare),'managed-only Runware models stay out of public BYOK')
  assert.equal((await runtime.invoke({action:'modelRegistry',provider:'zenmux'})).code,400)

  const records:ZenMuxReceipt[] = []
  runtime.legacy.configureProviderWorkflow({call:async (_descriptor:unknown,fn:()=>unknown)=>fn(),
    record:async (receipt:ZenMuxReceipt)=>{records.push(receipt)}} as any)
  runtime.objects.set('fixture-reference',{bytes:runtime.image,mimeType:'image/png'})
  const reference = {mimeType:'image/png',url:'https://private.example.org/must-stay-local',objectKey:'fixture-reference'}
  let posts = 0
  runtime.legacy.configureRuntimeFetch(async (url,init)=>{
    posts++
    assert.equal(url,OVERSEAS_TEXT_ENDPOINT)
    const content = JSON.parse(init.body).messages.at(-1).content
    assert.equal(content[1].image_url.url,'data:image/png;base64,' + runtime.image.toString('base64'))
    return Response.json(chatResponse)
  })
  assert.equal(await runtime.legacy.callTextModel('zenmux',opus,apiKey,'system','prompt',[reference]),'Figure A')
  assert.equal(await runtime.legacy.callVisionModel('zenmux',opus,apiKey,'method','caption',[reference]),'Figure A')
  await assert.rejects(runtime.legacy.callImageModel('zenmux',opus,apiKey,'prompt','1:1'),{requestState:'not_sent'})
  assert.equal(posts,2)
  assert.deepEqual(records.map(r=>r.reportedCost?.costMicroUsdCeil),[152,152])
})
