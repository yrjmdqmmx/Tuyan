import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'
import {plusResponseFormat} from './plus-response-format.js'
import type {Db} from 'mongodb'
import {resolvePlusPlan} from './plus-plan.js'
import {BAILIAN_ASYNC_IMAGE_URL, BAILIAN_MULTIMODAL_URL, BAILIAN_TASK_PREFIX, validBailianTaskId} from './bailian-image-task.js'
import {plusProviderUsage,plusImagePixels,seedreamOutputUnit} from '../../../packages/api/src/plus-usage.mjs'
import {plusVectorStrategyHash} from '../../../packages/api/src/plus-vector.mjs'
import {PLUS_CONTRACT_VERSION, PLUS_VECTOR_STRATEGY_VERSION, PLUS_PRESET_VERSION, matchesPlusModelPricing, plusTaskSpec} from '../../../packages/api/src/plus.mjs'
import {OVERSEAS_IMAGE_ENDPOINT,OVERSEAS_TEXT_ENDPOINT} from '../../../packages/api/src/overseas-channels.mjs'
import {isDataImage,runwareInferenceBody,runwareTaskUuid} from './overseas-channels.js'
import {meterPlusUsage,reviewedUsdRate,runwareBoundUnit,type PlusUsageUnit} from '../../../packages/api/src/plus-metering.mjs'
const integer=(n:any):n is number=>Number.isSafeInteger(n)&&n>=0
const deny=(message:string):never=>{throw Object.assign(new Error(message),{localInputFailure:true,requestState:'not_sent',name:'PlusBudgetValidationError'})}
// No rollout default is applied to a saved operation. A missing version is
// meaningful: it must never opt an old managed task into smart routing.
export function assertPlusVectorBudget(body:any) {
  const policy=body.plusBilling
  if(!policy&&!body.plusPreset&&body.plusVectorStrategyVersion===undefined)return {}
  const smart=body.generationPath==='smart-v2'
  if(!smart){
    if(body.plusVectorStrategyVersion!==undefined||policy?.plusVectorStrategyVersion!==undefined||
       policy?.plusVectorStrategyHash!==undefined||body.vectorEngine!==undefined||body.figureStyle!==undefined)
      deny('套餐历史任务的矢量策略不匹配，未发送。')
    return {}
  }
  if(!policy||!body.plusPreset||body.plusVectorStrategyVersion!==PLUS_VECTOR_STRATEGY_VERSION||
    policy.plusVectorStrategyVersion!==PLUS_VECTOR_STRATEGY_VERSION||body.plusPreset.imageModel!==undefined||
    !/^[0-9a-f]{64}$/.test(policy.plusVectorStrategyHash||''))deny('套餐矢量策略版本或预算凭据不匹配，未发送。')
  let hash:string
  try{
    const {version,tier,mode,mainModel}=body.plusPreset
    const preset=plusTaskSpec({path:'svg',tier,mode,mainModel,plusVectorStrategyVersion:body.plusVectorStrategyVersion},policy.pricingVersion)
    if(version!==PLUS_PRESET_VERSION||tier!==preset.tier||mode!==preset.mode||mainModel!==preset.mainModel||
      !matchesPlusModelPricing(mainModel,policy.pricingVersion)||
      (mainModel.startsWith('zenmux:')&&!policy.tariff?.rates?.[mainModel]))
      return deny('套餐矢量任务模型与服务端策略不符，未发送。')
    hash=plusVectorStrategyHash(body)
  }catch{return deny('套餐矢量策略无效，未发送。')}
  if(hash!==policy.plusVectorStrategyHash)deny('套餐矢量策略与预留摘要不一致，未发送。')
  // Freeze the actual quoted tariff/transport ceilings as well as their version.
  // BSON and encrypted JSON can restore object members in a different order.
  const budget=JSON.stringify({preset:body.plusPreset,policy,imageSize:body.imageSize,
    aspectRatio:body.aspectRatio,reviews:body.maxCriticRounds,candidates:body.numCandidates},
    (_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)
      ?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v)
  return {plusVectorStrategyVersion:PLUS_VECTOR_STRATEGY_VERSION,plusVectorStrategyHash:hash,
    plusVectorBudgetHash:createHash('sha256').update(budget).digest('hex')}
}
function vectorBudgetFilter(body:any) {
  const binding=assertPlusVectorBudget(body)
  return binding.plusVectorStrategyVersion
    ? {...binding,pricingVersion:body.plusBilling.pricingVersion,operationKey:body.plusBilling.operationKey}
    : {plusVectorStrategyVersion:{$exists:false},plusVectorStrategyHash:{$exists:false}}
}
type Plan=ReturnType<typeof resolvePlusPlan>
type Item={unit:PlusUsageUnit;quantity:number}
const item=(unit:PlusUsageUnit,quantity:number):Item=>({unit,quantity})
const positive=(value:unknown):value is number=>integer(value)&&value>0
function textBound(request:any,limits:any,plan:Plan):Item[]{
  if(request.model!==plan.text.modelId||!Array.isArray(request.messages)||'tools' in request||'functions' in request)deny('套餐文本模型请求不匹配。')
  if(request.n!==undefined&&request.n!==1)deny('套餐文本调用只允许单个输出。')
  if(plan.path==='optimize' && (request.messages.length!==2 || request.messages[0]?.role!=='system' || request.messages[1]?.role!=='user'))deny('套餐优化只允许单次双消息请求。')
  const zenmux=plan.text.provider==='zenmux'
  if(zenmux){
    if(request.stream!==false||Object.keys(request).some(k=>!['model','messages','stream','max_tokens'].includes(k)))deny('套餐文本参数不匹配。')
    const validPart=(part:any)=>{
      if(part?.type==='text')return Object.keys(part).length===2&&typeof part.text==='string'
      return part?.type==='image_url'&&Object.keys(part).length===2&&isDataImage(part.image_url?.url)&&Object.keys(part.image_url).length===1
    }
    for(const message of request.messages){
      if(!message||Object.keys(message).length!==2||!['system','user'].includes(message.role))deny('套餐文本输入不匹配。')
      if(typeof message.content!=='string'&&!(Array.isArray(message.content)&&message.content.every(validPart)))deny('套餐文本输入不匹配。')
    }
  }
  const responseFormat=!zenmux&&plan.text.jsonSchema!==false&&plusResponseFormat(request)
  if(responseFormat)request.response_format=responseFormat
  let images=0
  const messages=JSON.stringify(request.messages,(_key,value)=>{
    if(value?.type==='image_url'){images++;return {type:'image_url',image_url:'[IMAGE]'}}
    return value
  })
  const bytes=Buffer.byteLength(messages)+Buffer.byteLength(JSON.stringify(request.response_format||{}))
  if(!integer(limits.maxInputBytes)||bytes>limits.maxInputBytes||!integer(limits.maxImages)||images>limits.maxImages||!integer(limits.maxImageInputTokens)||images&&!limits.maxImageInputTokens||!positive(limits.maxOutputTokens))deny('本次材料超过套餐单次调用预算，未发送。')
  const inputs=item('input_non_cached',bytes+request.messages.length*1024+images*limits.maxImageInputTokens)
  if(plan.text.provider==='zenmux'){
    const floor=plan.text.minMaxTokens??1
    if(!positive(request.max_tokens)||limits.maxOutputTokens<floor)deny('套餐文本输出预算不足。')
    request.max_tokens=Math.max(floor,Math.min(request.max_tokens,limits.maxOutputTokens,32768))
    return [inputs,item('output_total',request.max_tokens)]
  }
  if(request.stream===true)request.stream_options={...request.stream_options,include_usage:true}
  if(request.enable_thinking===false||request.reasoning_effort!==undefined)deny('套餐思考用量上限不匹配，未发送。')
  const cap=limits.maxOutputTokens
  request.max_tokens=Math.min(positive(request.max_tokens)?request.max_tokens:cap,cap)
  if(request.max_completion_tokens!==undefined)request.max_completion_tokens=Math.min(request.max_tokens,positive(request.max_completion_tokens)?request.max_completion_tokens:cap)
  const thinking=request.thinking_budget
  if(plan.text.thinkingControl==='budget'){
    const maxThinking=plan.path==='svg'?Math.max(...Object.values(plan.preset.svgThinkingBudgets)):plan.preset.pngThinkingBudget
    if(!positive(thinking)||thinking>maxThinking)deny('套餐思考用量上限不匹配，未发送。')
    return [inputs,item('output_total',request.max_tokens+thinking)]
  }
  // Ark and DeepSeek share max_tokens between reasoning and the answer.
  // Remove the BYOK default for Seed Turbo only, before sending or hashing.
  if(plan.text.key==='ark:doubao-seed-2-2-turbo-261215'&&request.thinking?.type==='disabled')delete request.thinking
  if(thinking!==undefined||request.thinking?.type==='disabled')deny('套餐思考用量上限不匹配，未发送。')
  return [inputs,item('output_total',request.max_tokens)]
}
function bailianImageBound(request:any,limits:any,body:any,plan:Plan):Item[]{
  if(!plan.image||request.model!==plan.image.modelId||!Array.isArray(request.input?.messages))deny('套餐绘图模型不匹配。')
  const parameters=request.parameters||{}, pixels=plusImagePixels(parameters.size)
  if(request.model==='qwen-image-3.5'&&Object.hasOwn(parameters,'negative_prompt'))deny('Qwen Image 3.5 套餐调用不支持 negative_prompt。')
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
function runwareBound(task:any,body:any,limits:any,plan:Plan):Item[]{
  const image=plan.image
  if(image?.provider!=='runware'||task.taskType!=='imageInference'||task.model!==image.modelId||
      task.numberResults!==1||task.includeCost!==true)return deny('套餐绘图模型不匹配。')
  if(typeof task.positivePrompt!=='string'||!task.positivePrompt.trim()||!positive(limits.maxInputBytes)||
      Buffer.byteLength(task.positivePrompt)>limits.maxInputBytes)deny('套餐绘图提示超出预算。')
  const refs=task.inputs?.referenceImages??[], mask=task.inputs?.maskImage
  if(!Array.isArray(refs)||!integer(limits.maxImages)||refs.length+Number(mask!==undefined)>limits.maxImages)deny('输入图片数量超出本次预算。')

  // Rebuild the reviewed wire shape for the signed size, ratio and operation.
  // Unknown provider options could invalidate the single-image price bound.
  const size=body.imageSize??'2K', ratio=body.aspectRatio??'auto'
  const expected=runwareInferenceBody({model:image.key, prompt:task.positivePrompt, kind:body.action==='refineImage'?'edit':'generate',
    referenceImages:refs, maskImage:mask, imageSize:size, aspectRatio:ratio==='auto'&&task.width!==undefined?'1:1':ratio,
    deliveryMethod:task.deliveryMethod, outputFormat:task.outputFormat})
  const {taskUUID,...wire}=task
  const canonical:Record<string,unknown>={...expected}
  for(const optional of ['outputType','outputFormat','deliveryMethod','includeUsage']){
    if(!Object.hasOwn(wire,optional))delete canonical[optional]
  }
  if(!isDeepStrictEqual(wire,canonical))deny('套餐绘图参数与预留不匹配。')
  return [item(runwareBoundUnit(body.plusBilling.tariff.rates?.[image.key],size),1)]
}

export function boundedPlusTransport(url:string,init:RequestInit|undefined,body:any){
  const vector=assertPlusVectorBudget(body)
  const policy=body.plusBilling,limits=policy?.limits,tariff=policy?.tariff,plan=resolvePlusPlan(body)
  if(tariff?.validated!==true||limits?.validated!==true||!positive(policy.maxCostMicros))deny('套餐预算尚未核准，未调用模型。')
  if(url.startsWith(BAILIAN_TASK_PREFIX)){
    const bailianTaskId=url.slice(BAILIAN_TASK_PREFIX.length)
    if(plan.image?.provider!=='bailian'||init?.method?.toUpperCase()!=='GET'||init.body!=null||!validBailianTaskId(bailianTaskId))return deny('无效百炼绘图查询。')
    return {init:{...init,redirect:'error' as const},pollOnly:true,upperMicros:0,provider:plan.image.provider,modelId:plan.image.modelId,bailianTaskId}
  }
  if(typeof init?.body!=='string')deny('套餐模型请求格式不受支持。')
  let request:any
  try{request=JSON.parse(init!.body as string)}catch{deny('套餐模型请求格式不受支持。')}
  if(!request||typeof request!=='object'||Array.isArray(request)!==(url===OVERSEAS_IMAGE_ENDPOINT))deny('套餐模型请求格式不受支持。')
  let items:Item[],selected,taskUUID:string|undefined,pollOnly=false
  switch(url){
    case OVERSEAS_TEXT_ENDPOINT:
      selected=plan.text
      if(selected.provider!=='zenmux'||init?.method?.toUpperCase()!=='POST')return deny('套餐文本渠道不匹配。')
      items=textBound(request,limits,plan)
      break
    case OVERSEAS_IMAGE_ENDPOINT:{
      selected=plan.image
      if(selected?.provider!=='runware'||init?.method?.toUpperCase()!=='POST'||request.length!==1||typeof request[0]?.taskUUID!=='string'||!runwareTaskUuid.test(request[0]?.taskUUID))return deny('套餐绘图渠道不匹配。')
      const task=request[0]
      taskUUID=task.taskUUID
      pollOnly=task.taskType==='getResponse'
      if(pollOnly&&Object.keys(task).some(key=>!['taskType','taskUUID'].includes(key)))deny('无效绘图查询。')
      items=pollOnly?[]:runwareBound(task,body,limits,plan)
      break
    }
    case 'https://ark.cn-beijing.volces.com/api/v3/chat/completions':
      selected=plan.text
      if(selected.provider!=='ark'||init?.method?.toUpperCase()!=='POST')return deny('套餐文本渠道与方舟端点不匹配。')
      items=textBound(request,limits,plan)
      break
    case 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions':
      selected=plan.text
      if(selected.provider!=='bailian')deny('套餐文本渠道不匹配。')
      items=textBound(request,limits,plan)
      break
    case BAILIAN_ASYNC_IMAGE_URL:
    case BAILIAN_MULTIMODAL_URL:
      selected=plan.image
      if(selected?.provider!=='bailian')return deny('套餐绘图渠道不匹配。')
      if(url===BAILIAN_ASYNC_IMAGE_URL&&(init?.method?.toUpperCase()!=='POST'||new Headers(init.headers).get('x-dashscope-async')?.toLowerCase()!=='enable'))return deny('无效百炼异步提交。')
      items=bailianImageBound(request,limits,body,plan)
      break
    case 'https://ark.cn-beijing.volces.com/api/v3/images/generations':
      selected=plan.image
      if(selected?.provider!=='ark')return deny('套餐绘图渠道不匹配。')
      items=arkImageBound(request,limits,plan)
      break
    default:return deny('套餐不允许此模型端点。')
  }
  if(selected.provider==='zenmux'||selected.provider==='runware'){
    const rates=tariff.rates?.[selected.key]
    if(!reviewedUsdRate(tariff.usdExchangeRates?.[selected.provider])||items.some(({unit})=>!positive(rates?.[unit]?.priceMicros)))deny('套餐费率尚未核准。')
  }
  const measured=pollOnly?{modelCostMicros:0}:meterPlusUsage({calls:[{state:'confirmed',evidence:'provider_usage',receiptId:'upper-bound-only',modelKey:selected.key,modelId:selected.modelId,items}],tariff,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER})
  if(!integer(measured.modelCostMicros)||measured.modelCostMicros>policy.maxCostMicros)deny('单次调用预算超过本任务预留，未发送。')
  const wire=JSON.stringify(request)
  return {init:{...init,body:wire,...(url===BAILIAN_ASYNC_IMAGE_URL?{redirect:'error' as const}:{})},taskUUID,pollOnly,upperMicros:measured.modelCostMicros!,provider:selected.provider,modelId:selected.modelId,requestHash:createHash('sha256').update(vector.plusVectorStrategyHash?vector.plusVectorStrategyHash+'\0'+wire:wire).digest('hex')}
}
export function createPlusBudget(db:Db){
  const budgets=db.collection<any>('paperbanana_plus_budgets'),calls=db.collection<any>('paperbanana_plus_calls')
  const settlementKey=(id:string)=>'settled_'+createHash('sha256').update(id).digest('hex')
  async function checkVectorReservation(task:any) {
    const filter=vectorBudgetFilter(task.body)
    if (task.body.plusVectorStrategyVersion &&
        !await budgets.findOne({_id:task.jobId,userId:task.body.userId,...filter,
          maxCostMicros:task.body.plusBilling.maxCostMicros},{projection:{_id:1}}))
      deny('矢量策略或预算与原预留不一致，未发送。')
    return filter
  }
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
    const rows=await calls.find({jobId:task.jobId,userId:task.body.userId,$or:[{state:'reported'},{state:'not_sent',reason:{$in:['stopped_before_transport','auth_rejected']}}]}).toArray()
    for(const row of rows){
      if(row.state==='not_sent'){await settleBound(task,row,0);continue}
      const usage=plusProviderUsage(row.receipt)
      if(usage.state!=='confirmed')continue
      const metered=meterPlusUsage({calls:[usage],tariff:task.body.plusBilling.tariff,creditCostMicros:1,maxCredits:Number.MAX_SAFE_INTEGER})
      if(!integer(metered.modelCostMicros)){
        await budgets.updateOne({_id:task.jobId,userId:task.body.userId},{$set:{blocked:true}})
        throw Object.assign(Error('模型费用超出可核对范围。'),{requestState:'unknown',billingStatus:'unknown'})
      }
      await settleBound(task,row,metered.modelCostMicros)
    }
  }
  return {
    async find(userId:string,operationKey:string){const row=await budgets.findOne({userId,operationKey});return row?String(row._id):null},
    async prepare(task:any){
      const policy=task.body.plusBilling;if(!policy)return
      if(!task.body.plusPreset||!integer(policy.maxCostMicros)||policy.maxCostMicros<1||typeof policy.operationKey!=='string')deny('无效套餐执行预算。')
      resolvePlusPlan(task.body,{allowLegacy:false})
      const binding=assertPlusVectorBudget(task.body)
      const fields={...binding,userId:task.body.userId,operationKey:policy.operationKey,maxCostMicros:policy.maxCostMicros,committedMicros:0,contractVersion:PLUS_CONTRACT_VERSION,pricingVersion:policy.pricingVersion,createdAt:new Date()}
      if(task.kind==='optimize'){
        // Only the first invocation owns this synchronous operation, including material reads.
        await budgets.insertOne({_id:task.jobId,...fields,optimizeStatus:'running',lastProgressAt:new Date(),leaseUntil:new Date(Date.now()+120000)})
      }else{
        try{
          await budgets.updateOne({_id:task.jobId,userId:task.body.userId,operationKey:policy.operationKey,maxCostMicros:policy.maxCostMicros,...vectorBudgetFilter(task.body)},{$setOnInsert:fields},{upsert:true})
        }catch(error:any){
          if(binding.plusVectorStrategyVersion&&error.code===11000)deny('矢量策略或预算与原预留不一致，未发送。')
          throw error
        }
      }
    },
    async renewOptimize(task:any){
      const now=new Date()
      const result=await budgets.updateOne({_id:task.jobId,userId:task.body.userId,optimizeStatus:'running',leaseUntil:{$gt:now}},
        {$set:{lastProgressAt:now,leaseUntil:new Date(+now+120000)}})
      if(!result.matchedCount)throw Error('Plus optimization lease lost')
    },
    async finishOptimize(task:any,result:{code:number;businessCode?:string},chunks:number){
      const updated=await budgets.updateOne({_id:task.jobId,userId:task.body.userId,optimizeStatus:'running'},
        {$set:{lastProgressAt:new Date(),optimizeStatus:result.code===0?'succeeded':'failed',resultCode:result.code,businessCode:result.businessCode??null,resultChunks:chunks}})
      if(updated.modifiedCount!==1)throw Error('Plus optimization finalization failed')
    },
    async claim(task:any,stepId:string|undefined,url:string,init:RequestInit|undefined){
      if(!task.body.plusBilling){
        if(task.body.plusPreset&&(url===BAILIAN_ASYNC_IMAGE_URL||url.startsWith(BAILIAN_TASK_PREFIX)))deny('套餐绘图预算缺失。')
        return init
      }
      if(!stepId)deny('套餐调用缺少持久步骤标识。')
      const filter=await checkVectorReservation(task)
      await reconcileReceipts(task)
      const bounded=boundedPlusTransport(url,init,task.body),id=stepId!
      if(bounded.pollOnly){
        const binding=bounded.bailianTaskId?{provider:'bailian',bailianTaskId:bounded.bailianTaskId}:{provider:'runware',taskUUID:bounded.taskUUID}
        const paid=await calls.findOne({_id:id,jobId:task.jobId,userId:task.body.userId,...binding,modelId:bounded.modelId,state:{$in:['submitted','reported']}})
        if(!paid)deny('绘图查询缺少匹配的预留。')
        const active=await budgets.findOne({_id:task.jobId,userId:task.body.userId,blocked:{$ne:true},
          maxCostMicros:task.body.plusBilling.maxCostMicros,committedMicros:{$lte:task.body.plusBilling.maxCostMicros}})
        if(!active)deny('本任务预算已冻结，不能继续查询。')
        return bounded.init
      }
      try{await calls.insertOne({_id:id,userId:task.body.userId,jobId:task.jobId,state:'claiming',provider:bounded.provider,modelId:bounded.modelId,upperMicros:bounded.upperMicros,...(bounded.taskUUID?{taskUUID:bounded.taskUUID}:{}),...(url===BAILIAN_ASYNC_IMAGE_URL?{bailianTaskId:null}:{}),requestHash:bounded.requestHash,createdAt:new Date()})}catch(error:any){if(error.code!==11000)throw error;deny('原调用已登记，不会再次发送。')}
      const updated=await budgets.updateOne({_id:task.jobId,userId:task.body.userId,...filter,...(task.kind==='optimize'?{optimizeStatus:'running',leaseUntil:{$gt:new Date()}}:{}),maxCostMicros:task.body.plusBilling.maxCostMicros,blocked:{$ne:true},committedMicros:{$lte:task.body.plusBilling.maxCostMicros-bounded.upperMicros}},{$inc:{committedMicros:bounded.upperMicros}})
      if(updated.modifiedCount!==1){await calls.updateOne({_id:id},{$set:{state:'not_sent',reason:'budget_limit'}});deny('本任务已达预留上限，未追加模型调用。')}
      await calls.updateOne({_id:id,state:'claiming'},{$set:{state:'submitted'}})
      return bounded.init
    },
    async bindBailianTask(task:any,stepId:string|undefined,model:string,taskId:string){
      if(!task.body.plusBilling||!stepId||!validBailianTaskId(taskId))deny('无效百炼任务绑定。')
      const image=resolvePlusPlan(task.body).image
      if(image?.provider!=='bailian'||image.modelId!==model)deny('套餐绘图模型不匹配。')
      const bound=await calls.updateOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,state:'submitted',
        provider:'bailian',modelId:model,bailianTaskId:{$exists:true,$in:[null,taskId]}},
        {$set:{bailianTaskId:taskId}},{writeConcern:{w:'majority',j:true}})
      if(bound.matchedCount!==1)throw Object.assign(new Error('百炼任务与原预留不匹配，请核对原调用。'),{uncertain:true,requestState:'unknown'})
    },
    async notSent(task:any,stepId:string|undefined,{beforeClaim=false,authRejected=false}={}){
      if(!task.body.plusBilling||!stepId)return
      if(task.body.plusVectorStrategyVersion)await checkVectorReservation(task)
      if(beforeClaim){
        // Preserve an existing claim even when the transport outcome is unknown.
        await calls.updateOne({_id:stepId,jobId:task.jobId,userId:task.body.userId},
          {$setOnInsert:{state:'not_sent',reason:'stopped_before_claim',createdAt:new Date()}},{upsert:true})
        return
      }
      const row=await calls.findOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,state:'submitted'})
      if(!row)return
      const updated=await calls.updateOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,state:'submitted',
        ...(authRejected?{bailianTaskId:null,receipt:{$exists:false}}:{})},
        {$set:{state:'not_sent',reason:authRejected?'auth_rejected':'stopped_before_transport'}})
      if(updated.modifiedCount===1)await settleBound(task,row,0)
      return updated.modifiedCount===1
    },
    async record(task:any,stepId:string|undefined,info:any){
      if(!task.body.plusBilling||!stepId)return
      await checkVectorReservation(task)
      // Only this workflow can attach provider evidence to its claimed step.
      const usage=info.usage?{...Object.fromEntries(['prompt_tokens','completion_tokens','input_image_count','output_image_count','input_image_type','output_image_type','image_count','generated_images','output_tokens','total_tokens'].filter(k=>info.usage[k]!==undefined).map(k=>[k,info.usage[k]])),...(info.usage.prompt_tokens_details?{prompt_tokens_details:{cached_tokens:info.usage.prompt_tokens_details.cached_tokens}}:{})}:null
      const imageEvidence=info.provider==='ark' && info.model==='doubao-seedream-5-5-261028' ? {
        ...(info.inputImageCount!==undefined?{inputImageCount:info.inputImageCount}:{}),
        ...(info.size!==undefined?{size:info.size}:{}),
      } : {}
      const overseas=info.provider==='zenmux'||info.provider==='runware'
      const receipt=overseas?{...info,workflowStepId:stepId}:{provider:info.provider,model:info.model,requestId:info.requestId,usage,workflowStepId:stepId,...imageEvidence}
      // Claims predating v2 carried only a model ID and always used Bailian.
      const channel=info.provider==='bailian'?{$or:[{provider:'bailian'},{provider:{$exists:false}}]}:{provider:info.provider}
      await calls.updateOne({_id:stepId,jobId:task.jobId,userId:task.body.userId,...channel,modelId:overseas?info.modelId:info.model,...(info.provider==='runware'?{taskUUID:info.requestId}:{}),state:'submitted'},{$set:{state:'reported',receipt,reportedAt:new Date()}})
      const row=await calls.findOne({_id:stepId,jobId:task.jobId,userId:task.body.userId})
      if(!row){await budgets.updateOne({_id:task.jobId,userId:task.body.userId},{$set:{blocked:true}});throw Object.assign(Error('模型调用登记缺失，已停止并等待核对。'),{requestState:'unknown',billingStatus:'unknown'})}
      // A poll may renew the asset URL for the same billed result. Preserve the first full receipt.
      // A repeated DashScope GET can have a new HTTP request_id for the same task.
      const boundBailian=info.provider==='bailian'&&validBailianTaskId(row.bailianTaskId)
      const comparison=boundBailian?{...receipt,requestId:row.receipt?.requestId}
        :info.provider==='runware'?{...receipt,imageURL:row.receipt?.imageURL}:receipt
      if(row.state!=='reported'||!isDeepStrictEqual(row.receipt,comparison)){
        await budgets.updateOne({_id:task.jobId,userId:task.body.userId},{$set:{blocked:true}})
        await calls.updateOne({_id:stepId,jobId:task.jobId},{$set:{state:'receipt_conflict'}})
        throw Object.assign(Error('同一模型调用的用量回执不一致，已停止后续调用。'),{requestState:'unknown',billingStatus:'unknown'})
      }
      await reconcileReceipts(task)
      if(boundBailian)return {...info,requestId:row.receipt.requestId}
    },
    async summary(jobId:string,userId:string){
      const budget=await budgets.findOne({_id:jobId,userId});if(!budget)return undefined
      // Fencing the budget before reading calls also prevents a stalled
      // optimizer from claiming transport after an unbilled settlement.
      if(budget.optimizeStatus==='running' && budget.leaseUntil instanceof Date && +budget.leaseUntil<=Date.now()){
        const stopped=await budgets.updateOne({_id:jobId,userId,optimizeStatus:'running',leaseUntil:budget.leaseUntil},
          {$set:{optimizeStatus:'failed',resultCode:503,businessCode:'PLUS_LEASE_EXPIRED',interruptedAt:new Date()}})
        if(stopped.modifiedCount)Object.assign(budget,{optimizeStatus:'failed',resultCode:503,businessCode:'PLUS_LEASE_EXPIRED'})
      }
      const rows=await calls.find({jobId,userId}).toArray(),sent=rows.filter(r=>r.state!=='not_sent')
      const finalized=budget.optimizeStatus!=='running'
      const complete=finalized&&!budget.blocked&&sent.every(row=>{
        if(row.state!=='reported')return false
        const call=plusProviderUsage(row.receipt)
        return call.state==='confirmed'&&(!(budget.optimizeStatus||'billingKind' in call)||integer(budget[settlementKey(row._id)]))
      })
      return {version:1,contractVersion:budget.contractVersion,operationKey:budget.operationKey,pricingVersion:budget.pricingVersion,...(budget.optimizeStatus?{optimizeStatus:budget.optimizeStatus,lastProgressAt:budget.lastProgressAt,leaseUntil:budget.leaseUntil,resultCode:budget.resultCode,businessCode:budget.businessCode,resultChunks:budget.resultChunks}:{}),complete,confirmedUnbilled:complete&&sent.length===0,calls:sent.map(r=>r.state==='reported'&&r.receipt||{state:'unknown',workflowStepId:r._id})}
    },
    async indexes(){await calls.createIndex({jobId:1,userId:1});await budgets.createIndex({userId:1,operationKey:1},{unique:true})},
  }
}
