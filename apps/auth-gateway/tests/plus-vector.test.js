import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { memoryDb } from '../../../test-support/memory-db.mjs'
import { fixturePlusPricing as pricing, fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs'
import { PLUS_VECTOR_ENGINES, PLUS_CONTRACT_VERSION } from '../../../packages/api/src/plus.mjs'
import { plusWorkspaceRequest, plusModelRequest } from '../../../packages/api/src/plus-request.mjs'
import { plusVectorStrategyHash } from '../../../packages/api/src/plus-vector.mjs'
import { createPlusStore } from '../src/plus-store.js'
import { createPlusService } from '../src/plus-service.js'
import { plusPreparedQuote } from '../src/plus-pricing.js'
import { createPlusCoreExecutor } from '../src/plus-executor.js'

const spec = { path: 'svg', kind: 'generate', mode: 'fast', imageSize: '2K' }
const style = { stylePreset: 'mechanism', palette: 'okabe-ito', widthMm: 85 }
function workspace(extra = {}) {
  const w = fixturePlusWorkspace()
  Object.assign(
    w.request,
    { generationPath: 'smart-v2', vectorEngine: 'elk', figureTypeId: 'workflow', figureStyle: style },
    extra
  )
  return w
}
function fixture(version = 1, planId = 'plus', siteEdition) {
  const db = memoryDb(),
    now = () => 2000000,
    store = createPlusStore({ db, now, siteEdition, assertActive: async () => {} })
  const config = {
    enabled: true,
    environment: 'sandbox',
    entitlementId: 'fixture-plan',
    executionMode: 'managed',
    newTasksEnabled: true,
    modelExecutionEnabled: true,
    siteEdition,
    pricing: siteEdition === 'cn' ? JSON.parse(readFileSync(new URL('../billing/plus-cn-20261225-v7.json',import.meta.url),'utf8')) : structuredClone(pricing),
    providerApiKeys: { bailian: 'fixture' }
  }
  const payment = {
    access: async () => ({ access: 'granted', planId, startsAt: 1000, expiresAt: 1000 + 30 * 86400 })
  }
  const calls = []
  const backend = {
    call: async (body) => {
      if (body.action === 'health')
        return {
          status: 200,
          data: { plusManagedContractVersion: PLUS_CONTRACT_VERSION, plusVectorStrategyVersion: version }
        }
      assert.equal(body.action, 'createJob')
      calls.push(body)
      return { status: 200, data: { code: 0, jobId: 'fixture-job' } }
    }
  }
  const workspaceStore = {
    get: async () => ({
      state: {
        tasks: [
          {
            id: 'fixture-task',
            activeRunId: 'fixture-run',
            runs: [{ id: 'fixture-run', status: 'submitting' }]
          }
        ]
      }
    })
  }
  const executor = createPlusCoreExecutor({ backend, config, workspaceStore })
  const service = createPlusService({ config, store, payment, executor, secret: 'fixture-only', now })
  return { service, store, calls, config }
}
for (const [engine, extra] of [
  ['elk', {}],
  [
    'plot',
    {
      figureTypeId: 'bar',
      materialFiles: [{ id: 'owned-file', filename: 'data.csv' }],
      figureData: {
        options: {
          orientation: 'horizontal',
          showGrid: false,
          showValues: true,
          dpi: 300,
          palette: 'okabe_ito',
          widthMm: 85
        }
      }
    }
  ],
  ['llm-svg', { figureTypeId: 'method_framework' }],
  ['auto', { requirements: 'digraph G { X -> Y }' }],
  ['smiles', { requirements: 'SMILES: CCO > cat. Pd | 92% > CC=O', figureTypeId: 'chemical_reaction' }],
  ['graphviz', { requirements: 'digraph G { X -> Y }' }]
])
  test(
    'managed ' + engine + ' uses the existing SVG cap, signed workspace and one durable dispatch',
    async () => {
      const { service, store, calls } = fixture(),
        w = workspace({ vectorEngine: engine, ...extra })
      const q = await service.quote('owner', { ...spec, workspace: w })
      assert.equal(q.spec.plusVectorStrategyVersion, 1)
      assert.equal(q.credits, plusPreparedQuote(spec, pricing).credits)
      assert.equal(q.pricingVersion, pricing.version)
      const submit = (workspace) =>
        service.submit('owner', { key: w.runId, quote: q.token, spec: q.spec, workspace })
      const mutated = structuredClone(w)
      mutated.request.figureStyle.stylePreset = 'grayscale'
      await assert.rejects(submit(mutated), /QUOTE_MISMATCH/)
      assert.equal(await store.operation('owner', w.runId), null)
      if (engine === 'plot') {
        const changed = structuredClone(w)
        changed.request.figureData.options.showGrid = true
        await assert.rejects(submit(changed), /QUOTE_MISMATCH/)
      }
      const op = await submit(w)
      assert.equal(op.credits, q.credits)
      assert.equal(op.spec.plusVectorStrategyVersion, 1)
      assert.equal((await submit(w)).jobId, op.jobId)
      assert.equal(calls.length, 1)
      const [call] = calls
      assert.equal(call.generationPath, 'smart-v2')
      assert.equal(call.vectorEngine, engine)
      assert.equal(call.figureStyle.palette, 'okabe_ito')
      assert.equal(call.taskName, engine === 'plot' ? 'plot' : 'diagram')
      assert.equal(call.modelRoutes.image, undefined)
      assert.equal(call.plusBilling.plusVectorStrategyHash, plusVectorStrategyHash(call))
      assert.equal(call.plusBilling.maxCostMicros, q.credits * pricing.creditCostMicros)
      assert.equal(call.plusBilling.plusVectorStrategyVersion, 1)
      assert.deepEqual(Object.keys(call.apiKeys), ['bailian'])
      if (engine === 'plot') assert.equal(call.figureData.options.showGrid, false)
    }
  )
test('no forged models, unsafe engines, conflicting inputs, extra data, or non-SVG strategy', async () => {
  const { service, store, calls } = fixture()
  assert.deepEqual(PLUS_VECTOR_ENGINES, ['auto', 'plot', 'elk', 'smiles', 'llm-svg', 'graphviz'])
  for (const change of [
    { vectorEngine: 'recraft' },
    { vectorEngine: 'mermaid' },
    { vectorEngine: 'tikz' },
    { vectorEngine: 'constructor' },
    { vectorEngine: 'plot' },
    { vectorEngine: 'elk', figureTypeId: 'bar' },
    { vectorEngine: 'auto', figureTypeId: 'bar' },
    { requirements: 'digraph G { a -> b }' },
    { requirements: 'SMILES: CCO > catalyst > CO' },
    { plusVectorStrategyVersion: 2 },
    { modelRoutes: { main: {} } },
    { mainModelName: 'forged' },
    { plusBilling: {} },
    { figureStyle: { palette: 'unknown' } },
    { figureStyle: { widthMm: 1 } },
    { figureStyle: { css: 'some-style' } },
    { figureData: { options: { palette: 'nature' } } },
    { figureData: { rows: [], options: {} } },
    { figureData: { options: { code: 'pass' } } },
    { figureData: { options: { widthMm: 120 } } },
    { figureData: { options: { showValues: 'yes' } } },
    { figureData: { options: { modelId: 'forged' } } }
  ]) {
    const w = workspace(change)
    assert.throws(() => plusWorkspaceRequest(w, spec), undefined, JSON.stringify(change))
    await assert.rejects(service.quote('owner', { ...spec, workspace: w }))
  }
  for (const changes of [{ mainModel: 'bailian:qwen4-max' }, { imageModel: 'bailian:qwen-image-3.0-pro' }])
    await assert.rejects(
      service.quote('owner', { ...spec, ...changes, workspace: workspace() }),
      /PLUS_INVALID_VECTOR_STRATEGY/
    )
  for (const change of [{ path: 'png' }, { kind: 'edit' }])
    assert.throws(() => plusWorkspaceRequest(workspace(), { ...spec, ...change }))
  assert.equal(await store.operation('owner', 'fixture-run'), null)
  assert.equal(calls.length, 0)
})
test('old Core fails closed for smart-v2, and old model-v1 stays identical on replay', async () => {
  const { service, calls, store, config } = fixture(0)
  const w = workspace(),
    q = await service.quote('owner', { ...spec, workspace: w })
  await assert.rejects(
    service.submit('owner', { key: w.runId, quote: q.token, spec: q.spec, workspace: w }),
    /CORE_NOT_PREPARED/
  )
  assert.equal(calls.length, 0)
  assert.equal((await store.operation('owner', w.runId)).status, 'released')
  const old = fixturePlusWorkspace()
  const legacy = await service.quote('legacy', { ...spec, workspace: old })
  assert.equal(Object.hasOwn(legacy.spec, 'plusVectorStrategyVersion'), false)
  const submit = () =>
    service.submit('legacy', { key: old.runId, quote: legacy.token, spec: legacy.spec, workspace: old })
  const op = await submit()
  config.pricing.taskCaps.svg.fast.generate += 1
  assert.equal((await submit()).jobId, op.jobId)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].generationPath, 'model-v1')
  assert.equal(Object.hasOwn(calls[0].plusBilling, 'plusVectorStrategyHash'), false)
  assert.equal(calls[0].plusBilling.maxCostMicros, legacy.credits * pricing.creditCostMicros)
  const canonical = plusWorkspaceRequest(old, spec)
  assert.deepEqual(plusWorkspaceRequest(canonical, spec), canonical)
  assert.equal(
    plusModelRequest(canonical, spec, { apiKey: 'fixture', operationKey: old.runId, budget: {} })
      .generationPath,
    'model-v1'
  )
})

test('smart-v2 signs the priced Astra route, keeps v4 replay and gates retired models in simulation', async () => {
  const v4 = JSON.parse(readFileSync(new URL('../billing/plus-20261211-v4.json', import.meta.url)))
  const v5 = JSON.parse(readFileSync(new URL('../billing/plus-20261214-v5.json', import.meta.url)))
  const old = 'zenmux:openai/gpt-6.2-astra', current = 'zenmux:openai/gpt-6.3-astra'
  for (const [price, mainModel, unavailable] of [[v4, old, current], [v5, current, old]]) {
    const { service, config, calls } = fixture(1, 'max')
    config.pricing = price
    config.providerApiKeys.zenmux = 'fixture'
    const w = workspace()
    const quote = (model) => service.quote('owner', { ...spec, mainModel: model, workspace: w })
    await assert.rejects(quote(unavailable), /MODEL_NOT_AVAILABLE/)
    const q = await quote(mainModel)
    assert.equal(q.credits, price.modelTaskCaps[mainModel].fast.generate)
    assert.equal(q.pricingVersion, price.version)
    const submit = () => service.submit('owner', { key: w.runId, quote: q.token, spec: q.spec, workspace: w })
    const job = await submit()
    config.pricing = v5
    assert.equal((await submit()).jobId, job.jobId)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].plusBilling.pricingVersion, price.version)
    assert.equal(calls[0].plusBilling.maxCostMicros, q.credits * price.creditCostMicros)
    assert.equal(calls[0].plusPreset.mainModel, mainModel)
    assert.equal(calls[0].modelRoutes.main.modelId, mainModel.slice('zenmux:'.length))
    config.executionMode = 'simulation'
    await assert.rejects(quote(old), /MODEL_NOT_AVAILABLE/)
    assert.equal((await quote(current)).simulation, true)
  }
})

test('smart SVG keeps a signed v5 default across v6 and never redispatches the old operation', async () => {
  const v5 = JSON.parse(readFileSync(new URL('../billing/plus-20261214-v5.json', import.meta.url)))
  const v6 = JSON.parse(readFileSync(new URL('../billing/plus-20261225-v6.json', import.meta.url)))
  for (const [tier, mode, previous, current] of [
    ['pro', 'fast', 'google/gemini-4-hydrogen', 'google/gemini-helium'],
    ['max', 'fast', 'anthropic/claude-sonnet-5.5', 'anthropic/claude-sonnet-5.6'],
    ['ultra', 'balanced', 'anthropic/claude-opus-5.5', 'anthropic/claude-opus-5.6']
  ]) {
    const { service, config, calls } = fixture(1, tier)
    config.providerApiKeys.zenmux = 'fixture'
    config.pricing = v5
    const w = workspace()
    const input = { ...spec, mode, workspace: w }
    const quote = await service.quote('owner', input)
    assert.equal(quote.spec.mainModel, 'zenmux:' + previous)
    const submit = () => service.submit('owner', { key: w.runId, quote: quote.token, spec: { ...spec, mode }, workspace: w })
    const job = await submit()
    config.pricing = v6
    assert.equal((await submit()).jobId, job.jobId)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].plusPreset.mainModel, 'zenmux:' + previous)
    assert.equal(calls[0].plusBilling.pricingVersion, v5.version)
    assert.equal((await service.quote('owner', input)).spec.mainModel, 'zenmux:' + current)
    await assert.rejects(service.quote('owner', { ...input, mainModel: 'zenmux:' + previous }), /MODEL_NOT_AVAILABLE/)
  }
})

test('CN Pro, Max and historical Ultra smart vectors bind domestic pricing from signed quote to Core dispatch',async()=>{
  for(const version of ['plus-cn-20261225-v7','plus-cn-20261231-v8'])for(const plan of ['pro','max','ultra']){
    const {service,calls,config}=fixture(1,plan,'cn')
    config.pricing=JSON.parse(readFileSync(new URL('../billing/'+version+'.json',import.meta.url)))
    const w=workspace({vectorEngine:'auto',figureTypeId:'method_framework'})
    const q=await service.quote('owner',{...spec,mode:'extreme',candidates:3,workspace:w})
    assert.equal(q.spec.mainModel,'bailian:qwen4-max')
    await service.submit('owner',{key:w.runId,quote:q.token,spec:q.spec,workspace:w})
    assert.equal(calls.length,1)
    assert.equal(calls[0].plusBilling.pricingVersion,version)
    assert.equal(calls[0].numCandidates,3)
    assert.equal(calls[0].plusPreset.tier,plan)
    assert.equal(calls[0].modelRoutes.main.accessProvider,'bailian')
  }
})
