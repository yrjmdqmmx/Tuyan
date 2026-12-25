import test from 'node:test'
import assert from 'node:assert/strict'
import { createRefineRuntime } from './helpers/native-asset-fixture.js'
import { fixturePlusPricing, fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs'
import { createProviderWorkflow } from '../src/provider-workflow.js'
import { managedAuthDenial, managedBailianUrl } from '../src/plus-transport.js'
// @ts-expect-error Gateway modules are executable ESM.
import { createPlusStore } from '../../auth-gateway/src/plus-store.js'
// @ts-expect-error Gateway modules are executable ESM.
import { createPlusCoreExecutor } from '../../auth-gateway/src/plus-executor.js'
// @ts-expect-error Gateway modules are executable ESM.
import { createPlusService } from '../../auth-gateway/src/plus-service.js'

test('managed authorization requires a denial with no execution or usage evidence', async () => {
  assert.equal(await managedAuthDenial(Response.json({ error: { code: 'invalid_api_key' } }, { status: 400 })), 401)
  assert.equal(await managedAuthDenial(Response.json({ code: 'MODEL_PERMISSION' }, { status: 400 })), 403)
  for (const extra of [
    { usage: { total_tokens: 1 } },
    { output: { task_id: 'accepted' } },
    { data: [{}] },
    { choices: [{}] },
    { error: { code: 'invalid_api_key', usage: { completion_tokens: 1 } } },
  ]) {
    assert.equal(
      await managedAuthDenial(Response.json({ code: 'invalid_api_key', ...extra }, { status: 401 })),
      undefined,
    )
  }
  assert.equal(await managedAuthDenial(new Response('{', { status: 403 })), undefined)
  assert.equal(await managedAuthDenial(Response.json({ code: 'content_filter' }, { status: 403 })), undefined)
  assert.equal(await managedAuthDenial(Response.json({ code: 'invalid_api_key', status: 'SUCCESS' }, { status: 401 })), undefined)
  assert.equal(
    await managedAuthDenial(Response.json({ error: { code: 'invalid_api_key' } }, { status: 503 })),
    undefined,
  )
  const url = 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
  assert.throws(() => managedBailianUrl(url, { workspaceId: 'invalid.host', region: 'cn-beijing' }))
  assert.equal(managedBailianUrl(url, undefined), url)
})

test('managed Core to Gateway settlement', async (t) => {
  const r: any = await createRefineRuntime({ tokenDance: true })
  try {
    const workflow = createProviderWorkflow({ db: r.db, service: r.tokenDanceService, plusEnabled: true })
    await workflow.ensureIndexes()
    r.legacy.configureProviderWorkflow(workflow)
    for (const scenario of ['401', '403', 'prior', 'usage', 'timeout', '5xx'])
      await t.test(scenario, async () => {
        const owner = 'refine-owner',
          key = 'auth-' + scenario
        const workspace = fixturePlusWorkspace('svg')
        workspace.runId = key
        Object.assign(workspace.request, { retrievalSetting: 'none' })
        const pricing = {
          ...fixturePlusPricing,
          transportLimits: { ...fixturePlusPricing.transportLimits, maxInputBytes: 65536 },
        }
        const config = {
          executionMode: 'managed',
          modelExecutionEnabled: true,
          providerApiKeys: { bailian: 'fixture' },
          bailianWorkspace: { workspaceId: 'ws-fixture', region: 'cn-beijing' },
        }
        const backend = {
          call: async (body: any) => ({ status: 200, data: await r.invoke({ ...body, userId: owner }) }),
        }
        const executor = createPlusCoreExecutor({
          config,
          backend,
          workspaceStore: {
            get: async () => ({
              state: { tasks: [{ id: workspace.taskId, activeRunId: key, runs: [{ id: key, status: 'submitting' }] }] },
            }),
          },
        })
        const store = createPlusStore({ db: r.db, namespace: key, assertActive: async () => {} })
        const service = createPlusService({ config, store, executor })
        const cycle = await store.reconcile(owner, {
          access: 'granted',
          startsAt: 1,
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        })
        const spec = {
          tier: 'plus',
          path: 'svg',
          kind: 'generate',
          mode: 'fast',
          mainModel: 'bailian:qwen3.8-flash',
          candidates: 1,
          reviews: 1,
          imageSize: '1K',
          aspectRatio: '1:1',
        }
        const credits = 120
        await executor.preflight({ userId: owner, workspace, spec, pricing })
        await store.reserve(owner, {
          key,
          expectedCycleId: cycle.cycleId,
          credits,
          fingerprint: 'e'.repeat(64),
          pricingVersion: pricing.version,
          spec,
          pricing,
        })
        await store.claimDispatch(owner, key)
        const urls: string[] = []
        r.legacy.configureRuntimeFetch(async (url: string) => {
          urls.push(url)
          if (scenario === 'timeout') throw new Error('ETIMEDOUT')
          if (scenario === 'prior' && urls.length === 1)
            return Response.json({
              id: 'first',
              usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 20 },
              choices: [
                {
                  finish_reason: 'stop',
                  message: {
                    content: JSON.stringify({
                      status: 'ready',
                      missingInputs: [],
                      plan: { drawing: 'Use a labeled input and output diagram.' },
                    }),
                  },
                },
              ],
            })
          return Response.json(
            {
              error: { code: 'invalid_api_key', message: 'private upstream message' },
              ...(scenario === 'usage' ? { usage: { prompt_tokens: 1 } } : {}),
            },
            { status: scenario === '5xx' ? 503 : scenario === '403' ? 403 : 401 },
          )
        })
        const { id } = await executor.submit({ userId: owner, operationKey: key, workspace, spec, credits, pricing })
        await store.acceptJob(owner, key, id)
        await r.legacy.drainJobAdmission()
        const { job } = await r.invoke({ action: 'getJob', jobId: id, userId: owner })
        assert.equal(job.status, 'failed')
        assert.deepEqual(
          urls,
          Array(scenario === 'prior' ? 2 : 1).fill(
            'https://ws-fixture.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
          ),
          JSON.stringify(job.failure),
        )
        assert.equal((await store.summary(owner)).held, credits)
        const { operation } = await service.poll(owner, key)
        await service.poll(owner, key)
        const balance = await store.summary(owner)
        if (scenario === '401' || scenario === '403') {
          assert.equal(job.failure.code, 'MODEL_PERMISSION')
          assert.equal(job.failure.requestState, 'not_sent', JSON.stringify(job.failure))
          assert.equal(job.recovery.requestState, 'not_sent')
          assert.equal(job.recovery.canResume, false)
          assert.equal(job.plusUsage.confirmedUnbilled, true)
          assert.deepEqual(job.plusUsage.calls, [])
          assert.equal(operation.status, 'released')
          assert.equal(operation.settlement.kind, 'unbilled')
          assert.equal(operation.settlement.actualCredits, 0)
          assert.equal(balance.held, 0)
          assert.equal(balance.available, cycle.available)
          assert.equal(await r.db.collection('plusLedger').countDocuments({ kind: 'release', namespace: key }), 1)
        } else {
          assert.notEqual(job.failure.requestState, 'not_sent')
          assert.equal(job.plusUsage.confirmedUnbilled, false)
          if (scenario === 'prior') {
            assert.equal(operation.settlement.kind, 'partial_failure')
            assert.equal(balance.held, 0)
            assert.equal(balance.spent, 1)
          } else {
            assert.equal(operation.status, 'unknown')
            assert.equal(balance.held, credits)
          }
        }
      })
  } finally {
    await r.close()
  }
})
