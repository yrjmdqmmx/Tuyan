import assert from 'node:assert/strict'
import test from 'node:test'

import { createMongoAdapter, reconcileInterruptedJobs } from '../src/mongo-adapter.js'

test('reconciliation idempotently fails only queued and running jobs without suggesting a fresh retry', async () => {
  const jobs = [
    { _id: 'queued', status: 'queued' },
    { _id: 'running', status: 'running' },
    { _id: 'done', status: 'succeeded' },
    { _id: 'failed', status: 'failed', errorCode: 'OLD_ERROR' },
  ]
  const collection = {
    find: () => jobs.filter(job => ['queued', 'running'].includes(job.status)),
    async updateOne(filter: any, update: any) {
      const job = jobs.find(row => row._id === filter._id && filter.status.$in.includes(row.status))
      if (job) Object.assign(job, update.$set)
      return { modifiedCount: job ? 1 : 0 }
    },
  }
  const now = new Date('2026-08-14T01:02:03.000Z')

  const first = await reconcileInterruptedJobs(collection as any, async () => 'missing', now)
  const second = await reconcileInterruptedJobs(collection as any, async () => 'missing', new Date('2026-08-14T02:00:00.000Z'))

  assert.equal(first, 2)
  assert.equal(second, 0)
  assert.deepEqual(jobs, [
    {
      _id: 'queued',
      status: 'failed',
      error: '服务曾中断，请查看原任务恢复状态；不要直接重复提交。',
      errorCode: 'RUNTIME_INTERRUPTED_REVIEW',
      retryable: false,
      completedAt: now,
      updatedAt: now,
    },
    {
      _id: 'running',
      status: 'failed',
      error: '服务曾中断，请查看原任务恢复状态；不要直接重复提交。',
      errorCode: 'RUNTIME_INTERRUPTED_REVIEW',
      retryable: false,
      completedAt: now,
      updatedAt: now,
    },
    { _id: 'done', status: 'succeeded' },
    { _id: 'failed', status: 'failed', errorCode: 'OLD_ERROR' },
  ])
})

test('Mongo adapter exposes native collection calls without connecting during construction', async () => {
  let connectCount = 0
  const jobsCollection = { findOne: async () => ({ _id: 'job-1' }) }
  const database = {
    collection(name: string) {
      assert.equal(name, 'paperbanana_jobs')
      return jobsCollection
    },
    command: async (command: unknown) => {
      assert.deepEqual(command, { ping: 1 })
      return { ok: 1 }
    },
  }
  const client = {
    db(name: string) {
      assert.equal(name, 'paperbanana_business')
      return database
    },
    async connect() { connectCount += 1 },
    async close() {},
  }

  const adapter = createMongoAdapter(
    { uri: 'mongodb://example.invalid', database: 'paperbanana_business' },
    { client: client as any },
  )

  assert.equal(connectCount, 0)
  assert.equal(adapter.db.collection('paperbanana_jobs'), jobsCollection)
  await adapter.connect()
  await adapter.probe()
  assert.equal(connectCount, 1)
})
