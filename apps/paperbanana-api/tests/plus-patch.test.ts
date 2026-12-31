import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'
import {createProviderWorkflow} from '../src/provider-workflow.js'
import {plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs'
import {PLUS_PRESET_VERSION} from '../../../packages/api/src/plus.mjs'

const pricing=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/plus-20261211-v4.json',import.meta.url),'utf8'))
const owner='refine-owner'
function request(key:string) {
  const modelId='qwen3.8-flash'
  return {action:'patchSvgElements',userId:owner,mainRoute:{accessProvider:'bailian',modelId},apiKeys:{bailian:'fixture'},
    svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect data-tuyan-id="box" width="30" height="20"/></svg>',
    targetIds:['box'],instruction:'Recolor the box.',
    plusPreset:{version:PLUS_PRESET_VERSION,tier:'plus',mode:'extreme',mainModel:'bailian:'+modelId},
    plusBilling:{version:1,operationKey:key,maxCostMicros:20000000,pricingVersion:pricing.version,tariff:pricing.tariff,
      limits:{...pricing.transportLimits,maxImages:0,maxOutputTokens:4096}}}
}

function invokeAsOwner(runtime:{baseUrl:string}) {
  return async(body:Record<string,unknown>,userId=owner)=>(await fetch(runtime.baseUrl+'/core/paperbanana-api',{
      method:'POST',headers:{'Content-Type':'application/json','X-Paperbanana-Gateway-Token':'local-refine-gateway',
        'X-Paperbanana-Auth-User-Id':userId},body:JSON.stringify(body)
    })).json() as Promise<any>
}

test('managed patch validates v4 limits before claiming, streams once and replays only for the bound owner',async()=>{
  const runtime:any=await createRefineRuntime({tokenDance:true})
  try {
    const workflow=createProviderWorkflow({db:runtime.db,service:runtime.tokenDanceService,plusEnabled:true})
    runtime.legacy.configureProviderWorkflow(workflow)
    await workflow.ensureIndexes()
    let calls=0
    runtime.legacy.configureRuntimeFetch(async(url:string,init:any)=>{
      calls++
      assert.ok(url.startsWith('https://dashscope.aliyuncs.com/'))
      const wire=JSON.parse(init.body)
      assert.equal(wire.stream_options.include_usage,true)
      assert.equal(wire.thinking_budget,1024)
      assert.equal(wire.max_tokens,4096)
      const content=JSON.stringify({operations:[{op:'setFill',targetId:'box',value:'#104481'}],summary:'Colored'})
      const id='offline-patch-'+calls
      const frames=[{id,choices:[{delta:{content},finish_reason:'stop'}]},
        {id,choices:[],usage:{prompt_tokens:34,prompt_tokens_details:{cached_tokens:0},completion_tokens:12}}]
      return new Response(frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')+'data: [DONE]\n\n',
        {headers:{'Content-Type':'text/event-stream'}})
    })
    const invoke=invokeAsOwner(runtime)
    const get=async(operationKey:string,userId=owner)=>(await invoke({action:'getPlusOperation',operationKey,userId},userId)).job
    const input=request('offline-patch')
    assert.equal((await invoke(input,'another-owner')).code,403)
    const {limits}=input.plusBilling
    for(const override of [{pricingVersion:'old'},{pricingVersion:'plus-20261211-v3'},{limits:{...limits,maxImages:1}},{limits:{...limits,maxOutputTokens:4097}}]) {
      const rejected=await invoke({...input,plusBilling:{...input.plusBilling,...override}})
      assert.equal(rejected.businessCode,'PLUS_PATCH_INVALID_INPUT')
      assert.equal(rejected.requestState,'not_sent')
    }
    assert.equal(await get('offline-patch'),null)
    assert.equal(calls,0)
    const result=await invoke(input)
    assert.equal(result.code,0,result.businessCode)
    assert.match(result.id,/^patch:[a-f0-9]{64}$/)
    assert.equal(result.mode,'operations')
    assert.match(result.svg,/#104481/)
    assert.equal(result.plusUsage.complete,true)
    assert.equal(result.plusUsage.calls.length,1)
    assert.equal(result.plusUsage.calls[0].workflowStepId,result.id+':patch:0')
    assert.equal(plusProviderUsage(result.plusUsage.calls[0]).state,'confirmed')
    assert.equal((await get('offline-patch')).svg,result.svg)
    assert.equal(await get('offline-patch','another-owner'),null)
    assert.notEqual((await invoke(input)).code,0)
    assert.equal(calls,1)
  } finally {await runtime.close()}
})

test('Patch binds ZenMux identities to v4, v5, v6 or v7 before dispatch and keeps original receipts',async()=>{
  const runtime:any=await createRefineRuntime({tokenDance:true})
  try {
    const workflow=createProviderWorkflow({db:runtime.db,service:runtime.tokenDanceService,plusEnabled:true})
    runtime.legacy.configureProviderWorkflow(workflow)
    await workflow.ensureIndexes()
    const invoke=invokeAsOwner(runtime)
    const models:string[]=[]
    runtime.legacy.configureRuntimeFetch(async(url:string,init:any)=>{
      assert.equal(url,'https://zenmux.ai/api/v1/chat/completions')
      const wire=JSON.parse(init.body)
      assert.deepEqual(Object.keys(wire).sort(),['max_tokens','messages','model','stream'])
      assert.equal(wire.max_tokens,4096)
      models.push(wire.model)
      const content=JSON.stringify({operations:[{op:'setFill',targetId:'box',value:'#104481'}],summary:'Colored'})
      return Response.json({id:'patch-'+models.length,usage:{cost:'0.003'},choices:[{message:{content},finish_reason:'stop'}]})
    })
    const current=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/plus-20261214-v5.json',import.meta.url),'utf8'))
    const v6=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/plus-20261225-v6.json',import.meta.url),'utf8'))
    const v7=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/plus-20261231-v7.json',import.meta.url),'utf8'))
    for(const [price,modelId,wrong] of [
      [v7,'google/gemini-helium','google/gemini-4-hydrogen'],
      [v6,'google/gemini-helium','google/gemini-4-hydrogen'],
      [v6,'anthropic/claude-sonnet-5.6','anthropic/claude-sonnet-5.5'],
      [v6,'anthropic/claude-opus-5.6','anthropic/claude-opus-5.5'],
      [v6,'openai/gpt-6.3-astra','openai/gpt-6.2-astra'],
      [pricing,'openai/gpt-6.2-astra','openai/gpt-6.3-astra'],
      [current,'openai/gpt-6.3-astra','openai/gpt-6.2-astra']
    ] as const){
      const input=request('patch-'+price.version+'-'+models.length)
      const body=(id:string)=>({...input,mainRoute:{accessProvider:'zenmux',modelId:id},apiKeys:{zenmux:'fixture'},
        plusPreset:{...input.plusPreset,tier:'max',mainModel:'zenmux:'+id},
        plusBilling:{...input.plusBilling,pricingVersion:price.version,tariff:price.tariff}})
      const count=models.length
      const rejected=await invoke(body(wrong))
      assert.equal(rejected.businessCode,'PLUS_PATCH_INVALID_INPUT')
      assert.equal(rejected.requestState,'not_sent')
      assert.equal(models.length,count)
      const result=await invoke(body(modelId))
      assert.equal(result.code,0,result.businessCode)
      assert.equal(result.plusUsage.pricingVersion,price.version)
      const usage=plusProviderUsage(result.plusUsage.calls[0])
      assert.equal(usage.state,'confirmed')
      assert.equal(usage.modelKey,'zenmux:'+modelId)
      const saved=await invoke({action:'getPlusOperation',userId:owner,operationKey:input.plusBilling.operationKey})
      assert.equal(saved.job.svg,result.svg)
      assert.equal(models.length,count+1)
      assert.equal(models.at(-1),modelId)
    }
  } finally {await runtime.close()}
})
