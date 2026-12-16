import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import {
  V3_MODELS,
  V3_PUBLIC_CASES,
  V3_HOLDOUT_SLOTS,
  V3_REVIEWERS,
  v3Axes,
  canonicalHash,
  v3ProfileId,
  v3Rows,
  type V3Case,
} from '@paperbanana/benchmark-core'
import { V3Run, v3Jobs, extractFirstAnswer, load, save, type V3Entry } from '../src/v3/v3-runner.js'
import { v3Request } from '../src/v3/v3-providers.js'
import { exportV3Blind, importV3Ballots, readV3Ballots, type V3Ballots } from '../src/v3/v3-blind-review.js'
import { buildV3Release } from '../src/v3/v3-release.js'
const model = (id: string) => V3_MODELS.find((m) => m.exactModel === id)!
const q = V3_PUBLIC_CASES[0],
  kling = model('kling/kling-v4-image-generation')
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'v3-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('frozen unknown outcome, single reservation and repeatable async GET-only recovery', async (t) => {
  const jobs = v3Jobs([kling], [q])
  const prices = { [v3ProfileId(kling)]: 1 }
  const frozen = new V3Run(temp(t), jobs, 1, 'seed')
  let calls = 0
  await assert.rejects(
    frozen.run(prices, async () => {
      calls++
      throw Error('timeout')
    }),
    /FROZEN/
  )
  await frozen.run(prices, async () => {
    calls++
    throw Error()
  })
  assert.equal(calls, 1)
  assert.equal(frozen.ledger().records[jobs[0].id].status, 'unknown')
  const blocked = new V3Run(temp(t), jobs, 0.5, 'seed')
  await assert.rejects(
    blocked.run(prices, async () => {
      calls++
      throw Error()
    }),
    /BUDGET/
  )
  assert.equal(calls, 1)
  const run = new V3Run(temp(t), jobs, 1, 'seed')
  await run.run(prices, async (job, id) => {
    assert.equal(id, undefined)
    assert.equal(v3Request(job).method, 'POST')
    return { raw: {}, taskId: 'task_1' }
  })
  await assert.rejects(
    run.run(prices, async () => {
      throw Error()
    }),
    /POLL_ONLY/
  )
  await run.run(prices, async (job, id) => {
    assert.equal(id, 'task_1')
    assert.equal(v3Request(job, id).method, 'GET')
    return { raw: {}, usage: { reasoning_tokens: 120 }, returnedModel: 'fixture', answer: Buffer.from('fixture') }
  })
  assert.equal(run.ledger().records[jobs[0].id].status, 'complete')
  assert.deepEqual(run.ledger().records[jobs[0].id].usage, { reasoning_tokens: 120 })
  assert.throws(() => new V3Run(run.dir, jobs, 2, 'seed').ledger(), /PLAN_CHANGED/)
})
test('first answer only, OpenAI contract and Ark thinking controls on wire', () => {
  assert.equal(extractFirstAnswer('```python\ndef draw(data): pass\n```'), 'def draw(data): pass')
  assert.equal(extractFirstAnswer('prose\n```python\nx\n```'), 'prose\n```python\nx\n```')
  const req = v3Request(v3Jobs([model('gpt-image-2.6-sunburst')], [q])[0])
  assert.equal(req.method, 'POST')
  assert.deepEqual((req.payload as any).size, '2048x1152')
  assert.equal((req.payload as any).quality, 'high')
  assert.equal((req.payload as any).complexity, 'high')
  const code = v3Request(v3Jobs([model('doubao-seed-2-1-pro-260915')], V3_PUBLIC_CASES)[0])
  assert.equal(code.method, 'POST')
  assert.deepEqual((code.payload as any).thinking, { type: 'enabled' })
})
test('offline replay through blinded batches, rejection of invalid ballots, public release hash and redaction', async (t) => {
  const dir = temp(t)
  const hashes = Object.fromEntries(V3_HOLDOUT_SLOTS.map((slot) => [slot.id, canonicalHash(slot)]))
  const copies: V3Case[] = V3_HOLDOUT_SLOTS.filter((s) => s.kind === 'image_generation').map((slot) => ({
    ...q,
    ...slot,
    commitmentHash: hashes[slot.id],
    instruction: 'synthetic-placeholder',
  }))
  const jobs = v3Jobs([kling], [...V3_PUBLIC_CASES, ...copies])
  assert.equal(jobs.length, 14)
  const run = new V3Run(dir, jobs, 14, 'offline-fixture')
  const image = await sharp({ create: { width: 160, height: 90, channels: 3, background: '#116677' } })
    .png()
    .toBuffer()
  await run.run({ [v3ProfileId(kling)]: 1 }, async () => ({ raw: { model: kling.exactModel }, answer: image }))
  await run.evaluate()
  const entries = run.entries()
  await exportV3Blind(dir, entries, 5)
  const files: string[] = []
  const allIds = new Set()
  for (const reviewerId of V3_REVIEWERS) {
    const folder = join(dir, 'packs', reviewerId)
    const manifests = readdirSync(folder).filter((n) => n.endsWith('.json'))
    assert.equal(manifests.length, 3)
    const items = manifests
      .flatMap((name) => {
        const text = readFileSync(join(folder, name), 'utf8')
        assert.doesNotMatch(text, /kling|bailian|officialListPrice|raw\.json|profileId/)
        return JSON.parse(text).items
      })
      .map((row: any, i) => {
        assert.ok(!allIds.has(row.itemId))
        allIds.add(row.itemId)
        return {
          itemId: row.itemId,
          scores: Object.fromEntries(row.axes.map((axis: string) => [axis, 8])),
          findings: [],
          rationale: row.anchors[0] + ' is visible at this panel location ' + i,
        }
      })
    const path = join(dir, reviewerId + '.json')
    save(path, { reviewerId, items })
    files.push(path)
  }
  const pack = load<any>(files[0])
  const bad = structuredClone(pack)
  bad.items[0].rationale = 'looks good'
  save(files[0], bad)
  assert.throws(() => importV3Ballots(dir, entries, files), /EVIDENCE/)
  bad.items[0].rationale = pack.items[0].rationale
  bad.items[0].findings = [{ code: 'topology_direction_error', anchor: 'unlisted', evidence: '' }]
  save(files[0], bad)
  assert.throws(() => importV3Ballots(dir, entries, files), /FINDING/)
  save(files[0], pack)
  assert.throws(() => importV3Ballots(dir, entries, files.slice(1)), /INCOMPLETE/)
  const ballots = importV3Ballots(dir, entries, files)
  const opts = { seed: 'offline-fixture', commitments: hashes, reviewProjectCostUsd: null }
  const release = await buildV3Release(dir, entries, ballots, opts)
  assert.equal(
    (await buildV3Release(dir, entries, readV3Ballots(dir, entries), opts)).releaseHash,
    release.releaseHash
  )
  assert.doesNotMatch(JSON.stringify(release), /synthetic-placeholder|rationale|itemId|instructions/)
  const row = v3Rows(release, 'image_generation', '2K-standard', false)[0]
  assert.equal(row.rawSampleCount, 14)
  assert.equal(row.visibleSampleCount, 8)
  assert.equal(row.sampleCount, 12)
  assert.equal(row.cost.costPerUsableFigureUsd, null)
  const voteFile = join(dir, 'private-ballots.json')
  const changed = load<any>(voteFile)
  changed.ballots[jobs[0].id][0].rationale += ' changed'
  save(voteFile, changed)
  assert.throws(() => readV3Ballots(dir, entries), /DRIFT/)
})
test('both waves build public requests offline and Responses returns only assistant first answer', async (t) => {
  const jobs = v3Jobs(V3_MODELS, V3_PUBLIC_CASES)
  assert.equal(jobs.length, 604)
  for (const job of jobs) assert.equal(v3Request(job).method, 'POST')
  const job = jobs.find((j) => j.model.exactModel === 'gpt-6.3-astra')!
  const req = v3Request(job)
  assert.equal(req.method, 'POST')
  assert.match(req.url, /\/responses$/)
  assert.equal((req.payload as any).reasoning.effort, 'xhigh')
  const { preflightV3, dispatchV3 } = await import('../src/v3/v3-providers.js')
  const old = process.env.TUYAN_V3_OPENAI_KEY
  const paid = process.env.TUYAN_V3_ALLOW_PAID
  const restore = (key: string, prior?: string) => {
    if (prior === undefined) delete process.env[key]
    else process.env[key] = prior
  }
  t.after(() => {
    restore('TUYAN_V3_OPENAI_KEY', old)
    restore('TUYAN_V3_ALLOW_PAID', paid)
  })
  process.env.TUYAN_V3_OPENAI_KEY = 'offline-fixture'
  delete process.env.TUYAN_V3_ALLOW_PAID
  const get: typeof fetch = async (_url, options) => {
    assert.equal(options?.method, 'GET')
    return Response.json({ data: [{ id: job.model.exactModel }] })
  }
  await assert.rejects(dispatchV3(job, undefined, get), /PAID_DISABLED/)
  assert.equal(await preflightV3(job.model, get), 'listed')
  process.env.TUYAN_V3_ALLOW_PAID = 'yes'
  const usage = { output_tokens_details: { reasoning_tokens: 314 } }
  const reply = await dispatchV3(job, undefined, async () =>
    Response.json({
      model: 'returned',
      usage,
      output: [
        { type: 'reasoning', summary: [] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'first' }] },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'second' }] },
      ],
    })
  )
  assert.equal(reply.answer, 'first')
  assert.deepEqual(reply.usage, usage)
  assert.equal(reply.returnedModel, 'returned')
  const wire = ' { "choices": [ { "message": { "content": "first" } } ] }\n'
  const result = await dispatchV3(job, undefined, async () => new Response(wire))
  assert.equal(result.rawBytes?.toString(), wire)
  assert.equal(result.answer, 'first')
})
test('local lease prevents double dispatch and unresolved requests freeze further reservations', async (t) => {
  const tasks = v3Jobs([kling], V3_PUBLIC_CASES.slice(0, 2))
  const run = new V3Run(temp(t), tasks, 10, 'seed')
  const prices = { [v3ProfileId(kling)]: 1 }
  let calls = 0
  await run.run(prices, async () => {
    calls++
    await assert.rejects(
      run.run(prices, async () => {
        throw Error()
      }),
      /V3_RUN_BUSY/
    )
    return { raw: {}, unknown: true }
  })
  await run.run(prices, async () => {
    calls++
    throw Error()
  })
  assert.equal(calls, 1)
  assert.equal(Object.keys(run.ledger().records).length, 1)
})

test('one sealed artifact serves all four boards and both image lanes, with exact non-public redaction', async (t) => {
  const { createFileOnlyV3Service } = await import('../../paperbanana-api/src/scientific-v3-service.js')
  const dir = temp(t),
    seed = 'non-production-test-seed'
  const hashes = Object.fromEntries(V3_HOLDOUT_SLOTS.map((slot) => [slot.id, canonicalHash(slot)]))
  const copies = V3_HOLDOUT_SLOTS.map((slot) => ({
    ...V3_PUBLIC_CASES.find((t) => t.kind === slot.kind)!,
    ...slot,
    commitmentHash: hashes[slot.id],
    instruction: 'fixture-only',
  }))
  const jobs = v3Jobs(
    [model('gpt-image-2'), model('gemini-3.1-flash-lite-image'), model('gemini-4-neon')],
    [...V3_PUBLIC_CASES, ...copies]
  )
  const png = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#334455' } })
    .png()
    .toBuffer()
  const entries: V3Entry[] = jobs.map((job) => ({
    job,
    answerHash: canonicalHash(job.id),
    elapsedMs: 200,
    png,
    charges: { officialListPriceUsd: 0.1, actualApiUsageUsd: 0.09, netCashSpendUsd: 0 },
    objective: { score: 9, findings: [], facts: {} },
  }))
  const ballots: V3Ballots = Object.fromEntries(
    jobs.map((job) => [
      job.id,
      V3_REVIEWERS.map((reviewerId) => ({
        itemId: canonicalHash([job.id, reviewerId]),
        reviewerId,
        findings: [],
        rationale: job.task.anchors[0] + ' is legible in the displayed panel',
        scores: Object.fromEntries(v3Axes(job.task).map((a) => [a, 9])),
      })),
    ])
  )
  const release = await buildV3Release(dir, entries, ballots, {
    seed,
    commitments: hashes,
    reviewProjectCostUsd: 5,
  })
  assert.equal(release.boards.length, 7)
  const reader = createFileOnlyV3Service(join(dir, 'public/v3-release.json'))
  for (const track of ['image_generation', 'image_edit', 'image_combined', 'vector_code']) {
    const query = { track, suiteVersion: 'v3' }
    const { release: board } = await reader.handle({ ...query, action: 'benchmarkLeaderboard' }, false)
    const row = board.models[0]
    assert.equal(row.effectiveScore, 9)
    assert.deepEqual(row.differenceVsLeaderCI95, [0, 0])
    const { profile } = await reader.handle(
      { ...query, action: 'benchmarkModelProfile', profileId: row.profileId },
      false
    )
    assert.equal(profile.cases.length, track === 'image_combined' ? 18 : track === 'image_edit' ? 6 : 12)
    assert.equal(profile.evidence.length, profile.cases.length)
    for (const item of profile.evidence)
      if (item.redacted) assert.deepEqual(Object.keys(item), ['caseId', 'visibility', 'redacted'])
      else assert.match(item.imageUrl, /^data:image\/png;base64,/)
    assert.doesNotMatch(JSON.stringify(profile), /fixture-only|non-production-test-seed/)
  }
  const board = await reader.handle({ action: 'benchmarkLeaderboard', lane: '1K-economy' }, false)
  assert.equal(board.release.models[0].modelId, 'gemini-3.1-flash-lite-image')
  const hash = release.samples.find((s) => s.imageHash)!.imageHash!
  save(join(dir, 'public/evidence', hash + '.png'), {})
  await assert.rejects(reader.handle({ action: 'benchmarkCaseEvidence', caseId: 'g01' }, false), /EVIDENCE_HASH/)
})
