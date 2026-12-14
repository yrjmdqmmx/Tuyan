import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { assertChannelRequest, auditedChannelContract } from '../../../packages/api/src/audited-channel-contracts.js'
import { PROVIDER_EGRESS_HEADERS_TIMEOUT_MS, PROVIDER_EGRESS_BODY_TIMEOUT_MS } from '../src/provider-egress.js'
import { compileThinkingSelection } from '../../../packages/api/src/thinking.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261214.json', import.meta.url),'utf8'))
const textEndpoints: Record<string,string> = {
  openai:'https://api.openai.com/v1/responses',
  runware:'https://api.runware.ai/v1/chat/completions',
  bailian:'https://offline.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
  tokenhub:'https://tokenhub.tencentmaas.com/v1/chat/completions',
  iflytek:'https://maas-api.cn-huabei-1.xf-yun.com/v2/chat/completions',
  together:'https://api.together.ai/v1/chat/completions',
}

test('December 14 text and vision routes preserve channel identity, Astra efforts and Ling defaults', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  const calls: {url:string,body:any}[] = []
  let snapshot: ReturnType<typeof compileThinkingSelection> | undefined
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,thinking:()=>snapshot,call:async(_,execute)=>execute(),record:async()=>{}})
  r.legacy.configureRuntimeFetch(async (url:string,init:RequestInit) => {
    assert.equal(init.method,'POST')
    const body = JSON.parse(String(init.body))
    calls.push({url,body})
    if (url === textEndpoints.openai) return Response.json({status:'completed',output_text:'visible'})
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
  })
  const bailian = {workspaceId:'offline',region:'cn-beijing'}
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+r.image.toString('base64'),width:120,height:80,size:r.image.length}
  for(const {provider,id,input,output} of batch.models) {
    if(output.includes('image')) continue
    const astra = id.endsWith('6.3-astra')
    const protocol = provider === 'openai' ? 'openai-responses' : provider === 'bailian' ? 'bailian-openai-chat' : 'openai-chat-completions'
    const route = {provider,modelId:id,protocol}
    for (const vision of input.includes('image') ? [false,true] : [false]) {
      const role = vision ? 'vision' : 'main'
      if (astra) assert.throws(()=>compileThinkingSelection({...route,options:{effort:'none'}},role))
      for(const effort of astra ? [undefined,'low','medium','high','xhigh','max'] : [undefined]) {
        snapshot = compileThinkingSelection({...route,options:effort?{effort}:{}},role)
        const before = calls.length
        const answer = vision ? await r.legacy.callVisionModel(provider,id,'fixture','method','caption',[image],undefined,undefined,undefined,bailian)
          : await r.legacy.callTextModel(provider,id,'fixture','system','user',[],{bailian})
        assert.equal(answer,'visible',id)
        assert.equal(calls.length,before+1,id)
        const {url,body} = calls[before]
        assert.equal(url,textEndpoints[provider],id)
        assert.equal(body.model,id)
        if(vision) assert.match(JSON.stringify(body),/input_image|image_url/,id)
        if(astra) assert.equal(provider==='openai'?body.reasoning?.effort:body.reasoning_effort,effort)
        if(provider==='bailian') assert.ok(['thinking','enable_thinking','reasoning_effort'].every(key=>!Object.hasOwn(body,key)))
      }
    }
  }
})

test('all December 14 retirements are rejected before discovery, key lookup or provider transport', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  let calls = 0
  r.legacy.configureRuntimeFetch(async()=>{calls++;throw new Error('unexpected transport')})
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,key:async()=>{calls++;throw new Error('unexpected key lookup')}})
  const legacy = r.legacy as typeof r.legacy & {resolveModelRouting(body:Record<string,unknown>):unknown}
  assert.equal(batch.removed.length,19)
  for(const {key,replacement} of batch.removed){
    const provider = key.split('/')[0], id = key.slice(provider.length+1)
    const expected = {businessCode:'MODEL_UNAVAILABLE',requestState:'not_sent',replacement,message:/原型号已不可用，请重新选择/}
    const saved = provider==='tokendance'
      ? {provider,mainModelName:'qwen3.8-flash',imageModelName:id,outputFormat:'png',imageSize:'8K',visionMode:'none'}
      : {provider,mainModelName:id,outputFormat:'svg',visionMode:'none'}
    const original = structuredClone(saved)
    assert.throws(()=>legacy.resolveModelRouting(saved),expected,key)
    assert.deepEqual(saved,original)
    const call = provider==='tokendance' ? r.legacy.callImageModel(provider,id,'fixture','draw','auto','','1K',true)
      : r.legacy.callTextModel(provider,id,'fixture','system','user')
    await assert.rejects(call,expected,key)
    assert.equal(calls,0,key)
  }
})

test('Nano Banana 3 rejects mixed or unlisted Runware sizes and keeps the required 8K timeout',()=>{
  assert.ok(PROVIDER_EGRESS_HEADERS_TIMEOUT_MS >= 300_000)
  assert.ok(PROVIDER_EGRESS_BODY_TIMEOUT_MS >= 300_000)
  const model='google:gemini-nano-banana@3'
  const contract=auditedChannelContract('runware',model)
  const base={taskType:'imageInference',taskUUID:'412f3a76-08bf-473c-af47-cbf889751ac4',model,positivePrompt:'draw'}
  const size={width:22528,height:2816}
  assert.doesNotThrow(()=>assertChannelRequest(contract,{...base,...size}))
  for(const resolution of ['1K','2K','4K','8K']) assert.doesNotThrow(()=>assertChannelRequest(contract,{...base,resolution}))
  for(const invalid of [{},{width:22528},{height:2816},{...size,resolution:'8K'},{...size,width:22527},{resolution:'512px'}]){
    assert.throws(()=>assertChannelRequest(contract,{...base,...invalid}),{localInputFailure:true,requestState:'not_sent'})
  }
})

test('Nano Banana 3 submits generation and editing through four distinct channel transports', async t=>{
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  const url = 'https://fixture.invalid/image.png'
  const source = 'data:image/png;base64,'+r.image.toString('base64')
  let result = r.output
  const posts: {endpoint:string,body:any}[] = []
  let snapshot: ReturnType<typeof compileThinkingSelection> | undefined
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,thinking:()=>snapshot,call:async(_,fn)=>fn(),
    pending:async()=>undefined,checkpoint:async()=>{},record:async()=>{}})
  r.legacy.configureRuntimeFetch(async(endpoint:string,init:RequestInit={})=>{
    if(endpoint===url) return new Response(new Uint8Array(result),{headers:{'Content-Type':'image/png'}})
    if(endpoint==='https://queue.fal.run/google/nano-banana-3/requests/fixture') return Response.json({images:[{url}]})
    assert.equal(init.method,'POST')
    const body=JSON.parse(String(init.body))
    posts.push({endpoint,body})
    if(endpoint==='https://api.runware.ai/v1') return Response.json({data:[{taskUUID:body[0].taskUUID,imageURL:url}]})
    if(endpoint==='https://api.replicate.com/v1/models/google/nano-banana-3/predictions') {
      return Response.json({id:'fixture',status:'succeeded',output:[url],urls:{get:'https://api.replicate.com/v1/predictions/fixture'}})
    }
    if(endpoint.startsWith('https://queue.fal.run/')) return Response.json({request_id:'fixture',status:'COMPLETED'})
    assert.equal(endpoint,'https://generativelanguage.googleapis.com/v1beta/interactions')
    return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'image',mime_type:'image/png',data:result.toString('base64')}]}]})
  })
  for(const {provider,id,output} of batch.models) {
    if(!output.includes('image')) continue
    const route = {provider,modelId:id,protocol:provider==='gemini'?'gemini-interactions':'provider-images'}
    const levels = provider==='replicate' ? ['high','minimal'] : ['minimal','medium','high']
    assert.throws(()=>compileThinkingSelection({...route,options:{effort:provider==='replicate'?'medium':'low'}},'image'))
    const ratios = ['auto','1:1','16:9',provider==='replicate'?'21:9':'8:1']
    for(const original of ['',source]) for(const [i,tier] of ['1K','2K','4K','8K'].entries()) {
      const ratio = ratios[i], effort = levels[i%levels.length]
      snapshot = compileThinkingSelection({...route,options:{effort}},'image')
      const before=posts.length
      assert.equal(await r.legacy.callImageModel(provider,id,'fixture','draw',ratio,original,tier,true),result.toString('base64'))
      assert.equal(posts.length,before+1,provider)
      const {body,endpoint} = posts[before]
      if(provider==='gemini'){
        assert.equal(body.model,id)
        assert.equal(body.response_format.image_size,tier)
        assert.equal(body.response_format.aspect_ratio,i?ratio:undefined)
        assert.equal(body.generation_config.thinking_level,effort)
        assert.equal(body.input.some((p:any)=>p.type==='image'),!!original)
      } else if(provider==='runware'){
        const [task]=body
        assert.equal(task.model,id)
        assert.equal(task.settings.thinkingLevel,effort)
        assert.equal(!!task.inputs?.referenceImages,!!original)
        const expected = [['1K',undefined,undefined],[undefined,2048,2048],[undefined,5440,3060],[undefined,22528,2816]]
        assert.deepEqual([task.resolution,task.width,task.height],expected[i])
      } else {
        const fal = provider==='fal', input = fal ? body : body.input
        if(fal) assert.equal(endpoint,'https://queue.fal.run/google/nano-banana-3'+(original?'/edit':''))
        else assert.equal(Object.hasOwn(body,'version'),false)
        assert.equal(input.aspect_ratio,i||fal?ratio:'match_input_image')
        assert.equal(input.resolution,tier)
        assert.equal(input.thinking_level,effort)
        assert.equal(!!input[fal?'image_urls':'image_input'],!!original)
      }
    }
    snapshot=undefined
    await r.legacy.callImageModel(provider,id,'fixture','draw','auto')
    const {body}=posts.at(-1)!
    const payload=provider==='gemini' ? body.response_format : provider==='runware' ? body[0] : provider==='replicate' ? body.input : body
    assert.equal(provider==='gemini'?payload.image_size:payload.resolution,'1K',provider)
    const before=posts.length
    for(const [ratio,tier] of [['1:1','512'],['1:1','0.5K'],['1:1','8k'],['7:3','8K'],...(provider==='replicate'?['4:1','1:4','8:1','1:8'].map(r=>[r,'8K']):[])]) {
      await assert.rejects(r.legacy.callImageModel(provider,id,'fixture','draw',ratio,'',tier,true),provider+'/'+ratio+'/'+tier)
      assert.equal(posts.length,before)
    }
  }
  snapshot=undefined
  const ultraWide = () => r.legacy.callImageModel('gemini','gemini-nano-banana-3','fixture','draw','8:1','','8K',true)
  result=await sharp({create:{width:22528,height:2816,channels:3,background:'#eee'}}).png().toBuffer()
  assert.equal(await ultraWide(),result.toString('base64'))
  for (const [width,height] of [[22529,2816],[8192,8193]]) {
    result.writeUInt32BE(width,16)
    result.writeUInt32BE(height,20)
    await assert.rejects(ultraWide(),/invalid or oversized PNG dimensions/)
  }
})
