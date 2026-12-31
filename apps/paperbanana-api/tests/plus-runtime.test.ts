import test from 'node:test'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'
import {fixtureOverseasPricing,fixturePlusPricing,fixturePlusWorkspace} from '../../../test-support/plus-fixture.mjs'
import {plusModelRequest} from '../../../packages/api/src/plus-request.mjs'
import {createProviderWorkflow} from '../src/provider-workflow.js'
import {plusBailianUsage} from '../../../packages/api/src/plus-usage.mjs'
for(const streaming of [false,true])test(`managed SVG and PNG traverse the real runtime with bounded transport and full receipts ${streaming?'SSE':'JSON'}`,async()=>{
 const r:any=await createRefineRuntime({tokenDance:true});let sequence=0
 try{
  const workflow=createProviderWorkflow({db:r.db,service:r.tokenDanceService,plusEnabled:true});await workflow.ensureIndexes();r.legacy.configureProviderWorkflow(workflow)
  const paidTasks=new Map<string,any>()
  const bailianTasks=new Map<string,string>()
  const additions:Record<string,string>={deepseek:'deepseek-v4.1-flash',kimi:'kimi-k3-2-flash-261221',turbo:'doubao-seed-2-2-turbo-261215'}
  const wanOutput=await sharp(r.image).resize(480,320).png().toBuffer()
  const stages:string[]=[]
  let interruptQwenDownload=true, lastImageModel=""
  const workspaceRoute = {workspaceId:'ws-fixture',region:'ap-southeast-1'}
  let bailianOrigin = 'https://dashscope.aliyuncs.com'
  let interruptPoll=true
  r.legacy.configureRuntimeFetch(async(url:any,init:any={})=>{
   const u=String(url);
   if(u.startsWith(r.baseUrl+'/objects/')){const o=r.objects.get(decodeURIComponent(u.slice((r.baseUrl+'/objects/').length)));return new Response(o?new Uint8Array(o.bytes):'',{status:o?200:404,headers:{'Content-Type':o?.mimeType||'image/png'}})}
   if(u==='https://fixture.invalid/managed.png'){assert.equal(init.method,'GET');assert.equal(init.headers?.Authorization,undefined);return new Response(r.image,{headers:{'Content-Type':'image/png'}})}
   if(u==='https://generated.invalid/plus.png'){
    if(lastImageModel==='qwen-image-3.0-pro'&&interruptQwenDownload){interruptQwenDownload=false;return new Response(null,{status:503})}
    return new Response(lastImageModel.startsWith('wan2.7')?new Uint8Array(wanOutput):r.image,{headers:{'Content-Type':'image/png'}})
   }
   if(u==='https://api.runware.ai/v1'){
    const [task]=JSON.parse(init.body)
    if(task.taskType==='imageInference'){
      assert.equal(paidTasks.has(task.taskUUID),false)
      paidTasks.set(task.taskUUID,task)
      return Response.json({data:[{taskUUID:task.taskUUID,status:'processing'}]})
    }
    assert.equal(task.taskType,'getResponse')
    assert.ok(paidTasks.has(task.taskUUID))
    if(interruptPoll){interruptPoll=false;return new Response(null,{status:503})}
    return Response.json({data:[{taskUUID:task.taskUUID,imageURL:'https://fixture.invalid/managed.png',imageUUID:'fixture-image',cost:'0.000012345'}]})
   }
   assert.ok(['https://zenmux.ai',bailianOrigin,'https://ark.cn-beijing.volces.com'].includes(new URL(u).origin));
   if(u.startsWith('https://ws-fixture.'))assert.equal(init.redirect,'error')
   if(u.endsWith('/images/generations')){const wire=JSON.parse(init.body);assert.equal(wire.response_format,'b64_json');assert.match(wire.size,/^\d+x\d+$/);return Response.json({id:'fixture-'+(++sequence),data:[{b64_json:r.image.toString('base64'),size:wire.size}],usage:{generated_images:1,total_tokens:20,output_tokens:20}});}
   r.providerCalls.push({url:u,options:init});
   if(u.endsWith('/image-generation/generation')){
    const {model,parameters}=JSON.parse(init.body),id='image-'+(++sequence)
    assert.equal(new Headers(init.headers).get('x-dashscope-async'),'enable')
    if(model==='qwen-image-3.5')assert.equal(Object.hasOwn(parameters,'negative_prompt'),false)
    assert.equal(parameters.n,1);assert.equal(parameters.watermark,false)
    bailianTasks.set(id,model)
    return Response.json({output:{task_id:id}})
   }
   if(u.startsWith(bailianOrigin+'/api/v1/tasks/')){
    const id=u.slice(u.lastIndexOf('/')+1)
    assert.ok(bailianTasks.has(id));assert.equal(init.method,'GET')
    lastImageModel=bailianTasks.get(id)!
    return Response.json({request_id:'poll-'+(++sequence),output:{task_id:id,task_status:'SUCCEEDED',choices:[{message:{content:[{image:'https://generated.invalid/plus.png'}]}}]},usage:{input_image_count:0,output_image_count:1,input_image_type:'qima_input_1k',output_image_type:'qima_output_1k'}})
   }
   const wire=JSON.parse(init.body),system=JSON.stringify(wire.instructions||wire.messages?.filter((m:any)=>m.role==='system')||'');
   const user=typeof wire.input==='string'?wire.input:[...(Array.isArray(wire.input)?wire.input:[]),...(wire.messages||[])].filter((m:any)=>m.role==='user').flatMap((m:any)=>typeof m.content==='string'?[m.content]:m.content.filter((p:any)=>['text','input_text'].includes(p.type)).map((p:any)=>p.text)).join('\n');
   if(Object.values(additions).includes(wire.model)){
    assert.equal(wire.thinking_budget,undefined)
    assert.equal(wire.reasoning_effort,undefined)
    assert.notEqual(wire.thinking?.type,'disabled')
    assert.ok(wire.max_tokens>0&&wire.max_tokens<=16384)
    if(wire.model!==additions.deepseek){
     assert.equal(u,'https://ark.cn-beijing.volces.com/api/v3/chat/completions')
     assert.equal(wire.response_format,undefined)
    }
   }else if(u.includes('volces.com')){assert.equal(wire.reasoning_effort,'low');assert.ok(wire.max_completion_tokens<=8192)}
   else if(u.includes('zenmux.ai')){assert.equal(wire.thinking_budget,undefined);assert.equal(wire.stream,false);assert.ok(wire.max_tokens>=2048)}
   else {assert.equal(wire.enable_thinking,true);assert.ok(wire.thinking_budget>0);assert.ok(wire.max_tokens<=16384)}
   if (system.includes('few-shot learning approach')) stages.push('selection')
   if (system.includes('visual observer assisting')) stages.push('observer')
   if (system.includes('Lead Visual Designer')) stages.push('stylist')
   if (/SVG visual AND code review|PNG visual review AFTER generation/.test(system)) {
    stages.push('review')
    assert.ok(wire.messages.some((m:any)=>Array.isArray(m.content)&&m.content.some((part:any)=>part.type==='image_url')))
   }
   let content;
   if(system.includes('few-shot learning approach'))content=JSON.stringify({selections:[]})
   else if(system.includes('material-aware scientific figure planner'))content=JSON.stringify({status:'ready',missingInputs:[],plan:{drawing:'A labeled workflow from input to output. Synthetic fixture only.'}});
   else if(system.includes('Lead Visual Designer'))content=JSON.stringify({status:'ready',missingInputs:[],plan:{drawing:'Use a clear left-to-right layout, dark text and aligned boxes.'}});
   else if(system.includes('main model responsible for the scientific diagram'))content='Preserve the Input and Output labels, positions and arrows. Change their color to navy.';
   else if(system.includes('SVG Diagram Agent'))content='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="white"/><text x="30" y="60">Input to output</text></svg>';
   else if(/SVG visual AND code review|PNG visual review AFTER generation/.test(system)){
    const c=JSON.parse(user);content=JSON.stringify({version:c.version,...(c.svgHash?{svgHash:c.svgHash,code:{status:'passed',findings:[]}}:{pngHash:c.pngHash}),numericReview:{applicable:false,reason:'Synthetic workflow contains no quantitative geometry',checks:[]},visual:{status:'passed',findings:[]},uncertainties:[],revised_description:'No changes needed.'});
   }else if(system.includes('visual observer assisting'))content=JSON.stringify({content:'Synthetic workflow',actual_text:['Input','Output'],layout:'left to right',connections:['Input to Output'],problems:[],suggestions:[],uncertainties:[]});
   else throw Error('Unexpected mocked stage '+system.slice(0,100));
   if(wire.stream)assert.equal(wire.stream_options.include_usage,true);
   const receipt={id:'fixture-'+(++sequence),usage:{...(u.includes('zenmux.ai')?{cost:'0.000000123'}:{}),prompt_tokens:100,...(u.includes('volces.com')?{}:{prompt_tokens_details:{cached_tokens:0}}),completion_tokens:200}};
   if(streaming && wire.stream)return new Response([
    {id:receipt.id,choices:[{index:0,delta:{reasoning_content:'not visible'}}]},
    {id:receipt.id,choices:[{index:0,delta:{content},finish_reason:'stop'}]},
    {...receipt,choices:[]}, {...receipt,choices:[]},
   ].map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
   return Response.json({...receipt,choices:[{finish_reason:'stop',message:{content}}]});
  });
  for(const variant of ['svg','png','png-edit','qwen4','extreme','wan','qima',...Object.keys(additions),...(streaming?[]:['pro','pro-edit'])]){
   stages.length=0
   const path=variant==='svg'?'svg':'png',kind=variant.endsWith('-edit')?'edit':'generate';
   const operationKey='runtime-'+variant,workspace=fixturePlusWorkspace(path);workspace.runId=operationKey;workspace.request.retrievalSetting='none'
   if(['png','qwen4','extreme'].includes(variant))Object.assign(workspace.request,{retrievalSetting:'auto',figureTypeId:'workflow',figureSpecVersion:'2026-10-10.v1'})
   if(kind==='edit'){
    const prepared=await r.post({action:'prepareMaterialUpload',files:[{filename:'synthetic-source.png',size:r.image.length}]});assert.equal(prepared.data.code,0);const upload=prepared.data.uploads[0];
    const put=await fetch(upload.uploadUrl,{method:'PUT',headers:{'Content-Type':upload.mimeType},body:new Uint8Array(r.image)});assert.ok(put.ok);
    const finalized=await r.post({action:'finalizeMaterialUpload',materialId:upload.id});assert.equal(finalized.data.code,0);
    Object.assign(workspace.request,{action:'refineImage',editInstruction:'Keep the Input and Output labels; change their color to navy.',sourceImageUpload:{materialId:upload.id}});
   }
   const overseas=variant.startsWith('pro')
   const pricing=overseas?fixtureOverseasPricing():fixturePlusPricing
   const request=plusModelRequest(workspace,{path,kind,tier:overseas?'pro':'plus',mode:variant==='extreme'?'extreme':variant==='qwen4'?'balanced':'fast',
    ...(additions[variant]?{mainModel:additions[variant],imageModel:'qwen-image-3.5'}:{}),...(variant==='wan'?{imageModel:'wan2.7-image-pro'}:variant==='qima'?{imageModel:'qwen-image-3.0-pro'}:{}),candidates:1,reviews:1,imageSize:'1K',aspectRatio:'1:1'},{apiKeys:{bailian:'fixture-bailian',ark:'fixture-ark',zenmux:'fixture-z',runware:'fixture-r'},operationKey,budget:{...(variant==='qima'?{bailianWorkspace:workspaceRoute}:{}),maxCostMicros:5000000,pricingVersion:fixturePlusPricing.version,tariff:pricing.tariff,limits:{...fixturePlusPricing.transportLimits,maxInputBytes:65536}}})
   bailianOrigin=variant==='qima'?'https://ws-fixture.ap-southeast-1.maas.aliyuncs.com':'https://dashscope.aliyuncs.com'
   const response=await r.invoke({...request,userId:'refine-owner'});assert.equal(response.code,0,JSON.stringify(response));await r.legacy.drainJobAdmission()
   if(variant==='qima'){
    const failed=(await r.invoke({action:'getJob',jobId:response.jobId,userId:'refine-owner'})).job
    assert.equal(failed.recovery.canResume,true,JSON.stringify(failed.recovery))
    assert.equal(failed.plusUsage.calls.filter((call:any)=>call.model==='qwen-image-3.0-pro').length,1)
    const submits=bailianTasks.size
    await workflow.resume(response.jobId,'refine-owner',r.legacy.resumeTokenDanceJob,undefined,operationKey)
    await r.legacy.drainJobAdmission()
    assert.equal(bailianTasks.size,submits,'resume must only poll the bound Bailian task')
   }
   if(variant==='pro'){
    const failed=(await r.invoke({action:'getJob',jobId:response.jobId,userId:'refine-owner'})).job
    assert.equal(failed.recovery.canResume,true,JSON.stringify(failed.recovery))
    assert.equal(failed.plusUsage.complete,false)
    assert.equal(paidTasks.size,1)
    await workflow.resume(response.jobId,'refine-owner',r.legacy.resumeTokenDanceJob,undefined,operationKey)
    await r.legacy.drainJobAdmission()
    assert.equal(paidTasks.size,1,'resuming must only poll the original Runware UUID')
   }
   const result=await r.invoke({action:'getJob',jobId:response.jobId,userId:'refine-owner'}),job=result.job
   assert.equal(job.status,'succeeded',JSON.stringify({error:job.error,progress:job.candidateProgress,usage:job.plusUsage}));assert.ok(job.resultImages.length);assert.equal(job.plusUsage.complete,true);assert.equal(job.plusUsage.operationKey,operationKey)
   assert.equal(job.visionMode,'none',variant)
   assert.deepEqual(stages,kind==='edit'?[]:['qwen4','extreme'].includes(variant)?['selection','stylist','review']:['review'],variant)
   if(variant==='png'){
    assert.equal(job.referenceSelection.strategy,'deterministic_top_k')
    assert.equal(job.referenceSelection.selectedCount,2)
    assert.ok(job.retrievedReferences.every((ref:any)=>ref.designLessons?.length))
   }
   if(kind==='edit'){
    assert.equal(job.candidateProgress[0].review.status,'not_requested')
    assert.equal(job.resultImages[0].review.roundsUsed,0)
    assert.equal(job.plusUsage.calls.length,2)
   }
   if(additions[variant])assert.ok(job.plusUsage.calls.some((c:any)=>c.model===additions[variant]))
   if(variant==='qwen4')assert.ok(job.plusUsage.calls.some((c:any)=>c.model==='qwen4-max'));
   if(overseas){
    assert.equal(job.plusUsage.contractVersion,3)
    const images=job.plusUsage.calls.filter((c:any)=>c.provider==='runware')
    assert.ok(images.length>0)
    for(const image of images){
      assert.equal(image.modelId,request.imageModelName);assert.equal(image.reportedCost.costNanoUsd,12345)
      assert.equal(image.imageUUID,'fixture-image');assert.equal(Boolean(paidTasks.get(image.requestId)?.inputs?.referenceImages?.length),kind==='edit')
    }
    assert.ok(job.plusUsage.calls.some((c:any)=>c.provider==='zenmux'&&c.reportedCost.costNanoUsd===123))
   }else if(path==='png')assert.ok(job.plusUsage.calls.some((c:any)=>c.model===request.imageModelName));
   if(kind!=='edit')assert.ok(job.plusUsage.calls.length>=3);assert.ok(job.plusUsage.calls.every((c:any)=>plusBailianUsage(c).state==='confirmed'))
   const recovered=await r.invoke({action:'getPlusOperation',operationKey,userId:'refine-owner'});assert.equal(recovered.job.id,response.jobId)
  }
 }finally{await r.close()}
})

test('SSE captures one final usage receipt before rejecting truncated or filtered output',async()=>{
 const r:any=await createRefineRuntime();try{
  for(const reason of ['length','content_filter']){
   const records:any[]=[];
   const response=new Response([
    {id:'one-call',choices:[{index:0,delta:{content:'partial'},finish_reason:reason}]},
    {id:'one-call',choices:[],usage:{prompt_tokens:100,completion_tokens:200,prompt_tokens_details:{cached_tokens:0}}},
   ].map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
   await assert.rejects(r.legacy.parseChatModelResponse(response,true,async(data:any)=>{records.push(data)}),new RegExp(reason));
   assert.equal(records.length,1);assert.equal(records[0].usage.completion_tokens,200);
  }
 }finally{await r.close()}
})

test('pre-admission failures correlate the operation and never release an existing key',async()=>{
 const r:any=await createRefineRuntime({tokenDance:true})
 try{
  const userId='refine-owner',operationKey='admission-check',workspace=fixturePlusWorkspace('svg')
  const workflow=createProviderWorkflow({db:r.db,service:r.tokenDanceService,plusEnabled:true})
  r.legacy.configureProviderWorkflow(workflow)
  const request=plusModelRequest(workspace,{path:'svg',kind:'generate',tier:'plus',mode:'fast',candidates:1,reviews:1},
   {apiKeys:{bailian:'fixture',ark:'fixture'},operationKey,budget:{maxCostMicros:5000000,pricingVersion:fixturePlusPricing.version,tariff:fixturePlusPricing.tariff,limits:fixturePlusPricing.transportLimits}})
  const input={...request,userId,retrievalSetting:'manual',manualReferenceIds:['journal_pone.0327607.g004']}
  const invalid=await r.invoke(input)
  assert.deepEqual([invalid.code,invalid.operationKey,invalid.requestState],[422,operationKey,'not_sent'])
  for(const action of ['createJob','refineImage']){
   const result=await r.invoke({...request,action,userId,clientPlatform:'invalid'})
   assert.deepEqual([result.code,result.operationKey,result.requestState],[400,operationKey,'not_sent'])
  }
  r.legacy.configureJobAdmission({maxActive:1,maxPending:0,maxPerOwner:1,maxPerIp:0})
  const rejected=await r.invoke({...request,userId,retrievalSetting:'none'})
  assert.deepEqual([rejected.code,rejected.operationKey,rejected.requestState],[429,operationKey,'not_sent'])
  r.legacy.configureProviderWorkflow({...workflow,plusOperation:async()=> 'already-accepted'})
  assert.equal((await r.invoke(input)).requestState,'unknown')
  assert.equal(r.providerCalls.length,0)
 }finally{await r.close()}
})
