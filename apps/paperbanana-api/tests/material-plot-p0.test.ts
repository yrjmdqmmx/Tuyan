import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { createRefineRuntime } from '../../../test-support/refine-runtime.mjs'
import { renderPlot } from './helpers/plot-worker.js'
import { materialPlot, smartAdmission, smartPlotBody } from '../src/smart-vector-route.js'
import { tabularPlotContext } from '../src/tabular-plot-bridge.js'
import { materialPlotProgram } from '../src/material-plot-style.js'
import { createPlotRepair } from '../src/plot-code-repair.js'
import { workflowContext } from '../../../packages/api/src/workflow-prompts.js'

const table = 'group,value\nA,1\nB,3'
const source = {
  id: 'observations',
  filename: 'observations.csv',
  format: 'csv',
  size: table.length,
  text: table,
  status: 'ready',
  warnings: [],
  sha256: 'a'.repeat(64)
}
const options = {
  palette: 'okabe-ito',
  showValues: true,
  showGrid: true,
  orientation: 'horizontal',
  widthMm: 76.2,
  dpi: 300,
  transparent: true
}
const request = {
  action: 'createJob',
  provider: 'openai',
  apiKeys: { openai: 'fixture' },
  mainModelName: 'gpt-5.6-sol',
  imageModelName: 'gpt-image-2',
  referenceVisionModelName: 'gpt-5.6-sol',
  generationPath: 'smart-v2',
  vectorEngine: 'auto',
  sourceMaterials: [source],
  requirements: 'Plot the two supplied observations.',
  figureTypeId: 'bar',
  figureData: { options },
  outputFormat: 'svg',
  visionMode: 'none',
  pipelineMode: 'vanilla',
  retrievalSetting: 'none',
  maxCriticRounds: 0,
  numCandidates: 1,
  imageSize: '1K',
  aspectRatio: '16:9'
}
const python = "import matplotlib.pyplot as plt\nfig,ax=plt.subplots()\nax.barh(['A','B'], [1,3])"
const workerUrl = 'http://p0-plot.invalid'

test('material chart type, options and output survive all free-plot contexts; typed rows stay deterministic', () => {
  for (const outputFormat of ['svg', 'png']) {
    const incoming = { ...request, outputFormat }
    smartAdmission(incoming)
    const b = smartPlotBody(incoming)
    assert.equal(materialPlot(b), true)
    assert.equal(b.figureTypeId, 'bar')
    const workflow = JSON.parse(workflowContext(b))
    assert.equal(workflow.requestedPlotType, 'bar')
    assert.equal(workflow.outputFormat, outputFormat)
    assert.equal(workflow.publicationOptions.palette, 'okabe_ito')
    assert.equal(options.palette, 'okabe-ito')
    const context = tabularPlotContext(b)
    assert.match(context, /Requested chart type: bar/)
    assert.match(context, /ax\.barh/)
    assert.match(context, /showGrid.*showValues|showValues.*showGrid/)
    assert.match(context, /#0072B2/)
    assert.match(context, outputFormat === 'svg' ? /editable vector SVG/ : /Target output: PNG/)
    assert.doesNotMatch(context, /Do not create Python/)
    const typed = { ...incoming, figureData: { rows: [{ label: 'A', value: 1 }], options } }
    assert.equal(smartPlotBody(typed), typed)
    assert.equal(materialPlot(typed), false)
  }
  for (const bad of [
    { palette: 'evil' },
    { widthMm: 9999 },
    { showGrid: 'True' },
    { orientation: 'drop' },
    { dpi: 96 },
    { transparent: 42 }
  ])
    assert.throws(() => smartAdmission({ ...request, figureData: { options: bad } }), {
      businessCode: 'FIGURE_INPUT_INVALID',
      requestState: 'not_sent'
    })
  assert.doesNotMatch(
    materialPlotProgram(
      { ...request, figureData: { options: { ...options, title: '__UNTRUSTED__' } } },
      python
    ),
    /__UNTRUSTED__/
  )
})

test('free chart runs use the requested paper dimensions, executable theme, editable labels and matching source hash', async () => {
  const runtime = await createRefineRuntime()
  const previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = workerUrl
  try {
    let submitted = '',
      png: Buffer | undefined,
      validation: any
    const prompts: string[] = []
    runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      const wire = JSON.parse(String(init.body))
      if (url === workerUrl + '/render') {
        assert.equal(wire.vector_output, true)
        assert.deepEqual([wire.width_mm, wire.dpi, wire.transparent], [76.2, 300, true])
        submitted = wire.code
        const result = await renderPlot(wire)
        assert.equal(result.ok, true, result.error)
        png = Buffer.from(result.image_base64, 'base64')
        validation = result.render_validation
        return Response.json(result)
      }
      const prompt = JSON.stringify(wire)
      prompts.push(prompt)
      const content = prompt.includes('Use python matplotlib') ? python : 'Keep the supplied horizontal bars.'
      return Response.json({ output_text: content, choices: [{ message: { content } }] })
    })
    const created = await runtime.post(request)
    assert.equal(created.data.code, 0, JSON.stringify(created.data))
    await runtime.legacy.drainJobAdmission()
    const job = (await runtime.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'succeeded', job.error)
    assert.equal(prompts.length, 2)
    for (const prompt of prompts) {
      assert.match(prompt, /Requested chart type: bar/)
      assert.match(prompt, /editable vector SVG/)
      assert.doesNotMatch(prompt, /Do not create Python|immutable deterministic/)
      assert.match(prompt, /okabe_ito/)
    }
    assert.match(prompts[1], /seaborn.*scipy.*statsmodels/)
    assert.ok(submitted.includes(python))
    assert.equal(job.sourceCode.content, submitted)
    assert.equal(createHash('sha256').update(submitted).digest('hex'), validation.codeHash)
    const stored = runtime.objects.get(job.resultImages[0].objectKey)
    assert.ok(stored)
    const svg = stored.bytes.toString()
    assert.match(svg, /#0072b2/i)
    assert.match(svg, /<text[^>]*>3<\/text>/)
    assert.match(svg, /stroke-opacity: 0\.35/)
    assert.ok(Math.abs(png!.readUInt32BE(16) - 900) <= 1)
    const pixel = await sharp(png!)
      .ensureAlpha()
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer()
    assert.equal(pixel[3], 0)
    assert.equal(job.resultImages[0].review.dataValidation, undefined)
  } finally {
    if (previous === undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL = previous
    await runtime.close()
  }
})

test('PNG planning and rendering agree on a vertical chart with opaque background, grid and labels off', async () => {
  const runtime = await createRefineRuntime()
  const previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = workerUrl
  try {
    const prompts: string[] = []
    const source =
      "import matplotlib.pyplot as plt\nfig, ax = plt.subplots()\nax.bar(['A','B'], [1,3])\nax.grid(True)"
    runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      const wire = JSON.parse(String(init.body))
      if (url === workerUrl + '/render') {
        assert.deepEqual([wire.width_mm, wire.dpi, wire.transparent], [50.8, 150, false])
        const checks = [
          'assert not ax.spines["top"].get_visible() and not ax.spines["right"].get_visible()',
          'assert not any(line.get_visible() for line in ax.get_xgridlines()+ax.get_ygridlines())',
          'assert not ax.texts and ax.containers[0].orientation=="vertical"',
          'assert ax.containers[0][0].get_facecolor()[0] == 230/255',
          'assert plt.rcParams["font.size"] == 9 and plt.rcParams["lines.linewidth"] == 1.2'
        ]
        const verified = await renderPlot({ ...wire, code: [wire.code, ...checks].join('\n') })
        assert.ok(verified.ok, verified.error)
        // The worker hashes the exact executed program. Keep the original
        // request separate from the diagnostic render above.
        return Response.json(await renderPlot(wire))
      }
      const prompt = JSON.stringify(wire)
      prompts.push(prompt)
      const content = prompt.includes('Use python matplotlib') ? source : 'A vertical bar chart.'
      return Response.json({ output_text: content, choices: [{ message: { content } }] })
    })
    const created = await runtime.post({
      ...request,
      outputFormat: 'png',
      figureData: {
        options: {
          palette: 'nature',
          orientation: 'vertical',
          widthMm: 50.8,
          dpi: 150,
          showValues: false,
          showGrid: false,
          transparent: false
        }
      }
    })
    assert.equal(created.data.code, 0)
    await runtime.legacy.drainJobAdmission()
    const job = (await runtime.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'succeeded', job.error)
    assert.equal(prompts.length, 2)
    for (const prompt of prompts) {
      assert.match(prompt, /Target output: PNG/)
      assert.match(prompt, /ax\.bar\(categories, values\)/)
      assert.doesNotMatch(prompt, /editable vector SVG|Do not create Python/)
    }
    assert.equal(job.resultImages[0].mimeType, 'image/png')
    const bytes = runtime.objects.get(job.resultImages[0].objectKey)!.bytes
    assert.equal(bytes.readUInt32BE(16), 300)
    const pixel = await sharp(bytes)
      .ensureAlpha()
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer()
    assert.equal(pixel[3], 255)
  } finally {
    if (previous === undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL = previous
    await runtime.close()
  }
})

test('free plots keep category colors, alpha and matching legend swatches within one bar container', async () => {
  const program = materialPlotProgram(
    request,
    [
      'import matplotlib.pyplot as plt',
      'fig, ax = plt.subplots()',
      'bars = ax.barh(["A","B"], [1,3], color=["#ff000080","#00ff00"], label=["A","B"])',
      'key = ax.legend()',
      'shared = fig.legend()'
    ].join('\n')
  )
  const checks = [
    'assert bars[0].get_facecolor() == (0,114/255,178/255,128/255)',
    'assert bars[1].get_facecolor() == (230/255,159/255,0,1)',
    'for legend in (key, shared):',
    '    assert [h.get_facecolor() for h in legend.legend_handles] == [b.get_facecolor() for b in bars]'
  ]
  const result = await renderPlot({ vector_output: true, code: [program, ...checks].join('\n') })
  assert.ok(result.ok, result.error)
})

test('503 with Python-looking content never enters a code repair, plan rewrite or visual review', async () => {
  const runtime = await createRefineRuntime()
  const previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = workerUrl
  try {
    const calls: string[] = []
    runtime.legacy.configureRuntimeFetch(async (url: string, init: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      if (url === workerUrl + '/render') {
        calls.push('worker')
        return Response.json({ ok: false, error: 'ValueError: should never reach an LLM' }, { status: 503 })
      }
      const prompt = String(init.body)
      const code = prompt.includes('Use python matplotlib')
      calls.push(code ? 'code' : 'other')
      const content = code ? python : 'Render a bar chart.'
      return Response.json({ output_text: content, choices: [{ message: { content } }] })
    })
    const created = await runtime.post({ ...request, pipelineMode: 'planner_critic', maxCriticRounds: 2 })
    assert.equal(created.data.code, 0)
    await runtime.legacy.drainJobAdmission()
    const job = (await runtime.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'failed')
    assert.match(job.error, /容量已满/)
    assert.equal(job.failure.code, 'PLOT_WORKER_BUSY')
    assert.equal(job.failure.stage, 'rendering')
    assert.equal(job.failure.requestState, 'not_sent')
    assert.deepEqual(calls, ['other', 'code', 'worker'])
  } finally {
    if (previous === undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL = previous
    await runtime.close()
  }
})

test('the candidate budget covers Python errors only; busy responses stop and repairs receive raw source', async () => {
  const submitted: string[] = []
  const run = createPlotRepair(
    async (code) => {
      submitted.push(code)
      return {
        base64: '',
        error: submitted.length === 1 ? 'NameError: missing variable' : 'render capacity exceeded'
      }
    },
    async (code) => {
      assert.equal(code, 'bad')
      return python
    },
    () => true,
    (code) => materialPlotProgram(request, code)
  )
  await assert.rejects(run('bad'), { businessCode: 'PLOT_WORKER_BUSY' })
  assert.equal(submitted.length, 2)
  assert.ok(submitted.every((s) => s.match(/# Tuyan publication theme/g)?.length === 1))
})

test('direct Mermaid with CSV keeps ELK syntax metadata, conflicts and TikZ are rejected without model requests', async () => {
  const runtime = await createRefineRuntime()
  let calls = 0
  try {
    runtime.legacy.configureRuntimeFetch(async (url: string) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [] })
      calls++
      throw Error('Unexpected model request')
    })
    const requirements = 'flowchart LR\nA --> B'
    const diagram = {
      ...request,
      requirements,
      figureTypeId: 'workflow',
      figureData: undefined,
      vectorEngine: 'elk'
    }
    for (const [vectorEngine, businessCode] of [
      ['tikz', 'TIKZ_UNAVAILABLE'],
      ['plot', 'VECTOR_ENGINE_CONFLICT']
    ]) {
      const rejected = await runtime.post({ ...diagram, vectorEngine })
      assert.equal(rejected.data.code, 400)
      assert.equal(rejected.data.businessCode, businessCode)
      assert.equal(rejected.data.requestState, 'not_sent')
    }
    const created = await runtime.post(diagram)
    assert.equal(created.data.code, 0, JSON.stringify(created.data))
    await runtime.legacy.drainJobAdmission()
    const job = (await runtime.post({ action: 'getJob', jobId: created.data.jobId })).data.job
    assert.equal(job.status, 'succeeded', job.error)
    assert.equal(job.vectorEngineUsed, 'elk')
    assert.equal(job.vectorInputSyntax, 'mermaid')
    assert.equal(job.resultImages[0].vectorInputSyntax, 'mermaid')
    assert.equal(job.layoutEvidence.measurement, 'injected')
    assert.equal(job.layoutEvidence.candidateCount, 8)
    assert.deepEqual(job.layoutEvidence,job.resultImages[0].layoutEvidence)
    for (const type of ['svg_source','render']) {
      const stage=job.stages.find((item:any)=>item.type===type)
      assert.deepEqual(JSON.parse(stage.text).layoutEvidence, job.layoutEvidence)
    }
    assert.equal(job.sourceCode.content, requirements)
    assert.equal(calls, 0)
  } finally {
    await runtime.close()
  }
})

test('direct causal cycles stop before admission and generated cycles remain classified without retries or paid repair',async()=>{
  const runtime=await createRefineRuntime()
  const graph=JSON.stringify({children:[{id:'exposure'},{id:'outcome'}],edges:[
    {id:'forward',sources:['exposure'],targets:['outcome']},{id:'back',sources:['outcome'],targets:['exposure']}
  ]})
  const payload={...request,figureTypeId:'causal_dag',sourceMaterials:[],figureData:undefined,vectorEngine:'auto'}
  const steps:string[]=[]
  try{
    runtime.legacy.configureRuntimeFetch(async(url:string,init:any)=>{
      if(String(url).endsWith('/models'))return Response.json({data:[]})
      const dsl=init.body.includes('Return source only.')
      steps.push(dsl?'dsl':'plan')
      const content=dsl?graph:'Two factors with a directed connection.'
      return Response.json({output_text:content,choices:[{message:{content}}]})
    })
    for(const requirements of [graph,'flowchart LR\n A --> B\n B --> A']){
      const denied=await runtime.post({...payload,requirements})
      assert.equal(denied.data.code,400)
      assert.equal(denied.data.businessCode,'CAUSAL_DAG_CYCLE')
      assert.equal(denied.data.requestState,'not_sent')
    }
    assert.deepEqual(steps,[])
    const admitted=await runtime.post({...payload,requirements:'Illustrate exposure and outcome.'})
    assert.equal(admitted.data.code,0,admitted.data.error)
    await runtime.legacy.drainJobAdmission()
    const job=(await runtime.post({action:'getJob',jobId:admitted.data.jobId})).data.job
    assert.equal(job.status,'failed')
    assert.equal(job.failure?.code,'CAUSAL_DAG_CYCLE')
    assert.equal(job.failure?.billingStatus,'prior_calls')
    assert.deepEqual(steps,['plan','dsl'])
    assert.equal(job.resultImages?.length??0,0)
  }finally{await runtime.close()}
})

test('uploaded CSV reaches the mapped plot worker once for its owner, with an exact source digest and no provider calls',async()=>{
  const runtime=await createRefineRuntime({tokenDance:true})
  const previous=process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL=workerUrl
  const owner='refine-owner',headers={'X-Tuyan-Figure-Export':'1'}
  try{
    const bytes=Buffer.from('group,value\nA,1\nA,3\nB,2\nB,6\n')
    const prepared=await runtime.post({action:'prepareMaterialUpload',files:[{filename:'measures.csv',size:bytes.length}]})
    assert.equal(prepared.data.code,0,prepared.data.error)
    const f=prepared.data.uploads[0]
    const put=await fetch(f.uploadUrl,{method:'PUT',headers:{'Content-Type':f.mimeType},body:new Uint8Array(bytes)})
    assert.equal(put.ok,true)
    const finalized=await runtime.post({action:'finalizeMaterialUpload',materialId:f.id})
    assert.equal(finalized.data.code,0,finalized.data.error)
    const wires:any[]=[]
    runtime.legacy.configureRuntimeFetch(async(url:string,init:any)=>{
      assert.equal(url,workerUrl+'/render')
      const wire=JSON.parse(init.body)
      wires.push(wire)
      return Response.json(await renderPlot(wire))
    })
    const input={action:'renderMappedPlot',materialFileId:f.id,
      mapping:{xColumn:'group',yColumn:'value',figureTypeId:'bar',errorBars:'se',widthMm:100,dpi:300}}
    async function plotAs(user:string){
      const response=await fetch(runtime.baseUrl+'/paperbanana-api',{
        method:'POST',headers:{...headers,'Content-Type':'application/json','X-Test-User':user},
        body:JSON.stringify({...input,userId:owner})
      })
      assert.equal(response.headers.get('cache-control'),'no-store')
      return await response.json() as any
    }
    const other=await plotAs('stranger')
    assert.equal(other.code,404,other.error)
    assert.equal(other.businessCode,'MATERIAL_READ_ERROR')
    assert.equal(wires.length,0)
    const result=await plotAs(owner)
    assert.equal(result.code,0,result.error)
    const {summary,svg,pngBase64,sourceCode}=result
    assert.deepEqual(summary.source,{materialFileId:f.id,format:'csv',sha256:createHash('sha256').update(bytes).digest('hex')})
    assert.equal(summary.svgHash,createHash('sha256').update(svg).digest('hex'))
    assert.equal(summary.pngHash,createHash('sha256').update(Buffer.from(pngBase64,'base64')).digest('hex'))
    assert.deepEqual(summary.cells.map((c:any)=>c.mean),[2,4])
    assert.equal(wires.length,1)
    assert.equal(wires[0].code,sourceCode.content)
    assert.equal(runtime.providerCalls.length,0)
  }finally{
    if(previous===undefined)delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL=previous
    await runtime.close()
  }
})
