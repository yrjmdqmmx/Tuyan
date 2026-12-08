import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { applyThinkingSnapshot, compileThinkingSelection, thinkingProfile } from '../../../packages/api/src/thinking.js'

const batch = JSON.parse(readFileSync(new URL('../../../test-support/fixtures/catalog-20261208.json', import.meta.url),'utf8'))
const bailian = {workspaceId:'offline',region:'cn-beijing'}
const origin = 'https://offline.cn-beijing.maas.aliyuncs.com'
const m4 = 'MiniMax/MiniMax-M4'
const output = 'https://fixture.invalid/output.png'

test('Bailian MiniMax M4 keeps the provider default and clears incompatible inherited parameters', () => {
  const route = { provider: 'bailian', modelId: m4, protocol: 'bailian-openai-chat' }
  for (const role of ['main', 'vision'] as const) {
    const profile = thinkingProfile(route.provider, route.modelId, role, route.protocol)
    const effort = profile.controls.find((control: { key: string }) => control.key === 'effort')
    assert.equal(effort.default, 'max')
    assert.deepEqual(effort.values, ['low', 'medium', 'high', 'xhigh', 'max'])
    const snapshot = compileThinkingSelection({ ...route, options: {} }, role)
    const inherited = { model: m4, max_tokens: 512, n: 3, stop: ['END'], reasoning_effort: 'none',
      thinking: { type: 'disabled' }, enable_thinking: false }
    assert.deepEqual(applyThinkingSnapshot(inherited, snapshot), { model: m4, max_tokens: 512 })
  }
})

test('December 8 text and vision calls use channel-specific IDs, verified routes and M4 effort', async t => {
  const runtime = await createRefineRuntime({startServer:false})
  t.after(() => runtime.close())
  const calls: {url:string,body:any}[] = []
  let snapshot: ReturnType<typeof compileThinkingSelection> | undefined
  runtime.legacy.configureProviderWorkflow({...runtime.workflow!, active:()=>true, thinking:()=>snapshot,
    call:async (_,execute)=>execute(), record:async()=>{}})
  runtime.legacy.configureRuntimeFetch(async (url:string,init:RequestInit) => {
    assert.equal(init.method,'POST')
    const body = JSON.parse(String(init.body))
    calls.push({url,body})
    if (!body.stream) return Response.json({choices:[{finish_reason:'stop',message:{content:'visible'}}]})
    return new Response('data: {"choices":[{"delta":{"content":"visible"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
  })
  const image = {mimeType:'image/png',url:'data:image/png;base64,'+runtime.image.toString('base64'),width:120,height:80,size:runtime.image.length}
  for (const row of [...batch.models,...batch.updated].filter(row=>row.output.includes('text'))) {
    const {provider,id} = row
    const endpoint = provider === 'qianfan' ? 'https://qianfan.baidubce.com/v2' : provider === 'antling'
      ? 'https://api.ant-ling.com/v1' : id === 'qwen4-35b-a3b' ? 'https://dashscope.aliyuncs.com/compatible-mode/v1' : origin+'/compatible-mode/v1'
    // The Ant Ling product route uses the same text adapter as Ling-3.2-flash.
    const visionModes = provider === 'bailian' && row.input.includes('image') ? [false,true] : [false]
    for (const vision of visionModes) {
      const options = id === m4 ? [undefined,'low','medium','high','xhigh','max'] : [undefined]
      for (const effort of options) {
        snapshot = id === m4 ? compileThinkingSelection({provider,modelId:id,protocol:'bailian-openai-chat',options:effort?{effort}:{}},vision?'vision':'main') : undefined
        const before = calls.length
        const result = vision ? await runtime.legacy.callVisionModel(provider,id,'fixture','method','caption',[image],undefined,undefined,undefined,bailian)
          : await runtime.legacy.callTextModel(provider,id,'fixture','system','user',[],{bailian})
        assert.equal(result,'visible',id)
        assert.equal(calls.length,before+1,id)
        const {url,body} = calls[before]
        assert.equal(url,endpoint+'/chat/completions',id)
        assert.equal(body.model,id)
        if (vision) assert.match(JSON.stringify(body.messages),/image_url/)
        if (id === m4) {
          assert.equal(body.reasoning_effort,effort)
          assert.ok(['thinking','enable_thinking','stop','n'].every(key=>!Object.hasOwn(body,key)))
        }
      }
    }
  }
  const before = calls.length
  const invalid: Record<string,string>[] = [{effort:'none'},{mode:'disabled'}]
  for (const options of invalid) {
    assert.throws(()=>compileThinkingSelection({provider:'bailian',modelId:m4,protocol:'bailian-openai-chat',options},'main'))
  }
  await assert.rejects(runtime.legacy.callTextModel('bailian','antdigital/Ling-3.1-flash','fixture','system','user',[image],{bailian}), /仅支持文本输入/)
  const retired = 'tencent/Hy4-preview'
  const expected = {businessCode:'MODEL_UNAVAILABLE',requestState:'not_sent',replacement:null,message:/原型号已不可用，请重新选择/}
  const legacy = runtime.legacy as typeof runtime.legacy & { resolveModelRouting(body: Record<string,unknown>): unknown }
  assert.throws(()=>legacy.resolveModelRouting({provider:'siliconflow',mainModelName:retired,outputFormat:'svg',visionMode:'none'}),expected)
  await assert.rejects(runtime.legacy.callTextModel('siliconflow',retired,'fixture','system','user'),expected)
  assert.equal(calls.length,before)
})

test('Bailian image generation and editing send a single workspace task with the official size fields',async t=>{
  const runtime = await createRefineRuntime({startServer:false})
  t.after(()=>runtime.close())
  const source = 'data:image/png;base64,'+(await sharp({create:{width:320,height:320,channels:3,background:'#fff'}}).png().toBuffer()).toString('base64')
  let checkpoint:any
  const posts:any[] = []
  let polls = 0
  runtime.legacy.configureProviderWorkflow({...runtime.workflow!,active:()=>true,call:async(_,fn)=>fn(),
    pending:async()=>checkpoint, checkpoint:async(value:unknown)=>{checkpoint=value},record:async()=>{}})
  runtime.legacy.configureRuntimeFetch(async(url:string,init:RequestInit)=>{
    if(url===output) return new Response(new Uint8Array(runtime.output), {headers:{'Content-Type':'image/png'}})
    if(init.method==='GET'){
      assert.equal(url,origin+'/api/v1/tasks/offline')
      polls++
      return Response.json({output:{task_status:'SUCCEEDED',choices:[{message:{content:[{image:output}]}}]}})
    }
    assert.equal(url,origin+'/api/v1/services/aigc/image-generation/generation')
    assert.equal(init.method,'POST')
    assert.equal(new Headers(init.headers).get('X-DashScope-Async'),'enable')
    posts.push(JSON.parse(String(init.body)))
    return Response.json({output:{task_id:'offline'}})
  })
  for(const {id} of batch.models.filter((m:any)=>m.output.includes('image'))){
    const vidu=id.startsWith('vidu/'), long=id.includes('-long-')
    const sizes = vidu ? [['auto','1K'],['1:1','2K'],['16:9','4K']] : long ? [['auto','1K'],['auto','2K']] : [['auto','2K'],['4:3','4K'],['21:9','8K']]
    for(const original of ['',source]) for(const [ratio,tier] of sizes){
      checkpoint=undefined
      const before=posts.length, previousPolls=polls
      const call=()=>runtime.legacy.callImageModel('bailian',id,'fixture','draw',ratio,original,tier,true,undefined,undefined,undefined,bailian)
      assert.equal(await call(),runtime.output.toString('base64'))
      assert.equal(await call(),runtime.output.toString('base64'))
      assert.equal(posts.length,before+1,id)
      assert.equal(polls,previousPolls+2)
      const {model,parameters,input}=posts[before]
      assert.equal(model,id)
      const image=input.messages[0].content.find((item:any)=>item.image)
      assert.equal(Boolean(image),Boolean(original))
      if(image) {assert.match(image.image,/^https?:\/\//);assert.equal(image.image_type,long?'subject':undefined)}
      assert.deepEqual(parameters, vidu ? {n:1,watermark:false,...(ratio==='auto'?{}:{size:ratio==='1:1'?'2048*2048':'3840*2160'})}
        : {n:1,watermark:false,resolution:tier.toLowerCase(),...(long?{skill:'webpage'}:{aspect_ratio:ratio})})
    }
    const before=posts.length
    for(const [ratio,tier] of (vidu?[['4:1','2K'],['1:1','8K']]:long?[['1:1','2K'],['auto','4K']]:[['4:1','2K'],['1:1','1K']])){
      await assert.rejects(runtime.legacy.callImageModel('bailian',id,'fixture','draw',ratio,'',tier,true,undefined,undefined,undefined,bailian))
      assert.equal(posts.length,before)
    }
  }
})
