import {createHash} from 'node:crypto'
import {plusOptimizeRequest} from '../../../packages/api/src/plus-request.mjs'
import {plusPatchRequest,patchOutput,isPatchPricingVersion} from '../../../packages/api/src/plus-patch.mjs'
import {matchesPlusModelPricing,plusThinkingProtocol} from '../../../packages/api/src/plus.mjs'
import {compileThinkingSelection} from '../../../packages/api/src/thinking.js'
import {resolvePlusPlan} from './plus-plan.js'
import type {createPlusBudget} from './plus-budget.js'

type Budget = ReturnType<typeof createPlusBudget>
type Result = {code:number;businessCode?:string;target?:string;optimizedText?:string;materialWarnings?:unknown[]}
type Task = ReturnType<typeof optimizeTask>
const positive = (value:unknown) => Number.isSafeInteger(value) && Number(value) > 0

function optimizeTask(body:any) {
  const {text, preset} = resolvePlusPlan(body, {allowLegacy:false})
  const billing = body.plusBilling, limits = billing?.limits
  if (typeof body.userId !== 'string' || !body.userId.trim() || body.userId.length > 200) throw Error('Missing optimize owner')
  if (billing?.version !== 1 || typeof billing.operationKey !== 'string' ||
      !billing.operationKey.trim() || billing.operationKey.length > 512 || !positive(billing.maxCostMicros) ||
      typeof billing.pricingVersion !== 'string' || !billing.pricingVersion.trim() || billing.tariff?.validated !== true ||
      typeof billing.tariff.version !== 'string' || !billing.tariff.version.trim()) throw Error('Invalid optimize tariff')
  if (limits?.validated !== true || !positive(limits.maxInputBytes) || !positive(limits.maxOutputTokens) ||
      limits.maxOutputTokens > 4096 || !Number.isSafeInteger(limits.maxImages) || limits.maxImages < 0 || !positive(limits.maxImageInputTokens)) throw Error('Invalid optimize budget')
  const patch = body.action === 'patchSvgElements'
  const request = patch ? plusPatchRequest(body) : plusOptimizeRequest(body)
  if ('materialFiles' in request) {
    if (!request.materialFiles.length && limits.maxImages !== 0) throw Error('Invalid optimize image limit')
  } else if (!isPatchPricingVersion(billing.pricingVersion) ||
      !matchesPlusModelPricing(text.key, billing.pricingVersion) ||
      !billing.tariff.rates?.[text.key] ||
      limits.maxImages !== Number(Boolean(request.previewPngBase64))) throw Error('Invalid patch budget')
  const apiKey = body.apiKeys?.[text.provider]
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw Error('Missing managed credential')
  const main = compileThinkingSelection({provider:text.provider, modelId:text.modelId, protocol:plusThinkingProtocol(text),
    options:text.thinkingControl==='budget'?{mode:true,budget:preset.pngThinkingBudget}:{}}, 'main')
  const jobId = (patch ? 'patch:' : 'opt:') + createHash('sha256').update(JSON.stringify([body.userId,billing.operationKey])).digest('hex')
  // Rebuild the route and input from the managed contract. No client routing overrides.
  return {jobId, kind:'optimize', routeSecrets:{}, body:{...request, action:patch?'patchSvgElements':'optimizeInputs', userId:body.userId, accountGeneration:body.accountGeneration,
    mainRoute:{accessProvider:text.provider,modelId:text.modelId}, apiKey, plusPreset:body.plusPreset, plusBilling:billing, thinkingSnapshot:{roles:{main}}}}
}

export async function runPlusOptimize(body:any, budget:Budget, execute:(task:Task,stepId:string)=>Promise<Result>,
  save:(id:string,user:string,result:unknown)=>Promise<number>) {
  let task:Task
  const patch = body.action === 'patchSvgElements'
  try { task=optimizeTask(body) }
  catch { return {code:400,businessCode:patch?'PLUS_PATCH_INVALID_INPUT':'PLUS_OPTIMIZE_INVALID_INPUT',requestState:'not_sent'} }
  // An ambiguous insert or duplicate must not finalize/release another invocation's hold.
  try { await budget.prepare(task) }
  catch (error:any) {
    if (error?.code===11000) return {code:409,businessCode:'PLUS_RESULT_PENDING',requestState:'unknown'}
    throw error
  }
  const stepId=task.jobId+(patch?':patch:0':':optimize:0')
  const heartbeat=setInterval(()=>{void budget.renewOptimize(task).catch(()=>clearInterval(heartbeat))},30000)
  heartbeat.unref()
  let result:Result, chunks=0
  try {
    result=await execute(task,stepId)
    if (result.code===0) {
      const output = patch ? patchOutput(result) : {target:result.target,optimizedText:result.optimizedText,materialWarnings:result.materialWarnings??[]}
      if (!output) throw Object.assign(Error('Invalid patch output'), {status:422})
      chunks=await save(task.jobId,body.userId,output)
      if (patch) result={code:0,...output}
    }
  } catch (error:any) {
    result = patch ? {code:[400,409,422,429,502,503,504].includes(error.status)?error.status:503,
      businessCode:error.status===400?'PLUS_PATCH_INVALID_INPUT':'PLUS_PATCH_FAILED'}
      : {code:503,businessCode:'PLUS_OPTIMIZE_FAILED'}
  }
  clearInterval(heartbeat)
  try {
    if (result.code!==0) await budget.notSent(task,stepId,{beforeClaim:true})
    await budget.finishOptimize(task,result,chunks)
  } catch {
    // A lost write acknowledgement can coexist with a committed terminal result.
    // Recovery reads the authoritative outcome and must not redispatch this call.
    const plusUsage=await budget.summary(task.jobId,body.userId).catch(()=>undefined)
    return {id:task.jobId,code:503,businessCode:'PLUS_RESULT_PENDING',requestState:'unknown',plusUsage}
  }
  const plusUsage=await budget.summary(task.jobId,body.userId).catch(()=>undefined)
  if (!plusUsage?.complete) return {id:task.jobId,code:503,businessCode:'PLUS_RESULT_PENDING',requestState:'unknown',plusUsage}
  const requestState=plusUsage.confirmedUnbilled?'not_sent':'unknown'
  return {...result, id:task.jobId, plusUsage, ...(result.code===0?(patch?{}:{materialWarnings:result.materialWarnings??[]}):{requestState})}
}

export async function readPlusOptimize(id:string,userId:string,budget:Budget,read:(id:string,chunks:number)=>Promise<any>) {
  const plusUsage=await budget.summary(id,userId)
  if (!plusUsage?.optimizeStatus) return null
  // Result cache expiry must not prevent settlement from the durable receipt.
  let output
  if (plusUsage.resultChunks) {
    try { output=await read(id,plusUsage.resultChunks) } catch { /* cache is time-limited */ }
  }
  return {id,userId,status:plusUsage.optimizeStatus,plusUsage,businessCode:plusUsage.businessCode,code:plusUsage.resultCode,...output}
}
