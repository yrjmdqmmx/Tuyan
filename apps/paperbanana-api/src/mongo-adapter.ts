import { MongoClient, type Db } from 'mongodb'

type MongoConfig = {
  uri: string
  database: string
}

export type ReconcileExecution = (jobId: string) => Promise<'missing' | 'unchanged' | 'interrupted'>

type MongoClientLike = {
  db(name: string): Db
  connect(): Promise<unknown>
  close(): Promise<unknown>
  startSession?(): any
}

export async function reconcileInterruptedJobs(
  jobs: ReturnType<Db['collection']>,
  reconcileExecution: ReconcileExecution,
  now = new Date(),
): Promise<number> {
  let count = 0
  const active = { status: { $in: ['queued', 'running'] } }
  const candidates = jobs.find({ ...active, $or: [{createdAt: {$lte: now}}, {createdAt: {$exists: false}}] }, {projection: {_id: 1}})
  for await (const job of candidates) {
    // Workflow leases live on the execution, not on the public job. Delegate
    // recovery to the same lease CAS used by on-demand reconciliation.
    const result = await reconcileExecution(String(job._id))
    if (result === 'interrupted') count++
    if (result !== 'missing') continue
    const changed = await jobs.updateOne({ _id: job._id, ...active }, { $set: {
      status: 'failed', error: '服务曾中断，请查看原任务恢复状态；不要直接重复提交。',
      errorCode: 'RUNTIME_INTERRUPTED_REVIEW', retryable: false, completedAt: now, updatedAt: now,
    } })
    count += changed.modifiedCount
  }
  return count
}

export function createMongoAdapter(
  config: MongoConfig,
  dependencies: { client?: MongoClientLike } = {},
) {
  const client = dependencies.client || new MongoClient(config.uri)
  const db = client.db(config.database)

  return {
    db,
    async transaction<T>(work: (session: any) => Promise<T>): Promise<T> {
      if (!client.startSession) throw new Error('IMAGE_LIBRARY_TRANSACTION_REQUIRED')
      const session = client.startSession()
      try {
        return await session.withTransaction(() => work(session), {
          readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
        })
      } finally { await session.endSession() }
    },
    async connect(): Promise<void> {
      await client.connect()
    },
    async probe(): Promise<void> {
      await db.command({ ping: 1 })
    },
    async reconcileInterruptedJobs(reconcile: ReconcileExecution, now = new Date()): Promise<number> {
      return reconcileInterruptedJobs(db.collection('paperbanana_jobs'), reconcile, now)
    },
    async close(): Promise<void> {
      await client.close()
    },
  }
}

export type MongoAdapter = ReturnType<typeof createMongoAdapter>
