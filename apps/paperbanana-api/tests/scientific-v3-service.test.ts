import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  PB_SCIENTIFIC_FIGURE_V2,
  SCIENTIFIC_BENCHMARK_IDENTITY,
  sealV3,
  v3Axes,
  V3_REPEATS,
  V3_SLOTS,
  V3_HOLDOUT_SLOTS,
  V3_MODELS,
  v3ProfileId,
  V3_REVIEWERS,
  v3TrackIncludes,
  canonicalHash,
  type V3Sample,
  type V3ReleaseInput,
} from '@paperbanana/benchmark-core'
import { createBenchmarkService } from '../src/benchmark-service.js'
import {
  createFileOnlyV3Service,
  scientificCatalogLifecycle,
  type ScientificV3Oss,
} from '../src/scientific-v3-service.js'

const releaseEnv = ['TUYAN_V3_RELEASE_FILE', 'TUYAN_V3_RELEASE_OSS_KEY', 'TUYAN_V3_RELEASE_HASH']
  .map((key) => [key, process.env[key]] as const)
test.beforeEach(() => {
  for (const [key] of releaseEnv) delete process.env[key]
})
test.afterEach(() => {
  for (const [key, previous] of releaseEnv) {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
})

function fixture(imageHash: string | null = null, reviewProjectCostUsd = 7) {
  const models = V3_MODELS.slice(0, 4).map(v3ProfileId)
  const samples: V3Sample[] = models.flatMap((profileId) =>
    V3_SLOTS.filter((t) => v3TrackIncludes('image_combined', t.kind)).flatMap((t) =>
      (V3_REPEATS.includes(t.id) ? [false, true] : [false]).map((repeat) => ({
        profileId,
        caseId: t.id,
        repeat,
        score: 8,
        objectiveScore: 8,
        visualScore: 8,
        scores: Object.fromEntries(v3Axes(t).map((axis) => [axis, 8])),
        elapsedMs: 33,
        usable: true,
        redLines: [],
        reviewEscalations: 0,
        imageHash: t.id === 'g01' && !repeat ? imageHash : null,
        charges: { officialListPriceUsd: 1, actualApiUsageUsd: 0.8, netCashSpendUsd: null },
      }))
    )
  )
  const data: V3ReleaseInput = {
    samples,
    reviewHash: canonicalHash(1),
    perturbationHash: canonicalHash(2),
    reviewProjectCostUsd,
    commitments: Object.fromEntries(V3_HOLDOUT_SLOTS.map((t) => [t.id, canonicalHash(t.id)])),
    lifecycles: { [models[0]]: 'active', [models[1]]: 'active', [models[2]]: 'retired', [models[3]]: 'withdrawn' },
    boards: V3_MODELS[0].tracks.map((track) => ({
      lane: '2K-standard',
      track,
      diagnostics: {
        alpha: null,
        redLineAgreement: 1,
        sameMinusOther: 0,
        leaveOneOut: V3_REVIEWERS.map((reviewerId) => ({ reviewerId, ranks: [], unchangedRate: 1 })),
      },
    })),
  }
  return sealV3(data)
}
test('v3 four public actions, hash-bound cursors, disabled models, private slots, legacy fallback', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v3-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'release.json')
  const service = createBenchmarkService({
    repository: { latestRelease: async () => null } as any,
    signEvidence: async () => '',
    v3ReleaseFile: file,
  })
  const read = (action: string, extra: Record<string, unknown> = {}) =>
    service.handle({ action: 'benchmark' + action, suiteVersion: 'v3', track: 'image_combined', ...extra }, false)
  assert.equal((await read('Leaderboard', { lane: '1K-economy' })).release, null)
  const release = fixture()
  writeFileSync(file, JSON.stringify(release))
  assert.equal((await read('Leaderboard', { suiteVersion: 'v2' })).release, null)
  const standalone = createFileOnlyV3Service(file)
  assert.equal((await standalone.handle({ action: 'benchmarkLeaderboard' }, false)).schemaVersion, 3)
  assert.equal((await standalone.handle({ action: 'adminBenchmarkPublish' }, true)).code, 404)
  assert.equal((await standalone.handle({ action: 'benchmarkPromptSubmission' }, false)).code, 404)
  assert.equal(
    (await standalone.handle({ action: 'benchmarkLeaderboard', suiteVersion: 'v2' }, false)).release,
    null
  )
  const board = (await read('Leaderboard')).release
  assert.equal(board.models.length, 2)
  assert.equal(board.rawSampleCount, 44)
  assert.equal(board.visibleSampleCount, 28)
  assert.equal(board.releaseHash, release.releaseHash)
  assert.equal((await read('Leaderboard', { includeRetired: true })).release.models.length, 3)
  assert.equal((await read('Leaderboard', { lane: '1K-economy' })).release.models.length, 0)
  assert.equal((await read('Leaderboard', { track: 'vector_code', lane: 'text-code' })).code, 0)
  assert.equal((await read('Leaderboard', { track: 'image_generation', lane: 'text-code' })).code, 400)
  assert.equal((await read('Leaderboard', { track: 'bad' })).code, 400)
  const profile = (await read('ModelProfile', { profileId: board.models[0].profileId })).profile
  assert.equal(profile.evidence.length, 18)
  assert.equal(profile.evidence.filter((r: any) => r.redacted).length, 4)
  assert.equal(profile.cost.costPerUsableFigureUsd.toFixed(2), '0.80')
  const method = await read('Methodology')
  assert.equal(method.suite.cases.length, 30)
  assert.equal(method.suite.cases.filter((r: any) => r.instruction).length, 22)
  assert.equal((await read('CaseEvidence', { caseId: 'g09' })).code, 404)
  const { nextCursor } = await read('CaseEvidence', { caseId: 'g02', limit: 1 })
  assert.ok(nextCursor)
  assert.equal((await read('CaseEvidence', { caseId: 'g02', cursor: nextCursor })).items.length, 1)
  assert.equal((await read('CaseEvidence', { caseId: 'g01', cursor: nextCursor })).code, 409)
  writeFileSync(
    file,
    JSON.stringify(
      sealV3({
        samples: release.samples,
        boards: release.boards,
        commitments: release.commitments,
        lifecycles: release.lifecycles,
        perturbationHash: release.perturbationHash,
        reviewHash: release.reviewHash,
        reviewProjectCostUsd: 105,
      })
    )
  )
  assert.equal((await read('CaseEvidence', { caseId: 'g02', cursor: nextCursor })).code, 409)
  writeFileSync(file, JSON.stringify({ ...release, reviewProjectCostUsd: 1090 }))
  await assert.rejects(read('Leaderboard'), /INVALID_RELEASE/)
})
test('v2 retirement annotation is read-only and respects exact provider', () => {
  const model = Object.freeze({ provider: 'bailian', canonicalModelId: 'qwen-image-max' })
  assert.deepEqual(scientificCatalogLifecycle(model), { catalogLifecycle: 'retired' })
  assert.deepEqual(scientificCatalogLifecycle({ ...model, provider: 'other' }), {})
  assert.deepEqual(scientificCatalogLifecycle({ modelId: 'sourceful/riverflow-v2-pro' }), {})
})

const releaseKey = 'bench/scientific-v3/active/v3-release.json'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const imageHash = createHash('sha256').update(png).digest('hex')
const imageKey = 'bench/scientific-v3/evidence/' + imageHash + '.png'
const board = { action: 'benchmarkLeaderboard' }
const caseQuery = { action: 'benchmarkCaseEvidence', caseId: 'g01' }

function fakeBucket() {
  const state = {
    time: 0,
    bytes: new TextEncoder().encode(JSON.stringify(fixture(imageHash))),
    etag: 'v1',
    acl: 'private',
    image: { size: png.length, mimeType: 'image/png', sha256: imageHash.toUpperCase(), acl: 'default' },
    headError: null as unknown,
    readError: null as unknown,
  }
  const heads: string[] = []
  const reads: [string, number][] = []
  const signed: string[] = []
  const oss: ScientificV3Oss = {
    now: () => state.time,
    async headFile(key) {
      heads.push(key)
      if (state.headError) throw state.headError
      if (key.endsWith('.png')) return state.image
      return { etag: state.etag, size: state.bytes.byteLength, acl: state.acl }
    },
    async readFile(key, limit) {
      reads.push([key, limit])
      if (state.readError) throw state.readError
      return state.bytes
    },
    async signEvidence(key) {
      signed.push(key)
      return 'https://example.invalid/' + key + '?n=' + signed.length
    },
  }
  return { oss, state, heads, reads, signed }
}

function benchmark(v3Oss: ScientificV3Oss, v3ReleaseFile?: string) {
  const lineage = {
    manifestCodeSha: 'a'.repeat(40),
    executionCodeSha: 'b'.repeat(40),
    publicationCodeSha: 'c'.repeat(40),
    legacyRecovery: false,
  }
  const historical = {
    ...SCIENTIFIC_BENCHMARK_IDENTITY,
    ...lineage,
    methodology: lineage,
    profileStatus: 'published',
    suiteHash: PB_SCIENTIFIC_FIGURE_V2.manifestHash,
    models: [],
  }
  const service = createBenchmarkService({
    repository: { latestRelease: async () => ({ ...historical, releaseHash: canonicalHash(historical) }) } as any,
    signEvidence: async () => assert.fail('unexpected v2 evidence'),
    v3Oss,
    v3ReleaseFile,
  })
  return (query: Record<string, unknown> = board) => service.handle(query, false)
}

test('v3 OSS missing release uses v2.5 until TTL, then picks up the upload and bypasses OSS for explicit v2', async () => {
  const { oss, state, heads, reads } = fakeBucket()
  const read = benchmark(oss)
  state.headError = { code: 'NoSuchKey' }
  const fallback = (await read()).release
  assert.equal(fallback.suiteId, SCIENTIFIC_BENCHMARK_IDENTITY.suiteId)
  state.headError = null
  state.time = 29_999
  assert.deepEqual((await read({ ...board, suiteVersion: 'v3' })).release, fallback)
  assert.deepEqual(heads, [releaseKey])
  assert.equal(reads.length, 0)
  state.time++
  const [a, b] = await Promise.all([read(), read()])
  assert.equal(a.schemaVersion, 3)
  assert.deepEqual(a, b)
  assert.deepEqual(heads, [releaseKey, releaseKey])
  assert.deepEqual(reads, [[releaseKey, 16 * 1024 * 1024]])
  state.time += 60_000
  assert.deepEqual((await read({ ...board, suiteVersion: 'v2' })).release, fallback)
  assert.equal(heads.length, 2)
})

test('v3 OSS rechecks etag and size, drops the release and verified evidence on HEAD or GET 404', async () => {
  const { oss, state, heads, reads } = fakeBucket()
  const read = benchmark({ ...oss, missingTtlMs: 10 })
  const first = await read(caseQuery)
  state.time = 59_999
  assert.equal((await read()).releaseHash, first.releaseHash)
  assert.deepEqual(heads, [releaseKey, imageKey])
  state.time++
  await read(caseQuery)
  assert.deepEqual(heads, [releaseKey, imageKey, releaseKey])
  assert.equal(reads.length, 1)
  state.etag = 'v2'
  const changed = fixture(imageHash, 8)
  const size = state.bytes.byteLength
  state.bytes = Buffer.from(JSON.stringify(changed))
  assert.equal(state.bytes.byteLength, size)
  state.time += 60_000
  assert.equal((await read(caseQuery)).releaseHash, changed.releaseHash)
  assert.equal(reads.length, 2)
  assert.equal(heads.filter((k) => k === imageKey).length, 2)
  state.bytes = Buffer.from(JSON.stringify(fixture(imageHash, 100)))
  state.time += 60_000
  assert.equal((await read()).release.reviewProjectCostUsd, 100)
  assert.equal(reads.length, 3)
  await read(caseQuery)
  for (const error of [{ name: 'NoSuchKeyError' }, { status: 404 }, { statusCode: 404 }]) {
    state.time += 60_000
    if ('statusCode' in error) {
      state.etag = 'gone-between-head-and-get'
      state.readError = error
    } else state.headError = error
    assert.equal((await read()).release.suiteId, SCIENTIFIC_BENCHMARK_IDENTITY.suiteId)
    state.headError = state.readError = null
    const before: number = reads.length
    state.time += 10
    await read(caseQuery)
    assert.equal(reads.length, before + 1)
    assert.deepEqual(heads.slice(-2), [releaseKey, imageKey])
  }
})

test('v3 OSS signs public PNGs afresh, shares verification across requests, skips null images and holdouts', async () => {
  const { oss, heads, reads, signed } = fakeBucket()
  const read = benchmark(oss)
  const [page, detail] = await Promise.all([
    read(caseQuery),
    read({ action: 'benchmarkModelProfile', profileId: v3ProfileId(V3_MODELS[0]) }),
  ])
  assert.equal(page.items.length, 2)
  const rows = detail.profile.evidence
  const holdouts = rows.filter((row: V3Sample) => row.caseId === 'g09')
  assert.deepEqual(holdouts, [{ caseId: 'g09', visibility: 'private_holdout', redacted: true }])
  assert.equal(rows.find((row: V3Sample) => row.caseId === 'g02').imageUrl, null)
  const urls = [...page.items, rows.find((row: V3Sample) => row.caseId === 'g01')].map((r) => r.imageUrl)
  assert.ok(urls.every((url) => url.startsWith('https://example.invalid/' + imageKey + '?n=')))
  assert.equal(new Set(urls).size, 3)
  assert.equal((await read({ ...caseQuery, caseId: 'g09' })).code, 404)
  assert.deepEqual(heads, [releaseKey, imageKey])
  assert.deepEqual(signed, [imageKey, imageKey, imageKey])
  assert.equal(reads.length, 1)
})

test('v3 OSS rejects invalid evidence metadata without signing or caching failures', async () => {
  const { oss, state, heads, signed } = fakeBucket()
  const read = benchmark(oss)
  const valid = state.image
  for (const [overrides, error] of [
    [{ sha256: '0'.repeat(64) }, /V3_EVIDENCE_HASH/],
    [{ mimeType: 'image/jpeg' }, /V3_EVIDENCE_MIME/],
    [{ acl: 'public-read' }, /V3_EVIDENCE_ACL/],
    [{ acl: 'public-read-write' }, /V3_EVIDENCE_ACL/],
    [{ size: 0 }, /V3_EVIDENCE_SIZE/],
  ] as const) {
    state.image = { ...valid, ...overrides }
    await assert.rejects(read(caseQuery), error)
  }
  state.headError = Object.assign(Error('missing image'), { status: 404 })
  await assert.rejects(read(caseQuery), /missing image/)
  assert.equal(signed.length, 0)
  state.headError = null
  state.image = { ...valid, sha256: '', acl: 'unavailable' }
  assert.equal((await read(caseQuery)).code, 0)
  assert.equal(heads.filter((key) => key === imageKey).length, 7)
  await assert.rejects(benchmark({ ...oss, signEvidence: async () => 'http://example.invalid/x' })(caseQuery), /V3_EVIDENCE_URL/)
})

test('v3 OSS validates keys before access, supports overrides and enforces the optional release pin', async () => {
  const { oss, heads, reads, signed } = fakeBucket()
  for (const key of [
    '/' + releaseKey, 'bench/scientific-v2/other.json', releaseKey + '.bak', 'bench/scientific-v3/../x.json',
    'bench/scientific-v3/a b.json', 'bench/scientific-v3/control\u0000.json', releaseKey + '\n',
  ]) await assert.rejects(benchmark({ ...oss, releaseKey: key })(), /V3_RELEASE_KEY/)
  for (const prefix of ['bench/other/', 'bench/scientific-v3/../', 'bench/scientific-v3/images'])
    await assert.rejects(benchmark({ ...oss, evidencePrefix: prefix })(), /V3_EVIDENCE_PREFIX/)
  assert.equal(heads.length, 0)
  const envKey = 'bench/scientific-v3/releases/pinned.json'
  process.env.TUYAN_V3_RELEASE_OSS_KEY = envKey
  process.env.TUYAN_V3_RELEASE_HASH = '0'.repeat(64)
  const read = benchmark(oss)
  await assert.rejects(read(), /V3_RELEASE_PIN/)
  process.env.TUYAN_V3_RELEASE_HASH = fixture(imageHash).releaseHash
  assert.equal((await read()).schemaVersion, 3)
  const prefix = 'bench/scientific-v3/images/'
  await benchmark({ ...oss, releaseKey, evidencePrefix: prefix, maxReleaseBytes: 1_000_000 })(caseQuery)
  assert.deepEqual(reads.map(([key]) => key), [envKey, envKey, releaseKey])
  assert.equal(reads[2][1], 1_000_000)
  assert.equal(signed[0], prefix + imageHash + '.png')
})

test('v3 OSS refresh fails closed for access, size, ACL, JSON and verification errors, then recovers', async () => {
  const { oss, state, reads } = fakeBucket()
  await assert.rejects(benchmark({ ...oss, maxReleaseBytes: 32 })(), /V3_RELEASE_SIZE/)
  assert.equal(reads.length, 0)
  const read = benchmark({ ...oss, refreshMs: 5 })
  const original = await read()
  state.time += 5
  state.headError = Object.assign(Error('denied'), { status: 403 })
  await assert.rejects(read(), /denied/)
  state.headError = null
  state.acl = 'public-read'
  await assert.rejects(read(), /V3_RELEASE_ACL/)
  assert.equal(reads.length, 1)
  state.acl = ''
  state.etag = 'v2'
  state.readError = Error('timeout')
  await assert.rejects(read(), /timeout/)
  state.readError = null
  state.bytes = Buffer.from('{')
  await assert.rejects(read(), SyntaxError)
  state.bytes = Buffer.from(JSON.stringify({ ...fixture(), reviewProjectCostUsd: 22 }))
  await assert.rejects(read(), /V3_INVALID_RELEASE/)
  state.bytes = Buffer.from(JSON.stringify(fixture(imageHash, 22)))
  assert.notEqual((await read()).releaseHash, original.releaseHash)
})

test('local v3 file and sibling evidence take priority over OSS, even when the file is missing', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-v3-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { oss, heads, reads, signed } = fakeBucket()
  const path = join(dir, 'release.json')
  process.env.TUYAN_V3_RELEASE_FILE = path
  const read = benchmark(oss)
  assert.equal((await read()).release.suiteId, SCIENTIFIC_BENCHMARK_IDENTITY.suiteId)
  mkdirSync(join(dir, 'evidence'))
  writeFileSync(join(dir, 'evidence', imageHash + '.png'), png)
  writeFileSync(path, JSON.stringify(fixture(imageHash)))
  assert.equal((await read(caseQuery)).items[0].imageUrl, 'data:image/png;base64,' + png.toString('base64'))
  assert.equal((await benchmark(oss, join(dir, 'missing.json'))()).release.suiteId, SCIENTIFIC_BENCHMARK_IDENTITY.suiteId)
  assert.deepEqual([heads, reads, signed], [[], [], []])
})
