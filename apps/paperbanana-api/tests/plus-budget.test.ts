import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {OVERSEAS_TEXT_ENDPOINT,OVERSEAS_IMAGE_ENDPOINT,parseRunwareImageReceipt} from '../../../packages/api/src/overseas-channels.mjs'
import {PLUS_PRESET_VERSION,plusTaskSpec} from '../../../packages/api/src/plus.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {boundedPlusTransport,createPlusBudget} from '../src/plus-budget.js'
import {LEGACY_PLUS_PRESET_VERSION,LEGACY_V2_PRESET_VERSION} from '../src/plus-plan.js'
import {memoryDb} from '../../../test-support/memory-db.mjs'
import {fixtureOverseasPricing,fixturePlusPricing as pricing} from '../../../test-support/plus-fixture.mjs'
const url='https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
const body=(maxCostMicros=100000)=>({userId:'fixture-owner',outputFormat:'png',plusPreset:{version:PLUS_PRESET_VERSION,mode:'fast',mainModel:'bailian:qwen3.8-flash',imageModel:'bailian:qwen-image-3.0-pro'},plusBilling:{operationKey:'fixture-op',maxCostMicros,pricingVersion:pricing.version,tariff:pricing.tariff,limits:pricing.transportLimits}})
const init=()=>({method:'POST',body:JSON.stringify({model:'qwen3.8-flash',messages:[{role:'user',content:'fixture'}],thinking_budget:1024,max_tokens:99999})})
test('budget checks final wire model, endpoint, image count and output cap before dispatch',()=>{
 const guarded=boundedPlusTransport(url,init(),body());assert.equal(JSON.parse(String(guarded.init.body)).max_tokens,16384)
 assert.throws(()=>boundedPlusTransport(url,{...init(),body:JSON.stringify({model:'qwen3.8-flash',messages:[]})},body()),/思考/);
 for(const endpoint of ['https://other.invalid/compatible-mode/v1/chat/completions','https://dashscope.aliyuncs.com/unknown'])assert.throws(()=>boundedPlusTransport(endpoint,init(),body()))
 assert.throws(()=>boundedPlusTransport(url,{...init(),body:JSON.stringify({model:'foreign-model',messages:[]})},body()))
 assert.throws(()=>boundedPlusTransport(url,init(),body(1)),/预算/)
 assert.throws(()=>boundedPlusTransport(url,{...init(),body:JSON.stringify({model:'qwen3.8-flash',messages:[{role:'user',content:'X'.repeat(9000)}]})},body()),/材料/)
})
test('durable transport claims never repeat and unknown receipts prevent zero-cost settlement',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'fixture-job',body:body()};await budget.indexes();await budget.prepare(task)
 const results=await Promise.allSettled(['step-a','step-b','step-c','step-d'].map(step=>budget.claim(task,step,url,init())))
 assert.equal(results.filter(r=>r.status==='fulfilled').length,2)
 assert.equal((await budget.summary(task.jobId,task.body.userId))?.complete,false)
 await assert.rejects(budget.claim(task,'step-a',url,init()),/不会再次/)
 for(const step of ['step-a','step-b'])await budget.record(task,step,{provider:'bailian',model:'qwen3.8-flash',requestId:step,usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:20}})
 const after=await budget.summary(task.jobId,task.body.userId);assert.equal(after?.complete,true);assert.equal(after?.calls.length,2)
 assert.equal(await budget.find('other-user','fixture-op'),null)
 await assert.rejects(budget.prepare({...task,body:body(200000)}))
})
test('auth denial cannot erase an earlier uncertain transport or replace a reported receipt',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'prior-uncertain',body:body(200000)}
 await budget.prepare(task)
 for(const step of ['unknown','reported','denied'])await budget.claim(task,step,url,init())
 await budget.record(task,'reported',{provider:'bailian',model:'qwen3.8-flash',requestId:'paid',usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:20}})
 assert.equal(await budget.notSent(task,'denied',{authRejected:true}),true)
 assert.ok(!await budget.notSent(task,'reported',{authRejected:true}))
 const summary=await budget.summary(task.jobId,task.body.userId)
 assert.equal(summary?.confirmedUnbilled,false)
 assert.equal(summary?.complete,false)
 assert.equal(summary?.calls.length,2)
 assert.ok(summary?.calls.some(call=>call.workflowStepId==='unknown'&&call.state==='unknown'))
 assert.ok(summary?.calls.some(call=>call.requestId==='paid'))
})
test('Qwen image transport fixes candidate internals but preserves requested valid resolution',()=>{
 const imageUrl='https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation';
 const result=boundedPlusTransport(imageUrl,{method:'POST',body:JSON.stringify({model:'qwen-image-3.0-pro',input:{messages:[{content:[{text:'fixture'}]}]},parameters:{size:'2048*2048',n:4,seed:123}})},body(200000));
 assert.deepEqual(JSON.parse(String(result.init.body)).parameters,{size:'2048*2048',n:1,watermark:false,prompt_extend:true,prompt_extend_mode:'direct',enable_thinking:true});
})

test('confirmed receipts release only unused bounds once; uncertain calls keep their reservation',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'receipt-job',body:body(100000)};await budget.prepare(task);
 await budget.claim(task,'first',url,init());const upper=(await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros;
 const receipt={provider:'bailian',model:'qwen3.8-flash',requestId:'r-first',usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:20}};
 await Promise.all(Array.from({length:12},()=>budget.record(task,'first',receipt)));
 assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,140);
 await budget.claim(task,'second',url,init());assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,upper+140);
 await budget.notSent(task,'second');await budget.notSent(task,'second');assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,140);
 await assert.rejects(budget.record(task,'first',{...receipt,usage:{...receipt.usage,completion_tokens:21}}),/不一致/);
 await assert.rejects(budget.claim(task,'third',url,init()),/待核对/);assert.equal((await budget.summary(task.jobId,task.body.userId))?.complete,false);
});
test('persisted usage recovers a crash before budget settlement without replaying the provider',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'crash-job',body:body(50000)};await budget.prepare(task);await budget.claim(task,'first',url,init());
 await db.collection('paperbanana_plus_calls').updateOne({_id:'first'},{$set:{state:'reported',receipt:{provider:'bailian',model:'qwen3.8-flash',requestId:'r-crash',usage:{prompt_tokens:100,prompt_tokens_details:{cached_tokens:0},completion_tokens:20},workflowStepId:'first'}}});
 await budget.claim(task,'after-crash',url,init());const upper=boundedPlusTransport(url,init(),task.body).upperMicros;
 assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,upper+140);
});
test('persisted no-transport release recovers after a crash and never releases twice',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'not-sent-crash',body:body(50000)};await budget.prepare(task);await budget.claim(task,'first',url,init());
 await db.collection('paperbanana_plus_calls').updateOne({_id:'first'},{$set:{state:'not_sent',reason:'stopped_before_transport'}});
 await budget.claim(task,'next',url,init());await budget.notSent(task,'first');
 assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,boundedPlusTransport(url,init(),task.body).upperMicros);
});
test('usage exceeding the claimed upper bound halts future calls and stays unsettled',async()=>{
 const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'overrun-job',body:body(100000)};await budget.prepare(task);await budget.claim(task,'first',url,init());
 await assert.rejects(budget.record(task,'first',{provider:'bailian',model:'qwen3.8-flash',requestId:'overrun',usage:{prompt_tokens:100000,completion_tokens:20000,prompt_tokens_details:{cached_tokens:0}}}),/超过预留/);
 await assert.rejects(budget.claim(task,'next',url,init()),/待核对/);assert.equal((await budget.summary(task.jobId,task.body.userId))?.complete,false);
});

test('visible output can be smaller than thinking budget; the cost bound includes both',()=>{
 const result=boundedPlusTransport(url,{...init(),body:JSON.stringify({model:'qwen3.8-flash',messages:[],thinking_budget:1024,max_tokens:512})},body());
 const wire=JSON.parse(String(result.init.body));assert.equal(wire.max_tokens,512);assert.equal(wire.thinking_budget,1024);
 // Fixture output tariff is 2 micro-CNY/token; empty messages cost 4 bytes.
 assert.equal(result.upperMicros,4+2*(512+1024));
});

const arkChat='https://ark.cn-beijing.volces.com/api/v3/chat/completions'
const arkImage='https://ark.cn-beijing.volces.com/api/v3/images/generations'
const seed='doubao-seedream-5-5-261028'
function arkBody(){
  const task=body(500000)
  task.plusPreset.imageModel='ark:'+seed
  return task
}
const payload=(wire:any)=>({method:'POST',body:JSON.stringify(wire)})
test('Ark text endpoint rejects non-Ark plans and unapproved models',()=>{
  const spec=arkBody(),request={model:'doubao-seed-2-1-lite-260915',messages:[{role:'user',content:'test'}],reasoning_effort:'low'}
  assert.throws(()=>boundedPlusTransport(arkChat,payload(request),spec),/端点/)
})
test('Ark image rejects unbudgeted options and bounds the submitted size and all input images',()=>{
  const task=arkBody(),request={model:seed,size:'2048x2048',image:['input']}
  assert.equal(boundedPlusTransport(arkImage,payload(request),task).upperMicros,110000)
  const sentArk=JSON.parse(String(boundedPlusTransport(arkImage,payload(request),task).init.body))
  assert.equal(sentArk.response_format,'b64_json')
  assert.equal(sentArk.watermark,false)
  for(const changes of [{tools:[]},{web_search:false},{stream:true},{sequential_image_generation:'auto'},{layer_decomposition:true},{output_format:'svg'},{n:2},{image:Array(5).fill('x')},{size:'1K'},{size:'959x960'},{size:'3000x3000'}])
    assert.throws(()=>boundedPlusTransport(arkImage,payload({...request,...changes}),task))
  assert.throws(()=>boundedPlusTransport(arkImage,payload(request),body()))
})
test('Wan bounds one charged image; 4K is limited to generation without an edit source',()=>{
  const task=body(200000);task.plusPreset.imageModel='bailian:wan2.7-image-pro'
  const wire={model:'wan2.7-image-pro',input:{messages:[{content:[{text:'generate'}]}]},parameters:{size:'4096*4096',n:8,seed:12}}
  const endpoint='https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
  const result=boundedPlusTransport(endpoint,payload(wire),task)
  assert.equal(result.upperMicros,100000)
  assert.deepEqual(JSON.parse(String(result.init.body)).parameters,{size:'4096*4096',n:1,watermark:false})
  assert.throws(()=>boundedPlusTransport(endpoint,payload(wire),{...task,action:'refineImage'}))
  assert.throws(()=>boundedPlusTransport(endpoint,payload({...wire,input:{messages:[{content:[{image:'input'}]}]}}),task))
})
test('Ark receipts reconcile the exact claimed provider, tier and input count; missing usage retains the hold',async()=>{
  const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'ark-job',body:arkBody()}
  await budget.prepare(task)
  const request=payload({model:seed,image:'input',size:'2048x2048'})
  await budget.claim(task,'image',arkImage,request)
  await budget.record(task,'image',{provider:'ark',model:seed,requestId:'image-1',inputImageCount:1,size:'1024x1024',usage:{generated_images:1,total_tokens:10,output_tokens:9}})
  assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,60000)
  const summary=await budget.summary(task.jobId,task.body.userId)
  assert.equal(summary?.complete,true);assert.deepEqual(summary?.calls[0].usage,{generated_images:1,output_tokens:9,total_tokens:10})
  await budget.claim(task,'missing',arkImage,request)
  await budget.record(task,'missing',{provider:'ark',model:seed,requestId:'image-2',size:'1024x1024',usage:{generated_images:1}})
  assert.equal((await budget.summary(task.jobId,task.body.userId))?.complete,false)
  assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,170000)
})
test('pre-v2 submitted Bailian claims reconcile after upgrade without redispatch',async()=>{
  const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'legacy-job',body:body()}
  await budget.prepare(task)
  await budget.claim(task,'old-step',url,init())
  await db.collection('paperbanana_plus_calls').updateOne({_id:'old-step'},{$unset:{provider:''}})
  await budget.record(task,'old-step',{provider:'bailian',model:'qwen3.8-flash',requestId:'old-receipt',
    usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:0}}})
  assert.equal((await budget.summary(task.jobId,task.body.userId))?.complete,true)
  assert.equal((await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})).committedMicros,140)
})

test('persisted v1 Plus snapshots can still claim Bailian transport on resume while prepare rejects new v1 admissions',async()=>{
  const v1Body={...body(200000),plusPreset:{version:LEGACY_PLUS_PRESET_VERSION,mode:'fast'}}
  const guarded=boundedPlusTransport(url,init(),v1Body)
  assert.equal(guarded.provider,'bailian');assert.equal(guarded.modelId,'qwen3.8-flash')
  const imageUrl='https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
  const img=boundedPlusTransport(imageUrl,payload({model:'qwen-image-3.0-pro',input:{messages:[{content:[{text:'v1'}]}]},parameters:{size:'1024*1024'}}),v1Body)
  assert.equal(img.provider,'bailian');assert.equal(img.modelId,'qwen-image-3.0-pro')
  const db=memoryDb(),budget=createPlusBudget(db as any)
  await assert.rejects(budget.prepare({jobId:'legacy-new-admission',body:v1Body}),/预算快照/)
})

function overseasBody(){
  const {tier,mode,mainModel,imageModel}=plusTaskSpec({tier:'pro'})
  const pricing=fixtureOverseasPricing()
  return {...body(),imageSize:'2K',aspectRatio:'1:1',plusPreset:{version:PLUS_PRESET_VERSION,tier,mode,mainModel,imageModel},
    plusBilling:{...body(200000).plusBilling,tariff:pricing.tariff}}
}
test('ZenMux bounds final messages, images and tokens at the selected endpoint with the Gemini floor',()=>{
  const task=overseasBody(),request={model:'google/gemini-helium',messages:[{role:'user',content:'test'}],stream:false,max_tokens:100}
  const bound=(wire:any)=>boundedPlusTransport(OVERSEAS_TEXT_ENDPOINT,payload(wire),task)
  assert.equal(JSON.parse(String(bound(request).init.body)).max_tokens,2048)
  const maximum=bound({...request,max_tokens:32768})
  assert.equal(JSON.parse(String(maximum.init.body)).max_tokens,task.plusBilling.limits.maxOutputTokens)
  for(const change of [{stream:true},{tools:[]},{functions:[]},{thinking_budget:1024},{model:'google/gemini-4-neon'},
    {messages:[{role:'user',content:'x'.repeat(9000)}]},
    {messages:[{role:'user',content:Array(5).fill({type:'image_url',image_url:{url:'data:image/png;base64,QQ=='}})}]}])assert.throws(()=>bound({...request,...change}))
  task.plusBilling.maxCostMicros=10
  assert.throws(()=>bound(request),/预算/)
})
test('v6 managed requests reserve reasoning space and reject thinking overrides before dispatch',()=>{
  for(const [mode,model,floor] of [
    ['fast','google/gemini-helium',2048],
    ['balanced','anthropic/claude-sonnet-5.6',4096],
    ['extreme','anthropic/claude-opus-5.6',4096],
  ] as const){
    const task=overseasBody()
    Object.assign(task.plusPreset,{mode,mainModel:'zenmux:'+model})
    const wire={model,stream:false,messages:[{role:'user',content:'test'}],max_tokens:1}
    const bound=(extra:object)=>boundedPlusTransport(OVERSEAS_TEXT_ENDPOINT,payload({...wire,...extra}),task)
    assert.deepEqual(JSON.parse(String(bound({}).init.body)),{...wire,max_tokens:floor})
    for(const type of ['between_tools','disabled','enabled','adaptive'])
      assert.throws(()=>bound({thinking:{type}}),{requestState:'not_sent'})
    for(const extra of [{output_config:{effort:'low'}},{reasoning_effort:'none'},{enable_thinking:false}])
      assert.throws(()=>bound(extra),{requestState:'not_sent'})
    task.plusBilling.limits={...task.plusBilling.limits,maxOutputTokens:floor-1}
    assert.throws(()=>bound({}),{requestState:'not_sent'})
  }
})
test('Runware bounds exact model, arguments, size, mask and batch; polls are free only for the claimed task',async()=>{
  const fixture=overseasBody(),db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'runware-claim',body:fixture}
  const id=randomUUID(),model='openai:gpt-image@2.6-flare'
  const submit={taskType:'imageInference',taskUUID:id,model,positivePrompt:'figure',numberResults:1,includeCost:true,width:2048,height:2048}
  const poll={taskType:'getResponse',taskUUID:id}
  const bound=(batch:any)=>boundedPlusTransport(OVERSEAS_IMAGE_ENDPOINT,payload(batch),fixture)
  for(const change of [{numberResults:2},{includeCost:false},{width:1024},{resolution:'4K'},{taskUUID:'invalid'},
    {model:'other'},{extraPricingOption:true},{inputs:{maskImage:id}},{inputs:{referenceImages:['invalid']}},
    {inputs:{referenceImages:Array(5).fill(id)}}])assert.throws(()=>bound([{...submit,...change}]))
  assert.throws(()=>bound([submit,poll]));assert.throws(()=>bound([{...poll,model}]))
  assert.equal(bound([poll]).upperMicros,0)
  assert.equal(bound([submit]).upperMicros,100000)
  const claim=(step:string,wire:any)=>budget.claim(task,step,OVERSEAS_IMAGE_ENDPOINT,payload([wire]))
  await budget.prepare(task)
  await assert.rejects(claim('step',poll))
  await claim('step',submit)
  await assert.rejects(claim('step',submit))
  await assert.rejects(claim('step',{...poll,taskUUID:randomUUID()}))
  await assert.rejects(claim('other',poll))
  await claim('step',poll);await claim('step',poll)
  const collection=db.collection('paperbanana_plus_budgets'),filter={_id:task.jobId}
  assert.equal((await collection.findOne(filter)).committedMicros,100000)
  const receipt=parseRunwareImageReceipt(model,{taskUUID:id,cost:'0.014285715'})
  await assert.rejects(budget.record(task,'step',receipt),/超过预留/)
  assert.equal((await collection.findOne(filter)).blocked,true)
  await assert.rejects(claim('step',poll))
  assert.equal((await budget.summary(task.jobId,fixture.userId))?.complete,false)
})
test('only v3 admits new tasks; v2 pinned domestic models and stage budgets remain executable on resume',async()=>{
  const task=body()
  task.plusPreset.version=LEGACY_V2_PRESET_VERSION
  const db=memoryDb(),budget=createPlusBudget(db as any)
  await assert.rejects(budget.prepare({jobId:'old',body:task}),/预算快照/)
  assert.equal(boundedPlusTransport(url,init(),task).modelId,'qwen3.8-flash')
  const overseas=overseasBody()
  overseas.plusPreset.version=LEGACY_V2_PRESET_VERSION
  assert.throws(()=>boundedPlusTransport(OVERSEAS_TEXT_ENDPOINT,payload({}),overseas),/预算快照/)
})

const asyncImageUrl='https://dashscope.aliyuncs.com/api/v1/services/aigc/image-generation/generation'
const taskUrl='https://dashscope.aliyuncs.com/api/v1/tasks/'
const qwen='qwen-image-3.0-pro'
const asyncImageRequest={
  ...payload({model:qwen,input:{messages:[{content:[{text:'draw'}]}]},parameters:{size:'1024*1024',n:3,seed:55}}),
  headers:{'X-DashScope-Async':'enable'},
}

test('Bailian async submits preserve headers and apply the synchronous single-image bound',()=>{
  const task=body(200000), request=asyncImageRequest
  const sync=boundedPlusTransport(asyncImageUrl.replace('/image-generation/','/multimodal-generation/'), request, task)
  const forms: HeadersInit[]=[new Headers({'x-dashScope-Async':'enable','x-test':'ok'}),
    {'X-DASHSCOPE-ASYNC':'ENABLE','x-test':'ok'},[['X-DashScope-Async','enable'],['x-test','ok']]]
  for(const headers of forms){
    const bounded=boundedPlusTransport(asyncImageUrl,{...request,headers},task)
    assert.equal(bounded.init.headers,headers)
    assert.equal(bounded.init.body,sync.init.body)
    assert.equal(bounded.upperMicros,sync.upperMicros)
    assert.equal(bounded.pollOnly,false)
  }
  const invalidSubmits:RequestInit[]=[{...request,method:'PUT'},{...request,headers:{}},{...request,headers:{'x-dashscope-async':'disable'}}]
  for(const invalid of invalidSubmits)
    assert.throws(()=>boundedPlusTransport(asyncImageUrl,invalid,task))
  assert.throws(()=>boundedPlusTransport(asyncImageUrl,request,arkBody()))
  const get={method:'GET'}
  for(const suffix of ['','a/b','%2F','a?x=1','a#hash','a'.repeat(161)]){
    assert.throws(()=>boundedPlusTransport(taskUrl+suffix,get,task))
  }
  assert.throws(()=>boundedPlusTransport(taskUrl+'valid',{...get,body:''},task))
  assert.throws(()=>boundedPlusTransport(taskUrl+'valid',{method:'POST'},task))
  assert.throws(()=>boundedPlusTransport(taskUrl+'valid',get,arkBody()))
  assert.throws(()=>boundedPlusTransport(taskUrl.replace('.com/','.com.example/')+'valid',get,task))
})

test('Bailian binds only an async paid step, refuses conflicts, and permits only bound polls under an active budget',async()=>{
  const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'bailian-job',body:body(500000)}
  const id='fixture-1_A', step='image-step'
  const poll=(taskId=id,stepId=step)=>budget.claim(task,stepId,taskUrl+taskId,{method:'GET'})
  const bind=(taskId=id,stepId=step)=>budget.bindBailianTask(task,stepId,qwen,taskId)
  const filter={_id:task.jobId}
  const budgets=db.collection('paperbanana_plus_budgets')
  await budget.prepare(task)
  const missingBudget={...task,body:{...task.body,plusBilling:undefined}}
  await assert.rejects(budget.claim(missingBudget,step,asyncImageUrl,asyncImageRequest))
  await assert.rejects(budget.claim(missingBudget,step,taskUrl+id,{method:'GET'}))
  await assert.rejects(bind())
  await budget.claim(task,step,asyncImageUrl,asyncImageRequest)
  const held=(await budgets.findOne(filter)).committedMicros
  assert.ok(held>0)
  // Crash after the submission but before binding: neither polling nor another paid POST is allowed.
  await assert.rejects(poll())
  await assert.rejects(budget.claim(task,step,asyncImageUrl,asyncImageRequest))
  await assert.rejects(bind('bad/id'))
  await assert.rejects(budget.bindBailianTask(task,step,'other-model',id))
  await assert.rejects(budget.bindBailianTask({...task,body:{...task.body,userId:'other'}},step,qwen,id))
  await Promise.all([bind(),bind()])
  await assert.rejects(bind('another-id'))
  await assert.rejects(poll('another-id'))
  await assert.rejects(poll(id,'other-step'))
  await budget.claim(task,'sync-step',asyncImageUrl.replace('/image-generation/','/multimodal-generation/'),asyncImageRequest)
  await assert.rejects(bind(id,'sync-step'))
  await budget.notSent(task,'sync-step')
  assert.equal((await poll())?.body,undefined)
  await poll()
  assert.equal((await budgets.findOne(filter)).committedMicros,held)
  const receipt={provider:'bailian',model:qwen,requestId:'first-poll',usage:{
    input_image_count:0,input_image_type:'qima_input_1k',output_image_count:1,output_image_type:'qima_output_1k'}}
  await budget.record(task,step,receipt)
  await poll()
  await budget.record(task,step,{...receipt,requestId:'refreshed-poll'})
  const summary=await budget.summary(task.jobId,task.body.userId)
  assert.equal(summary?.complete,true)
  assert.deepEqual(summary?.calls.map(call=>call.requestId),['first-poll'])
  await budgets.updateOne(filter,{$set:{blocked:true}})
  await assert.rejects(poll())
})

for (const claimed of [false,true]) test('expired optimizer lease fences future dispatch and retains ambiguous usage: claimed='+claimed,async()=>{
  const db=memoryDb(),budget=createPlusBudget(db as any),task={jobId:'interrupted',kind:'optimize',body:body()}
  await budget.prepare(task)
  await budget.renewOptimize(task)
  const before=await budget.summary(task.jobId,task.body.userId)
  assert.equal(before?.optimizeStatus,'running')
  assert.ok(before?.leaseUntil>before?.lastProgressAt)
  if(claimed)await budget.claim(task,'prior',url,init())
  await db.collection('paperbanana_plus_budgets').updateOne({_id:task.jobId},{$set:{leaseUntil:new Date(0)}})
  const interrupted=await budget.summary(task.jobId,task.body.userId)
  assert.equal(interrupted?.businessCode,'PLUS_LEASE_EXPIRED')
  assert.equal(interrupted?.complete,!claimed)
  assert.equal(interrupted?.confirmedUnbilled,!claimed)
  await assert.rejects(budget.renewOptimize(task))
  await assert.rejects(budget.claim(task,'late',url,init()))
  await assert.rejects(budget.finishOptimize(task,{code:0},1))
})

test('managed native reasoning shares the output ceiling and binds the provider endpoint',()=>{
 const ark='https://ark.cn-beijing.volces.com/api/v3/chat/completions'
 for(const model of ['kimi-k3-2-flash-261221','doubao-seed-2-2-turbo-261215','deepseek-v4.1-flash']){
  const bailian=model.startsWith('deepseek')
  const endpoint=bailian?url:ark
  const task=body()
  task.plusPreset.mainModel=(bailian?'bailian:':'ark:')+model
  const messages=[{role:'system',content:'PNG visual review AFTER generation'},{role:'user',content:'fixture'}]
  const wire={model,messages,stream:true,max_tokens:99999,max_completion_tokens:99999,
   ...(model.startsWith('doubao')?{thinking:{type:'disabled'}}:{})}
  const result=boundedPlusTransport(endpoint,payload(wire),task)
  const sent=JSON.parse(String(result.init.body))
  assert.equal(sent.thinking,undefined)
  assert.equal(sent.response_format?.type,bailian?'json_schema':undefined)
  assert.equal(sent.stream_options.include_usage,true)
  assert.equal(sent.max_tokens,16384)
  assert.equal(sent.max_completion_tokens,16384)
  const input=Buffer.byteLength(JSON.stringify(messages))+Buffer.byteLength(JSON.stringify(sent.response_format||{}))+2048
  assert.equal(result.upperMicros,input+2*16384)
  assert.throws(()=>boundedPlusTransport(bailian?ark:url,payload(wire),task),/渠道/)
  if(!bailian)assert.throws(()=>boundedPlusTransport(ark,{...payload(wire),method:'GET'},task),/渠道/)
  for(const extra of [{enable_thinking:false},{thinking_budget:1},{reasoning_effort:'low'},
      ...(model.startsWith('kimi')?[{thinking:{type:'disabled'}}]:[])]){
   assert.throws(()=>boundedPlusTransport(endpoint,payload({...wire,...extra}),task),/思考/)
  }
 }
})

test('Qwen Image 3.5 rejects negative prompts and retains the signed Qima rates on replay',()=>{
 const endpoint='https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation'
 for(const version of ['plus-20261225-v6','plus-cn-20261225-v7','plus-20261231-v7','plus-cn-20261231-v8']){
  const file=JSON.parse(readFileSync(new URL('../../auth-gateway/billing/'+version+'.json',import.meta.url),'utf8'))
  const modern=version.includes('20261231')
  const model=modern?'qwen-image-3.5':'qwen-image-3.0-pro'
  const task=body(1000000)
  task.plusPreset.imageModel='bailian:'+model
  Object.assign(task.plusBilling,{tariff:file.tariff,pricingVersion:version})
  const send=(extra={})=>boundedPlusTransport(endpoint,payload({model,parameters:{size:'2048*2048',...extra},
    input:{messages:[{content:Array(4).fill({image:'fixture'})}]}}),task)
  assert.equal(send().upperMicros,modern?360000:580000)
  if(modern)for(const negative_prompt of ['',null,'test'])assert.throws(()=>send({negative_prompt}),/negative_prompt/)
  else assert.equal(send({negative_prompt:'legacy'}).upperMicros,580000)
  task.plusPreset.imageModel='ark:doubao-seedream-5-5-261028'
  const seed=boundedPlusTransport('https://ark.cn-beijing.volces.com/api/v3/images/generations',
    payload({model:'doubao-seedream-5-5-261028',image:Array(4).fill('fixture'),size:'3840x2160'}),task)
  assert.equal(seed.upperMicros,modern?720000:550000)
 }
})

test('concurrent candidates and panel scopes cannot overcommit a shared reservation',async()=>{
  const db=memoryDb(), budget=createPlusBudget(db as any)
  const upper=boundedPlusTransport(url,init(),body()).upperMicros
  const task={jobId:'parallel-panels',body:body(upper*2)}
  await budget.prepare(task)
  const steps=['candidate-0/panel-A','candidate-0/panel-B','candidate-1/panel-A','candidate-2/panel-A']
  const results=await Promise.allSettled(steps.map(step=>budget.claim(task,step,url,init())))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,2)
  const reservation=await db.collection('paperbanana_plus_budgets').findOne({_id:task.jobId})
  assert.equal(reservation.committedMicros,2*upper)
  for(const [i,result] of results.entries()){
    const row=await db.collection('paperbanana_plus_calls').findOne({_id:steps[i]})
    assert.equal(row.state,result.status==='fulfilled'?'submitted':'not_sent')
  }
})
