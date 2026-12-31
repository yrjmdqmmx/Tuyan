import {plusThinkingProtocol,PLUS_PRESETS,PLUS_PRESET_VERSION,resolvePlusTextModel,resolvePlusImageModel,plusOptimizeSpec,plusTaskSpec,type ManagedTier,type PlusMode} from '../../../packages/api/src/plus.mjs'
import {compileThinkingSelection} from '../../../packages/api/src/thinking.js'
import type {ThinkingSnapshotRole} from '../../../packages/types/src/thinking.js'

export type PlusPresetRequest={version:string;mode:PlusMode;tier?:ManagedTier;mainModel?:string;imageModel?:string}
export type PlusPhase='material'|'plan'|'code'|'observation'|'review'
export const LEGACY_PLUS_PRESET_VERSION='bailian-plus-20261031-v1'
export const LEGACY_V2_PRESET_VERSION='tuyan-plus-20261209-v2'
const LEGACY_V1_MAX=Object.freeze({key:'bailian:qwen3.8-max-0902',provider:'bailian',modelId:'qwen3.8-max-0902',label:'Qwen3.8 Max',protocol:'bailian-openai-chat',thinkingControl:'budget',jsonSchema:true,minTier:'plus'})
const LEGACY_V1_IMAGE=resolvePlusImageModel('bailian:qwen-image-3.0-pro')
function invalid():never {throw Object.assign(new Error('Plus 模型或预算快照不一致，未发送模型请求。'),{name:'ThinkingConfigValidationError',localInputFailure:true,requestState:'not_sent',statusCode:400})}
export function plusPhase(stage:string):PlusPhase{return stage==='rendering'||stage==='refining'?'code':stage==='review'?'review':stage==='reference_analysis'?'observation':'plan'}

export function resolvePlusPlan(body:any,{allowLegacy=true}:{allowLegacy?:boolean}={}) {
  const marker=body.plusPreset as PlusPresetRequest|undefined
  const path=body.action==='refineImage'?'png':body.outputFormat
  if (body.action === 'optimizeInputs' || body.action === 'patchSvgElements') {
    if (marker?.version !== PLUS_PRESET_VERSION || !marker.tier || !marker.mode || marker.imageModel !== undefined) invalid()
    const spec = plusOptimizeSpec(marker), text = resolvePlusTextModel(spec.mainModel)
    if (marker.mainModel !== text.key || body.mainRoute?.accessProvider !== text.provider || body.mainRoute?.modelId !== text.modelId) invalid()
    const preset=PLUS_PRESETS[spec.mode]
    return {preset:{...preset,pngThinkingBudget:Math.min(1024,preset.pngThinkingBudget)}, path:'optimize', text, image:undefined}
  }
  if(!marker||typeof marker.mode!=='string'||!Object.hasOwn(PLUS_PRESETS,marker.mode)||!['png','svg'].includes(path))invalid()
  if(allowLegacy&&marker.version===LEGACY_PLUS_PRESET_VERSION){
    if(marker.tier!==undefined||marker.mainModel!==undefined||marker.imageModel!==undefined)invalid()
    const text=marker.mode==='fast'?resolvePlusTextModel('bailian:qwen3.8-flash'):LEGACY_V1_MAX
    return {preset:PLUS_PRESETS[marker.mode],path,text,image:path==='png'?LEGACY_V1_IMAGE:undefined}
  }
  const legacyV2=allowLegacy&&marker.version===LEGACY_V2_PRESET_VERSION
  if(!legacyV2&&marker.version!==PLUS_PRESET_VERSION || legacyV2&&marker.tier!==undefined)invalid()
  try{
    const spec=plusTaskSpec({tier:marker.tier, path, mode:marker.mode, mainModel:marker.mainModel, imageModel:marker.imageModel,
      kind:body.action==='refineImage'?'edit':'generate', imageSize:body.imageSize})
    if(spec.mainModel!==marker.mainModel||spec.imageModel!==marker.imageModel)invalid()
    const text=resolvePlusTextModel(spec.mainModel)
    const image=spec.imageModel?resolvePlusImageModel(spec.imageModel):undefined
    return {preset:PLUS_PRESETS[marker.mode],path,text,image}
  }catch{return invalid()}
}

export function plusThinking(body:any,snapshot:ThinkingSnapshotRole|undefined,role:'main'|'vision'|'image'|undefined,phase:PlusPhase='plan') {
  if(!body.plusPreset||!role)return snapshot
  const {preset,path,text,image}=resolvePlusPlan(body)
  const selected=role==='image'?image:text
  if(!selected||!snapshot||snapshot.provider!==selected.provider||snapshot.modelId!==selected.modelId||snapshot.protocol!==plusThinkingProtocol(selected))invalid()
  if(role==='image')return snapshot
  if(text.thinkingControl!=='budget'){
    if(text.provider!=='zenmux')return compileThinkingSelection({...snapshot,options:{}},role)
    if(Object.keys(snapshot.options).length||Object.keys(snapshot.wire).length)invalid()
    return snapshot
  }
  const stage=role==='vision'&&phase!=='material'?'observation':phase
  const budget=path==='svg'?preset.svgThinkingBudgets[stage]:preset.pngThinkingBudget
  return compileThinkingSelection({...snapshot,options:{mode:true,budget}},role)
}
