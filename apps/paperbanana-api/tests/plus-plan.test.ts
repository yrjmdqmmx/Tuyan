import test from 'node:test'
import assert from 'node:assert/strict'
import {plusThinking,plusPhase,LEGACY_PLUS_PRESET_VERSION} from '../src/plus-plan.js'
import {compileThinkingSelection} from '../../../packages/api/src/thinking.js'
import {PLUS_PRESETS,PLUS_PRESET_VERSION,type PlusMode} from '../../../packages/api/src/plus.mjs'
import {memoryDb} from '../../../test-support/memory-db.mjs'
import {createProviderWorkflow} from '../src/provider-workflow.js'
import {createTokenDanceService} from '../src/tokendance-service.js'
const snapshot=(mode:PlusMode,role:'main'|'vision'='main')=>compileThinkingSelection({provider:'bailian',modelId:PLUS_PRESETS[mode].mainModel,protocol:'bailian-openai-chat',options:{mode:true,budget:1024}},role)
const body=(mode:PlusMode,outputFormat='svg')=>({outputFormat,plusPreset:{version:PLUS_PRESET_VERSION,mode,mainModel:'bailian:'+PLUS_PRESETS[mode].mainModel,...(outputFormat==='png'?{imageModel:PLUS_PRESETS[mode].imageProvider+':'+PLUS_PRESETS[mode].imageModel}:{})}})
test('Plus uses fixed stage budgets without sending reasoning_effort',()=>{
 for(const mode of ['fast','balanced','extreme']as const)for(const phase of ['material','plan','code','observation','review']as const){
   const result=plusThinking(body(mode),snapshot(mode),'main',phase)!
   assert.equal(result.wire.thinking_budget,PLUS_PRESETS[mode].svgThinkingBudgets[phase]);assert.equal(result.wire.reasoning_effort,undefined)
 }
 assert.equal(plusThinking(body('extreme','png'),snapshot('extreme'),'main','review')!.wire.thinking_budget,4096)
 assert.equal(plusThinking(body('balanced'),snapshot('balanced','vision'),'vision','review')!.wire.thinking_budget,512)
 assert.equal(plusPhase('refining'),'code')
 assert.equal(plusPhase('review'),'review');assert.equal(plusPhase('reference_analysis'),'observation')
})
test('legacy workflows remain unchanged; mismatched Plus models fail before dispatch',()=>{
 const original=snapshot('fast');assert.equal(plusThinking({},original,'main','code'),original)
 assert.throws(()=>plusThinking(body('balanced'),original,'main'),/预算快照/)
 assert.throws(()=>plusThinking({...body('fast'),plusPreset:{version:'old',mode:'fast'}},original,'main'),/预算快照/)
})
test('encrypted workflow applies actual stage budgets and persists usage with its original step identity',async()=>{
 const db=memoryDb(),service=createTokenDanceService({db:db as any,secret:Buffer.alloc(32,19).toString('base64'),fetcher:async()=>{throw Error('External calls forbidden in this test')}})
 const workflow=createProviderWorkflow({db:db as any,service})
 const task={jobId:'plus-stage-fixture',kind:'create',routeSecrets:{bailian:'fixture-not-a-key'},body:{...body('extreme'),userId:'plus-fixture-owner',thinkingSnapshot:{version:1,roles:{main:snapshot('extreme'),vision:snapshot('extreme','vision')}}}}
 await db.collection('paperbanana_jobs').insertOne({_id:task.jobId,userId:task.body.userId,providerCalls:[]});await workflow.prepare(task)
 const observed:number[]=[]
 const call=(name:string,role:'main'|'vision'='main')=>workflow.call([role==='vision'?'vision':'text','bailian',PLUS_PRESETS.extreme.mainModel,name],async()=>{observed.push(Number(workflow.thinking()?.wire.thinking_budget));await workflow.record({provider:'bailian',model:PLUS_PRESETS.extreme.mainModel,requestId:name,usage:{prompt_tokens:10,completion_tokens:20}});return name},role)
 await workflow.run(task,async()=>{
   await workflow.call(['materials','read'],()=>call('material'))
   await workflow.stage('rendering',()=>call('code'))
   await workflow.stage('review',()=>call('observation','vision'))
   await workflow.stage('review',()=>call('review'))
 })
 assert.deepEqual(observed,[1024,8192,1024,2048])
 const saved=await db.collection('paperbanana_jobs').findOne({_id:task.jobId});assert.equal(saved.providerCalls.length,4);assert.ok(saved.providerCalls.every((c:any)=>c.workflowStepId&&c.thinking))
})

test('PNG refinement uses fixed PNG budgets after execution normalization drops outputFormat',()=>{
 for(const mode of ['fast','balanced','extreme'] as const)for(const role of ['main','vision'] as const){
  const normalized={action:'refineImage',plusPreset:body(mode,'png').plusPreset}
  assert.equal(plusThinking(normalized,snapshot(mode,role),role,'review')!.wire.thinking_budget,PLUS_PRESETS[mode].pngThinkingBudget)
 }
})

test('the current PNG preset binds the Bailian image snapshot to Qwen Image 3.5',()=>{
 const original=compileThinkingSelection({provider:'bailian',modelId:'qwen-image-3.5',protocol:'bailian-multimodal-generation',options:{}},'image')
 for(const mode of ['fast','balanced','extreme'] as const){
  const task=body(mode,'png')
  assert.equal(task.plusPreset.imageModel,'bailian:qwen-image-3.5')
  assert.equal(plusThinking(task,original,'image'),original)
  assert.throws(()=>plusThinking(task,{...original,provider:'ark'},'image'),/预算快照/)
 }
})

test('the signed role keeps Ark image snapshots intact and rejects swapped or excluded text models',()=>{
 const image='doubao-seedream-5-5-261028'
 const task={outputFormat:'png',plusPreset:{version:PLUS_PRESET_VERSION,mode:'balanced',mainModel:'bailian:qwen4-max',imageModel:'ark:'+image}}
 const original=compileThinkingSelection({provider:'ark',modelId:image,protocol:'ark-images',options:{}},'image')
 assert.equal(plusThinking(task,original,'image'),original)
 assert.throws(()=>plusThinking(task,{...original,provider:'bailian'},'image'),/预算快照/)
 assert.throws(()=>plusThinking(task,snapshot('fast'),'vision'),/预算快照/)
 const ark=compileThinkingSelection({provider:'ark',modelId:'doubao-seed-2-1-pro-260915',protocol:'ark-openai-chat',options:{effort:'medium'}},'main')
 assert.throws(()=>plusThinking({outputFormat:'png',plusPreset:{version:PLUS_PRESET_VERSION,mode:'balanced',mainModel:'ark:doubao-seed-2-1-pro-260915',imageModel:'ark:'+image}},ark,'main'),/预算快照/)
 assert.throws(()=>plusThinking({...task,outputFormat:'svg'},snapshot('balanced'),'main'),/预算快照/)
})
test('Qwen4 accepts explicit budgets and maps medium effort to its documented high wire value',()=>{
 const select=(options:any)=>compileThinkingSelection({provider:'bailian',modelId:'qwen4-max',protocol:'bailian-openai-chat',options},'main').wire
 assert.equal(select({effort:'medium'}).reasoning_effort,'high')
 assert.equal(select({mode:true,budget:262144}).thinking_budget,262144)
 assert.throws(()=>select({mode:true,budget:1,effort:'low'}))
 assert.throws(()=>select({mode:false,budget:1}))
})

test('persisted v1 Plus snapshots remain executable during resume while new v1 admissions are rejected',async()=>{
 const v1Max=compileThinkingSelection({provider:'bailian',modelId:'qwen3.8-max-0902',protocol:'bailian-openai-chat',options:{mode:true,budget:1024}},'main')
 const v1Image=compileThinkingSelection({provider:'bailian',modelId:'qwen-image-3.0-pro',protocol:'bailian-multimodal-generation',options:{}},'image')
 const v1Body={outputFormat:'png',plusPreset:{version:LEGACY_PLUS_PRESET_VERSION,mode:'balanced'}}
 assert.equal(plusThinking(v1Body,v1Max,'main','plan')!.wire.thinking_budget,1024)
 assert.equal(plusThinking(v1Body,v1Image,'image'),v1Image)
 assert.equal(plusThinking({outputFormat:'svg',plusPreset:{version:LEGACY_PLUS_PRESET_VERSION,mode:'fast'}},snapshot('fast'),'main','code')!.wire.thinking_budget,1024)
 assert.throws(()=>plusThinking({...v1Body,plusPreset:{version:LEGACY_PLUS_PRESET_VERSION,mode:'balanced',mainModel:'bailian:qwen4-max'}},v1Max,'main'),/预算快照/)
 const db=memoryDb(),service=createTokenDanceService({db:db as any,secret:Buffer.alloc(32,23).toString('base64'),fetcher:async()=>{throw Error('External calls forbidden in this test')}})
 const workflow=createProviderWorkflow({db:db as any,service})
 await assert.rejects(workflow.prepare({jobId:'legacy-admission',kind:'create',routeSecrets:{bailian:'fixture'},body:{...v1Body,userId:'plus-fixture-owner'}}),/预算快照/)
})

test('native managed reasoning rebuilds empty main and vision options at every stage',()=>{
 for(const modelId of ['kimi-k3-2-flash-261221','doubao-seed-2-2-turbo-261215','deepseek-v4.1-flash']){
  const provider=modelId.startsWith('deepseek')?'bailian':'ark'
  const input=body('extreme')
  input.plusPreset.mainModel=provider+':'+modelId
  for(const role of ['main','vision'] as const){
   const original=compileThinkingSelection({provider,modelId,protocol:provider+'-openai-chat',options:{}},role)
   const snapshot=plusThinking(input,{...original,wire:{thinking_budget:500},options:{budget:500}},role,'review')!
   assert.deepEqual(snapshot.options,{})
   assert.deepEqual(snapshot.wire,{})
   assert.throws(()=>plusThinking(input,{...original,provider:'other'},role),/预算快照/)
  }
 }
})
