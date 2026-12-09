import { EventEmitter } from 'node:events'
import type { Response } from 'express'

const changes = new EventEmitter()
changes.setMaxListeners(0)
const topic = (id: string) => 'job:' + id
export function jobChanged(jobId: string) {
  changes.emit(topic(jobId))
}

// Notify only after the database acknowledged the write. Other processes are
// observed by the stream's bounded fallback timer.
export function publishingJobStore<T extends { updateOne: Function }>(store: T): T {
  return new Proxy(store, {
    get(target, key) {
      if (key !== 'updateOne') {
        const value = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      }
      return async (filter: any, ...args: any[]) => {
        const result = await target.updateOne(filter, ...args)
        if (typeof filter?._id === 'string') jobChanged(filter._id)
        return result
      }
    }
  })
}

export const streamHeaders = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no'
}

export async function streamJob(id: string, response: Response, read: () => Promise<any>) {
  let closed = false,
    running = false,
    pending = false,
    initialized = false
  let revision = '',
    stageCount = 0
  const write = (event: string, job: any) =>
    response.write('event: ' + event + '\ndata: ' + JSON.stringify(job) + '\n\n')
  function close() {
    closed = true
    changes.off(topic(id), schedule)
    clearInterval(poll)
    clearInterval(heartbeat)
    response.off('drain', schedule)
  }
  async function refresh() {
    if (running || closed || response.writableNeedDrain) {
      pending = true
      return
    }
    running = true
    try {
      do {
        pending = false
        const result = await read()
        if (closed) return
        if (result?.code !== 0 || !result.job) {
          if (!initialized) response.status(Number(result?.code) || 503).json(result)
          else response.end()
          close()
          return
        }
        const job = result.job,
          stages = job.stages?.length || 0
        const next = JSON.stringify([
          job.updatedAt,
          job.updated_at,
          job.status,
          stages,
          job.logs?.length,
          job.candidateProgress,
          job.recovery
        ])
        if (!initialized) {
          response.set(streamHeaders)
          write('snapshot', job)
          initialized = true
        } else if (next !== revision) write(stages !== stageCount ? 'stage' : 'update', job)
        revision = next
        stageCount = stages
        if (['succeeded', 'completed', 'failed', 'cancelled', 'canceled'].includes(job.status)) {
          write('done', job)
          response.end()
          close()
          return
        }
      } while (pending && !response.writableNeedDrain)
    } catch {
      if (!closed && !response.headersSent)
        response.status(503).json({ code: 503, error: 'Job stream unavailable' })
      else if (!closed) response.end()
      close()
    } finally {
      running = false
    }
  }
  function schedule() {
    void refresh()
  }
  const poll = setInterval(schedule, 1500)
  const heartbeat = setInterval(() => {
    if (initialized && !closed && !response.writableNeedDrain) response.write(': keepalive\n\n')
  }, 15000)
  changes.on(topic(id), schedule)
  response.on('drain', schedule)
  response.once('close', close)
  await refresh()
}
