import {PLUS_CONTRACT_VERSION,PLUS_PRESET_VERSION,resolvePlusTextModel,plusOptimizeSpec,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {plusModelRequest} from '../../../packages/api/src/plus-request.mjs';
import {plusProviderUsage} from '../../../packages/api/src/plus-usage.mjs';
import {meterPlusUsage} from '../../../packages/api/src/plus-metering.mjs';
import {plusStoreNamespace} from './plus-admin-pilot.js';
import {patchOutput} from '../../../packages/api/src/plus-patch.mjs';
const singleStep = spec => spec?.kind === 'optimize' || spec?.kind === 'patch';
const prefix = spec => spec.kind === 'patch' ? 'patch:' : 'opt:';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
// The only managed-model transport is the existing authenticated Core client.
// Production gates and a reviewed tariff are checked before obtaining a key.
export function createPlusCoreExecutor({backend,workspaceStore,config}){
  const workspacePolicy=(...models)=>config.bailianWorkspace&&models.some(key=>key?.startsWith('bailian:'))
    ? {bailianWorkspace:config.bailianWorkspace} : {};
  // Core recovers jobs by (userId, operationKey). Scope that lookup just like the ledger.
  const coreKey = key => config.creem||config.adminPilotPlan||config.enabledProviders?.length ? `${plusStoreNamespace(config)}:${key}` : key;
  return {
    async preflight({userId,workspace,spec,pricing}){
      const optimizing=singleStep(spec);
      if(!optimizing){
        if(!workspace)throw fail('PLUS_WORKSPACE_REQUIRED',400);
        const task=(await workspaceStore.get(userId)).state?.tasks.find(t=>t.id===workspace.taskId);
        if(!task||task.deleted||task.activeRunId!==workspace.runId||!task.runs?.some(r=>r.id===workspace.runId&&r.status==='submitting'))throw fail('PLUS_WORKSPACE_CHANGED');
      }
      if(config.modelExecutionEnabled!==true||!pricing?.tariff?.validated)throw fail('PLUS_EXECUTION_DISABLED',503);
      const selected=optimizing?plusOptimizeSpec(spec):plusTaskSpec(spec ?? {path:workspace.request.outputFormat},pricing.version);
      const keys=config.providerApiKeys ?? {bailian:config.bailianApiKey};
      for(const key of [selected.mainModel,selected.imageModel].filter(Boolean))if(!keys[key.split(':')[0]]?.trim())throw fail('PLUS_MODEL_NOT_CONFIGURED',503);
      const health=await backend.call({action:'health'},{},{authUserId:userId,timeoutMs:10000});
      if(workspacePolicy(selected.mainModel,selected.imageModel).bailianWorkspace&&health.data?.plusBailianWorkspacePrepared!==true)
        throw fail('PLUS_CORE_NOT_PREPARED',503);
      if(selected.plusVectorStrategyVersion!==undefined&&health.data?.plusVectorStrategyVersion!==selected.plusVectorStrategyVersion)
        throw fail('PLUS_CORE_NOT_PREPARED',503);
      const prepared=spec?.kind==='patch'?health.data?.plusPatchPrepared:health.data?.plusOptimizePrepared;
      if(health.status!==200||health.data?.plusManagedContractVersion!==PLUS_CONTRACT_VERSION||optimizing&&prepared!==true)throw fail('PLUS_CORE_NOT_PREPARED',503);
    },
    async submit({userId,operationKey,spec,workspace,credits,pricing}){
      const body=plusModelRequest(workspace,spec,{apiKeys:config.providerApiKeys,apiKey:config.bailianApiKey,operationKey:coreKey(operationKey),budget:{maxCostMicros:credits*pricing.creditCostMicros,pricingVersion:pricing.version,tariff:pricing.tariff,limits:pricing.transportLimits}});
      Object.assign(body.plusBilling,workspacePolicy(body.plusPreset.mainModel,body.plusPreset.imageModel));
      const result=await backend.call({...body,userId}, {}, {authUserId:userId,timeoutMs:40000});
      const id=result.data?.jobId||result.data?.id;
      if(result.status<200||result.status>=300||result.data?.code||!id){
        const data=result.data;
        if(data?.requestState==='not_sent' && data.operationKey===coreKey(operationKey) && !id && !data.plusUsage){
          const status=Number(data.code||result.status);
          const code=status===429?'PLUS_ADMISSION_BUSY':data.businessCode==='MATERIAL_READ_ERROR'?'MATERIAL_READ_ERROR':
            status===422?'PLUS_REFERENCE_REJECTED':'PLUS_ADMISSION_REJECTED';
          throw Object.assign(fail(code,[400,403,409,422,429,503].includes(status)?status:400),{confirmedNotSent:true});
        }
        throw fail('PLUS_CORE_SUBMISSION_UNKNOWN',503);
      }
      return {id:String(id)};
    },
    async optimize({userId,operationKey,spec,request,credits,pricing,limits,maxCostMicros}){
      const text=resolvePlusTextModel(spec.mainModel), key=coreKey(operationKey);
      const keys=config.providerApiKeys ?? {bailian:config.bailianApiKey};
      const body={...request,action:spec.kind==='patch'?'patchSvgElements':'optimizeInputs',userId,
        mainRoute:{accessProvider:text.provider,modelId:text.modelId},apiKeys:{[text.provider]:keys[text.provider]},
        plusPreset:{version:PLUS_PRESET_VERSION,tier:spec.tier,mode:spec.mode,mainModel:text.key},
        plusBilling:{version:1,operationKey:key,maxCostMicros,pricingVersion:pricing.version,tariff:pricing.tariff,limits,...workspacePolicy(text.key)}};
      const result=await backend.call(body,{},{authUserId:userId,timeoutMs:request.materialFiles?.length?120000:spec.kind==='patch'?90000:75000});
      const data=result.data;
      if(!data?.id?.startsWith(prefix(spec))){
        if(data?.requestState==='not_sent'&&data.operationKey===key&&!data.plusUsage&&!data.id&&!data.jobId)throw Object.assign(fail(optimizeErrorCode(data,spec),400),{confirmedNotSent:true});
        throw fail('PLUS_SUBMISSION_UNKNOWN',503);
      }
      if(data.businessCode==='PLUS_RESULT_PENDING')return {id:data.id,status:'failed',billing:'unknown',simulation:false,businessCode:'PLUS_RESULT_PENDING'};
      return optimizeJob({...data,status:result.status===200&&data.code===0?'succeeded':'failed'},spec,credits,pricing,key);
    },
    async recover({userId,operationKey,jobId,finalize}){
      const result=await backend.call({action:finalize?'finalizePlusJob':'resumePlusJob',jobId,operationKey:coreKey(operationKey)}, {}, {authUserId:userId,timeoutMs:40000});
      if(result.status!==200||result.data?.code!==0||result.data.jobId!==jobId)throw fail('PLUS_RECOVERY_UNAVAILABLE');
    },
    async find({userId,operationKey,spec}){
      const key=coreKey(operationKey);
      const result=await backend.call({action:'getPlusOperation',userId,operationKey:key},{},{authUserId:userId,timeoutMs:10000});
      if(result.status!==200||result.data?.code)throw fail('PLUS_RESULT_PENDING',503);
      const job=result.data?.job;
      if(!job)return null;
      if(String(job.userId)!==userId||job.plusUsage?.operationKey!==key||singleStep(spec)&&!job.id?.startsWith(prefix(spec)))throw fail('PLUS_RESULT_PENDING',503);
      return job.id;
    },
    async get({userId,id,spec,credits,pricing,operationKey}){
      if(singleStep(spec)){
        const key=coreKey(operationKey);
        const result=await backend.call({action:'getPlusOperation',userId,operationKey:key},{},{authUserId:userId,timeoutMs:10000});
        const job=result.data?.job;
        if(result.status!==200||result.data?.code||!id.startsWith(prefix(spec))||job?.id!==id||job?.userId!==userId||job.plusUsage?.operationKey!==key)throw fail('PLUS_RESULT_PENDING',503);
        return optimizeJob(job,spec,credits,pricing,key);
      }
      const result=await backend.call({action:'getJob',jobId:id},{},{authUserId:userId,timeoutMs:10000});
      const job=result.data?.job;
      if(result.status!==200||result.data?.code||!job||String(job.userId)!==userId)throw fail('PLUS_RESULT_PENDING',503);
      const resultImages=(job.resultImages||job.result_images||[]).map((image,index)=>({filename:image.filename||image.url||String(index),url:image.url,candidate_id:image.candidateId??image.candidate_id??index,mime_type:image.mimeType||image.mime_type||'',...((image.libraryId||image.library_id)?{library_id:image.libraryId||image.library_id}:{}),...((image.storageError||image.storage_error)?{storage_error:image.storageError||image.storage_error}:{}),...(image.review?{review:image.review}:{})}));
      const safe={id,status:job.status==='succeeded'?'completed':job.status==='cancelled'?'failed':job.status,result_images:resultImages,stages:job.stages||[],candidate_progress:job.candidateProgress||[],error:job.error,failure:job.failure,recovery:job.recovery,simulation:false};
      if(!['completed','succeeded','failed','cancelled'].includes(job.status))return safe;
      return meterJob(safe,job,spec,credits,pricing,coreKey(operationKey));
    },
  };
}

function meterJob(safe,job,spec,credits,pricing,operationKey){
  // A final Core billing manifest accounts for every claimed transport,
  // including missing/failed receipts. providerCalls alone is insufficient.
  const manifest=job.plusUsage;
  if(spec.tier && job.recovery?.canResume===true)return {...safe,billing:'unknown'};
  if(!manifest||manifest.complete!==true||manifest.operationKey!==operationKey||manifest.pricingVersion!==pricing?.version)return {...safe,billing:'unknown'};
  if (!Array.isArray(manifest.calls) || (spec.tier ? manifest.contractVersion!==PLUS_CONTRACT_VERSION
      : manifest.contractVersion!==undefined && ![1,2,PLUS_CONTRACT_VERSION].includes(manifest.contractVersion))) return {...safe,billing:'unknown'};
  const calls=manifest.calls.map(plusProviderUsage);
  // Older stored specs predate model selection and always used Bailian.
  const optimizing=singleStep(spec);
  if(optimizing && (calls.length>1 || manifest.calls.some(c=>c?.workflowStepId!==job.id+':'+spec.kind+':0') ||
    manifest.confirmedUnbilled!==!calls.length))return {...safe,billing:'unknown'};
  const selected=spec.mainModel?(optimizing?plusOptimizeSpec(spec):plusTaskSpec(spec,pricing?.version)):null;
  const allowed=selected ? [selected.mainModel,...(selected.imageModel?[selected.imageModel]:[])] : [
    'bailian:'+(spec.mode==='fast'?'qwen3.8-flash':'qwen3.8-max-0902'),
    ...(spec.path==='png'?['bailian:qwen-image-3.0-pro']:[]),
  ];
  if(calls.some(call=>call.state!=='confirmed'||!allowed.includes(call.modelKey)))return {...safe,billing:'unknown'};
  if(!calls.length&&manifest.confirmedUnbilled===true){
    if(job.providerCalls?.length || job.failure?.code==='MODEL_PERMISSION' &&
      (job.failure.requestState!=='not_sent'||job.stages?.length||job.recovery?.requestState==='unknown'))
      return {...safe,billing:'unknown'};
    return {...safe,billing:'confirmed_unbilled',actualCredits:0};
  }
  if(!calls.length)return {...safe,billing:'unknown'};
  const usage=meterPlusUsage({calls,tariff:pricing.tariff,creditCostMicros:pricing.creditCostMicros,maxCredits:credits});
  return {...safe,...usage,status:job.status==='cancelled'?'failed':safe.status};
}

function optimizeErrorCode(data,spec){
  if(spec.kind==='patch')return ['PLUS_PATCH_INVALID_INPUT','PLUS_CORE_NOT_PREPARED'].includes(data?.businessCode)?data.businessCode:'PLUS_PATCH_FAILED';
  if(data?.businessCode==='MATERIAL_READ_ERROR')return 'MATERIAL_READ_ERROR';
  if(['PLUS_OPTIMIZE_INVALID_INPUT','PLUS_CORE_NOT_PREPARED'].includes(data?.businessCode))return data.businessCode;
  return 'PLUS_OPTIMIZE_FAILED';
}

function optimizeJob(job,spec,credits,pricing,key){
  const safe={id:job.id,status:job.status==='succeeded'?'completed':job.status,simulation:false};
  if(safe.status==='failed')Object.assign(safe,{businessCode:optimizeErrorCode(job,spec),errorStatus:[400,404,409,422,429,502,503,504].includes(job.code)?job.code:502});
  if(!['completed','failed'].includes(safe.status))return safe;
  const metered=meterJob(safe,job,spec,credits,pricing,key);
  if(spec.kind==='patch'){
    const output=metered.billing==='confirmed_usage'&&safe.status==='completed'?patchOutput(job):null;
    return output?{...metered,...output}:metered;
  }
  if(metered.billing==='confirmed_usage' && safe.status==='completed' && typeof job.optimizedText==='string'){
    return {...metered,target:job.target,optimizedText:job.optimizedText,materialWarnings:Array.isArray(job.materialWarnings)?job.materialWarnings.filter(w=>typeof w==='string'):[]};
  }
  return metered;
}
