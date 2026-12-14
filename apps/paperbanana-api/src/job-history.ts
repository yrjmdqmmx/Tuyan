import type { Db, Document } from 'mongodb'

export const legacyReferenceLimitLog = 'ERROR: 本次图像分析输入超过图研的 8 张组合上限。'

function projectFields(path: string, fields: string[]) {
  return Object.fromEntries(fields.map(field => [field, path + '.' + field]))
}

// Reviews can contain every intermediate version. Keep the visible verdict,
// including legacy plain-text reviews, alongside the downloadable asset.
const resultImages = { $map: {
  input: { $ifNull: ['$resultImages', []] }, as: 'image',
  in: {
    ...projectFields('$$image', [
      'filename', 'objectKey', 'object_key', 'url', 'storage', 'candidateId', 'candidate_id',
      'libraryId', 'library_id', 'storageStatus', 'storageError', 'storage_error',
      'mimeType', 'mime_type', 'size', 'journalCheck',
    ]),
    review: { $cond: [{ $eq: [{ $type: '$$image.review' }, 'object'] },
      projectFields('$$image.review', ['status', 'mode', 'note', 'roundsUsed', 'limit', 'deliveredVersion', 'displayBackground']),
      '$$image.review',
    ] },
  },
} }

// Refine records also carry their frozen snapshot under generationContext.
// Keep the complete top-level ZIP evidence, legacy-only and divergent copies.
// Project the parent conditionally so ordinary jobs don't gain a new context.
const generationContext = { $cond: [
  { $eq: [{ $type: '$generationContext' }, 'object'] },
  {
    ...projectFields('$generationContext', ['figureTypeId', 'journalSelection', 'sourceContentType']),
    journalProfile: { $cond: [
      { $and: [
        { $eq: [{ $type: '$journalProfile' }, 'object'] },
        { $eq: ['$journalProfile', '$generationContext.journalProfile'] },
      ] },
      '$$REMOVE', '$generationContext.journalProfile',
    ] },
    materialFiles: { $cond: [
      { $isArray: '$generationContext.materialFiles' },
      { $map: {input:'$generationContext.materialFiles', as:'file', in:{id:'$$file.id'}} },
      '$$REMOVE',
    ] },
  },
  '$$REMOVE',
] }

// JobTable counts stages and its ZIP includes stage images. Neither it nor
// workspace history needs the planning/review transcripts or material reads.
const projection = {
  _id: 1, userId: 1, user_id: 1, userEmail: 1, user_email: 1, sourceTaskId: 1,
  createdAt: 1, updatedAt: 1, startedAt: 1, completedAt: 1,
  status: 1, recovery: 1, failure: 1, error: 1, providerCalls: 1, plusBilling: 1,
  clientPlatform: 1, client_platform: 1, jobType: 1, taskName: 1, configurationMode: 1,
  provider: 1, modelRoutes: 1, routingMode: 1, modelRoutingSource: 1, providerRegions: 1,
  mainModelName: 1, imageModelName: 1, referenceVisionModelName: 1, visionMode: 1,
  methodContent: 1, negativePrompt: 1, negative_prompt: 1, caption: 1, infographicCategory: 1,
  journalSelection: 1, journalProfile: 1, figureTypeId: 1, generationContext, sourceContentType: 1,
  'materialFiles.id': 1, referenceImages: 1, resultImages, outputFormat: 1,
  aspectRatio: 1, imageSize: 1, numCandidates: 1, maxCriticRounds: 1, promptCharCount: 1,
  pipelineMode: 1, retrievalSetting: 1, manualReferenceIds: 1, criticMode: 1,
  referenceImageMode: 1, referenceImageModeUsed: 1, imageRefineMode: 1, imageRefineReason: 1,
  refineMode: 1, refineReason: 1, 'stages.id': 1, 'stages.type': 1, 'stages.image': 1,
  logs: { $slice: [{ $ifNull: ['$logs', []] }, -10] },
  historyReferenceLimit: { $cond: [
    { $eq: ['$status', 'failed'] }, { $in: [legacyReferenceLimitLog, { $ifNull: ['$logs', []] }] }, false,
  ] },
}

type Boundary = { createdAt: Date | string | number | null; id: string }

function encodeCursor({ createdAt, id }: Boundary) {
  const type = createdAt === null ? 'null' : createdAt instanceof Date ? 'date' : typeof createdAt
  return Buffer.from(JSON.stringify([1, type, createdAt, id])).toString('base64url')
}

function decodeCursor(value: unknown): Boundary | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(value)) return null
  try {
    const tuple = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    if (!Array.isArray(tuple) || tuple.length !== 4) return null
    const [version, type, time, id] = tuple
    if (version !== 1 || typeof id !== 'string' || !id.length || id.length > 200 || /[\u0000-\u001f]/.test(id)) return null
    let createdAt: Boundary['createdAt']
    if (type === 'date' && typeof time === 'string' && Number.isFinite(Date.parse(time))) createdAt = new Date(time)
    else if (type === 'number' && Number.isFinite(time)) createdAt = time
    else if (type === 'string' && typeof time === 'string' && Number.isFinite(Date.parse(time))) createdAt = time
    else if (type === 'null' && time === null) createdAt = null
    else return null
    const boundary = { createdAt, id }
    return encodeCursor(boundary) === value ? boundary : null
  } catch {
    return null
  }
}

type Position = { error: string } | { offset: number; boundary: Boundary | null }

export function historyPosition(input: { cursor?: unknown; offset?: unknown }): Position {
  const rawOffset = input.offset || 0
  if (typeof rawOffset === 'object' && input.cursor !== undefined) return { error: 'Invalid history offset' }
  const offset = Number(rawOffset)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return { error: 'Invalid history offset' }
  if (input.cursor === undefined) return { offset, boundary: null }
  const boundary = decodeCursor(input.cursor)
  if (!boundary || offset !== 0) return { error: 'Invalid history cursor' }
  return { offset, boundary }
}

export async function ensureJobHistoryIndexes(db: Db) {
  const jobs = db.collection('paperbanana_jobs')
  await jobs.createIndex({ userId: 1, createdAt: -1, _id: -1 })
  await jobs.createIndex({ user_id: 1, createdAt: -1, _id: -1 }, { sparse: true })
  await jobs.createIndex({ 'materialCleanup.status': 1 }, { partialFilterExpression: { 'materialCleanup.status': 'pending' } })
  const deletions = db.collection('paperbanana_task_deletions')
  await deletions.createIndex({ userId: 1 })
  await deletions.createIndex({ jobId: 1 })
}

export async function readJobHistory(db: Db, userId: string, owner: Document, body: {
  cursor?: unknown; offset?: number; limit?: number
}) {
  const position = historyPosition(body)
  if ('error' in position) return position
  const { offset, boundary } = position
  const limit = Math.min(200, Math.max(1, Number(body.limit || 50) || 1))
  const purged = await db.collection('paperbanana_task_deletions').find({ userId }, { projection: { _id: 0, jobId: 1 } }).toArray()
  const query: Document = { ...owner, _id: { $nin: purged.map(marker => marker.jobId) } }
  if (boundary) {
    const tie = { createdAt: boundary.createdAt, _id: { $lt: boundary.id } }
    // Mongo range predicates are type-bracketed. Include lower supported BSON
    // types explicitly to preserve the historical Date > string > number > null order.
    const time = boundary.createdAt
    const lower: Document[] = [{ createdAt: null }]
    if (time instanceof Date || typeof time === 'string') lower.push({ createdAt: { $type: 'number' } })
    if (time instanceof Date) lower.push({ createdAt: { $type: 'string' } })
    query.$and = [time === null ? tie : { $or: [tie, { createdAt: { $lt: time } }, ...lower] }]
  }
  const rows = await db.collection<{ _id: string; createdAt?: Boundary['createdAt'] }>('paperbanana_jobs')
    .find(query, { projection }).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(limit + 1).toArray()
  const hasMore = rows.length > limit
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    rows: page, hasMore,
    nextOffset: hasMore && !boundary ? offset + limit : null,
    nextCursor: hasMore && last ? encodeCursor({ createdAt: last.createdAt ?? null, id: last._id }) : null,
  } as const
}
