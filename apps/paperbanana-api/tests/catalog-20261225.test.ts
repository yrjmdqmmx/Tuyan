import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { compileThinkingSelection, thinkingProfile } from '../../../packages/api/src/thinking.js'
import { assertImageWireSize } from '../../../packages/api/src/image-wire-sizes.js'
import { buildAuditedTextBody } from '../../../packages/api/src/text-channel-adapters.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261225.json', import.meta.url),'utf8'))
const endpoints: Record<string,string> = {
  anthropic:'https://api.anthropic.com/v1/messages',
  runware:'https://api.runware.ai/v1/messages',
  stepfun:'https://api.stepfun.com/v1/chat/completions',
  fireworks:'https://api.fireworks.ai/inference/v1/chat/completions',
}
const notSent = {requestState:'not_sent', localInputFailure:true}

test('December 25 retired TokenHub route preserves the saved selection and never reaches discovery, key lookup or inference', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  let calls = 0
  const unexpected = async ():Promise<never> => { calls++; throw Error('unexpected transport') }
  r.legacy.configureRuntimeFetch(unexpected)
  r.legacy.configureProviderWorkflow({...r.workflow!, active:()=>true, key:unexpected})
  const core = r.legacy as typeof r.legacy & {resolveModelRouting(body:Record<string,unknown>):unknown}
  const saved = {provider:'tokenhub',mainModelName:'deepseek-v4-flash-0731',outputFormat:'svg',visionMode:'none'}
  const original = structuredClone(saved)
  const expected = {businessCode:'MODEL_UNAVAILABLE',requestState:'not_sent',replacement:null,message:/原型号已不可用，请重新选择/}
  assert.throws(()=>core.resolveModelRouting(saved),expected)
  await assert.rejects(core.callTextModel(saved.provider,saved.mainModelName,'fixture','system','user'),expected)
  assert.deepEqual(saved,original)
  assert.equal(calls,0)
})

test('December 25 text and vision use seven exact routes, with effort-only Claude 5.6 and StepFun reasoning', async t => {
  const r = await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  let snapshot:ReturnType<typeof compileThinkingSelection> | undefined
  const calls:{url:string,body:any,headers:Headers}[]=[]
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,thinking:()=>snapshot,call:async(_,fn)=>fn(),
    pending:async()=>undefined,checkpoint:async()=>{},record:async()=>{}})
  r.legacy.configureRuntimeFetch(async (url:string,init:RequestInit)=>{
    assert.equal(init.method,'POST')
    calls.push({url,headers:new Headers(init.headers),body:JSON.parse(String(init.body))})
    return Response.json(url.endsWith('/messages')
      ? {stop_reason:'end_turn',content:[{type:'thinking',thinking:'private'},{type:'text',text:'answer'}]}
      : {choices:[{finish_reason:'stop',message:{content:'answer'}}]})
  })
  const data=r.image.toString('base64')
  const image={url:'data:image/png;base64,'+data,mimeType:'image/png',width:120,height:80,size:r.image.length}
  const text = batch.models.filter((m:any)=>m.output.includes('text'))
  assert.equal(text.length,7)
  for(const {provider,id,protocol} of text) for(const role of ['main','vision'] as const){
    const messages = provider==='anthropic' || provider==='runware'
    const levels = messages ? ['low','medium','high','xhigh','max'] : provider==='stepfun' ? ['none','low','high','max'] : []
    const identity = {provider,modelId:id,protocol}
    const profile = thinkingProfile(provider,id,role,protocol)
    if(levels.length){
      assert.deepEqual(profile.controls.map(({key,values,default:d,field}:any)=>[key,values,d,field]),
        [['effort',levels,messages?'medium':'high',messages?'output_config.effort':'reasoning_effort']])
      if(messages) for (const mode of ['disabled','enabled','between_tools']){
        assert.throws(()=>compileThinkingSelection({...identity,options:{mode}},role),notSent)
        assert.throws(()=>compileThinkingSelection({...identity,options:{effort:'none'}},role),notSent)
      }
    } else assert.deepEqual(profile.controls,[])
    for(const effort of [undefined,...levels]){
      snapshot=compileThinkingSelection({...identity,options:effort?{effort}:{}},role)
      const before=calls.length
      const result = role==='vision' ? await r.legacy.callVisionModel(provider,id,'fixture','method','caption',[image])
        : await r.legacy.callTextModel(provider,id,'fixture','system','user')
      assert.equal(result,'answer')
      assert.equal(calls.length,before+1)
      const {url,body,headers}=calls[before]
      assert.equal(url,endpoints[provider])
      assert.equal(body.model,id)
      if(messages){
        assert.equal(headers.get('anthropic-version'),'2023-06-01')
        assert.equal(body.max_tokens,16384)
        if(provider==='runware')assert.equal(headers.get('authorization'),'Bearer fixture')
        else assert.equal(headers.get('x-api-key'),'fixture')
        assert.equal(body.output_config?.effort,effort)
        for(const key of ['thinking','temperature','top_p','top_k','taskUUID','reasoning_effort'])assert.ok(!(key in body),key)
        const {content}=body.messages[0]
        if(role==='vision'){
          assert.deepEqual(content.filter((x:any)=>x.type==='image'),[{type:'image',source:{type:'base64',media_type:'image/png',data}}])
          assert.equal(content.filter((x:any)=>x.type==='text' && x.text).length,1)
        } else assert.equal(typeof content==='string'?content:content[0].text,'user')
      } else {
        assert.equal(body.reasoning_effort,effort)
        if(role==='vision')assert.ok(JSON.stringify(body).includes(image.url))
      }
    }
  }
  for(const url of ['https://example.invalid/x.png','data:image/png;base64,!']) {
    assert.throws(()=>buildAuditedTextBody({provider:'runware',model:'anthropic:claude@opus-5.6',apiKey:'fixture',system:'s',user:'u',images:[{url}]}),notSent)
  }
})

const nano = 'auto 1:1 3:2 2:3 4:3 3:4 5:4 4:5 16:9 9:16 21:9 4:1 1:4 8:1 1:8'.split(' ')
const flux = 'auto 21:9 2:1 16:9 3:2 7:5 4:3 5:4 1:1 4:5 3:4 5:7 2:3 9:16 1:2'.split(' ')
const sense = 'sensenova/SenseNova-U1.6-8B-MoT', moss = 'OpenMOSS-Team/MOSS-Image'
const fixed = {
  [sense]:{'1:1':'2048x2048','16:9':'2720x1536','9:16':'1536x2720','3:2':'2496x1664','2:3':'1664x2496','4:3':'2336x1760','3:4':'1760x2336'},
  [moss]:{'1:1':'1024x1024','2:3':'832x1216','3:2':'1216x832','3:4':'896x1152','4:3':'1152x896','9:16':'768x1344','16:9':'1344x768','21:9':'1568x672'},
}

test('December 25 generation and edits reach real multipart, native JSON and fal queue builders for each size', async t=>{
  const r=await createRefineRuntime({startServer:false})
  t.after(()=>r.close())
  const url='https://fixture.invalid/mock.png'
  const base64=(await sharp(r.image).resize(512,512).png().toBuffer()).toString('base64')
  const source='data:image/png;base64,'+base64
  const posts:{url:string,body:any,headers:Headers}[]=[]
  r.legacy.configureProviderWorkflow({...r.workflow!,active:()=>true,call:async(_,fn)=>fn(),
    pending:async()=>undefined,checkpoint:async()=>{},record:async()=>{}})
  r.legacy.configureRuntimeFetch(async(endpoint:string,init:RequestInit={})=>{
    if(endpoint===url)return new Response(new Uint8Array(r.output),{headers:{'Content-Type':'image/png'}})
    if(endpoint.includes('/requests/fixture'))return Response.json({images:[{url}]})
    assert.equal(init.method,'POST')
    posts.push({url:endpoint,body:init.body instanceof FormData ? init.body : JSON.parse(String(init.body)),headers:new Headers(init.headers)})
    if(endpoint.startsWith('https://queue.fal.run/'))return Response.json({request_id:'fixture',status:'COMPLETED'})
    if(endpoint.startsWith('https://api.siliconflow.cn/'))return Response.json({images:[{url}]})
    return Response.json({data:[{url}]})
  })
  const draw=async(provider:string,id:string,ratio:string,tier:string,count=0)=>{
    const references=Array.from({length:count-1},()=>({mimeType:'image/png',dataUrl:source,base64}))
    const edit=count>1?{references,inputs:{version:1,references:references.map((_,i)=>({objectKey:'ref'+i,purpose:'style'}))}}:undefined
    const before=posts.length
    await r.legacy.callImageModel(provider,id,'fixture','draw',ratio,count?source:'',tier,true,undefined,undefined,edit)
    assert.equal(posts.length,before+1,id)
    return posts[before]
  }
  for(const id of [sense,moss] as const){
    const tier=id===sense?'2K':'1K'
    for(const [ratio,size] of Object.entries(fixed[id])) for(const count of id===sense?[0,1,2,3,4]:[0]){
      const {url,body}=await draw('siliconflow',id,ratio,tier,count)
      assert.equal(url,'https://api.siliconflow.cn/v1/images/generations')
      assert.deepEqual(body,{model:id,prompt:body.prompt,image_size:size,...(count?{images:Array.from({length:count},()=>({url:source}))}:{})})
      assert.ok(body.prompt.includes('draw'))
    }
  }
  const legacy=await draw('siliconflow','Qwen/Qwen-Image','1:1','1K')
  assert.equal(legacy.body.cfg,4)
  assert.equal(legacy.body.num_inference_steps,50)
  const legacyEdit=await draw('siliconflow','Qwen/Qwen-Image-Edit','auto','auto',1)
  assert.equal(legacyEdit.body.image,source)
  assert.ok(!('images' in legacyEdit.body))
  for(const count of [0,1,3]){
    for(const id of ['seedream-5-5','nano-banana-3']){
      const banana=id==='nano-banana-3'
      for(const tier of banana?['1K','2K','4K','8K']:['1K','1.5K','2K']) for(const ratio of banana?nano:['auto','1:1','16:9']){
        const {url,body,headers}=await draw('ideogram',id,ratio,tier,count)
        assert.equal(url,'https://api.ideogram.ai/v2/image/generate/'+id)
        assert.equal(headers.get('Api-Key'),'fixture')
        assert.ok(body instanceof FormData)
        assert.equal(body.get('num_images'),'1')
        assert.equal(body.get('async'),'false')
        assert.equal(body.getAll('images').length,count)
        for(const file of body.getAll('images')){
          assert.ok(file instanceof Blob)
          assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),base64)
        }
        if(banana||ratio==='auto'){
          assert.equal(body.get('aspect_ratio'),ratio)
          assert.equal(body.get('resolution_tier'),tier)
          assert.ok(!body.has('resolution'))
        }else{
          const [w,h]=String(body.get('resolution')).split('x').map(Number)
          assert.equal(w/h,ratio==='1:1'?1:16/9)
          assert.ok(w*h>=920000 && w*h<=4620000)
          assert.ok(!body.has('aspect_ratio')&&!body.has('resolution_tier'))
        }
      }
    }
    for(const suffix of ['','fast/']){
      const stem='blackforestlabs/flux-3.1/'+suffix
      for(const tier of ['1K','2K','4K'])for(const ratio of flux){
        const {url,body}=await draw('fal',stem+'text-to-image',ratio,tier,count)
        assert.equal(url,'https://queue.fal.run/'+stem+(count?'edit-image':'text-to-image'))
        assert.deepEqual(body,{prompt:body.prompt,aspect_ratio:ratio,resolution:tier.toLowerCase(),output_format:'png',enable_prompt_expansion:false,
          ...(count?{image_urls:Array(count).fill(source)}:{})})
      }
    }
    for(const tier of ['1K','1.5K','2K']) for(const ratio of ['auto','1:1','16:9']){
      const {url,body}=await draw('fal','bytedance/seedream/v5.5/text-to-image',ratio,tier,count)
      assert.equal(url,'https://queue.fal.run/bytedance/seedream/v5.5/'+(count?'edit':'text-to-image'))
      if(ratio==='auto')assert.equal(body.image_size,'auto_'+tier)
      else assert.equal(body.image_size.width/body.image_size.height,ratio==='1:1'?1:16/9)
      assert.equal(body.output_format,'png')
      assert.equal(body.num_images,1)
      assert.deepEqual(body.image_urls,count?Array(count).fill(source):undefined)
    }
  }
  for (const [id,limit] of [['seedream-5-5',10],['nano-banana-3',14]] as const) {
    const {body} = await draw('ideogram',id,'1:1','1K',limit)
    assert.equal(body.getAll('images').length,limit)
    await assert.rejects(draw('ideogram',id,'1:1','1K',limit+1),notSent)
  }
  for (const id of ['blackforestlabs/flux-3.1/text-to-image','blackforestlabs/flux-3.1/fast/text-to-image','bytedance/seedream/v5.5/text-to-image']) {
    const {body} = await draw('fal',id,'1:1','1K',10)
    assert.deepEqual(body.image_urls,Array(10).fill(source))
    await assert.rejects(draw('fal',id,'1:1','1K',11),notSent)
  }
  const before=posts.length
  await assert.rejects(draw('siliconflow',sense,'1:1','2K',5))
  await assert.rejects(draw('siliconflow',sense,'21:9','2K'))
  await assert.rejects(draw('siliconflow',moss,'1:1','1K',1))
  await assert.rejects(draw('siliconflow',moss,'1:1','2K'))
  await assert.rejects(draw('ideogram','nano-banana-3','2:1','2K'))
  await assert.rejects(draw('fal','blackforestlabs/flux-3.1/text-to-image','8:1','1K'))
  assert.equal(posts.length,before)
})

test('Seedream pixel limits are channel specific, including exclusive modes and fal preset spelling',()=>{
  const ideogram=(body:object)=>assertImageWireSize('ideogram','seedream-5-5',body)
  for(const resolution of ['1000x920','2100x2200','4096x256','256x4096'])ideogram({resolution})
  for(const resolution of ['1000x919','2100x2201','4097x256','255x4060','16384x256','1:1'])assert.throws(()=>ideogram({resolution}),notSent)
  for(const extra of [{aspect_ratio:'auto'},{resolution_tier:'2K'}])assert.throws(()=>ideogram({resolution:'1024x1024',...extra}),notSent)
  const fal=(image_size:unknown)=>assertImageWireSize('fal','bytedance/seedream/v5.5/text-to-image',{image_size})
  for(const preset of ['square_hd','square','portrait_4_3','portrait_16_9','landscape_4_3','landscape_16_9','auto_1K','auto_1.5K','auto_2K'])fal(preset)
  for(const [width,height] of [[960,960],[3840,2160],[4096,256]])fal({width,height})
  for(const [width,height] of [[959,960],[3841,2160],[4097,256]])assert.throws(()=>fal({width,height}),notSent)
})
