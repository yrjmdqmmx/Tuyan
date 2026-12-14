import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'
import {createProviderWorkflow} from '../src/provider-workflow.js'
import {plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs'
import {PLUS_PRESET_VERSION} from '../../../packages/api/src/plus.mjs'

const pricing=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/plus-20261214-v5.json',import.meta.url),'utf8'))
test('managed optimization binds one transport to the owner, reads all materials and reconciles only final usage',async()=>{
  const r:any=await createRefineRuntime({tokenDance:true})
  try{
    const workflow=createProviderWorkflow({db:r.db,service:r.tokenDanceService,plusEnabled:true})
    r.legacy.configureProviderWorkflow(workflow)
    await workflow.ensureIndexes()
    const prepared=await r.post({action:'prepareMaterialUpload',files:[{filename:'source.png',size:r.image.length}]})
    const file=prepared.data.uploads[0]
    assert.ok((await fetch(file.uploadUrl,{method:'PUT',headers:{'Content-Type':file.mimeType},body:new Uint8Array(r.image)})).ok)
    assert.equal((await r.post({action:'finalizeMaterialUpload',materialId:file.id})).data.code,0)
    const wires:any[]=[]
    const started=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>()
    r.legacy.configureRuntimeFetch(async(url:string,init:any)=>{
      if(url.startsWith(r.baseUrl+'/objects/')){
        const o=r.objects.get(decodeURIComponent(url.slice((r.baseUrl+'/objects/').length)))
        return new Response(o?new Uint8Array(o.bytes):'',{status:o?200:404,headers:{'Content-Type':o?.mimeType||'image/png'}})
      }
      const wire=JSON.parse(init.body);wires.push(wire)
      assert.equal(wire.max_tokens,4096)
      const content='Draw a clear sequence of stages.',id='receipt-'+wires.length
      if(url.startsWith('https://zenmux.ai/')){
        assert.equal(wire.stream,false)
        assert.equal(wire.thinking_budget,undefined)
        return Response.json({id,usage:{cost:'0.000001'},choices:[{finish_reason:'stop',message:{content}}]})
      }
      assert.match(url,/^https:\/\/dashscope\.aliyuncs\.com\//)
      assert.equal(wire.thinking_budget,1024)
      assert.equal(wire.stream_options.include_usage,true)
      if(wires.length===1){started.resolve();await resume.promise}
      const frames=[{id,choices:[{delta:{content},finish_reason:'stop'}]},{id,choices:[],usage:{prompt_tokens:30,prompt_tokens_details:{cached_tokens:0},completion_tokens:10}}]
      return new Response(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    })
    const body=(key:string,provider='bailian',files:any[]=[])=>{
      const modelId=provider==='zenmux'?'google/gemini-4-hydrogen':'qwen3.8-flash'
      return {action:'optimizeInputs',userId:'refine-owner',target:'methodContent',inputs:{methodContent:files.length?'':'draw stages',caption:'',negativePrompt:''},materialFiles:files,
        mainRoute:{accessProvider:provider,modelId},apiKeys:{[provider]:'fixture'},
        plusPreset:{version:PLUS_PRESET_VERSION,tier:provider==='zenmux'?'pro':'plus',mode:'extreme',mainModel:provider+':'+modelId},
        plusBilling:{version:1,operationKey:key,maxCostMicros:20000000,pricingVersion:pricing.version,tariff:pricing.tariff,
          limits:{...pricing.transportLimits,maxImages:files.length?4:0,maxOutputTokens:4096}}}
    }
    const get=(key:string,userId='refine-owner')=>r.invoke({action:'getPlusOperation',userId,operationKey:key})
    const first=r.invoke(body('bailian-text'))
    await Promise.race([started.promise,first.then((v:any)=>{throw Error('transport never reached: '+JSON.stringify(v))})])
    const running=(await get('bailian-text')).job
    assert.equal(running.status,'running');assert.equal(running.plusUsage.confirmedUnbilled,false)
    const duplicate=await r.invoke(body('bailian-text'));assert.notEqual(duplicate.code,0)
    resume.resolve()
    const success=await first
    assert.equal(success.code,0,JSON.stringify(success));assert.equal(success.plusUsage.complete,true)
    assert.equal(plusProviderUsage(success.plusUsage.calls[0]).state,'confirmed')
    const saved=(await get('bailian-text')).job
    assert.equal(saved.optimizedText,success.optimizedText);assert.equal(saved.id,success.id)
    assert.equal((await get('bailian-text','another-owner')).job,null)
    for(const provider of ['zenmux','bailian']){
      const request=body(provider+'-materials',provider,[{id:file.id}])
      const result=await r.invoke({...request,target:'editInstruction',inputs:{...request.inputs,editInstruction:'draw stages'}})
      assert.equal(result.code,0,JSON.stringify(result));assert.equal(result.plusUsage.calls.length,1)
      assert.match(JSON.stringify(wires.at(-1).messages),/data:image\/png;base64,/)
      assert.equal(result.plusUsage.complete,true)
      const usage=plusProviderUsage(result.plusUsage.calls[0])
      assert.equal(usage.state,'confirmed')
      if(provider==='zenmux')assert.equal((usage as any).costNanoUsd,1000)
    }
    const astra=body('astra','zenmux')
    astra.mainRoute.modelId='openai/gpt-6.3-astra'
    astra.plusPreset.tier='max'
    astra.plusPreset.mainModel='zenmux:'+astra.mainRoute.modelId
    const optimized=await r.invoke(astra)
    assert.equal(optimized.code,0,JSON.stringify(optimized))
    assert.equal(wires.at(-1).model,astra.mainRoute.modelId)
    assert.equal(optimized.plusUsage.pricingVersion,pricing.version)
    const astraUsage=plusProviderUsage(optimized.plusUsage.calls[0])
    assert.equal(astraUsage.state,'confirmed')
    assert.equal(astraUsage.modelKey,astra.plusPreset.mainModel)
    const insufficient=body('budget');insufficient.plusBilling.maxCostMicros=1
    for(const request of [insufficient,body('missing','zenmux',[{id:'missing'}])]){
      const result=await r.invoke(request)
      assert.notEqual(result.code,0);assert.equal(result.requestState,'not_sent')
      assert.equal(result.plusUsage.confirmedUnbilled,true);assert.equal((await get(request.plusBilling.operationKey)).job.status,'failed')
    }
    const bad=body('bad-route');bad.mainRoute.modelId='other'
    assert.equal((await r.invoke(bad)).businessCode,'PLUS_OPTIMIZE_INVALID_INPUT')
    assert.equal((await get('bad-route')).job,null)
    assert.equal(wires.length,4)
  }finally{await r.close()}
})
