import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import type { ImageChannelCheckpoint } from '../../../packages/api/src/image-channel-adapters.js'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { BAILIAN_ASYNC_IMAGE_URL, BAILIAN_MULTIMODAL_URL, BAILIAN_TASK_PREFIX, runBailianImageTask } from '../src/bailian-image-task.js'

const imageUrl = 'https://generated.invalid/dashscope.png'
const taskId = 'image_task-1'
const usage = {input_image_count:1,input_image_type:'qima_input_1k',output_image_count:1,output_image_type:'qima_output_1k'}

test('journaled Qwen and Wan bind, checkpoint, poll, record usage and download the exact edit result', async () => {
  const r = await createRefineRuntime({tokenDance:true})
  try {
    const bytes = await sharp({create:{width:512,height:512,channels:3,background:'white'}}).png().toBuffer()
    const input = 'data:image/png;base64,' + bytes.toString('base64')
    for (const model of ['qwen-image-3.0','qwen-image-3.0-pro','qwen-image-3.5','wan2.7-image','wan2.7-image-pro']) {
      const events: string[] = []
      let saved: ImageChannelCheckpoint | undefined
      let binding: string | undefined
      let failPoll = true
      const edited = () => r.legacy.callImageModel('bailian',model,'fixture','Keep the labels','1:1',input,'1K')
      r.legacy.configureProviderWorkflow({ ...r.workflow!,
        active:()=>true, plusUsageEnabled:()=>true, call:(_descriptor,op)=>op(),
        pending:async()=>saved,
        bindBailianTask:async (m:string,id:string)=>{assert.equal(m,model);binding=id;events.push('bind')},
        checkpoint:async (value:ImageChannelCheckpoint)=>{saved=value;events.push('checkpoint')},
        beforeTransport:async (url,init)=>{
          if(url.startsWith(BAILIAN_TASK_PREFIX)){
            events.push('authorize poll')
            if(url!==BAILIAN_TASK_PREFIX+binding)throw Object.assign(new Error('unbound poll'),{name:'PlusBudgetValidationError',localInputFailure:true,requestState:'not_sent'})
          }
          return init
        },
        record:async (info:any)=>{
          assert.deepEqual(info,{provider:'bailian',model,protocol:'bailian-multimodal-generation',operation:'image_edit',
            requestId:'fixture-poll',usage,imageSize:'1K',size:'1024*1024',billingStatus:'unconfirmed'})
          events.push('record')
        },
      })
      r.legacy.configureRuntimeFetch(async (url:any,init:any)=>{
        if(url===BAILIAN_ASYNC_IMAGE_URL){
          events.push('submit');assert.equal(init.method,'POST')
          assert.equal(new Headers(init.headers).get('x-dashscope-async'),'enable')
          const body=JSON.parse(init.body)
          assert.deepEqual(body.input.messages,[{role:'user',content:[{image:input},{text:'Keep the labels'}]}])
          assert.deepEqual(body.parameters,{size:'1024*1024',n:1,watermark:false,...(model.startsWith('wan')?{thinking_mode:true}:model==='qwen-image-3.5'?{}:{prompt_extend:true})})
          return Response.json({output:{task_id:taskId}})
        }
        if(url===BAILIAN_TASK_PREFIX+taskId){
          events.push('poll');assert.equal(init.method,'GET')
          if(failPoll)return new Response(null,{status:503})
          return Response.json({request_id:'fixture-poll',usage,output:{task_id:taskId,task_status:'SUCCEEDED',choices:[{message:{content:[{image:imageUrl}]}}]}})
        }
        assert.equal(url,imageUrl);events.push('download')
        return new Response(new Uint8Array(bytes))
      })
      await assert.rejects(edited(),{pollOnly:true,recoveryAction:'resume',requestState:'unknown',uncertain:false})
      assert.deepEqual(events,['submit','bind','checkpoint','authorize poll','poll'])
      assert.deepEqual(saved,{provider:'bailian',model,taskId})
      failPoll=false
      assert.equal(await edited(),bytes.toString('base64'))
      assert.deepEqual(events.splice(5),['authorize poll','poll','record','download'])
      saved={provider:'bailian',model,taskId:'wrong-but-valid'}
      await assert.rejects(edited(),/unbound poll/)
      assert.deepEqual(events.splice(5),['authorize poll'])
      for(const invalid of [{provider:'another'},{model:'wrong'},{taskId:'bad/id'},{failed:true}]){
        saved={provider:'bailian',model,taskId,...invalid}
        await assert.rejects(edited(),{uncertain:true})
        assert.equal(events.length,5)
      }
    }
  } finally {await r.close()}
})

test('terminal task failure retains unknown usage and standalone Qwen uses synchronous delivery',async()=>{
  const r=await createRefineRuntime({tokenDance:true})
  try {
    const model='qwen-image-3.0-pro', events:string[]=[]
    const call=()=>r.legacy.callImageModel('bailian',model,'fixture','Draw labels','1:1','','1K')
    let active=true
    r.legacy.configureProviderWorkflow({ ...r.workflow!,
      active:()=>active, call:(_d,op)=>op(), pending:async()=>({provider:'bailian',model,taskId}),
      checkpoint:async()=>assert.fail('unexpected submit'), record:async()=>assert.fail('unexpected receipt'),
    })
    r.legacy.configureRuntimeFetch(async(url:any,init:any)=>{
      events.push(url)
      if(url===BAILIAN_TASK_PREFIX+taskId)return Response.json({code:'FailedFixture',output:{task_id:taskId,task_status:'FAILED',code:'FailedFixture'}})
      if(url===BAILIAN_MULTIMODAL_URL){
        assert.equal(init.method,'POST');assert.equal(new Headers(init.headers).has('x-dashscope-async'),false)
        return Response.json({output:{choices:[{message:{content:[{image:imageUrl}]}}]}})
      }
      assert.equal(url,imageUrl)
      return new Response(new Uint8Array(r.image))
    })
    await assert.rejects(call(),(error:any)=>error.terminal===true && !error.pollOnly)
    assert.deepEqual(events,[BAILIAN_TASK_PREFIX+taskId])
    active=false
    assert.equal(await call(),r.image.toString('base64'))
    assert.deepEqual(events,[BAILIAN_TASK_PREFIX+taskId,BAILIAN_MULTIMODAL_URL,imageUrl])
  }finally{await r.close()}
})

test('a lost bind or checkpoint never starts polling, and a restored checkpoint never repairs a missing binding',async()=>{
  const events:string[]=[],model='wan2.7-image-pro'
  const saved:ImageChannelCheckpoint={provider:'bailian',model,taskId}
  const journal={
    plusUsageEnabled:()=>true,pending:async():Promise<ImageChannelCheckpoint|undefined>=>undefined,
    bindBailianTask:async()=>{events.push('bind');throw Error('lost bind')},
    checkpoint:async()=>{events.push('checkpoint');throw Error('lost checkpoint')},
  }
  const submit=async()=>{events.push('submit');return taskId}
  const read=async()=>{events.push('verify poll');throw Object.assign(Error('unbound'),{name:'PlusBudgetValidationError',requestState:'not_sent'})}
  await assert.rejects(runBailianImageTask(model,journal,submit,read),/lost bind/)
  assert.deepEqual(events.splice(0),['submit','bind'])
  await assert.rejects(runBailianImageTask(model,{...journal,bindBailianTask:async()=>{events.push('bind')}},submit,read),/lost checkpoint/)
  assert.deepEqual(events.splice(0),['submit','bind','checkpoint'])
  await assert.rejects(runBailianImageTask(model,{...journal,pending:async()=>saved},submit,read),{uncertain:true,requestState:'unknown',recoveryAction:'review_request'})
  assert.deepEqual(events,['verify poll'])
})
