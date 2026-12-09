import {PLUS_PRESETS,PLUS_PRESET_VERSION,resolvePlusTextModel,resolvePlusImageModel,type PlusMode} from '../../../packages/api/src/plus.mjs'
import {compileThinkingSelection} from '../../../packages/api/src/thinking.js'
import type {ThinkingSnapshotRole} from '../../../packages/types/src/thinking.js'

export type PlusPresetRequest={version:string;mode:PlusMode;mainModel:string;imageModel?:string}
export type PlusPhase='material'|'plan'|'code'|'observation'|'review'
function invalid():never {throw Object.assign(new Error('Plus 模型或预算快照不一致，未发送模型请求。'),{name:'ThinkingConfigValidationError',localInputFailure:true,requestState:'not_sent',statusCode:400})}
export function plusPhase(stage:string):PlusPhase{return stage==='rendering'||stage==='refining'?'code':stage==='review'?'review':stage==='reference_analysis'?'observation':'plan'}

export function resolvePlusPlan(body:any) {
  const marker=body.plusPreset as PlusPresetRequest|undefined
  const path=body.action==='refineImage'?'png':body.outputFormat
  if(!marker||marker.version!==PLUS_PRESET_VERSION||typeof marker.mode!=='string'||!Object.hasOwn(PLUS_PRESETS,marker.mode)||!['png','svg'].includes(path))invalid()
  try{
    const text=resolvePlusTextModel(marker.mainModel)
    const image=path==='png'?resolvePlusImageModel(marker.imageModel):undefined
    if(text.key!==marker.mainModel||image?.key!==marker.imageModel)invalid()
    return {preset:PLUS_PRESETS[marker.mode],path,text,image}
  }catch{return invalid()}
}

export function plusThinking(body:any,snapshot:ThinkingSnapshotRole|undefined,role:'main'|'vision'|'image'|undefined,phase:PlusPhase='plan') {
  if(!body.plusPreset||!role)return snapshot
  const {preset,path,text,image}=resolvePlusPlan(body)
  const selected=role==='image'?image:text
  if(!selected||!snapshot||snapshot.provider!==selected.provider||snapshot.modelId!==selected.modelId||snapshot.protocol!==selected.protocol)invalid()
  if(role==='image')return snapshot
  const stage=role==='vision'&&phase!=='material'?'observation':phase
  const budget=path==='png'?preset.pngThinkingBudget:preset.svgThinkingBudgets[stage]
  return compileThinkingSelection({...snapshot,options:text.thinkingControl==='budget'?{mode:true,budget}:{effort:preset.arkEffort}},role)
}
