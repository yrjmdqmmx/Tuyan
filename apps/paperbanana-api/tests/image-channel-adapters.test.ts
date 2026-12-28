import {replayTogetherRoute} from './helpers/october-transport-replay.js'
import assert from 'node:assert/strict'
test.before(replayTogetherRoute)
import { readFileSync } from 'node:fs'
import {resolveImageSize} from '../../../packages/types/src/image-size-contract.js'
import test from 'node:test'
import { callExtendedImageChannel, type ImageChannelInput, type ImageChannelTransport } from '../../../packages/api/src/image-channel-adapters.js'
const png='fixture-image-bytes'
const source={base64:'c291cmNl',mimeType:'image/png',dataUrl:'data:image/png;base64,c291cmNl'}
const defaults:ImageChannelInput={provider:'bfl',model:'flux-2-pro',apiKey:'fixture-secret',prompt:'scientific diagram',aspectRatio:'16:9',resolution:'1K',size:{width:1280,height:720,size:'1280x720'}}
function fixture(respond:(url:string,init:RequestInit)=>Response) {
  const calls:Array<{url:string;init:RequestInit;attempts:number}>=[]
  let now=0, pending:any
  const io:ImageChannelTransport={
    pending:async()=>pending,checkpoint:async value=>{pending=structuredClone(value)},
    request:async(url,init,_label,attempts)=>{calls.push({url,init,attempts});return respond(url,init)},
    json:async(response)=>{if(!response.ok) throw new Error(`HTTP ${response.status}`);return response.json()},
    download:async(url)=>{calls.push({url,init:{},attempts:1});return png},
    publicSource:async()=> 'https://owned.invalid/source.png',
    validate:(value)=>{assert.ok(value);return value},
    sleep:async(ms)=>{now+=ms},now:()=>now,pollIntervalMs:5,pollTimeoutMs:20,
  }
  return {calls,io}
}

function durableFixture(respond:(url:string,init:RequestInit)=>Response) {
  const f=fixture(respond);let state:any
  f.io.pending=async()=>state
  f.io.checkpoint=async value=>{state=structuredClone(value)}
  return {...f,state:()=>state}
}
test('TokenHub Vidu and WAND persist IDs, recover by GET, retain usage and never resubmit',async()=>{
  for(const [model,protocol]of [['vidu-image-q2','vidu'],['wand-vega-image-lite','vega']]) {
    let ready=false,polls=0;const records:any[]=[]
    const f=durableFixture((url,init)=>{
      if(init.method==='POST')return Response.json({task_id:'original-id'})
      polls++;assert.ok(url.endsWith('/tasks/original-id'))
      if(!ready)return new Response('',{status:429})
      return Response.json(protocol==='vidu'?{state:'success',creations:[{url:'https://asset.invalid/result.png'}],tokenhub_usage:{total_tokens:25000}}:{status:'completed',data:[{url:'https://asset.invalid/result.png'}],usage:{total_tokens:18000}})
    });f.io.record=async r=>{records.push(r)}
    const input={...defaults,provider:'tokenhub',model,aspectRatio:'1:1',size:{width:1024,height:1024,size:protocol==='vidu'?'1:1':'1024x1024'}}
    await assert.rejects(callExtendedImageChannel(input,f.io),(e:any)=>e.pollOnly===true)
    assert.equal(f.state().taskId,'original-id');ready=true
    assert.equal(await callExtendedImageChannel(input,f.io),png)
    assert.equal(f.calls.filter(c=>c.init.method==='POST').length,1);assert.ok(polls>1)
    assert.ok(records[0].usage);assert.equal(records[0].estimatedCost,null);assert.equal(records[0].invoiceCost,null)
    assert.equal(records[0].publicPrice.currency,'CNY')
  }
})
test('TokenHub unknown async acknowledgment stops, and terminal task failures are never replayed',async()=>{
  for(const scenario of ['lost','failed']) {
    const f=durableFixture((_url,init)=>{
      if(init.method==='POST'){if(scenario==='lost')throw new Error('connection lost');return Response.json({task_id:'original-id'})}
      return Response.json({status:'failed'})
    })
    const input={...defaults,provider:'tokenhub',model:'wand-vega-image-lite',size:{size:'1024x1024',width:1024,height:1024}}
    await assert.rejects(callExtendedImageChannel(input,f.io),(e:any)=>e.terminal===true)
    await assert.rejects(callExtendedImageChannel(input,f.io),(e:any)=>e.terminal===true)
    assert.equal(f.calls.filter(c=>c.init.method==='POST').length,1)
  }
})
test('TokenHub HY 3.5 assembles SSE image and separate usage chunks without inventing a bill',async()=>{
  const records:any[]=[]
  const f=durableFixture(()=>new Response('data: {"choices":[{"delta":{"image":{"url":"https://asset.invalid/result.png"}}}]}\n\ndata: {"tokenhub_usage":{"total_tokens":12345}}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}}))
  f.io.record=async r=>{records.push(r)}
  assert.equal(await callExtendedImageChannel({...defaults,provider:'tokenhub',model:'hy-image-v3.5-preview',size:{size:'1024x1024',width:1024,height:1024}},f.io),png)
  assert.equal(records[0].usage.total_tokens,12345);assert.equal(records[0].reportedCost,null);assert.equal(records[0].invoiceCost,null)
  assert.equal(f.calls.filter(c=>c.init.method==='POST').length,1)
})

test('native JSON/multipart channels send exact fields and keep asset downloads credential-free', async()=>{
  for(const provider of ['ideogram','stability','minimax','together']) for(const editing of [false,true]) {
    if(provider==='minimax'&&editing)continue
    const model=provider==='ideogram'?'ideogram-v4':provider==='stability'?'stable-image-ultra':provider==='minimax'?'image-01':'black-forest-labs/FLUX.2-pro'
    const {io,calls}=fixture(()=>Response.json(provider==='stability'?{image:png,finish_reason:'SUCCESS'}:provider==='minimax'?{base_resp:{status_code:0},data:{image_base64:[png]}}:{data:[{url:'https://asset.invalid/output.png',is_image_safe:true}]}))
    assert.equal(await callExtendedImageChannel({...defaults,provider,model,source:editing?source:null},io),png)
    assert.equal(calls[0].attempts,1)
    const headers=new Headers(calls[0].init.headers)
    assert.equal(headers.get(provider==='ideogram'?'Api-Key':'Authorization'),provider==='ideogram'?'fixture-secret':'Bearer fixture-secret')
    if(provider==='ideogram'||provider==='stability') {
      const body=calls[0].init.body as FormData
      assert.equal(body.has('image'),editing)
      assert.equal(body.has('model'),false)
      assert.equal(headers.has('Content-Type'),false,'HTTP client must supply multipart boundary')
      if(provider==='ideogram'){assert.equal(body.get('resolution'),'1280x720');assert.equal(body.get('text_prompt'),defaults.prompt)}
      else {assert.equal(body.get('aspect_ratio'),'16:9');if(editing)assert.equal(body.get('strength'),'0.65')}
    } else {
      const body=JSON.parse(String(calls[0].init.body));assert.equal(body.width,1280);assert.equal(body.height,720)
      assert.equal(body.model,model);assert.equal('aspect_ratio' in body,false)
      if(editing)assert.deepEqual(body.reference_images,['https://owned.invalid/source.png'])
    }
    for(const call of calls.slice(1))assert.equal(new Headers(call.init.headers).has('Authorization'),false)
  }
})

test('async channels submit once, poll the returned URL, and encode distinct edit fields',async()=>{
 for(const provider of ['bfl','fal','replicate']) for(const editing of [false,true]) {
  let polls=0
  const host=provider==='bfl'?'https://api.us1.bfl.ai/v1/get_result?id=fixture':provider==='fal'?'https://queue.fal.run/fal-ai/flux-2-pro/requests/fixture/status':'https://api.replicate.com/v1/predictions/fixture'
  const {io,calls}=fixture((url,init)=>{
    if(init.method==='POST')return Response.json(provider==='bfl'?{id:'fixture',polling_url:host}:provider==='fal'?{status:'IN_QUEUE',request_id:'fixture',status_url:host,response_url:'https://queue.fal.run/fal-ai/flux-2-pro/requests/fixture'}:{status:'starting',urls:{get:host}})
    if(url.endsWith('/requests/fixture'))return Response.json({images:[{url:'https://asset.invalid/output.png'}]})
    polls++
    return Response.json(provider==='bfl'?{status:polls===1?'Pending':'Ready',result:{sample:'https://asset.invalid/output.png'}}:provider==='fal'?{status:polls===1?'IN_PROGRESS':'COMPLETED'}:{status:polls===1?'processing':'succeeded',output:'https://asset.invalid/output.png'})
  })
  const model=provider==='bfl'?'flux-2-pro':provider==='fal'?'fal-ai/flux-2-pro':'black-forest-labs/flux-2-pro'
  assert.equal(await callExtendedImageChannel({...defaults,provider,model,source:editing?source:null},io),png)
  assert.equal(calls.filter(c=>c.init.method==='POST').length,1)
  assert.equal(calls[0].attempts,1)
  assert.equal(calls[1].url,host)
  const body=JSON.parse(String(calls[0].init.body))
  if(provider==='bfl'){assert.equal(body.input_image,editing?source.base64:undefined);assert.equal(new Headers(calls[1].init.headers).get('x-key'),'fixture-secret')}
  if(provider==='fal'){assert.deepEqual(body.image_size,{width:1280,height:720});assert.equal(calls[0].url.endsWith('/edit'),editing);assert.deepEqual(body.image_urls,editing?[source.dataUrl]:undefined)}
  if(provider==='replicate'){assert.equal(body.input.aspect_ratio,'custom');assert.equal(body.input.resolution,undefined);assert.deepEqual(body.input.input_images,editing?[source.dataUrl]:undefined)}
  assert.deepEqual(calls.at(-1)?.init,{})
 }
})

test('fal accepts task-ID-only acknowledgements and polls the app root for generation and editing',async()=>{
 for(const model of ['fal-ai/flux-2-pro','fal-ai/flux/dev']) for(const editing of [false,true]) {
  if(model==='fal-ai/flux/dev'&&editing)continue
  const requestId='764cabcf-1234_5678'
  const resultUrl='https://queue.fal.run/'+model.split('/').slice(0,2).join('/')+'/requests/'+requestId
  const {io,calls}=fixture((url,init)=>{
    if(init.method==='POST')return Response.json({request_id:requestId})
    if(url===resultUrl+'/status')return Response.json({status:'COMPLETED'})
    assert.equal(url,resultUrl)
    return Response.json({images:[{url:'https://asset.invalid/output.png'}]})
  })
  assert.equal(await callExtendedImageChannel({...defaults,provider:'fal',model,size:{...defaults.size,size:'16:9'},source:editing?source:null},io),png)
  assert.equal(calls.filter(c=>c.init.method==='POST').length,1)
  assert.deepEqual(calls.slice(1,3).map(c=>c.url),[resultUrl+'/status',resultUrl])
 }
 for(const request_id of [undefined,'','../other','x?key=secret','x#status','a'.repeat(201)]) {
  const {io,calls}=fixture(()=>Response.json({request_id}))
  await assert.rejects(callExtendedImageChannel({...defaults,provider:'fal',model:'fal-ai/flux-2-pro'},io),(e:any)=>e.requestState==='unknown'&&e.uncertain===true)
  assert.equal(calls.length,1)
 }
 const invalid=fixture(()=>Response.json({request_id:'fixture',status_url:'https://evil.invalid/status'}))
 await assert.rejects(callExtendedImageChannel({...defaults,provider:'fal',model:'fal-ai/flux-2-pro'},invalid.io),(e:any)=>e.requestState==='unknown'&&e.uncertain===true)
 assert.equal(invalid.calls.length,1)
})

test('GPT Image 2.5 hosted channels use their documented generation and editing endpoints', async()=>{
 for(const provider of ['fal','replicate']) for(const variant of ['sunburst','flare']) for(const editing of [false,true]) {
  const model=provider==='fal'?`openai/gpt-image-2.5/${variant}/text-to-image`:`openai/gpt-image-2.5-${variant}`
  const resultUrl=provider==='fal'?'https://queue.fal.run/openai/gpt-image-2.5/requests/fixture':'https://api.replicate.com/v1/predictions/fixture'
  const {io,calls}=fixture((url,init)=>{
    if(init.method==='POST')return Response.json(provider==='fal'?{request_id:'fixture'}:{status:'starting',urls:{get:resultUrl}})
    if(url.endsWith('/status'))return Response.json({status:'COMPLETED'})
    assert.equal(url,resultUrl)
    return Response.json(provider==='fal'?{images:[{url:'https://asset.invalid/image.png'}]}:{status:'succeeded',output:['https://asset.invalid/image.png']})
  })
  await callExtendedImageChannel({...defaults,provider,model,aspectRatio:'16:9',resolution:provider==='fal'?'4K':'auto',size:provider==='fal'?{width:3840,height:2160,size:'3840x2160'}:{size:'16:9'},source:editing?source:null},io)
  const submitted=calls.filter(c=>c.init.method==='POST')
  assert.equal(submitted.length,1)
  const expected=provider==='fal'?`https://queue.fal.run/openai/gpt-image-2.5/${variant}/${editing?'edit':'text-to-image'}`:`https://api.replicate.com/v1/models/${model}/predictions`
  assert.equal(submitted[0].url,expected)
  assert.equal(submitted[0].attempts,1)
  const wire=JSON.parse(String(submitted[0].init.body));const body=provider==='fal'?wire:wire.input
  assert.equal(body.output_format,'png')
  assert.deepEqual(body[provider==='fal'?'image_urls':'input_images'],editing?[source.dataUrl]:undefined)
  if(provider==='fal')assert.deepEqual(body.image_size,{width:3840,height:2160})
  else {assert.equal(body.aspect_ratio,'16:9');assert.equal(Object.hasOwn(body,'openai_api_key'),false)}
 }
})

function asyncFixture(provider:string, respond:(phase:'poll'|'result')=>Response) {
 const polling=provider==='bfl'?'https://api.bfl.ai/v1/get_result?id=fixture':provider==='fal'?'https://queue.fal.run/fal-ai/flux-2-pro/requests/fixture/status':'https://api.replicate.com/v1/predictions/fixture'
 const resultUrl='https://queue.fal.run/fal-ai/flux-2-pro/requests/fixture'
 return fixture((url,init)=>init.method==='POST'
   ?Response.json(provider==='bfl'?{polling_url:polling}:provider==='fal'?{request_id:'fixture'}:{status:'starting',urls:{get:polling}})
   :respond(url===resultUrl?'result':'poll'))
}
const asyncInput=(provider:string):ImageChannelInput=>({...defaults,provider,model:provider==='fal'?'fal-ai/flux-2-pro':provider==='replicate'?'black-forest-labs/flux-2-pro':'flux-2-pro'})
const completed=(provider:string)=>Response.json(provider==='bfl'?{status:'Ready',result:{sample:'https://asset.invalid/output.png'}}:provider==='fal'?{status:'COMPLETED'}:{status:'succeeded',output:'https://asset.invalid/output.png'})

test('async status and fal result HTTP failures recover within the deadline without resubmitting',async()=>{
 for(const provider of ['bfl','fal','replicate']) for(const code of [408,429,500,502,503,504]) {
  let polls=0,results=0
  const {io,calls}=asyncFixture(provider,phase=>{
    if(phase==='poll')return ++polls===1?new Response('',{status:code}):completed(provider)
    return ++results===1?new Response('',{status:code}):Response.json({images:[{url:'https://asset.invalid/output.png'}]})
  })
  assert.equal(await callExtendedImageChannel(asyncInput(provider),io),png)
  assert.equal(polls,2);assert.equal(results,provider==='fal'?2:0)
  assert.equal(calls.filter(c=>c.init.method==='POST').length,1)
  assert.equal(calls[0].attempts,1)
 }
})

test('async reads fail permanent HTTP errors immediately and bound transient errors and Retry-After',async()=>{
 for(const provider of ['bfl','fal','replicate']) for(const phase of provider==='fal'?['poll','result']:['poll']) {
  for(const code of [400,401,403,404,422]) {
   const {io,calls}=asyncFixture(provider,current=>current===phase?new Response('',{status:code}):completed(provider))
   await assert.rejects(callExtendedImageChannel(asyncInput(provider),io),(e:any)=>e.pollOnly===true)
   assert.equal(calls.length,phase==='poll'?2:3)
  }
  for(const retryAfter of [null,'invalid','0','120','Thu, 01 Jan 1970 00:02:00 GMT']) {
   const {io,calls}=asyncFixture(provider,current=>current===phase?new Response('',{status:429,headers:retryAfter==null?{}:{'Retry-After':retryAfter}}):completed(provider))
   await assert.rejects(callExtendedImageChannel(asyncInput(provider),io),(e:any)=>e.pollOnly===true)
   assert.equal(io.now(),20)
   assert.equal(calls.filter(c=>c.init.method==='POST').length,1)
   const affected=calls.filter(c=>c.init.method!=='POST'&&(phase==='poll'||!c.url.endsWith('/status')))
   assert.equal(affected.length,retryAfter==='120'||retryAfter?.startsWith('Thu')?1:3)
  }
 }
})

test('submission errors, task failures, missing results, timeout, and URL redirects never create duplicate work',async()=>{
 for(const code of [400,401,403,422,429,500,503]){
  const {io,calls}=fixture(()=>new Response('',{status:code}))
  await assert.rejects(callExtendedImageChannel(defaults,io),code<500?new RegExp(`HTTP ${code}`):(e:any)=>e.requestState==='unknown'&&e.uncertain===true);assert.equal(calls.length,1);assert.equal(calls[0].attempts,1)
 }
 for(const status of ['Error','Failed','Request Moderated','Content Moderated','Task not found']){
  const {io,calls}=fixture((_url,init)=>Response.json(init.method==='POST'?{polling_url:'https://api.bfl.ai/v1/get_result?id=fixture'}:{status}))
  await assert.rejects(callExtendedImageChannel(defaults,io),new RegExp(status));assert.equal(calls.filter(c=>c.init.method==='POST').length,1)
 }
 for(const url of ['https://evil.invalid/poll','https://api.bfl.ai.evil.invalid/poll','http://api.bfl.ai/poll','https://user:pass@api.bfl.ai/poll']){
  const {io,calls}=fixture(()=>Response.json({polling_url:url}));await assert.rejects(callExtendedImageChannel(defaults,io),(e:any)=>e.requestState==='unknown'&&e.uncertain===true);assert.equal(calls.length,1)
 }
 const timeout=fixture((_u,init)=>Response.json(init.method==='POST'?{polling_url:'https://api.bfl.ai/v1/get_result?id=fixture'}:{status:'Pending'}))
 await assert.rejects(callExtendedImageChannel(defaults,timeout.io),(e:any)=>e.pollOnly===true)
 assert.equal(timeout.calls.filter(c=>c.init.method==='POST').length,1)
 const missing=fixture((_u,init)=>Response.json(init.method==='POST'?{polling_url:'https://api.bfl.ai/v1/get_result?id=fixture'}:{status:'Ready'}))
 await assert.rejects(callExtendedImageChannel(defaults,missing.io),(e:any)=>e.pollOnly===true)
 const cancelled=fixture((_u,init)=>Response.json(init.method==='POST'?{status:'starting',urls:{get:'https://api.replicate.com/v1/predictions/x'}}:{status:'canceled'}))
 await assert.rejects(callExtendedImageChannel({...defaults,provider:'replicate',model:'black-forest-labs/flux-2-pro'},cancelled.io),/canceled/)
 const failed=fixture(()=>Response.json({base_resp:{status_code:1008},data:{image_base64:[png]}}))
 await assert.rejects(callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01'},failed.io),/1008/)
})

test('Global deployment retains both MiniMax regional endpoints', async () => {
 const previous = process.env.SITE_EDITION
 process.env.SITE_EDITION = 'global'
 try {
  for(const region of ['cn','global'] as const) {
   const {io,calls}=fixture(()=>Response.json({base_resp:{status_code:0},data:{image_base64:[png]}}))
   await callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01',region},io)
   assert.equal(calls[0].url,region==='cn'?'https://api.minimax.cn/v1/image_generation':'https://api.minimax.io/v1/image_generation')
  }
 } finally {
  if (previous === undefined) delete process.env.SITE_EDITION
  else process.env.SITE_EDITION = previous
 }
})

test('MiniMax binds each region to its endpoint and keeps image-01-live fixed and China-only', async()=>{
 for(const region of ['global','cn'] as const) {
  const {io,calls}=fixture(()=>Response.json({base_resp:{status_code:0},data:{image_base64:[png]}}))
  await callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01',region},io)
  assert.equal(calls[0].url,`https://${region==='cn'?'api.minimaxi.com':'api.minimax.io'}/v1/image_generation`)
  assert.equal(JSON.parse(String(calls[0].init.body)).aspect_ratio,undefined)
 }
 const {io,calls}=fixture(()=>Response.json({base_resp:{status_code:0},data:{image_base64:[png]}}))
 await callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01-live',region:'cn'},io)
 const body=JSON.parse(String(calls[0].init.body));assert.equal(body.aspect_ratio,'16:9');assert.equal(body.width,undefined);assert.equal(body.height,undefined)
 await assert.rejects(callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01-live',region:'global'},io),/unavailable/)
 await assert.rejects(callExtendedImageChannel({...defaults,provider:'minimax',model:'image-01',region:'invalid' as any},io),/Unsupported/)
 assert.equal(calls.length,1)
})

test('new native channels require a durable journal; partial TokenHub checkpoints never resubmit',async()=>{
  for(const [provider,model] of [['tokenhub','hy-image-v3.5-preview'],['runware','alibaba:qwen-image@2512']]) {
    const {io,calls}=fixture(()=>Response.json({}))
    delete io.pending;delete io.checkpoint
    await assert.rejects(callExtendedImageChannel({...defaults,provider,model},io),/持久任务/)
    assert.equal(calls.length,0)
  }
  const {io,calls}=fixture(()=>Response.json({}))
  let pending:any={provider:'tokenhub',model:'hy-image-v3.5-preview',taskId:'already-submitted'}
  io.pending=async()=>pending;io.checkpoint=async value=>{pending=value}
  const original = structuredClone(pending)
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(callExtendedImageChannel({...defaults,provider:'tokenhub',model:'hy-image-v3.5-preview'},io), {
      terminal:true, requestState:'unknown', uncertain:true, recoveryAction:'stop',
    })
  }
  assert.equal(calls.length,0)
  assert.deepEqual(pending,original)
})

test('Runware generation has native task fields and polls through rate limits without re-submission',async()=>{
  let uuid='',polls=0,pending:any
  const usage={promptTokens:11,completionTokens:20}
  const receipts:any[]=[]
  const {io,calls}=fixture((_url,init)=>{
    const body=JSON.parse(String(init.body))[0]
    if(body.taskType==='imageInference') { uuid=body.taskUUID;assert.equal(pending.taskId,uuid);assert.equal(body.model,'alibaba:qwen-image@2512');assert.equal(body.inputs,undefined);assert.equal(body.deliveryMethod,'async');assert.equal(body.includeCost,true);assert.equal(body.includeUsage,undefined);return Response.json({data:[{taskUUID:uuid}]}) }
    assert.equal(body.taskType,'getResponse');assert.equal(body.taskUUID,uuid)
    if(++polls===1)return new Response('',{status:429,headers:{'Retry-After':'1'}})
    return Response.json({data:[{taskUUID:uuid,imageURL:'https://asset.invalid/result.png',cost:0.01,usage}]})
  })
  io.record=async value=>{receipts.push(value)}
  io.pollTimeoutMs=5000;io.pending=async()=>pending;io.checkpoint=async value=>{pending=value}
  assert.equal(await callExtendedImageChannel({...defaults,provider:'runware',model:'alibaba:qwen-image@2512'},io),png)
  assert.equal(calls.filter(call=>String(call.init.body).includes('imageInference')).length,1)
  assert.deepEqual(receipts[0].usage,usage)
  assert.equal(receipts[0].reportedCost.amount,0.01)
  const before=calls.length
  await assert.rejects(callExtendedImageChannel({...defaults,provider:'runware',model:'alibaba:qwen-image@2512',prompt:'x'.repeat(32001)}, {...io,pending:async()=>undefined}),/提示词/)
  assert.equal(calls.length,before)
})

test('fal, Replicate and BFL commit submitting before POST and never replay a lost acknowledgement',async()=>{
 for(const provider of ['fal','replicate','bfl']) {
  let pending:any,posts=0
  const f=fixture((_url,init)=>{if(init.method==='POST'){posts++;assert.equal(pending.state.phase,'submitting');throw new TypeError('lost response')}throw new Error('must not poll without acknowledged ID')})
  f.io.pending=async()=>pending;f.io.checkpoint=async value=>{pending=structuredClone(value)}
  for(let attempt=0;attempt<2;attempt++)await assert.rejects(callExtendedImageChannel(asyncInput(provider),f.io),(e:any)=>e.uncertain===true&&e.recoveryAction==='reconcile_provider')
  assert.equal(posts,1)
 }
})
test('expired download refreshes the original task result and never makes another submit',async()=>{
 for(const provider of ['fal','replicate','bfl']) {
  let pending:any,reads=0,downloads=0
  const f=asyncFixture(provider,phase=>{reads++;return provider==='fal'&&phase==='result'?Response.json({images:[{url:'https://asset.invalid/refreshed.png'}]}):provider==='fal'?Response.json({status:'COMPLETED'}):provider==='bfl'?Response.json({status:'Ready',result:{sample:'https://asset.invalid/refreshed.png'}}):Response.json({status:'succeeded',output:'https://asset.invalid/refreshed.png'})})
  f.io.pending=async()=>pending;f.io.checkpoint=async value=>{pending=structuredClone(value)}
  f.io.download=async()=>{downloads++;throw Object.assign(new Error('download offline'),{status:403})}
  await assert.rejects(callExtendedImageChannel(asyncInput(provider),f.io),(e:any)=>e.pollOnly===true)
  const initialReads=reads
  f.io.download=async url=>{downloads++;if(downloads===2)throw Object.assign(new Error('expired URL'),{status:403});assert.equal(url,'https://asset.invalid/refreshed.png');return png}
  assert.equal(await callExtendedImageChannel(asyncInput(provider),f.io),png);assert.ok(reads>initialReads);assert.equal(f.calls.filter(x=>x.init.method==='POST').length,1)
 }
})
test('a single polling timeout backs off and retains queued task until original succeeds',async()=>{
 for(const provider of ['fal','replicate','bfl']) {
  let polls=0
  const f=asyncFixture(provider,phase=>{if(phase==='poll'&&++polls===1)throw Object.assign(new Error('read timed out'),{name:'TimeoutError'});return provider==='fal'&&phase==='result'?Response.json({images:[{url:'https://asset.invalid/output.png'}]}):completed(provider)})
  assert.equal(await callExtendedImageChannel(asyncInput(provider),f.io),png);assert.equal(f.calls.filter(x=>x.init.method==='POST').length,1);assert.ok(f.io.now()>0)
 }
})

test('Runware and TokenHub query timeouts retain original IDs and resume within bounded poll loops',async()=>{
 for(const provider of ['runware','tokenhub']) {
  let polls=0,id='original',submits=0
  const f=durableFixture((_url,init)=>{
    const body=init.body?JSON.parse(String(init.body)):null
    if(provider==='runware'?body?.[0]?.taskType==='imageInference':init.method==='POST') {submits++;id=body?.[0]?.taskUUID||id;return Response.json(provider==='runware'?{data:[{taskUUID:id}]}:{task_id:id})}
    if(++polls===1)throw Object.assign(new Error('read timeout'),{name:'TimeoutError'})
    return Response.json(provider==='runware'?{data:[{taskUUID:id,imageURL:'https://asset.invalid/result.png'}]}:{status:'completed',data:[{url:'https://asset.invalid/result.png'}]})
  })
  const input={...defaults,provider,model:provider==='runware'?'alibaba:qwen-image@2512':'wand-vega-image-lite',size:{size:'1024x1024',width:1024,height:1024}}
  assert.equal(await callExtendedImageChannel(input,f.io),png);assert.equal(submits,1);assert.equal(polls,2);assert.equal(f.state().taskId,id)
 }
})
test('fal completed with an explicit error is terminal, not a successful result or endless query failure',async()=>{
 const f=asyncFixture('fal',()=>Response.json({status:'COMPLETED',error:'upstream task failed',error_type:'model_error'}))
 await assert.rejects(callExtendedImageChannel(asyncInput('fal'),f.io),(e:any)=>e.terminal===true)
 await assert.rejects(callExtendedImageChannel(asyncInput('fal'),f.io),(e:any)=>e.terminal===true)
 assert.equal(f.calls.filter(x=>x.init.method==='POST').length,1)
})

test('fal GPT Image 2.6 submits legal pixel sizes for UI tiers and returns images[0].url', async () => {
  const contracts = JSON.parse(readFileSync(new URL('../../../config/image-size-contracts.json', import.meta.url), 'utf8'))
  for (const variant of ['flare','sunburst']) {
    const model = `openai/gpt-image-2.6/${variant}/text-to-image`
    const route = contracts.routes['fal/'+model]
    const profile = contracts.profiles[route.generation]
    assert.equal(route.editing, null)
    assert.throws(() => resolveImageSize(profile,'4:1','4K'))
    for (const [aspectRatio,resolution] of [['auto','1K'],['3:1','4K'],['9:16','2K'],['16:9','4K'],['1:3','1K']]) {
      const size = resolveImageSize(profile,aspectRatio,resolution)
      const {calls,io} = fixture((url,init) => init.method === 'POST' ? Response.json({request_id:'fixture'})
        : Response.json(url.endsWith('/status') ? {status:'COMPLETED'} : {images:[{url:'https://asset.invalid/output.png'}]}))
      assert.equal(await callExtendedImageChannel({...defaults, provider:'fal',model,aspectRatio,resolution,size},io),png)
      assert.equal(calls[0].url,'https://queue.fal.run/'+model)
      const body = JSON.parse(String(calls[0].init.body))
      const {width,height} = body.image_size
      assert.deepEqual([width,height],[size.width,size.height])
      assert.ok(width%16===0 && height%16===0 && Math.max(width,height)<=3840)
      assert.ok(Math.max(width,height)<=3*Math.min(width,height) && width*height>=655360 && width*height<=8294400)
      assert.equal(body.output_format,'png')
      assert.equal(calls.at(-1)?.url,'https://asset.invalid/output.png')
    }
  }
})
