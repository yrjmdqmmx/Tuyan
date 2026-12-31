import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'
import { CURATED_REFERENCES } from '../../../packages/figure-taxonomy/src/library.js'
import { applyThinkingTransport, normalizeThinkingConfiguration } from '../../../packages/api/src/thinking.js'
import { stageThinking, stageDefaults, withExecutionDefaults, withTextThinking, activeStageThinking, inThinkingStage } from '../src/stage-thinking.js'
import { canReuseMaterialRead } from '../src/material-reuse.js'
import { referenceReport } from '../src/reference-cache.js'
import { plannerStyle, topReferences } from '../src/fast-reference.js'
import { workflowContext } from '../../../packages/api/src/workflow-prompts.js'
import { candidateConcurrency } from '../src/execution-concurrency.js'
import { bailianInterval, visionPng } from '../src/vision-image.js'

const main = { provider:'bailian', modelId:'qwen3.8-flash', protocol:'bailian-openai-chat' }
test('only verified BYOK controls compile, per stage and role, including empty auto selections', () => {
  const auto = normalizeThinkingConfiguration({version:1,roles:{main:{...main,options:{}}}},{main})
  for (const [stage, budget] of Object.entries({reference_selection:512,reference_analysis:512,
    observation:512,material_read:512,styling:1024,review:1024,planning:2048,code:4096,svg:4096,rendering:4096})) {
    const chosen = stageThinking(auto,main,'main',stage)
    assert.deepEqual(chosen?.wire,{enable_thinking:true,thinking_budget:budget})
    const init = applyThinkingTransport('https://fixture.invalid/chat/completions',
      {method:'POST',body:JSON.stringify({model:main.modelId,reasoning_effort:'xhigh'})},chosen)
    assert.deepEqual(JSON.parse(String(init?.body)),{model:main.modelId,...chosen!.wire})
  }
  const effort = {provider:'deepseek',modelId:'deepseek-flash',protocol:'openai-chat-completions'}
  assert.deepEqual(stageThinking({},effort,'main','reference_selection')?.wire,{reasoning_effort:'low'})
  assert.equal(stageThinking({},main,'main','unknown'),undefined)
  for(const [provider,modelId,protocol,expected] of [
    ['openai','gpt-5.4','openai-chat-completions',undefined],
    ['gemini','gemini-3.5-flash-lite','gemini-generate-content','minimal'],
    ['xai','grok-4.3','openai-responses','low'],
  ] as const) assert.equal(stageThinking({}, {provider,modelId,protocol},'main','planning')?.options.effort,expected)
  assert.deepEqual(stageDefaults({plusPreset:{}},{main}),{})
  for (const modelId of ['glm-4-long','glm-4v-flash','not-a-model'])
    assert.equal(stageThinking({},{...effort,provider:'zhipu',modelId},'main','planning'),undefined)
  assert.equal(stageThinking({}, {...main,provider:'tokendance',protocol:'openai-chat-completions'},'main','svg'),undefined)
  assert.equal(stageThinking({}, {...main,protocol:'unconfirmed'},'main','review'),undefined)
})

test('explicit mode, effort and budget decisions win independently in config and snapshot', () => {
  for (const options of [{mode:false},{effort:'xhigh'},{budget:8800,mode:true}]) {
    const settings = normalizeThinkingConfiguration({version:1,roles:{main:{...main,options}}},{main})
    const original = structuredClone(settings)
    for (const body of [settings,{thinkingConfig:settings.thinkingConfig},{thinkingSnapshot:settings.thinkingSnapshot}])
      assert.equal(stageThinking(body,main,'main','review'),undefined)
    assert.deepEqual(settings,original)
  }
})

test('parallel stages use separately frozen wire snapshots and historical jobs retain old defaults', async () => {
  const run = (stage: string, role: 'main'|'vision') => inThinkingStage(stage, () =>
    withTextThinking(role,main.provider,main.modelId,async () => {
      await new Promise(resolve=>setImmediate(resolve))
      return activeStageThinking()?.options.budget
    }))
  const defaults = JSON.parse(JSON.stringify(stageDefaults({},{main,vision:main})))
  assert.deepEqual(await Promise.all([
    withExecutionDefaults(defaults,()=>run('review','vision')),
    withExecutionDefaults(defaults,()=>run('review','main')),
    withExecutionDefaults(defaults,()=>run('rendering','main')),
    withExecutionDefaults(undefined,()=>run('rendering','main')),
  ]),[512,1024,4096,undefined])
})

test('curated observations keep the observer schema, skip live inference and never cache uploads', async () => {
  const ref = CURATED_REFERENCES[0]
  const calls: string[][] = []
  const live = async (items:string[]) => { calls.push(items); return 'user observation' }
  const first = await referenceReport([ref],['library'],true,live)
  const parsed = JSON.parse(first)
  assert.deepEqual(Object.keys(parsed).sort(),['actual_text','connections','content','layout','problems','suggestions','uncertainties'])
  for (const text of [ref.layout,ref.density,ref.figureTypeId,ref.summary,...ref.designLessons,...ref.doNotTransfer])
    assert.ok([parsed.content,parsed.layout,...parsed.suggestions,...parsed.uncertainties].join('\n').includes(text))
  assert.equal(await referenceReport([{...ref,summary:'untrusted'} as typeof ref],['again'],true,live),first)
  assert.equal(calls.length,0)
  const user = {id:ref.id,source:'upload'}
  assert.equal(await referenceReport([user],['only'],true,live),'user observation')
  assert.equal(await referenceReport([ref,user],['library','changed'],true,live),'user observation\n'+first)
  await referenceReport([ref],['direct'],false,live)
  assert.deepEqual(calls,[['only'],['changed'],['direct']])
  await assert.rejects(referenceReport([ref,user],[1,2],true,async()=>''),/观察报告为空/)
})

test('four reference slots hand off to background work without oversubscription and release after errors',async () => {
  const r = await createRefineRuntime()
  try {
    let running=0, peak=0
    const gate = Promise.withResolvers<void>()
    const work = Array.from({length:12},(_,i)=>r.legacy.withReferenceProcessing(async()=>{
      running++
      peak=Math.max(peak,running)
      try { await gate.promise; if(i===1) throw Error('bad file'); return i }
      finally { running-- }
    },true))
    assert.equal(running,4)
    await assert.rejects(r.legacy.withReferenceProcessing(async()=>{}),{statusCode:429})
    gate.resolve()
    const outcomes = await Promise.allSettled(work)
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,11)
    assert.equal(peak,4)
    assert.equal(r.legacy.referenceProcessingState().active,0)
  } finally { await r.close() }
})

test('vision PNG limits both orientations without upscaling, losing alpha or modifying source bytes',async()=>{
  for(const [width,height,w,h] of [[4096,2048,1440,720],[1920,3840,720,1440],[160,80,160,80]]){
    const source=await sharp({create:{width,height,channels:4,background:'#11223388'}}).png().toBuffer()
    const original=Buffer.from(source)
    const {info,data}=await visionPng(source,32_000_000)
    assert.deepEqual([info.width,info.height,info.format,info.channels],[w,h,'png',4])
    assert.ok(original.equals(source))
    assert.equal((await sharp(data).metadata()).hasAlpha,true)
  }
})

test('Bailian adaptive waits saturate, respect injected zero, and abort before another fetch',async()=>{
  assert.deepEqual([0,1,2,3,4].map(bailianInterval),[1200,1800,2500,2500,2500])
  const r=await createRefineRuntime()
  try {
    let count=0
    r.legacy.configureRuntimeFetch(async()=>Response.json({output:{task_status:++count===4?'SUCCEEDED':'PENDING'}}))
    await r.legacy.pollBailianImageTask('fixture','unused',{intervalMs:0,timeoutMs:1000})
    assert.equal(count,4)
    const abort=new AbortController()
    const pending=r.legacy.pollBailianImageTask('fixture','unused',{signal:abort.signal})
    setImmediate(()=>abort.abort())
    await assert.rejects(pending,{name:'AbortError'})
    assert.equal(count,5)
    await assert.rejects(r.legacy.pollBailianImageTask('fixture','unused',{signal:abort.signal}),{name:'AbortError'})
    assert.equal(count,5)
  }finally{await r.close()}
})

test('review reuse requires bound claims and read records covering the unchanged files',()=>{
  const files=[{id:'source'}]
  const source={recordId:'record',materialId:'source'}
  const context={phase:'input-understanding',protocol:'application-json-v1',sourceBinding:'tool-locations-v1',
    evidence:'A=1',claims:[{text:'A=1',sources:[source]}],usedRecordIds:['record'],unreadFiles:[],
    records:[{...source,operation:{op:'read'}}]}
  for(const phase of ['png-review-0-1','svg-review-1-2']){
    assert.equal(canReuseMaterialRead(context,files,phase),true)
    assert.equal(canReuseMaterialRead(context,[...files,{id:'new'}],phase),false)
    for(const missing of [{claims:[]},{evidence:''},{unreadFiles:files},{usedRecordIds:[]},{records:[]},{phase:'planning-0'}])
      assert.equal(canReuseMaterialRead({...context,...missing},files,phase),false)
  }
  assert.equal(canReuseMaterialRead(context,files,'refine-review'),false)
  assert.equal(canReuseMaterialRead({...context,phase:'refine-understanding'},files,'refine-review'),true)
})

test('automatic provider limits and explicit candidate overrides',()=>{
  assert.equal(candidateConcurrency(6,{}),3)
  assert.equal(candidateConcurrency(6,{tokendance:true}),2)
  assert.equal(candidateConcurrency(6,{custom:true}),2)
  assert.equal(candidateConcurrency(1,{}),1)
  process.env.PAPERBANANA_CANDIDATE_CONCURRENCY='4'
  try { assert.equal(candidateConcurrency(6,{custom:true}),4) }
  finally { delete process.env.PAPERBANANA_CANDIDATE_CONCURRENCY }
})

test('out-of-order completion commits candidate progress and results in input order',async()=>{
  const r=await createRefineRuntime({tokenDance:true})
  try{
    let images=0, timedOut=false
    const third=Promise.withResolvers<void>()
    r.legacy.configureRuntimeFetch(async(input:any)=>{
      const url=String(input)
      if(url.endsWith('/models'))return Response.json({data:[]})
      if(url.includes('/images/')){
        const n=++images
        if(n===3)third.resolve()
        if(n===1)await third.promise
        return Response.json({data:[{b64_json:r.output.toString('base64')}]})
      }
      const content='Plan: First module A sends the measured result to module B.'
      return Response.json({output_text:content,choices:[{message:{content}}]})
    })
    const request=await r.post({action:'createJob',provider:'openai',apiKeys:{openai:'fixture-only'},
      mainModelName:'gpt-4.1',imageModelName:'gpt-image-2',visionMode:'none',
      methodContent:'Module A sends measured data to module B.',caption:'Two modules and an arrow.',
      outputFormat:'png',imageSize:'1K',aspectRatio:'1:1',pipelineMode:'planner_critic',
      retrievalSetting:'none',numCandidates:3,maxCriticRounds:0})
    assert.equal(request.data.code,0)
    const timeout=setTimeout(()=>{timedOut=true;third.resolve()},10000)
    await r.legacy.drainJobAdmission()
    clearTimeout(timeout)
    const job=await r.db.collection('paperbanana_jobs').findOne({_id:request.data.jobId})
    assert.equal(timedOut,false)
    assert.equal(images,3)
    assert.deepEqual(job.resultImages.map((item:any)=>item.candidateId),[0,1,2])
    assert.deepEqual(job.candidateProgress.map((item:any)=>item.status),['succeeded','succeeded','succeeded'])
  } finally {await r.close()}
})

test('fast policy requires an exact structural match and a new admission, even with Phase 1 defaults',()=>{
  const request={configurationMode:'simple',retrievalSetting:'auto',figureTypeId:'workflow',workflowRevision:2}
  const exact={match:{level:'exact',requestedTypeId:'workflow'}}
  const compatible={match:{...exact.match,level:'compatible'}}
  const ranked=[exact,exact,exact]
  assert.equal(topReferences(request,ranked,8).length,2)
  assert.equal(topReferences(request,ranked,1).length,1)
  assert.deepEqual(topReferences(request,[compatible],8),[])
  for(const change of [{referenceImages:[{}]},{figureTypeId:undefined},{retrievalSetting:'manual'},{retrievalSetting:'random'},
    {configurationMode:'advanced'},{plusPreset:{mode:'balanced'}},{plusPreset:{mode:'extreme'}}])
    assert.deepEqual(topReferences({...request,...change},ranked,8),[])
  for(const engine of ['plot','elk','smiles','graphviz'])
    assert.match(plannerStyle({...request,configurationMode:'advanced'},engine),/journalRules/)
  for(const mode of ['balanced','extreme'])
    assert.equal(plannerStyle({...request,plusPreset:{mode}},'llm-svg'),'')
  const old={...request,workflowRevision:undefined}
  for(const defaults of [undefined,{}])withExecutionDefaults(defaults,()=>{
    assert.equal(plannerStyle(old,'plot'),'')
    assert.deepEqual(topReferences(old,ranked,8),[])
  })
  const prior=workflowContext(old), compact=workflowContext(request)
  assert.match(prior,/\n  "/);assert.ok(compact.length<prior.length)
  assert.deepEqual(JSON.parse(compact),JSON.parse(prior))
})
