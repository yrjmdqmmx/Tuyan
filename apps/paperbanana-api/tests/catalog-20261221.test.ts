import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { assertChannelRequest, auditedChannelContract } from '../../../packages/api/src/audited-channel-contracts.js'
const tokenDance = JSON.parse(readFileSync(new URL('../../../config/tokendance/catalog.json', import.meta.url),'utf8')).models
import { compileThinkingSelection } from '../../../packages/api/src/thinking.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261221.json', import.meta.url),'utf8'))
const textEndpoints: Record<string,string> = {
  gemini:'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent?key=fixture',
  minimax:'https://api.minimax.io/v1/chat/completions',
  mistral:'https://api.mistral.ai/v1/chat/completions',
  ark:'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
  fireworks:'https://api.fireworks.ai/inference/v1/chat/completions',
  tokendance:'https://tokendance.space/gateway/v1/chat/completions',
  qianfan:'https://qianfan.baidubce.com/v2/chat/completions',
  runware:'https://api.runware.ai/v1/chat/completions',
  bailian:'https://offline.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
  tokenhub:'https://tokenhub.tencentmaas.com/v1/chat/completions',
  iflytek:'https://maas-api.cn-huabei-1.xf-yun.com/v2/chat/completions',
  together:'https://api.together.ai/v1/chat/completions',
}

test('December 21 text and vision routes preserve channel identity, Helium levels and always-on reasoning', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  const calls: {url:string,body:any}[] = []
  let snapshot: ReturnType<typeof compileThinkingSelection> | undefined
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,key:async()=>'fixture',thinking:()=>snapshot,call:async(_,execute)=>execute(),record:async()=>{}})
  r.legacy.configureRuntimeFetch(async (url:string,init:RequestInit) => {
    if (url === 'https://tokendance.space/gateway/v1/models') return Response.json({data:tokenDance})
    assert.equal(init.method,'POST')
    const body = JSON.parse(String(init.body))
    calls.push({url,body})
    if (url.includes(':generateContent')) return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'visible'}]}}]})
    if (body.stream) return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
  })
  const bailian = {workspaceId:'offline',region:'cn-beijing'}
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+r.image.toString('base64'),width:120,height:80,size:r.image.length}
  for(const {provider,id,input,output,protocol} of batch.models) {
    if(output.includes('image')) continue
    const helium = provider === 'gemini', glm = id === 'zai:glm@5.4'
    const levels = helium ? ['minimal','low','medium','high','xhigh'] : glm ? ['low'] : provider === 'minimax' ? ['low','medium','high','xhigh','max'] : []
    const route = {provider,modelId:id,protocol}
    for (const vision of input.includes('image') ? [false,true] : [false]) {
      const role = vision ? 'vision' : 'main'
      if (helium || glm) assert.throws(()=>compileThinkingSelection({...route,options:{effort:'none'}},role))
      for(const effort of [undefined,...levels]) {
        snapshot = compileThinkingSelection({...route,options:effort?{effort}:{}},role)
        const before = calls.length
        const answer = vision ? await r.legacy.callVisionModel(provider,id,'fixture','method','caption',[image],undefined,undefined,undefined,bailian)
          : await r.legacy.callTextModel(provider,id,'fixture','system','user',[],{bailian})
        assert.equal(answer,'visible',id)
        assert.equal(calls.length,before+1,id)
        const {url,body} = calls[before]
        assert.equal(url,textEndpoints[provider],id)
        if(!helium) assert.equal(body.model,id)
        if(vision) assert.match(JSON.stringify(body),/input_image|image_url|inlineData|inline_data/,id)
        if(effort) assert.equal(helium ? body.generationConfig.thinkingConfig.thinkingLevel.toLowerCase() : body.reasoning_effort,effort,id)
        if(provider==='bailian') assert.ok(['thinking','enable_thinking','reasoning_effort'].every(key=>!Object.hasOwn(body,key)))
      }
    }
  }
})

test('all December 21 retirements are rejected before discovery, key lookup or provider transport', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  let calls = 0
  r.legacy.configureRuntimeFetch(async()=>{calls++;throw new Error('unexpected transport')})
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,key:async()=>{calls++;throw new Error('unexpected key lookup')}})
  const legacy = r.legacy as typeof r.legacy & {resolveModelRouting(body:Record<string,unknown>):unknown}
  assert.equal(batch.removed.length,34)
  for(const {key,replacement,image} of batch.removed){
    const provider = key.split('/')[0], id = key.slice(provider.length+1)
    const expected = {businessCode:'MODEL_UNAVAILABLE',requestState:'not_sent',replacement,message:/原型号已不可用，请重新选择/}
    const saved = image
      ? {provider,mainModelName:'thinkingmachines/Inkling-2-Small',imageModelName:id,outputFormat:'png',imageSize:'8K',visionMode:'none'}
      : {provider,mainModelName:id,outputFormat:'svg',visionMode:'none'}
    const original = structuredClone(saved)
    assert.throws(()=>legacy.resolveModelRouting(saved),expected,key)
    assert.deepEqual(saved,original)
    const call = image ? r.legacy.callImageModel(provider,id,'fixture','draw','auto','','1K',true)
      : r.legacy.callTextModel(provider,id,'fixture','system','user')
    await assert.rejects(call,expected,key)
    assert.equal(calls,0,key)
  }
})

test('December 21 generation and source editing dispatch all nine image models with exclusive sizes',async t=>{
  const r=await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  const url='https://fixture.invalid/image.png'
  const source='data:image/png;base64,'+(await sharp(r.image).resize(512,512).png().toBuffer()).toString('base64')
  const posts:{endpoint:string,body:any}[]=[]
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,call:async(_,fn)=>fn(),
    pending:async()=>undefined,checkpoint:async()=>{},record:async()=>{}})
  r.legacy.configureRuntimeFetch(async(endpoint:string,init:RequestInit={})=>{
    if(endpoint===url) return new Response(new Uint8Array(r.output),{headers:{'Content-Type':'image/png'}})
    if(endpoint.includes('/requests/fixture')) return Response.json({images:[{url}]})
    assert.equal(init.method,'POST')
    const body=init.body instanceof FormData ? init.body : JSON.parse(String(init.body))
    posts.push({endpoint,body})
    if(endpoint==='https://api.runware.ai/v1')return Response.json({data:[{taskUUID:body[0].taskUUID,imageURL:url}]})
    if(endpoint==='https://api.replicate.com/v1/models/prunaai/p-image-2/predictions')
      return Response.json({id:'fixture',status:'succeeded',output:url,urls:{get:'https://api.replicate.com/v1/predictions/fixture'}})
    if(endpoint.startsWith('https://queue.fal.run/'))return Response.json({request_id:'fixture',status:'COMPLETED'})
    if(endpoint==='https://tokenhub.tencentmaas.com/v1/wand/hunyuan-image/v35-generation')return Response.json({choices:[{delta:{image:{url}}}]})
    return Response.json({data:[{url}]})
  })
  let tested=0
  for(const {provider,id,output} of batch.models){
    if(!output.includes('image')) continue
    tested++
    for(const original of ['',source]){
      const tiers = provider==='tokenhub'?['auto']:provider==='replicate'?['0.25MP','0.5MP','1MP','2MP','4MP','8MP']
        :provider==='minimax'?['1K','2K','4K']:provider==='runware'?(original && id.startsWith('prunaai')?['0.5K','0.75K','1K','1.5K','2K','2.5K']:['1K','2K']):['auto','1K','2K']
      for(const tier of tiers){
        const ratio=provider==='tokenhub'||(original&&id.startsWith('prunaai:'))?'auto':'1:1'
        const before=posts.length
        assert.equal(await r.legacy.callImageModel(provider,id,'fixture','draw',ratio,original,tier,true),r.output.toString('base64'),id)
        assert.equal(posts.length,before+1,id)
        const {endpoint,body}=posts[before]
        if(provider==='minimax'){
          assert.equal(endpoint,'https://api.minimax.io/v1/images/'+(original?'edits':'generations'))
          assert.equal(body.model,id)
          assert.equal(body.area,tier)
          assert.equal(body.aspect_ratio,ratio)
          assert.equal(body.size,undefined)
          assert.deepEqual(body.images,original?[{image_url:source}]:undefined)
        }else if(provider==='ideogram'){
          assert.equal(endpoint,'https://api.ideogram.ai/v2/image/generate/'+id)
          assert.ok(body instanceof FormData)
          assert.equal(body.has('images'),!!original)
          assert.equal(body.get('async'),'false')
          assert.equal(body.get('aspect_ratio'),tier==='auto'?ratio:null)
          assert.equal(body.has('resolution'),tier!=='auto')
        }else if(provider==='runware'){
          assert.equal(endpoint,'https://api.runware.ai/v1')
          const [task]=body
          assert.equal(task.model,id)
          assert.equal(!!task.inputs,!!original)
          if(ratio==='auto') {assert.equal(task.resolution,tier);assert.equal(task.width,undefined);assert.equal(task.height,undefined)}
          else {assert.equal(task.resolution,undefined);assert.ok(task.width>0);assert.equal(task.width,task.height)}
        }else if(provider==='replicate'){
          assert.equal(endpoint,'https://api.replicate.com/v1/models/prunaai/p-image-2/predictions')
          assert.equal(body.version,undefined)
          assert.equal(body.input.megapixels,parseFloat(tier))
          assert.equal(body.input.aspect_ratio,ratio)
          assert.deepEqual(body.input.images,original?[source]:undefined)
        }else if(provider==='fal'){
          assert.equal(endpoint,'https://queue.fal.run/meta/muse-image-2'+(original?'/edit':''))
          assert.equal(body.aspect_ratio,tier==='auto'?ratio:undefined)
          assert.equal(!!body.image_size,tier!=='auto')
          assert.deepEqual(body.image_urls,original?[source]:undefined)
        }else{
          assert.equal(endpoint,'https://tokenhub.tencentmaas.com/v1/wand/hunyuan-image/v35-generation')
          assert.equal(body.model,id)
          assert.equal(body.size,undefined)
          assert.equal(body.messages[0].content.length,original?2:1)
        }
      }
    }
  }
  assert.equal(tested,9)
  for (const original of ['', source]) {
    for (const [ratio, expected] of [['19.5:9','13:6'],['9:19.5','6:13'],['2.35:1','47:20']]) {
      const before = posts.length
      await r.legacy.callImageModel('fal','meta/muse-image-2','fixture','draw',ratio,original,undefined,true)
      assert.equal(posts.length, before+1)
      const {endpoint,body} = posts[before]
      assert.equal(endpoint,'https://queue.fal.run/meta/muse-image-2'+(original?'/edit':''))
      assert.equal(body.aspect_ratio,expected)
      assert.equal(body.image_size,undefined)
    }
  }
})

test('Runware validates exact requests, aligned Muse bounds and disjoint P-Image sizing modes',()=>{
  const base={taskType:'imageInference',positivePrompt:'draw',taskUUID:'412f3a76-08bf-473c-af47-cbf889751ac4'}
  const refs={inputs:{referenceImages:['data:image/png;base64,AA==']}}
  const bad={localInputFailure:true,requestState:'not_sent'}
  const request=(model:string,opts:object)=>assertChannelRequest(auditedChannelContract('runware',model),{...base,model,...opts})
  const muse=(args:object)=>request('meta:muse@image-2',args)
  muse({})
  muse({width:241,height:1024,settings:{thinkingLevel:'low'}})
  muse({width:4288,height:1072,settings:{thinkingLevel:'high'}})
  for (const args of [{width:240,height:1024},{width:241,height:1025},{width:511,height:496},{width:4288,height:1073},
    {width:1024},{height:1024},{width:1024.5,height:1024},{settings:{thinkingLevel:'medium'}}]) assert.throws(()=>muse(args),bad)
  const pruna=(args:object)=>request('prunaai:p-image@2',args)
  for(const resolution of ['0.5K','0.75K','1K','1.5K','2K','2.5K']) pruna({...refs,resolution})
  pruna({width:3584,height:256})
  pruna({...refs,width:2048,height:2144})
  for (const args of [{},{resolution:'1K'},{width:3585,height:256},{width:256,height:224},{width:257,height:256},
    {width:2048,height:2176},{width:512},{...refs,resolution:'3K'},{...refs,width:512,height:512,resolution:'1K'}])assert.throws(()=>pruna(args),bad)
})

test('fal, Replicate, Ideogram, MiniMax and TokenHub enforce final wire-size boundaries before POST',async()=>{
  const {assertImageWireSize,musePresets}=await import('../../../packages/api/src/image-wire-sizes.js')
  const {buildImageChannelBody}=await import('../../../packages/api/src/image-channel-adapters.js')
  const {IMAGE_CHANNEL_ROUTES}=await import('../../../packages/api/src/image-channel-routes.js')
  const check=(provider:string,model:string,valid:object[],invalid:object[])=>{
    for(const body of valid)assert.doesNotThrow(()=>assertImageWireSize(provider,model,body))
    for(const body of invalid)assert.throws(()=>assertImageWireSize(provider,model,body),{localInputFailure:true,requestState:'not_sent'})
  }
  const wire=async (provider:string,model:string,size:object)=>{
    const input={provider,model,apiKey:'offline',prompt:'draw',aspectRatio:'auto',resolution:'auto',size}
    return buildImageChannelBody(input,IMAGE_CHANNEL_ROUTES[provider+'/'+model].generation,{publicSource:async()=>assert.fail('no uploads')})
  }
  assert.deepEqual(musePresets,['square_hd','square','portrait_4_3','portrait_16_9','landscape_4_3','landscape_16_9'])
  for (const size of musePresets) assert.equal((await wire('fal','meta/muse-image-2',{size})).image_size,size)
  const dimensions=(width:number,height:number)=>({image_size:{width,height}})
  check('fal','meta/muse-image-2',[{aspect_ratio:'1:4'},dimensions(241,1024),dimensions(4288,1072)],
    [dimensions(256,1025),dimensions(4288,1073),dimensions(496,512),{aspect_ratio:'5:1'},{aspect_ratio:'2.35:1'},{aspect_ratio:'100000:50000'},{image_size:'invalid'},{image_size:'square',aspect_ratio:'1:1'}])
  const custom={aspect_ratio:'custom',width:3584,height:256}
  const pruna=await wire('replicate','prunaai/p-image-2',{width:3584,height:256})
  assert.deepEqual(pruna,{...custom,prompt:'draw',output_format:'png'})
  check('replicate','prunaai/p-image-2',[custom,{aspect_ratio:'match_input_image',megapixels:1}],
    [{...custom,width:257},{...custom,height:2048},{...custom,megapixels:1},{aspect_ratio:'1:4'},{megapixels:3}])
  for(const id of ['gpt-image-2-6-flare','gpt-image-2-6-sunburst']){
    check('ideogram',id,[{resolution:'3840x2160'},{resolution:'1024x640'},{aspect_ratio:'auto'},{aspect_ratio:'3:1'}],
      [{resolution:'3840x2176'},{resolution:'3840x1264'},{resolution:'3856x1296'},{resolution:'1024x639'},{resolution:'1024x624'},{resolution:'1024x1024',aspect_ratio:'1:1'}])
  }
  for(const id of ['MiniMax-H3-Image','MiniMax-H3-Image-Highspeed']){
    const image=await wire('minimax',id,{width:5000,height:4000})
    assert.equal(image.size,'5000x4000')
    assert.equal(image.area,undefined)
    assert.equal(image.aspect_ratio,undefined)
    check('minimax',id,[{area:'4K',aspect_ratio:'3:1'},{size:'5000x4000'},{size:'1024x640'}],
      [{size:'5001x4000'},{size:'1024x639'},{area:'8K'},{size:'1024x1024',area:'1K'},{size:'1024x1024',aspect_ratio:'auto'},{aspect_ratio:'4:1'}])
  }
  check('tokenhub','hy-image-v3.5',[{}],[{size:'1024x1024'},{aspect_ratio:'1:1'},{resolution:'2K'}])
})

test('synchronous image submissions never repeat after an interrupted or lost response', async()=>{
  const {callExtendedImageChannel}=await import('../../../packages/api/src/image-channel-adapters.js')
  for(const [provider,model] of [['minimax','MiniMax-H3-Image'],['minimax','MiniMax-H3-Image-Highspeed'],
    ['ideogram','gpt-image-2-6-flare'],['ideogram','gpt-image-2-6-sunburst']]){
    let posts=0,pending:any
    const request={provider,model,apiKey:'offline',prompt:'figure',aspectRatio:'auto',resolution:provider==='minimax'?'4K':'auto',size:{}}
    const io={
      pending:async()=>pending,checkpoint:async (value:unknown)=>{pending=value},now:Date.now,sleep:async()=>{},
      request:async()=>{posts++;throw Error('lost response')},publicSource:async()=>assert.fail('unexpected upload'),
      download:async()=>assert.fail('unexpected asset'),validate:(s:string)=>s,json:async()=>assert.fail('unexpected result'),
    }
    for(let i=0;i<2;i++)await assert.rejects(callExtendedImageChannel(request,io),{uncertain:true,requestState:'unknown',recoveryAction:'reconcile_provider'})
    assert.equal(posts,1)
  }
})
