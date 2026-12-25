import { compileThinkingSelection } from '../../../packages/api/src/thinking.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTokenDanceService } from '../src/tokendance-service.js'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { renderPlot } from './helpers/plot-worker.js'
import { fixturePlusPricing as pricing, fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs'
import { memoryDb } from '../../../test-support/memory-db.mjs'
import { plusModelRequest } from '../../../packages/api/src/plus-request.mjs'
import { plusVectorStrategyHash } from '../../../packages/api/src/plus-vector.mjs'
import { createProviderWorkflow } from '../src/provider-workflow.js'
import { assertPlusVectorBudget, createPlusBudget } from '../src/plus-budget.js'
import { smartAdmission, smartVectorCompiler } from '../src/smart-vector-route.js'
import { workflowContext } from '../../../packages/api/src/workflow-prompts.js'
import { HISTORICAL_SVG_CONSTRAINTS } from '../../../packages/api/src/legacy-svg-prompts.js'

const userId = 'refine-owner'
const plotUrl = 'http://plot-vector.invalid'
const style = { stylePreset: 'architecture', palette: 'nature', widthMm: 85 }
const graph = JSON.stringify({
  id: 'root',
  children: [
    { id: 'a', labels: [{ text: 'Input' }] },
    { id: 'b', labels: [{ text: 'Output' }] }
  ],
  edges: [{ id: 'e', sources: ['a'], targets: ['b'], arrowKind: 'inhibition' }]
})
function request(engine: string, extra = {}, reviews = 1) {
  const workspace = fixturePlusWorkspace()
  if (engine !== 'legacy')
    Object.assign(workspace.request, {
      generationPath: 'smart-v2',
      vectorEngine: engine,
      figureStyle: style,
      ...extra
    })
  return {
    ...plusModelRequest(
      workspace,
      {
        kind: 'generate',
        path: 'svg',
        mode: 'fast',
        candidates: 1,
        reviews,
        imageSize: '1K',
        aspectRatio: '16:9'
      },
      {
        apiKey: 'offline-fixture',
        operationKey: 'operation-' + engine,
        budget: {
          maxCostMicros: 5000000,
          pricingVersion: pricing.version,
          tariff: pricing.tariff,
          limits: { ...pricing.transportLimits, maxInputBytes: 250000 }
        }
      }
    ),
    userId
  } as any
}

test('version and server fingerprint bind retries and the budget to the original task', async () => {
  const db = memoryDb(),
    budget = createPlusBudget(db as any)
  const body = request('elk'),
    task = { kind: 'create', jobId: 'p1-vector', body }
  smartAdmission(body)
  assert.equal(smartVectorCompiler(body, false), 'elk')
  assert.equal(assertPlusVectorBudget(body).plusVectorStrategyVersion, 1)
  await budget.prepare(task)
  await budget.prepare(structuredClone(task))
  const row = await db.collection('paperbanana_plus_budgets').findOne({ _id: task.jobId })
  assert.equal(row.plusVectorStrategyHash, body.plusBilling.plusVectorStrategyHash)
  for (const changed of [
    { generationPath: 'model-v1' },
    { plusVectorStrategyVersion: 2 },
    { vectorEngine: 'recraft' },
    { vectorEngine: 'llm-svg' },
    { taskName: 'plot' },
    { plusPreset: { ...body.plusPreset, mainModel: 'bailian:qwen4-max' } },
    { figureStyle: { ...style, widthMm: 175 } },
    { figureData: { options: { widthMm: 120 } } },
    { plusBilling: { ...body.plusBilling, plusVectorStrategyHash: undefined } }
  ]) {
    assert.throws(() => assertPlusVectorBudget({ ...body, ...changed }), { requestState: 'not_sent' })
  }
  const forged = structuredClone(task)
  forged.body.vectorEngine = 'llm-svg'
  forged.body.plusBilling.plusVectorStrategyHash = plusVectorStrategyHash(forged.body)
  await assert.rejects(budget.prepare(forged))
  assert.equal(
    (await db.collection('paperbanana_plus_budgets').findOne({ _id: task.jobId })).committedMicros,
    0
  )
  const old = request('legacy')
  assert.equal(old.generationPath, 'model-v1')
  assert.deepEqual(assertPlusVectorBudget(old), {})
  assert.equal(JSON.parse(workflowContext(old)).svgRenderingConstraints, HISTORICAL_SVG_CONSTRAINTS)
  assert.ok(!JSON.parse(workflowContext(old)).figureStyleToken)
  assert.ok(JSON.parse(workflowContext({ ...old, svgPromptVersion: 2 })).figureStyleToken)
  assert.throws(() => assertPlusVectorBudget({ ...old, generationPath: 'smart-v2' }), {
    requestState: 'not_sent'
  })
})

function install(r: any) {
  const calls: any[] = [],
    plots: any[] = []
  r.legacy.configureRuntimeFetch(async (url: string, init: any = {}) => {
    if (url.startsWith(r.baseUrl + '/objects/')) {
      const o = r.objects.get(decodeURIComponent(url.slice((r.baseUrl + '/objects/').length)))
      return new Response(o ? new Uint8Array(o.bytes) : '', {
        status: o ? 200 : 404,
        headers: { 'Content-Type': o?.mimeType || 'text/plain' }
      })
    }
    const wire = JSON.parse(init.body)
    if (url === plotUrl + '/render') {
      plots.push(wire)
      const result = await renderPlot(wire)
      assert.equal(result.ok, true, result.error)
      return Response.json(result)
    }
    assert.equal(new URL(url).origin, 'https://dashscope.aliyuncs.com')
    assert.match(url, /chat\/completions/)
    const system = JSON.stringify(wire.messages.filter((m: any) => m.role === 'system'))
    const user = wire.messages
      .filter((m: any) => m.role === 'user')
      .flatMap((m: any) =>
        typeof m.content === 'string'
          ? [m.content]
          : m.content.filter((p: any) => p.type === 'text').map((p: any) => p.text)
      )
      .join('\n')
    let content = JSON.stringify({
      status: 'ready',
      missingInputs: [],
      plan: { drawing: 'Retain original labels and arrows.' }
    })
    let phase = 'planning'
    if (system.includes('main model reading original research files')) {
      const c = JSON.parse(user)
      content = JSON.stringify(
        c.currentSources?.length
          ? {
              action: 'done',
              sufficient: true,
              claims: [{ text: 'A 1, B 3', sourceIds: [c.currentSources[0].sourceId] }],
              usedReadIds: ['read-1'],
              evidence: 'A 1, B 3',
              limitations: []
            }
          : { action: 'read', fileId: c.files[0].id, operation: { op: 'read' } }
      )
      phase = 'material'
    } else if (system.includes('Diagram Topology Agent')) {
      // A broken extraction would normally authorize a separate repair request.
      content = '{"schemaVersion":2,"namedNodes":{}}'
      phase = 'topology'
    } else if (system.includes('SVG Diagram Agent')) {
      content =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 320"><rect width="512" height="320" fill="white"/><g data-tuyan-icon-ref="dna" transform="translate(90 90) scale(2)"/><text x="30" y="60" font-weight="700">Input to output</text></svg>'
      phase = 'svg'
    } else if (system.includes('SVG visual AND code review')) {
      const c = JSON.parse(user)
      content = JSON.stringify({
        version: c.version,
        svgHash: c.svgHash,
        code: { status: 'passed', findings: [] },
        numericReview: { applicable: false, reason: 'No numeric graphics', checks: [] },
        visual: { status: 'passed', findings: [] },
        uncertainties: [],
        revised_description: 'No changes needed.'
      })
      phase = 'review'
    } else if (system.includes('Decide whether the current candidate')) {
      content = JSON.stringify({
        critic_suggestions: 'Correct bar heights.',
        rendererAudit: { originalRequirements: [] },
        revised_description: 'No changes needed.'
      })
      phase = 'data-review'
    } else if (JSON.stringify(wire).includes('Use python matplotlib')) {
      content = "import matplotlib.pyplot as plt\nfig,ax=plt.subplots()\nax.barh(['A','B'],[1,3])"
      phase = 'plot'
    } else if (system.includes('Lead Visual Designer')) phase = 'style'
    else if (system.includes('visual observer assisting')) {
      content = JSON.stringify({
        content: 'Synthetic workflow',
        actual_text: ['Input', 'Output'],
        layout: 'left to right',
        connections: ['Input to Output'],
        problems: [],
        suggestions: [],
        uncertainties: []
      })
      phase = 'observation'
    } else if (/ELK JSON|ELK graph/i.test(system)) {
      content = graph
      phase = 'dsl'
    }
    calls.push({ system, user, phase })
    return Response.json({
      id: 'fixture-' + calls.length,
      usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 200 },
      choices: [{ index: 0, message: { content }, finish_reason: 'stop' }]
    })
  })
  return { calls, plots }
}
async function uploaded(r: any) {
  const bytes = Buffer.from('name,value\nA,1\nB,3\n')
  const p = await r.post({
    action: 'prepareMaterialUpload',
    files: [{ filename: 'data.csv', size: bytes.length }]
  })
  const u = p.data.uploads[0]
  assert.equal(new URL(u.uploadUrl).origin, r.baseUrl)
  assert.ok(
    (
      await fetch(u.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': u.mimeType },
        body: new Uint8Array(bytes)
      })
    ).ok
  )
  assert.equal((await r.post({ action: 'finalizeMaterialUpload', materialId: u.id })).data.code, 0)
  return { id: u.id, filename: 'data.csv' }
}
for (const engine of ['elk', 'llm-svg', 'plot'])
  test(
    'offline managed ' + engine + ' enters the real Core, preserving execution and receipt limits',
    async () => {
      const r: any = await createRefineRuntime({ tokenDance: true }),
        previous = process.env.PLOT_WORKER_URL
      try {
        process.env.PLOT_WORKER_URL = plotUrl
        const flow = createProviderWorkflow({ db: r.db, service: r.tokenDanceService, plusEnabled: true })
        await flow.ensureIndexes()
        r.legacy.configureProviderWorkflow(flow)
        const { calls, plots } = install(r)
        const body = request(
          engine,
          engine === 'plot'
            ? {
                figureTypeId: 'bar',
                materialFiles: [await uploaded(r)],
                figureData: {
                  options: {
                    orientation: 'horizontal',
                    showGrid: true,
                    showValues: true,
                    dpi: 300,
                    widthMm: 85,
                    palette: 'nature'
                  }
                }
              }
            : engine === 'elk'
              ? { requirements: graph }
              : {},
          1
        )
        const tampered = await r.invoke({ ...body, figureStyle: { ...style, widthMm: 175 } })
        assert.notEqual(tampered.code, 0)
        assert.equal(calls.length, 0)
        const created = await r.invoke(body)
        assert.equal(created.code, 0, JSON.stringify(created))
        await r.legacy.drainJobAdmission()
        const job = (await r.invoke({ action: 'getJob', jobId: created.jobId, userId })).job
        assert.equal(
          job.status,
          'succeeded',
          JSON.stringify({ error: job.error, phases: calls.map((c) => c.phase) })
        )
        assert.equal(job.vectorEngineUsed, engine)
        const stored = await r.db.collection('paperbanana_plus_budgets').findOne({ _id: created.jobId })
        assert.equal(stored.plusVectorStrategyHash, body.plusBilling.plusVectorStrategyHash)
        assert.equal(stored.maxCostMicros, body.plusBilling.maxCostMicros)
        assert.equal(job.plusUsage.calls.length, calls.length)
        if (engine === 'plot') {
          assert.equal(plots.length, 1)
          assert.equal(plots[0].width_mm, 85)
          assert.match(plots[0].code, /ax.barh/)
          assert.match(calls.map((c) => c.user).join('\n'), /Requested chart type: bar/)
        } else if (engine === 'llm-svg') {
          const illustrator = calls.filter((c) => c.phase === 'svg')
          assert.equal(illustrator.length, 1)
          assert.match(illustrator[0].user, /architecture, nature, 85 mm/)
          assert.match(illustrator[0].user, /data-tuyan-icon-ref/)
          assert.doesNotMatch(illustrator[0].system, /regular weight and normal style/)
          const review = calls.find((c) => c.phase === 'review')
          assert.ok(review)
          assert.match(JSON.parse(review.user).fullSvgCode, /data-tuyan-icon="dna"/)
          assert.equal(job.resultImages[0].review.status, 'passed')
        } else {
          assert.ok(calls.length <= 2, JSON.stringify(calls.map((c) => c.phase)))
          assert.equal(calls.filter((c) => c.phase === 'svg').length, 0)
        }
      } finally {
        if (previous === undefined) delete process.env.PLOT_WORKER_URL
        else process.env.PLOT_WORKER_URL = previous
        await r.close()
      }
    }
  )

test('encrypted historical managed SVG resumes the same completed step with its old route and original budget', async () => {
  const db = memoryDb()
  const service = createTokenDanceService({
    db: db as any,
    secret: Buffer.alloc(32, 21).toString('base64'),
    fetcher: async () => {
      throw Error('External requests forbidden')
    }
  })
  const flow = createProviderWorkflow({ db: db as any, service, plusEnabled: true })
  const { apiKeys, ...body } = request('legacy')
  const modelId = body.modelRoutes.main.modelId
  body.thinkingSnapshot = {
    version: 1,
    roles: {
      main: compileThinkingSelection(
        {
          provider: 'bailian',
          modelId,
          protocol: 'bailian-openai-chat',
          options: { mode: true, budget: 1024 }
        },
        'main'
      )
    }
  }
  const jobId = 'saved-model-v1'
  const task = { jobId, kind: 'create', routeSecrets: apiKeys, body }
  await db.collection('paperbanana_jobs').insertOne({ _id: jobId, userId, providerCalls: [] })
  await flow.prepare(task)
  const originalBudget = structuredClone(body.plusBilling)
  let dispatched = 0
  const checkpoint = (snapshot: any) =>
    flow.call(['text', 'bailian', snapshot.modelRoutes.main.modelId, workflowContext(snapshot)], async () => {
      dispatched++
      return 'paid step already completed'
    })
  await assert.rejects(
    flow.run(task, async () => {
      await checkpoint(body)
      throw Object.assign(Error('offline interruption'), {
        requestState: 'rejected',
        recoveryAction: 'retry_request'
      })
    }),
    /offline interruption/
  )
  body.generationPath = 'smart-v2'
  body.plusBilling.maxCostMicros = 1
  await flow.resume(jobId, userId, async (recovered) => {
    assert.equal(recovered.body.generationPath, 'model-v1')
    assert.equal(recovered.body.plusVectorStrategyVersion, undefined)
    assert.equal(recovered.body.svgPromptVersion, undefined)
    assert.deepEqual(recovered.body.plusBilling, originalBudget)
    await flow.run(recovered, async () => {
      assert.equal(await checkpoint(recovered.body), 'paid step already completed')
    })
  },undefined,originalBudget.operationKey)
  assert.equal(dispatched, 1)
})

test('a managed workflow consumes one extraction and never buys an implicit structural correction', async () => {
  const r: any = await createRefineRuntime({ tokenDance: true })
  try {
    const flow = createProviderWorkflow({ db: r.db, service: r.tokenDanceService, plusEnabled: true })
    await flow.ensureIndexes()
    r.legacy.configureProviderWorkflow(flow)
    const { calls } = install(r)
    const body = request('elk', {
      figureTypeId: 'workflow',
      requirements: 'Input then Output.',
      figureData: { options: { palette: 'nature', widthMm: 85 } }
    })
    const created = await r.invoke(body)
    assert.equal(created.code, 0, JSON.stringify(created))
    await r.legacy.drainJobAdmission()
    const { job } = await r.invoke({ action: 'getJob', jobId: created.jobId, userId })
    const phases = calls.map((c) => c.phase)
    assert.equal(job.status, 'failed', JSON.stringify(phases))
    assert.equal(
      phases.filter((p) => p === 'topology').length,
      1,
      JSON.stringify({ phases, error: job.error })
    )
    assert.equal(phases.at(-1), 'topology')
    assert.equal(job.plusUsage.calls.length, calls.length)
    assert.equal(
      calls.some((c) => c.system.includes('structural correction of an unaccepted extraction')),
      false
    )
  } finally {
    await r.close()
  }
})

test('managed smart SVG binds Sonnet and Astra routes to their priced budgets, including v4/v5 replay', async () => {
  const {readFileSync} = await import('node:fs')
  const {boundedPlusTransport} = await import('../src/plus-budget.js')
  const budget = createPlusBudget(memoryDb() as any)
  for (const [version, modelId, wrong] of [
    ['plus-20261225-v6','anthropic/claude-sonnet-5.6','anthropic/claude-sonnet-5.5'],
    ['plus-20261214-v5','anthropic/claude-sonnet-5.5','anthropic/claude-sonnet-5.6'],
    ['plus-20261214-v5','openai/gpt-6.3-astra','openai/gpt-6.2-astra'],
    ['plus-20261211-v4','openai/gpt-6.2-astra','openai/gpt-6.3-astra']
  ]) {
    const price = JSON.parse(readFileSync(new URL('../../auth-gateway/billing/'+version+'.json',import.meta.url),'utf8'))
    const workspace = fixturePlusWorkspace()
    Object.assign(workspace.request,{generationPath:'smart-v2',vectorEngine:'elk',requirements:graph})
    const mainModel = 'zenmux:'+modelId
    const body:any = {...plusModelRequest(workspace,{tier:'max',path:'svg',mainModel}, {
      apiKeys:{zenmux:'fixture'},operationKey:version+'-'+modelId,budget:{
        pricingVersion:version,tariff:price.tariff,limits:price.transportLimits,
        maxCostMicros:price.modelTaskCaps[mainModel].fast.generate * price.creditCostMicros
      }
    }), userId}
    const task = {kind:'create',jobId:'vector-'+version+'-'+modelId,body}
    await budget.prepare(task)
    await budget.prepare(structuredClone(task))
    const bounded=boundedPlusTransport('https://zenmux.ai/api/v1/chat/completions',{
      method:'POST',body:JSON.stringify({model:modelId,stream:false,max_tokens:4096,
        messages:[{role:'user',content:'draw'}]})
    },body)
    assert.equal(bounded.modelId,modelId)
    assert.ok(bounded.upperMicros > 0 && bounded.upperMicros <= body.plusBilling.maxCostMicros)
    assert.throws(()=>assertPlusVectorBudget({...body,plusPreset:{...body.plusPreset,mainModel:'zenmux:'+wrong}}),
      {requestState:'not_sent'})
  }
})
