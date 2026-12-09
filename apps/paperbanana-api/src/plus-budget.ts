import {createHash} from 'node:crypto'
import {plusResponseFormat} from './plus-response-format.js'
import type {Db} from 'mongodb'
import {resolvePlusPlan} from './plus-plan.js'
import {plusProviderUsage,plusImagePixels,seedreamOutputUnit} from '../../../packages/api/src/plus-usage.mjs'
import {meterPlusUsage,type PlusUsageUnit} from '../../../packages/api/src/plus-metering.mjs'
const integer=(n:any):n is number=>Number.isSafeInteger(n)&&n>=0
const deny=(message:string):never=>{throw Object.assign(new Error(message),{localInputFailure:true,requestState:'not_sent',name:'PlusBudgetValidationError'})}
type Plan=ReturnType<typeof resolvePlusPlan>
type Item={unit:PlusUsageUnit;quantity:number}
const item=(unit:PlusUsageUnit,quantity:number):Item=>({unit,quantity})
const positive=(value:unknown):value is number=>integer(value)&&value>0
function textBound(request:any,limits:any,plan:Plan):Item[]{
  if(request.model!==plan.text.modelId||!Array.isArray(request.messages)||'tools' in request||'functions' in request)deny('套餐文本模型请求不匹配。')
  if(request.n!==undefined&&request.n!==1)deny('套餐文本调用只允许单个输出。')
  const responseFormat=plusResponseFormat(request)
  if(responseFormat)request.response_format=responseFormat
  let images=0
  const messages=JSON.stringify(request.messages,(_key,value)=>{
    if(value?.type==='image_url'){images++;return {type:'image_url',image_url:'[IMAGE]'}}
    return value
  })
  const bytes=Buffer.byteLength(messages)+Buffer.byteLength(JSON.stringify(request.response_format||{}))
  if(!integer(limits.maxInputBytes)||bytes>limits.maxInputBytes||!integer(limits.maxImages)||images>limits.maxImages||!integer(limits.maxImageInputTokens)||images&&!limits.maxImageInputTokens||!positive(limits.maxOutputTokens))deny('本次材料超过套餐单次调用预算，未发送。')
  const inputs=item('input_non_cached',bytes+request.messages.length*1024+images*limits.maxImageInputTokens)
  if(request.stream===true)request.stream_options={...request.stream_options,include_usage:true}
  if(plan.text.provider==='ark'){
    if(request.reasoning_effort!==plan.preset.arkEffort)deny('套餐思考强度不匹配。')
    const cap=Math.min(plan.preset.arkMaxOutputTokens,limits.maxOutputTokens)
    request.max_completion_tokens=Math.min(positive(request.max_completion_tokens)?request.max_completion_tokens:cap,cap)
    if(request.max_tokens!==undefined)request.max_tokens=Math.min(positive(request.max_tokens)?request.max_tokens:cap,request.max_completion_tokens)
    return [inputs,item('output_total',request.max_completion_tokens)]
  }
  const thinking=request.thinking_budget
  const maxThinking=plan.path==='png'?plan.preset.pngThinkingBudget:Math.max(...Object.values(plan.preset.svgThinkingBudgets))
  if(request.enable_thinking===false||!positive(thinking)||thinking>maxThinking||request.reasoning_effort!==undefined)deny('套餐思考用量上限不匹配，未发送。')
  const cap=limits.maxOutputTokens
  request.max_tokens=Math.min(positive(request.max_tokens)?request.max_tokens:cap,cap)
  if(request.max_completion_tokens!==undefined)request.max_completion_tokens=Math.min(request.max_tokens,positive(request.max_completion_tokens)?request.max_completion_tokens:cap)
  return [inputs,item('output_total',request.max_tokens+thinking)]
}
function bailianImageBound(request:any,limits:any,body:any,plan:Plan):Item[]{
  if(!plan.image||request.model!==plan.image.modelId||!Array.isArray(request.input?.messages))deny('套餐绘图模型不匹配。')
  const parameters=request.parameters||{}, pixels=plusImagePixels(parameters.size)
  const images=request.input.messages.flatMap((m:any)=>m.content||[]).filter((c:any)=>typeof c.image==='string').length
  if(!integer(limits.maxImages)||images>limits.maxImages)deny('输入图片数量超出本次预算。')
  const qima=plan.image!.billingKind==='bailian_qima'
  const editing=body.action==='refineImage'||images>0
  if(!pixels||pixels>(qima||editing?4194304:16777216))deny('套餐绘图尺寸不受支持。')
  request.parameters={...parameters,n:1,watermark:false}
  delete request.parameters.seed
  if(!qima)return [item('charged_images',1)]
  Object.assign(request.parameters,{prompt_extend:true,prompt_extend_mode:'direct',enable_thinking:true})
  return [item('qima_input_2k',images),item('qima_output_2k',1)]
}
function arkImageBound(request:any,limits:any,plan:Plan):Item[]{
  if(plan.image?.billingKind!=='ark_seedream_55'||request.model!==plan.image.modelId)deny('套餐绘图模型不匹配。')
  // Only single-image generation/edit parameters can reach this budget.
  const fields=['model','prompt','size','image','response_format','sequential_image_generation','stream','watermark']
  if(Object.keys(request).some(k=>!fields.includes(k))||request.stream!==undefined&&request.stream!==false||
      request.sequential_image_generation!==undefined&&request.sequential_image_generation!=='disabled')deny('套餐仅支持单图生成与编辑。')
  const pixels=plusImagePixels(request.size)
  if(!pixels||pixels<921600||pixels>8294400)deny('套餐绘图尺寸不受支持。')
  const images=request.image===undefined?[]:Array.isArray(request.image)?request.image:[request.image]
  if(!integer(limits.maxImages)||images.length>limits.maxImages||images.some((v:unknown)=>typeof v!=='string'||!v.trim()))deny('输入图片数量超出本次预算。')
  request.response_format='b64_json'
  request.watermark=false
  return [item('seedream_input_image',images.length),item(seedreamOutputUnit(pixels!),1)]
}
export function boundedPlusTransport(url:string,init:RequestInit|undefined,body:any){
  const policy=body.plusBilling,limits=policy?.limits,tariff=policy?.tariff,plan=resolvePlusPlan(body)
  if(tariff?.validated!==true||limits?.validated!==true||!positive(policy.maxCostMicros))deny('套餐预算尚未核准，未调用模型。')
  if(typeof init?.body!=='string')deny('套餐模型请求格式不受支持。')
  let request:any
  try{request=JSON.parse(init!.body as string)}catch{deny('套餐模型请求格式不受支持。')}
  if(!request||typeof request!=='object'||Array.isArray(request))deny('套餐模型请求格式不受支持。')
  let items:Item[],selected
  switch(url){
    case 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions':
    case 'https://ark.cn-beijing.volces.com/api/v3/chat/completions':
      selected=plan.text
      if(url.startsWith('https://ark.')!==(selected.provider==='ark'))deny('套餐文本渠道不匹配。')
      items=textBound(request,limits,plan)
      break
    case 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation':
      selected=plan.image
      if(selected?.provider!=='bailian')return deny('套餐绘图渠道不匹配。')
      items=bailianImageBound(request,limits,body,plan)
      break
    case 'https://ark.cn-beijing.volces.com/api/v3/images/generations':
      selected=plan.image
      if(selected?.provider!=='ark')return deny('套餐绘图渠道不匹配。')
      items=arkImageBound(request,limits,plan)
      break
    default:return deny('套餐不允许此模型端点。')
  }
  const measured=meterPlusUsage({calls:[{state:'confirmed',evidence:'provider_usage',receiptId:'upper-bound-only',modelKey:selected.key,modelId:selected.modelId,items}],tariff,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER})
  if(!integer(measured.modelCostMicros)||measured.modelCostMicros>policy.maxCostMicros)deny('单次调用预算超过本任务预留，未发送。')
  const wire=JSON.stringify(request)
  return {init:{...init,body:wire},upperMicros:measured.modelCostMicros!,provider:selected.provider,modelId:selected.modelId,requestHash:createHash('sha256').update(wire).digest('hex')}
}
export function createPlusBudget(db:Db){
  const budgets=db.collection<any>('paperbanana_plus_budgets'),calls=db.collection<any>('paperbanana_plus_calls')
  const settlementKey=(id:string)=>'settled_'+createHash('sha256').update(id).digest('hex')
  async function settleBound(task:any,row:any,costMicros:number){
    if(!integer(costMicros)||!integer(row.upperMicros))throw Error('Invalid Plus budget receipt')
    // One atomic budget-document update is the authority for released capacity.
    // Persisted receipts can be replayed after a crash; the per-step marker makes
    // concurrent/repeated replay harmless. Unknown calls retain their full bound.
    await budgets.updateOne({_id:task.jobId,userId:task.body.userId,[settlementKey(row._id)]:{$exists:false},blocked:{$ne:true}},{$inc:{committedMicros:costMicros-row.upperMicros},$set:{[settlementKey(row._id)]:costMicros,...(costMicros>row.upperMicros?{blocked:true}:{})}})
    if(costMicros>row.upperMicros)throw Object.assign(Error('模型用量超过预留依据，已停止后续调用并等待核对。'),{requestState:'unknown',billingStatus:'unknown'})
  }
  async function reconcileReceipts(task:any){
    if(await budgets.findOne({_id:task.jobId,userId:task.body.userId,blocked:true}))throw Object.assign(Error('本任务用量回执待核对，已停止后续调用。'),{requestState:'unknown',billingStatus:'unknown'})
    const rows=await calls.find({jobId:task.jobId,userId:task.body.userId,$or:[{state:'reported'},{state:'not_sent',reason:'stopped_before_transport'}]}).toArray()
    for(const row of rows){
      if(row.state==='not_sent'){await settleBound(task,row,0);continue}
      const usage=plusProviderUsage(row.receipt)
      if(usage.state!=='confirmed')continue
      const metered=meterPlusUsage({calls:[usage],tariff:task.body.plusBilling.tariff,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER})
      if(integer(metered.modelCostMicros))await settleBound(task,row,metered.modelCostMicros)
    }
  }
  return {
    async find(userId:string,operationKey:string){const row=await budgets.findOne({userId,operationKey});return row?String(row._id):null},
    async prepare(task:any){
      const policy=task.body.plusBilling;if(!policy)return
      if(!task.body.plusPreset||!integer(policy.maxCostMicros)||policy.maxCostMicros<1||typeof policy.operationKey!=='string')deny('无效套餐执行预算。')
      await budgets.updateOne({_id:task.jobId,userId:task.body.userId,operationKey:policy.operationKey,maxCostMicros:policy.maxCostMicros},{$setOnInsert:{userId:task.body.userId,operationKey:policy.operationKey,maxCostMicros:policy.maxCostMicros,committedMicros:0,pricingVersion:policy.pricingVersion,createdAt:new Date()}},{upsert:true})
    },
    async claim(task:any,stepId:string|undefined,url:string,init:RequestInit|undefined){
      if(!task.body.plusBilling)return init
      if(!stepId)deny('套餐调用缺少持久步骤标识。')
      await reconcileReceipts(task)
      const bounded=boundedPlusTransport(url,init,task.body),id=stepId!
      try{await calls.insertOne({_id:id,userId:task.body.userId,jobId:task.jobId,state:'claiming',provider:bounded.provider,modelId:bounded.modelId,upperMicros:bounded.upperMicros,requestHash:bounded.requestHash,createdAt:new Date()})}catch(error:any){if(error.code!==11000)throw error;deny('原调用已登记，不会再次发送。')}
      const updated=await budgets.updateOne({_id:task.jobId,userId:task.body.userId,maxCostMicros:task.body.plusBilling.maxCostMicros,blocked:{$ne:true},committedMicros:{$lte:task.body.plusBilling.maxCostMicros-bounded.upperMicros}},{$inc:{committedMicros:bounded.upperMicros}})
      if(updated.modifiedCount!==1){await calls.updateOne({_id:id},{$set:{state:'not_sent',reason:'budget_limit'}});deny('本任务已达预留上限，未追加模型调用。')}
      await calls.updateOne({_id:id,state:'claiming'},{$set:{state:'submitted'}})
      return bounded.init
    },
    async notSent(task:any,stepId:string|undefined){
      if(!task.body.plusBilling||!stepId)return
      const row=await calls.findOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,state:'submitted'})
      if(!row)return
      const updated=await calls.updateOne({_id:stepId,jobId:task.jobId,state:'submitted'},{$set:{state:'not_sent',reason:'stopped_before_transport'}})
      if(updated.modifiedCount===1)await settleBound(task,row,0)
    },
    async record(task:any,stepId:string|undefined,info:any){
      if(!task.body.plusBilling||!stepId)return
      // Only this workflow can attach provider evidence to its claimed step.
      const usage=info.usage?{...Object.fromEntries(['prompt_tokens','completion_tokens','input_image_count','output_image_count','input_image_type','output_image_type','image_count','generated_images','output_tokens','total_tokens'].filter(k=>info.usage[k]!==undefined).map(k=>[k,info.usage[k]])),...(info.usage.prompt_tokens_details?{prompt_tokens_details:{cached_tokens:info.usage.prompt_tokens_details.cached_tokens}}:{})}:null
      const imageEvidence=info.provider==='ark' && info.model==='doubao-seedream-5-5-261028' ? {
        ...(info.inputImageCount!==undefined?{inputImageCount:info.inputImageCount}:{}),
        ...(info.size!==undefined?{size:info.size}:{}),
      } : {}
      const receipt={provider:info.provider,model:info.model,requestId:info.requestId,usage,workflowStepId:stepId,...imageEvidence}
      // Claims predating v2 carried only a model ID and always used Bailian.
      const channel=info.provider==='bailian'?{$or:[{provider:'bailian'},{provider:{$exists:false}}]}:{provider:info.provider}
      await calls.updateOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,...channel,modelId:info.model,state:'submitted'},{$set:{state:'reported',receipt,reportedAt:new Date()}})
      const row=await calls.findOne({_id:stepId,jobId:task.jobId,userId:task.body.userId})
      if(!row){await budgets.updateOne({_id:task.jobId,userId:task.body.userId},{$set:{blocked:true}});throw Object.assign(Error('模型调用登记缺失，已停止并等待核对。'),{requestState:'unknown',billingStatus:'unknown'})}
      if(row.state!=='reported'||JSON.stringify(row.receipt)!==JSON.stringify(receipt)){
        await budgets.updateOne({_id:task.jobId,userId:task.body.userId},{$set:{blocked:true}})
        await calls.updateOne({_id:stepId,jobId:task.jobId},{$set:{state:'receipt_conflict'}})
        throw Object.assign(Error('同一模型调用的用量回执不一致，已停止后续调用。'),{requestState:'unknown',billingStatus:'unknown'})
      }
      await reconcileReceipts(task)
    },
    async summary(jobId:string,userId:string){
      const budget=await budgets.findOne({_id:jobId,userId});if(!budget)return undefined
      const rows=await calls.find({jobId,userId}).toArray(),sent=rows.filter(r=>r.state!=='not_sent')
      return {version:1,operationKey:budget.operationKey,pricingVersion:budget.pricingVersion,complete:!budget.blocked&&sent.every(r=>r.state==='reported'&&plusProviderUsage(r.receipt).state==='confirmed'),confirmedUnbilled:!budget.blocked&&sent.length===0,calls:sent.map(r=>r.state==='reported'&&r.receipt||{state:'unknown',workflowStepId:r._id})}
    },
    async indexes(){await calls.createIndex({jobId:1,userId:1});await budgets.createIndex({userId:1,operationKey:1},{unique:true})},
  }
}
