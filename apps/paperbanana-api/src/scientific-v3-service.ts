import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { MODEL_AUDIT_DATA } from '../../../packages/api/src/model-audit-data.js'
import {
  V3_IDENTITY,
  V3_TRACKS,
  V3_SCORING,
  V3_SLOTS,
  V3_PUBLIC_CASES,
  canonicalHash,
  verifyV3Release,
  v3Rows,
  v3TrackIncludes,
  v3Prompt,
  type V3Release,
  type V3Sample,
  type V3Track,
  type V3Lane,
} from '@paperbanana/benchmark-core'
type Body = Record<string, any>
const actions = new Set([
  'benchmarkLeaderboard',
  'benchmarkModelProfile',
  'benchmarkMethodology',
  'benchmarkCaseEvidence',
])
// Catalog sync projects config/removed-models.json into this bundled data. A
// route-specific retirement does not withdraw another provider's listing.
const retired = new Set(Object.keys(MODEL_AUDIT_DATA.removed).map((x) => x.toLowerCase()))
const byId = new Set([...retired].map((route) => route.slice(route.indexOf('/') + 1)))
export function scientificCatalogLifecycle(model: Body) {
  const id = String(model.canonicalModelId || model.modelId || '').toLowerCase()
  const provider = String(model.provider || model.primaryAccessProvider || '').toLowerCase()
  return retired.has(id) ||
    retired.has(id.replace(':', '/')) ||
    (provider ? retired.has(provider + '/' + id) : byId.has(id))
    ? { catalogLifecycle: 'retired' as const }
    : {}
}
function suite(release: V3Release) {
  return {
    ...V3_IDENTITY,
    caseCount: V3_SLOTS.length,
    manifestHash: release.suiteHash,
    cases: V3_SLOTS.map((slot) => {
      const task = V3_PUBLIC_CASES.find((t) => t.id === slot.id)
      return task
        ? { ...slot, title: task.title, instruction: v3Prompt(task), rubric: task.rubric, source: task.source }
        : { ...slot, commitmentHash: release.commitments[slot.id] }
    }),
  }
}
export interface ScientificV3Oss {
  headFile(key: string): Promise<{ size: number; etag?: string; mimeType?: string; sha256?: string; acl?: string }>
  readFile(key: string, maxBytes: number): Promise<unknown>
  signEvidence(key: string): Promise<string>
  releaseKey?: string
  evidencePrefix?: string
  now?: () => number
  refreshMs?: number
  missingTtlMs?: number
  maxReleaseBytes?: number
}

type ImageUrl = (hash: string) => Promise<string>

async function evidence(imageUrl: ImageUrl, row: V3Sample) {
  const task = V3_SLOTS.find((t) => t.id === row.caseId)!
  if (task.visibility === 'private_holdout')
    return { caseId: row.caseId, visibility: task.visibility, redacted: true }
  return {
    ...structuredClone(row),
    visibility: task.visibility,
    imageUrl: row.imageHash == null ? null : await imageUrl(row.imageHash),
  }
}

function parseRelease(id: string, json: string, imageUrl: ImageUrl) {
  const release = verifyV3Release(JSON.parse(json))
  if (process.env.TUYAN_V3_RELEASE_HASH && release.releaseHash !== process.env.TUYAN_V3_RELEASE_HASH)
    throw Error('V3_RELEASE_PIN')
  return { id, release, imageUrl, views: new Map<string, ReturnType<typeof v3Rows>>() }
}
type ReleaseCache = ReturnType<typeof parseRelease>

function localReader(path: string) {
  let cached: ReleaseCache | undefined
  const imageUrl: ImageUrl = async (hash) => {
    const png = await readFile(join(dirname(path), 'evidence', hash + '.png'))
    if (
      createHash('sha256').update(png).digest('hex') !== hash ||
      !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    )
      throw Error('V3_EVIDENCE_HASH')
    return 'data:image/png;base64,' + png.toString('base64')
  }
  return async () => {
    try {
      const info = await stat(path)
      const id = [info.ino, info.mtimeMs, info.size, info.ctimeMs].join('-')
      if (cached?.id !== id) cached = parseRelease(id, await readFile(path, 'utf8'), imageUrl)
      return cached
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
}

const allowedAcls = new Set(['', 'default', 'private', 'unavailable'])
function validOssKey(key: string, suffix: string) {
  return key.startsWith('bench/scientific-v3/') && key.endsWith(suffix) && !key.includes('..') && !/[\s\p{Cc}]/u.test(key)
}
function missingObject(error: unknown) {
  const e = error as { code?: string; name?: string; status?: number; statusCode?: number } | null
  return e?.code === 'NoSuchKey' || e?.name === 'NoSuchKeyError' || e?.status === 404 || e?.statusCode === 404
}

// Keep verification state on the release so late HEADs cannot populate the next release's cache.
function ossImageUrl(oss: ScientificV3Oss, prefix: string): ImageUrl {
  const verifiedEvidence = new Set<string>()
  const pending = new Map<string, Promise<void>>()
  async function verify(key: string, hash: string) {
    const meta = await oss.headFile(key)
    if (!(meta.size > 0)) throw Error('V3_EVIDENCE_SIZE')
    if (meta.mimeType !== 'image/png') throw Error('V3_EVIDENCE_MIME')
    if (meta.sha256 && meta.sha256.toLowerCase() !== hash) throw Error('V3_EVIDENCE_HASH')
    if (!allowedAcls.has(meta.acl ?? '')) throw Error('V3_EVIDENCE_ACL')
    verifiedEvidence.add(hash)
  }
  return async (hash) => {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('V3_EVIDENCE_HASH')
    const key = prefix + hash + '.png'
    if (!verifiedEvidence.has(hash)) {
      if (!pending.has(hash)) pending.set(hash, verify(key, hash).finally(() => pending.delete(hash)))
      await pending.get(hash)
    }
    const url = await oss.signEvidence(key)
    if (URL.parse(url)?.protocol !== 'https:') throw Error('V3_EVIDENCE_URL')
    return url
  }
}

function ossReader(oss: ScientificV3Oss) {
  const { now = () => Date.now(), refreshMs = 60_000, missingTtlMs = 30_000, maxReleaseBytes = 16 * 1024 * 1024 } = oss
  const releaseKey = oss.releaseKey ?? process.env.TUYAN_V3_RELEASE_OSS_KEY ?? 'bench/scientific-v3/active/v3-release.json'
  const prefix = oss.evidencePrefix ?? 'bench/scientific-v3/evidence/'
  let cached: ReleaseCache | null | undefined
  let lastCheckAt = 0
  let checking: Promise<ReleaseCache | null> | undefined

  async function refresh() {
    if (!validOssKey(releaseKey, '.json')) throw Error('V3_RELEASE_KEY')
    if (!validOssKey(prefix, '/')) throw Error('V3_EVIDENCE_PREFIX')
    try {
      const meta = await oss.headFile(releaseKey)
      if (!(meta.size > 0 && meta.size <= maxReleaseBytes)) throw Error('V3_RELEASE_SIZE')
      if (!allowedAcls.has(meta.acl ?? '')) throw Error('V3_RELEASE_ACL')
      const id = [meta.etag, meta.size].join(':')
      if (cached?.id !== id) {
        const bytes = await oss.readFile(releaseKey, maxReleaseBytes)
        if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxReleaseBytes)
          throw Error('V3_RELEASE_BYTES')
        cached = parseRelease(id, new TextDecoder('utf-8', { fatal: true }).decode(bytes), ossImageUrl(oss, prefix))
      }
    } catch (error) {
      if (!missingObject(error)) throw error
      cached = null
    }
    lastCheckAt = now()
    return cached
  }

  return async () => {
    if (cached !== undefined && now() - lastCheckAt < (cached === null ? missingTtlMs : refreshMs)) return cached
    checking ??= refresh().finally(() => { checking = undefined })
    return checking
  }
}

const invalid = { code: 400, error: 'Invalid benchmark v3 query' }
export function createScientificV3Reader(path = process.env.TUYAN_V3_RELEASE_FILE, oss?: ScientificV3Oss) {
  const readRelease = path ? localReader(path) : oss ? ossReader(oss) : undefined
  return async function scientificV3(body: Body): Promise<Body | null> {
    if (
      !actions.has(body.action) ||
      body.suiteVersion === 'v2' ||
      (body.suiteVersion === undefined && ['1K-standard', '4K-standard', 'provider-default'].includes(body.lane))
    )
      return null
    if (body.suiteVersion !== undefined && body.suiteVersion !== 'v3') return invalid
    const current = await readRelease?.()
    if (!current) return null
    const { release, views, imageUrl } = current
    const track: V3Track = body.track ?? 'image_generation'
    if (
      !V3_TRACKS.includes(track) ||
      (body.includeRetired !== undefined && typeof body.includeRetired !== 'boolean') ||
      (body.lane !== undefined &&
        !(track === 'vector_code' ? ['text-code', '2K-standard', '1K-economy'] : ['2K-standard', '1K-economy']).includes(
          body.lane
        ))
    )
      return invalid
    const lane: V3Lane = track === 'vector_code' ? 'text-code' : (body.lane ?? '2K-standard')
    const key = canonicalHash([release.releaseHash, track, lane, !!body.includeRetired])
    if (!views.has(key)) views.set(key, v3Rows(release, track, lane, !!body.includeRetired))
    const models = views.get(key)!
    const common = {
      ...V3_IDENTITY,
      suiteVersion: 'v3',
      releaseHash: release.releaseHash,
      suiteHash: release.suiteHash,
      track,
      lane,
    }
    const counts = {
      rawSampleCount: models.reduce((n, m) => n + m.rawSampleCount, 0),
      visibleSampleCount: models.reduce((n, m) => n + m.visibleSampleCount, 0),
      sampleCount: models.reduce((n, m) => n + m.sampleCount, 0),
    }
    const meta = { ...common, ...counts, reviewProjectCostUsd: release.reviewProjectCostUsd }
    if (body.action === 'benchmarkLeaderboard')
      return { code: 0, ...common, release: { ...meta, models: structuredClone(models) } }
    const cases = suite(release).cases.filter((t) => v3TrackIncludes(track, t.kind))
    if (body.action === 'benchmarkMethodology') {
      const board = release.boards.find((b) => b.track === track && b.lane === lane)
      const diagnostics = board && structuredClone(board.diagnostics)
      if (diagnostics)
        for (const result of diagnostics.leaveOneOut)
          result.ranks = result.ranks.filter((r) => models.some((m) => m.profileId === r.profileId))
      return {
        code: 0,
        ...meta,
        suite: suite(release),
        scoring: V3_SCORING,
        methodology: {
          ...common,
          diagnostics,
          perturbationHash: release.perturbationHash,
          reviewHash: release.reviewHash,
        },
      }
    }
    if (body.action === 'benchmarkModelProfile') {
      if (!body.profileId && !body.modelId) return invalid
      const profile = models.find((m) =>
        body.profileId
          ? m.profileId === body.profileId
          : m.modelId === body.modelId && (!body.provider || m.provider === body.provider)
      )
      if (!profile) return { code: 404, error: 'Benchmark profile not found' }
      const items = release.samples.filter(
        (r) => r.profileId === profile.profileId && !r.repeat && cases.some((t) => t.id === r.caseId)
      )
      return {
        code: 0,
        ...common,
        profile: {
          ...structuredClone(profile),
          release: meta,
          cases,
          evidence: await Promise.all(items.map((r) => evidence(imageUrl, r))),
        },
      }
    }
    const task = cases.find((t) => t.id === body.caseId && t.visibility === 'public')
    if (!task) return { code: 404, error: 'Benchmark case not found' }
    const page = models.map((m) => ({
      model: m,
      row: release.samples.find((r) => !r.repeat && r.caseId === task.id && r.profileId === m.profileId)!,
    }))
    const limit = Math.min(30, Math.max(1, Number.isSafeInteger(body.limit) ? body.limit : 12))
    const cursor = (offset: number) =>
      Buffer.from(JSON.stringify({ releaseHash: release.releaseHash, key, caseId: task.id, offset })).toString(
        'base64url'
      )
    let start = 0
    if (body.cursor !== undefined && body.cursor !== null && body.cursor !== '') {
      if (typeof body.cursor !== 'string' || body.cursor.length > 512) return invalid
      try {
        start = JSON.parse(Buffer.from(body.cursor, 'base64url').toString()).offset
      } catch {
        return invalid
      }
      if (!Number.isSafeInteger(start) || start < 0 || start >= page.length || cursor(start) !== body.cursor)
        return { code: 409, error: 'Benchmark cursor expired' }
    }
    return {
      code: 0,
      ...common,
      case: task,
      rawSampleCount: release.samples.filter(
        (s) => s.caseId === task.id && models.some((m) => m.profileId === s.profileId)
      ).length,
      visibleSampleCount: page.length,
      items: await Promise.all(
        page
          .slice(start, start + limit)
          .map(async ({ row, model }) => ({ ...(await evidence(imageUrl, row)), model: structuredClone(model) }))
      ),
      nextCursor: start + limit < page.length ? cursor(start + limit) : null,
    }
  }
}
// Local read-only mode needs no benchmark MongoDB, OSS or operator configuration.
export function createFileOnlyV3Service(path: string) {
  const reader = createScientificV3Reader(path)
  return {
    async handle(body: Body, _isAdmin: boolean): Promise<Body> {
      const result = await reader(body)
      if (result) return result
      if (body.action === 'benchmarkLeaderboard') return { code: 0, release: null }
      return { code: 404, error: 'Benchmark release unavailable' }
    },
  }
}
