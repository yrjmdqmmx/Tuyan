import { publicExecutionFailure } from '../../../packages/api/src/execution-errors.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {createRefineRuntime} from './helpers/native-asset-fixture.js'
import {pngGenerationPrompt,pngRefinePrompt,pngPlanningConstraint,PNG_REVISION_REQUIREMENTS} from '../../../packages/api/src/png-workflow.js'
import {compactJournalPrompt,defaultJournalSelection,journalPrompt,journalSnapshot} from '../../../packages/api/src/journal-rules.js'
import {workflowContext} from '../../../packages/api/src/workflow-prompts.js'
import {FIGURE_TYPES,figureContract,TAXONOMY_VERSION} from '../../../packages/figure-taxonomy/src/index.js'
import {pngFixtureContext,pngFixtureDecision} from './helpers/png-review-fixture.js'

test('typed PNG compaction preserves every executable rule and structural reference lesson',()=>{
 const references=[{id:'licensed-fixture',figureTypeId:'workflow',panels:['workflow'],match:{level:'exact'},layout:'sequence',density:'low',designLessons:['Retain branch arrows'],doNotTransfer:['Original values'],caption:'Source caption context '.repeat(500),license:{status:'verified'}}]
 for(const type of FIGURE_TYPES){
  const body={figureTypeId:type.id,methodContent:'Synthetic test only',caption:'Synthetic figure',negativePrompt:'Never create P values',outputFormat:'png'}
  const prompt=pngGenerationPrompt(body,'Complete plan',{retrievalContext:JSON.stringify(references)})
  const raw=prompt.slice(prompt.indexOf('\n')+1,prompt.indexOf('\n\ncompletePlan')),sent=JSON.parse(raw),full=figureContract(body)
  for(const key of ['requiredInputs','elements','encodingRules'])assert.deepEqual(sent.figureContract[key],full[key],type.id+' '+key)
  for(const rule of full.generationRequirements)assert.ok([...sent.figureContract.encodingRules,...sent.figureContract.generationRequirements].includes(rule))
  assert.equal(sent.avoid,body.negativePrompt);assert.deepEqual(sent.retrievalContext[0].designLessons,references[0].designLessons);assert.deepEqual(sent.retrievalContext[0].doNotTransfer,references[0].doNotTransfer)
  assert.equal(sent.retrievalContext[0].caption,undefined,'Source paper prose is retained at planning/review, not the image API')
 }
})

test('Wan 2.7 sends exact validated PNG bytes inline and does not upload a signed URL',async()=>{
  const r=await createRefineRuntime()
  try {
    const bytes=await sharp({create:{width:512,height:512,channels:3,background:'#e0f2fe'}}).png().toBuffer()
    const calls:any[]=[]
    r.legacy.configureRuntimeFetch(async(url:any,init:any={})=>{
      if(String(url)==='https://generated.invalid/result.png')return new Response(bytes,{headers:{'Content-Type':'image/png'}})
      const wire=JSON.parse(String(init.body));calls.push(wire)
      return Response.json({output:{choices:[{message:{content:[{image:'https://generated.invalid/result.png'}]}}]}})
    })
    const prompt='Complete plan and method: A → B, preserve 12, label ATP.'
    await r.legacy.callImageModel('bailian','wan2.7-image-pro','fixture',prompt,'1:1',`data:image/png;base64,${bytes.toString('base64')}`,'1K',true)
    assert.equal(calls.length,1)
    assert.equal(calls[0].model,'wan2.7-image-pro')
    assert.deepEqual(calls[0].input.messages[0].content,[{image:`data:image/png;base64,${bytes.toString('base64')}`},{text:prompt}])
    assert.equal([...r.objects.keys()].some(k=>k.startsWith('bailian-vision/')),false)
    for(const source of [
      await sharp({create:{width:512,height:512,channels:4,background:'#ffffff80'}}).png().toBuffer(),
      await sharp({create:{width:128,height:512,channels:3,background:'white'}}).png().toBuffer(),
    ])await assert.rejects(r.legacy.callImageModel('bailian','wan2.7-image-pro','fixture',prompt,'1:1',`data:image/png;base64,${source.toString('base64')}`,'1K',true),/透明像素|尺寸超限/)
    assert.equal(calls.length,1)
    const opaque=await sharp(bytes).ensureAlpha().png().toBuffer()
    await r.legacy.callImageModel('bailian','wan2.7-image-pro','fixture',prompt,'1:1',`data:image/png;base64,${opaque.toString('base64')}`,'1K',true)
    const submitted=Buffer.from(calls[1].input.messages[0].content[0].image.split(',')[1],'base64')
    assert.equal((await sharp(submitted).metadata()).hasAlpha,false)
    assert.deepEqual(await sharp(submitted).raw().toBuffer(),await sharp(opaque).removeAlpha().raw().toBuffer())
    await assert.rejects(r.legacy.callImageModel('bailian','wan2.7-image-pro','fixture','字'.repeat(5001),'1:1','','1K',true),/5000/)
    assert.equal(calls.length,2)
  }finally{await r.close()}
})

test('PNG final prompt preserves task context and reserves bounded complete-plan capacity without truncation',()=>{
  const body={methodContent:'METHOD unique label Δ12',caption:'CAPTION',negativePrompt:'AVOID invented data',infographicCategory:'method',aspectRatio:'16:9',imageSize:'1K',outputFormat:'png',modelRoutes:{image:{accessProvider:'bailian',modelId:'wan2.7-image-pro'}}}
  const prompt=pngGenerationPrompt(body,'COMPLETE PLAN',{referenceAnalysis:'REFERENCE pixels',revisionRequirements:{issue:'Move B'}},true)
  for(const value of ['METHOD unique label Δ12','CAPTION','AVOID invented data','COMPLETE PLAN','REFERENCE pixels','Move B','16:9','1K'])assert.ok(prompt.includes(value))
  assert.match(pngPlanningConstraint(body),/5000.*complete/s)
  assert.throws(()=>pngPlanningConstraint({...body,methodContent:'文'.repeat(4000)}),/原始任务上下文过长/)
})

test('Wan plan budget bounds the final revision wire, including quotes and line breaks',()=>{
  for(const n of [200,500,1100]){
    const body={methodContent:'文'.repeat(n),caption:'保留均值',outputFormat:'png',modelRoutes:{image:{accessProvider:'bailian',modelId:'wan2.7-image-pro'}}}
    const extra={referenceAnalysis:'Reference report',retrievalContext:'Gallery title'}
    const limit=Number(pngPlanningConstraint(body,extra).match(/at most (\d+) characters/)![1])
    const plan=('"\n\\汉').repeat(Math.ceil(limit/4)).slice(0,limit)
    const wire=pngGenerationPrompt(body,plan,{...extra,revisionRequirements:PNG_REVISION_REQUIREMENTS},true)
    assert.ok([...wire].length<=5000)
    assert.ok(wire.endsWith(plan),'complete plan must not be escaped, truncated or rewritten')
  }
})

test('Nature production fits Wan workflow generation and refinement without losing evidence or budget checks', () => {
  const journalProfile = journalSnapshot({...defaultJournalSelection('nature'), stage:'production'})!
  const body = {generationPath:'model-v1', methodContent:'绘制工作流', figureTypeId:'workflow', outputFormat:'png',
    modelRoutes:{image:{accessProvider:'bailian', modelId:'wan2.7-image'}}, journalProfile}
  const full = journalPrompt(body)
  assert.deepEqual(JSON.parse(workflowContext(body)).journalRules, full)
  assert.match(JSON.stringify(full), /cover letter/)
  assert.equal(compactJournalPrompt({}), null)
  const extra = {referenceAnalysis:'', retrievalContext:''}
  const limit = (input:Record<string,unknown>) =>
    Number(pngPlanningConstraint(input, extra).match(/at most (\d+) characters/)![1])
  const generationLimit = limit(body)
  assert.ok(generationLimit >= 1200, String(generationLimit))
  const plan = '图'.repeat(generationLimit)
  const revision = pngGenerationPrompt(body, plan, {...extra, revisionRequirements:PNG_REVISION_REQUIREMENTS}, true)
  assert.ok([...revision].length <= 5000 && revision.endsWith(plan))
  assert.match(revision, /nature-generate/)
  assert.match(revision, /绘制工作流/)
  for (const mode of ['direct-edit','regenerate']) {
    const refine = {action:'refineImage', modelRoutes:body.modelRoutes, refineMode:mode, editInstruction:'移动箭头🔬',
      generationContext:{journalProfile, negativePrompt:'保留标注'}, refineInputs:{references:[{purpose:'layout', note:'布局参考'}]}}
    const editLimit = limit(refine)
    assert.equal(editLimit, 2400)
    const editPlan = '🧬'.repeat(editLimit)
    const prompt = pngRefinePrompt(refine, editPlan)
    assert.ok([...prompt].length <= 5000 && prompt.includes(editPlan))
    for (const text of ['移动箭头🔬', '保留标注', 'nature-generative-refine']) assert.ok(prompt.includes(text))
    if (mode === 'direct-edit') assert.match(prompt, /布局参考/)
    for (const wire of [revision, prompt]) {
      for (const text of [journalProfile.version, 'Nature', 'production', 'nature-font', '5–7 pt', 'nature-stroke', '红绿'])
        assert.ok(wire.includes(text), text)
      assert.doesNotMatch(wire, /cover letter|利益冲突|稿件建议|图注长度|nature-article-length|Reporting Summary/)
    }
    const long = {...refine, editInstruction:'改'.repeat(2800)}
    assert.equal(limit(long) + [...pngRefinePrompt(long, '')].length, 5000)
    assert.throws(() => limit({...refine, editInstruction:'改'.repeat(4900)}), /精修要求过长/)
  }
  assert.deepEqual(journalPrompt(body), full)
})

test('Gateway/Core send compact Wan image prompts and save operation-specific journal checks with offline providers', async () => {
  const runtime = await createRefineRuntime()
  try {
    const image = await sharp({create:{width:512,height:512,channels:3,background:'white'}}).png().toBuffer()
    const renders:string[] = [], textCalls:string[] = []
    runtime.legacy.configureRuntimeFetch(async (input:any, init:any={}) => {
      const url = String(input)
      if (url.endsWith('/models')) return Response.json({data:[]})
      if (url === 'https://generated.invalid/test.png') return new Response(image,{headers:{'Content-Type':'image/png'}})
      assert.equal(init.method, 'POST')
      const wire = JSON.parse(String(init.body)), text = JSON.stringify(wire)
      if (wire.model === 'wan2.7-image') {
        renders.push(wire.input.messages[0].content.find((p:any)=>p.text).text)
        return Response.json({output:{choices:[{message:{content:[{image:'https://generated.invalid/test.png'}]}}]}})
      }
      textCalls.push(text)
      let content = JSON.stringify({status:'ready',missingInputs:[],plan:'Draw the Input → Process → Output workflow.'})
      if (text.includes('PNG visual review AFTER generation')) {
        const context = pngFixtureContext(wire)
        content = JSON.stringify({...JSON.parse(pngFixtureDecision(wire)),
          numericReview:{applicable:false,reason:'No numerical marks in this workflow',checks:[]},
          editChecks:(context.editRequirements||[]).map((q:any)=>({id:q.id,status:'passed',evidence:'Synthetic comparison'}))})
      } else if (text.includes('main model responsible for the scientific diagram')) content = 'Move the arrow. Keep all labels.'
      return Response.json({choices:[{message:{content}}]})
    })
    const main = {accessProvider:'bailian',modelId:'qwen3.8-flash'}
    const submit = async (body:Record<string,unknown>) => {
      const result = await runtime.post({provider:'bailian',configurationMode:'advanced',apiKeys:{bailian:'fixture-only'},
        modelRoutes:{main,vision:main,image:{accessProvider:'bailian',modelId:'wan2.7-image'}},
        visionMode:'none',imageSize:'1K',aspectRatio:'1:1', ...body})
      assert.equal(result.data.code, 0, result.data.error)
      await runtime.legacy.drainJobAdmission()
      const job = (await runtime.post({action:'getJob', jobId:result.data.jobId})).data.job
      assert.equal(job.status, 'succeeded', job.error)
      return job
    }
    const create = {action:'createJob',generationPath:'model-v1',requirements:'绘制工作流',figureTypeId:'workflow',
      figureSpecVersion:TAXONOMY_VERSION,outputFormat:'png',pipelineMode:'planner_critic',retrievalSetting:'none',
      numCandidates:1,maxCriticRounds:1}
    const job = await submit({...create,journalSelection:{...defaultJournalSelection('nature'),stage:'production'}})
    assert.equal(job.promptCharCount, 5)
    const refined = await submit({action:'refineImage',sourceImageObjectKey:job.resultImages[0].objectKey,editInstruction:'移动箭头'})
    assert.deepEqual(refined.journalProfile, job.journalProfile)
    assert.equal(renders.length, 2)
    for (const prompt of renders) {
      assert.ok([...prompt].length <= 5000)
      assert.doesNotMatch(prompt, /cover letter|利益冲突/)
    }
    assert.match(renders[0], /nature-generate/)
    assert.match(renders[1], /nature-generative-refine/)
    assert.ok(textCalls.length >= 3 && textCalls.every(text => text.includes('cover letter')))
    assert.ok(textCalls.some(text => text.includes('at most 2400 characters')))

    const cell = await submit({...create,journalSelection:{...defaultJournalSelection('cell-reports'),contentType:'data'}})
    const inspected = await runtime.post({action:'journalFigureExport',jobId:cell.id,candidateId:0,format:'original'})
    assert.equal(inspected.data.code, 0)
    for (const report of [cell.resultImages[0].journalCheck, inspected.data.report]) {
      const ban = report.policy.find((p:any) => p.code === 'policy-cell-data-refine')
      assert.equal(ban.policyStatus, 'prohibited')
      assert.equal(ban.blocking, false)
    }
  } finally { await runtime.close() }
})

test('local programming failures are not mislabeled as model-channel failures',()=>{
  const error=Object.assign(new ReferenceError('fixture internal variable'),{failureStage:'planning'})
  const failure=publicExecutionFailure(error)
  assert.equal(failure.code,'WORKFLOW_INTERNAL_ERROR')
  assert.equal(failure.requestState,'not_sent')
  assert.equal(failure.billingStatus,'not_called')
  assert.doesNotMatch(failure.message,/fixture internal variable/)
  assert.equal(publicExecutionFailure(error,1).billingStatus,'prior_calls')
  assert.equal(publicExecutionFailure(error,1,true).requestState,'unknown','real unknown calls still take precedence')
})
