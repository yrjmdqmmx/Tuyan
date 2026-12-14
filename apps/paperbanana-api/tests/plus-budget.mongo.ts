import {PLUS_PRESET_VERSION} from '../../../packages/api/src/plus.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {MongoClient} from 'mongodb'
import {randomUUID} from 'node:crypto'
import {createPlusBudget,boundedPlusTransport} from '../src/plus-budget.js'
import {plusModelRequest} from '../../../packages/api/src/plus-request.mjs'
import {plusVectorStrategyHash} from '../../../packages/api/src/plus-vector.mjs'
import {fixturePlusWorkspace,fixturePlusPricing as pricing} from '../../../test-support/plus-fixture.mjs'
const uri=process.env.PLUS_TEST_MONGO_URI
if(!/^mongodb:\/\/127\.0\.0\.1:\d+\//.test(uri||''))throw Error('Explicit isolated loopback Mongo is required')
const client=new MongoClient(uri!),database='tuyan_plus_core_budget_'+randomUUID().replaceAll('-','')
const url='https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
const init={method:'POST',body:JSON.stringify({model:'qwen3.8-flash',messages:[{role:'user',content:'synthetic'}],thinking_budget:1024})}
test('real Mongo: concurrent confirmed receipt replay frees capacity once; unknown claims remain bounded',async()=>{
 await client.connect();const db=client.db(database),budget=createPlusBudget(db)
 try{
  await budget.indexes();const body={userId:'synthetic-owner',outputFormat:'png',plusPreset:{version:PLUS_PRESET_VERSION,mode:'fast',mainModel:'bailian:qwen3.8-flash',imageModel:'bailian:qwen-image-3.0-pro'},plusBilling:{operationKey:'synthetic-op',maxCostMicros:100000,pricingVersion:pricing.version,tariff:pricing.tariff,limits:pricing.transportLimits}},task={jobId:'synthetic-job',body};
  await budget.prepare(task);await budget.claim(task,'first',url,init)
  const receipt={provider:'bailian',model:'qwen3.8-flash',requestId:'synthetic-receipt',usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:0}}}
  await Promise.all(Array.from({length:40},()=>budget.record(task,'first',receipt)))
  assert.equal((await db.collection<any>('paperbanana_plus_budgets').findOne({_id:task.jobId}))?.committedMicros,140)
  const claimed=await Promise.allSettled(Array.from({length:16},(_,i)=>budget.claim(task,'pending-'+i,url,init)))
  assert.equal(claimed.filter(r=>r.status==='fulfilled').length,2)
  const upper=boundedPlusTransport(url,init,body).upperMicros
  assert.equal((await db.collection<any>('paperbanana_plus_budgets').findOne({_id:task.jobId}))?.committedMicros,140+2*upper)
  assert.equal((await budget.summary(task.jobId,body.userId))?.complete,false)
  await assert.rejects(budget.record(task,'first',{...receipt,usage:{...receipt.usage,completion_tokens:21}}),/不一致/)
  await assert.rejects(budget.claim(task,'blocked',url,init),/待核对/)
 }finally{await db.dropDatabase();await client.close()}
})

test('real Mongo: a vector reservation survives restart and rejects a rehashed strategy or changed tariff before claiming',async()=>{
 const session=new MongoClient(uri!)
 await session.connect()
 const db=session.db(database+'_vector')
 try{
  const workspace=fixturePlusWorkspace()
  Object.assign(workspace.request,{generationPath:'smart-v2',vectorEngine:'elk',figureStyle:{widthMm:85}})
  const body:any={...plusModelRequest(workspace,{kind:'generate',path:'svg',mode:'fast'},{
    operationKey:'synthetic-vector',apiKey:'fixture',budget:{maxCostMicros:100000,pricingVersion:pricing.version,tariff:pricing.tariff,limits:pricing.transportLimits}
  }),userId:'synthetic-owner'}
  const initial=createPlusBudget(db),task={kind:'create',jobId:'vector',body}
  await initial.indexes()
  await initial.prepare(task)
  const budget=createPlusBudget(db)
  await budget.prepare(JSON.parse(JSON.stringify(task)))
  for(const change of ['engine','tariff','width']){
    const other=structuredClone(task)
    if(change==='engine')other.body.vectorEngine='llm-svg'
    if(change==='tariff')other.body.plusBilling.limits.maxInputBytes++
    if(change==='width')other.body.figureStyle.widthMm=120
    other.body.plusBilling.plusVectorStrategyHash=plusVectorStrategyHash(other.body)
    await assert.rejects(budget.prepare(other),{requestState:'not_sent'})
    await assert.rejects(budget.claim(other,'mutated-'+change,url,init),{requestState:'not_sent'})
  }
  assert.equal(await db.collection('paperbanana_plus_calls').countDocuments(),0)
  await budget.claim(task,'approved',url,init)
  const stored=await db.collection<any>('paperbanana_plus_budgets').findOne({_id:'vector'})
  assert.equal(stored.plusVectorStrategyHash,body.plusBilling.plusVectorStrategyHash)
  assert.equal(stored.committedMicros,boundedPlusTransport(url,init,body).upperMicros)
  await assert.rejects(budget.claim(task,'approved',url,init),{requestState:'not_sent'})
  assert.equal(await db.collection('paperbanana_plus_calls').countDocuments(),1)
 }finally{await db.dropDatabase();await session.close()}
})
