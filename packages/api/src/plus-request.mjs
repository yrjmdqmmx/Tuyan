import {plusProjectVisualFields,plusVectorFields,plusVectorStrategyHash} from './plus-vector.mjs';
import {plusThinkingProtocol,PLUS_PRESETS,resolvePlusTextModel,resolvePlusImageModel,PLUS_PRESET_VERSION,plusTaskSpec} from './plus.mjs';
const fail=()=>{throw Object.assign(Error('PLUS_INVALID_WORKSPACE_REQUEST'),{code:'PLUS_INVALID_WORKSPACE_REQUEST',status:400});};
const id=v=>typeof v==='string'&&/^[\w-]{1,160}$/.test(v)?v:fail();
const text=(v,max)=>typeof v==='string'&&v.length<=max?v:fail();
const clone=v=>JSON.parse(JSON.stringify(v));
// An explicit allow-list. Browser model routes, keys, usage and budget claims
// never become managed execution authority.
export function plusWorkspaceRequest(value,specInput,pricingVersion){
  if(value==null)return null;
  const spec=plusTaskSpec({...specInput,workspace:value},pricingVersion),body=value.request;
  if(!body||typeof body!=='object'||Array.isArray(body))fail();
  for(const k of ['apiKeys','apiKey','provider','modelRoutes','thinkingConfig','thinkingSnapshot','plusBilling','plusPreset','userId','userEmail'])if(Object.hasOwn(body,k))fail();
  const taskId=id(value.taskId),runId=id(value.runId);
  const action=spec.path==='png'&&spec.kind==='edit'?'refineImage':'createJob';
  if(body.action!==action||body.outputFormat!==spec.path)fail();
  if(action==='refineImage'&&typeof body.editInstruction==='string'&&body.editInstruction.length>2000)throw Object.assign(Error('PLUS_EDIT_INSTRUCTION_TOO_LONG'),{code:'PLUS_EDIT_INSTRUCTION_TOO_LONG',status:400});
  const requirement=text(action==='refineImage'?body.editInstruction:body.requirements,action==='refineImage'?2000:20000);
  if(!requirement.trim())fail();
  const request={action,outputFormat:spec.path,requirements:requirement,methodContent:requirement,editInstruction:requirement,caption:text(body.caption||'',1000),negativePrompt:text(body.negativePrompt||'',1000),aspectRatio:spec.aspectRatio,imageSize:spec.imageSize,numCandidates:spec.candidates,maxCriticRounds:action==='refineImage'?0:spec.reviews,pipelineMode:'full',generationPath:'model-v1',taskName:body.taskName==='plot'?'plot':'diagram',visionMode:'assist',referenceImageMode:'vision_model'};
  for(const key of ['figureTypeId','figureSpecVersion','journalSelection','sourceContentType','figureAnalysis','retrievalSetting','manualReferenceIds','materialFiles','sourceImageUpload','refineInputs'])if(body[key]!==undefined)request[key]=clone(body[key]);
  if(spec.plusVectorStrategyVersion){
    if(['mainModel','imageModel','model','modelId','mainModelName','imageModelName','referenceVisionModelName','sourceMaterials','figurePanels','sourceImageUpload','refineInputs'].some(k=>Object.hasOwn(body,k)))fail();
    Object.assign(request,plusVectorFields(body));
  }else if(body.generationPath!==undefined&&body.generationPath!=='model-v1'||
    ['vectorEngine','figureStyle','plusVectorStrategyVersion'].some(k=>Object.hasOwn(body,k)))fail();
  if(!spec.plusVectorStrategyVersion && body.projectVisualProfile!==undefined)
    Object.assign(request,plusProjectVisualFields(body));
  if(body.sourceImageUrl||body.sourceImageObjectKey||body.sourceJobId)fail(); // Managed edits use owner-checked material uploads.
  if(JSON.stringify(request).length>100000)fail();
  return {taskId,runId,request};
}
export function plusModelRequest(workspace,specInput,{apiKeys,apiKey,operationKey,budget}){
  const spec=plusTaskSpec({...specInput,workspace},budget?.pricingVersion), w=plusWorkspaceRequest(workspace,spec,budget?.pricingVersion), preset=PLUS_PRESETS[spec.mode];
  if(!w)fail();
  const text=resolvePlusTextModel(spec.mainModel), image=spec.imageModel && resolvePlusImageModel(spec.imageModel);
  const credentials=apiKeys ?? {bailian:apiKey}, selectedKeys={};
  for(const {provider} of image?[text,image]:[text]){
    if(typeof credentials[provider]!=='string'||!credentials[provider].trim())throw Object.assign(Error('PLUS_MODEL_NOT_CONFIGURED'),{code:'PLUS_MODEL_NOT_CONFIGURED',status:503});
    selectedKeys[provider]=credentials[provider];
  }
  const route=({provider,modelId})=>({accessProvider:provider,modelId});
  const thinking=(model,options)=>({provider:model.provider,modelId:model.modelId,protocol:plusThinkingProtocol(model),options});
  const textThinking=thinking(text,text.thinkingControl==='budget'?{mode:true,budget:preset.pngThinkingBudget}:{});
  const ratios=new Map([['landscape','16:9'],['portrait','9:16'],['square','1:1']]);
  return {...w.request,aspectRatio:ratios.get(spec.aspectRatio)??spec.aspectRatio,configurationMode:"advanced",provider:text.provider,mainModelName:text.modelId,referenceVisionModelName:text.modelId,
    ...(image?{imageModelName:image.modelId}:{}),
    modelRoutes:{main:route(text),vision:route(text),...(image?{image:route(image)}:{})},
    thinkingConfig:{version:1,roles:{main:textThinking,vision:textThinking,...(image?{image:thinking(image,{})}:{})}},
    apiKeys:selectedKeys,plusPreset:{version:PLUS_PRESET_VERSION,tier:spec.tier,mode:spec.mode,mainModel:text.key,...(image?{imageModel:image.key}:{})},
    plusBilling:{version:1,operationKey,taskId:w.taskId,runId:w.runId,...budget,
      ...(spec.plusVectorStrategyVersion?{plusVectorStrategyVersion:spec.plusVectorStrategyVersion,plusVectorStrategyHash:plusVectorStrategyHash(w.request)}:{})}};
}

export const optimizeInputLimits = Object.freeze({methodContent:12000, caption:1000, negativePrompt:1000, editInstruction:2000});

export function plusOptimizeRequest(value) {
  const invalid = () => { throw Object.assign(Error('PLUS_OPTIMIZE_INVALID_INPUT'), {code:'PLUS_OPTIMIZE_INVALID_INPUT', status:400}); };
  const {target, inputs, materialFiles = []} = value ?? {};
  if (typeof target !== 'string' || !Object.hasOwn(optimizeInputLimits, target) || !inputs || typeof inputs !== 'object' || Array.isArray(inputs)) invalid();
  const fields = {};
  for (const [name, limit] of Object.entries(optimizeInputLimits)) {
    if (name === 'editInstruction' && inputs[name] === undefined && target !== name) continue;
    if (typeof inputs[name] !== 'string' || inputs[name].length > limit) invalid();
    fields[name] = inputs[name];
  }
  if (!Array.isArray(materialFiles) || materialFiles.length > 10) invalid();
  const files = materialFiles.map(file => {
    if (typeof file?.id !== 'string' || !/^[\w-]{1,160}$/.test(file.id)) invalid();
    return {id:file.id};
  });
  if (target === 'methodContent' && !fields.methodContent.trim() && !files.length ||
      target === 'caption' && !fields.caption.trim() ||
      target === 'editInstruction' && !fields.editInstruction.trim() ||
      target !== 'editInstruction' && !files.length && ![fields.methodContent, fields.caption, fields.negativePrompt].some(s => s.trim())) invalid();
  return {target, inputs:fields, materialFiles:files};
}
