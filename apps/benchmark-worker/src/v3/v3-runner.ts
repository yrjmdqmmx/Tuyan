import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  canonicalHash,
  PB_SCIENTIFIC_FIGURE_V3,
  V3_REPEATS,
  v3ProfileId,
  v3Prompt,
  v3TrackIncludes,
  type V3Case,
  type V3Charges,
  type V3Model,
  type V3Objective,
} from '@paperbanana/benchmark-core'
import { evaluateV3 } from './v3-layer0.js'

export const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
export function atomic(path: string, data: Buffer | string) {
  const tmp = path + '.' + randomUUID()
  writeFileSync(tmp, data, { mode: 0o600, flag: 'wx', flush: true })
  renameSync(tmp, path)
}
export function save(path: string, data: unknown) {
  atomic(path, JSON.stringify(data, null, 2))
}
export function load<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8'))
}
export type V3Job = { id: string; model: V3Model; task: V3Case; repeat: boolean }
export function v3Jobs(models: V3Model[], tasks: V3Case[]): V3Job[] {
  return models.flatMap((model) =>
    tasks
      .filter((t) => model.tracks.some((track) => v3TrackIncludes(track, t.kind)))
      .flatMap((task) =>
        (V3_REPEATS.includes(task.id) ? [false, true] : [false]).map((repeat) => ({
          id: canonicalHash([v3ProfileId(model), task.id, repeat]),
          model,
          task,
          repeat,
        }))
      )
  )
}
export function extractFirstAnswer(raw: string) {
  const match = /^\s*```(?:python|py|svg|xml|json)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(raw)
  return match ? match[1] : raw
}
export type V3Reply = {
  raw: unknown
  rawBytes?: Buffer
  usage?: unknown
  returnedModel?: string
  taskId?: string
  answer?: Buffer | string
  failed?: boolean
  unknown?: boolean
}
export type V3Transport = (job: V3Job, pendingTaskId?: string) => Promise<V3Reply>
type RecordState = {
  status: 'unknown' | 'pending' | 'complete' | 'failed'
  reservation: number
  pendingTaskId?: string
  started: number
  elapsedMs?: number
  answerHash?: string
  usage?: unknown
  returnedModel?: string
  rawHash?: string
}
type Ledger = { binding: string; budget: number; records: Record<string, RecordState> }
export type V3Entry = {
  job: V3Job
  objective: V3Objective
  png?: Buffer
  charges: V3Charges
  elapsedMs: number
  answerHash: string
}
export const noCharges: V3Charges = { officialListPriceUsd: null, actualApiUsageUsd: null, netCashSpendUsd: null }

export class V3Run {
  readonly binding: string
  readonly path: string
  constructor(
    readonly dir: string,
    readonly jobs: V3Job[],
    readonly budget: number,
    readonly seed: string
  ) {
    if (
      !Number.isFinite(budget) ||
      budget < 0 ||
      !jobs.length ||
      new Set(jobs.map((j) => j.id)).size !== jobs.length
    )
      throw Error('V3_RUN_PLAN')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.path = join(dir, 'ledger.json')
    this.binding = canonicalHash([
      PB_SCIENTIFIC_FIGURE_V3,
      jobs.map((j) => [j.id, j.task.commitmentHash ?? null, canonicalHash(v3Prompt(j.task))]),
      sha(seed),
    ])
  }
  ledger() {
    if (!existsSync(this.path)) return { binding: this.binding, budget: this.budget, records: {} } as Ledger
    const ledger = load<Ledger>(this.path)
    if (ledger.binding !== this.binding || ledger.budget !== this.budget) throw Error('V3_PLAN_CHANGED')
    return ledger
  }
  async run(
    ceilings: Record<string, number>,
    transport: V3Transport,
    options?: {
      concurrencyPerProvider?: number
      pollIntervalMs?: number
      maxPollRounds?: number
      skipFrozenUnknown?: boolean
      log?: (line: string) => void
    }
  ) {
    // A local SQLite write lock is released by the OS on process death.
    // JSON checkpoints remain independently readable during a dispatch.
    const lock = new DatabaseSync(this.path + '.lock.sqlite')
    const concurrency = Math.max(1, Math.min(4, options?.concurrencyPerProvider ?? 1))
    const maxRounds = Math.max(1, options?.maxPollRounds ?? 1)
    const pollIntervalMs = Math.max(1000, options?.pollIntervalMs ?? 5000)
    const skipFrozenUnknown = Boolean(options?.skipFrozenUnknown)
    try {
      try {
        lock.exec('BEGIN IMMEDIATE')
      } catch {
        throw Error('V3_RUN_BUSY')
      }
      const ledger = this.ledger()
      const persist = () => save(this.path, ledger)
      const providerByJob = new Map(this.jobs.map((j) => [j.id, j.model.route.provider]))
      const inFlight = new Set<string>()
      const hasUnknownForProvider = (provider: string) =>
        !skipFrozenUnknown &&
        Object.entries(ledger.records).some(
          ([jid, r]) =>
            r.status === 'unknown' && !inFlight.has(jid) && (concurrency === 1 || providerByJob.get(jid) === provider)
        )
      const runOne = async (job: V3Job) => {
        const { id, model } = job,
          folder = join(this.dir, id)
        let state = ledger.records[id]
        if (state && state.status !== 'pending') return
        if (!state) {
          if (hasUnknownForProvider(model.route.provider)) return
          const reservation = ceilings[v3ProfileId(model)]
          const total = Object.values(ledger.records).reduce((n, x) => n + x.reservation, 0)
          if (!Number.isFinite(reservation) || reservation <= 0 || total + reservation > ledger.budget + 1e-10)
            throw Error('V3_BUDGET_STOP')
          mkdirSync(folder, { recursive: true, mode: 0o700 })
          // A crash or lost reply after this fsync freezes this slot, even on restart.
          inFlight.add(id)
          state = ledger.records[id] = { status: 'unknown', reservation, started: Date.now() }
          persist()
        } else {
          inFlight.add(id)
        }
        const pending = state.pendingTaskId
        try {
          const reply = await transport(job, pending)
          state.elapsedMs = Date.now() - state.started
          const raw = reply.rawBytes ?? JSON.stringify(reply.raw)
          if (pending && reply.taskId && pending !== reply.taskId) throw Error('V3_PENDING_MISMATCH')
          if (reply.taskId && !/^[\w-]{1,160}$/.test(reply.taskId)) throw Error('V3_TASK_ID')
          state.rawHash = sha(raw)
          atomic(join(folder, pending ? 'poll.json' : 'raw.json'), raw)
          state.usage = reply.usage ?? state.usage ?? null
          state.returnedModel = reply.returnedModel ?? state.returnedModel
          if (reply.unknown) state.status = 'unknown'
          else if (reply.failed) state.status = 'failed'
          else if (reply.answer !== undefined) {
            const answer = typeof reply.answer === 'string' ? extractFirstAnswer(reply.answer) : reply.answer
            state.answerHash = sha(answer)
            atomic(join(folder, 'answer'), answer)
            state.status = 'complete'
          } else if (reply.taskId) {
            state.pendingTaskId = reply.taskId
            state.status = 'pending'
          } else throw Error('V3_EMPTY_RESPONSE')
        } catch {
          // A failed GET may only poll the already bound task. Never re-submit.
          state.status = pending ? 'pending' : 'unknown'
          inFlight.delete(id)
          persist()
          if (concurrency === 1 && maxRounds === 1) throw Error(pending ? 'V3_POLL_ONLY' : 'V3_UNKNOWN_FROZEN')
          options?.log?.(`[ERR] ${model.route.provider}/${model.exactModel} ${job.task.id}${job.repeat ? ':rep' : ''} -> ${state.status}`)
          return
        }
        inFlight.delete(id)
        persist()
        if (options?.log) {
          const done = Object.values(ledger.records).filter((r) => r.status === 'complete' || r.status === 'failed').length
          options.log(
            `[${done}/${this.jobs.length}] ${model.route.provider}/${model.exactModel} ${job.task.id}${job.repeat ? ':rep' : ''} -> ${state.status} (${state.elapsedMs}ms)`
          )
        }
      }
      for (let round = 0; round < maxRounds; round++) {
        const todo = this.jobs.filter((j) => {
          const s = ledger.records[j.id]
          return !s || s.status === 'pending'
        })
        if (!todo.length) break
        if (round > 0) await new Promise((r) => setTimeout(r, pollIntervalMs))
        if (concurrency === 1 && maxRounds === 1) {
          for (const job of todo) await runOne(job)
        } else {
          const byProvider = new Map<string, V3Job[]>()
          for (const job of todo) {
            const list = byProvider.get(job.model.route.provider) ?? []
            list.push(job)
            byProvider.set(job.model.route.provider, list)
          }
          await Promise.all(
            [...byProvider.entries()].map(async ([provider, queue]) => {
              const provConc = provider === 'bailian' ? Math.min(2, concurrency) : concurrency
              let cursor = 0
              const worker = async () => {
                while (cursor < queue.length) {
                  const job = queue[cursor++]
                  await runOne(job)
                  if (provider === 'bailian') await new Promise((r) => setTimeout(r, 1200))
                }
              }
              await Promise.all(Array.from({ length: Math.min(provConc, queue.length) }, worker))
            })
          )
        }
        const stillPending = Object.values(ledger.records).some((r) => r.status === 'pending')
        const stillUnstarted = this.jobs.some(
          (j) => !ledger.records[j.id] && !hasUnknownForProvider(j.model.route.provider)
        )
        if (!stillPending && !stillUnstarted) break
      }
      return ledger
    } finally {
      lock.close()
    }
  }
  async evaluate() {
    const { records } = this.ledger()
    for (const job of this.jobs) {
      const state = records[job.id]
      if (!state || !['complete', 'failed'].includes(state.status)) continue
      const folder = join(this.dir, job.id)
      const answer = state.status === 'complete' ? readFileSync(join(folder, 'answer')) : Buffer.alloc(0)
      if (state.status === 'complete' && sha(answer) !== state.answerHash) throw Error('V3_ANSWER_HASH')
      const rendered = await evaluateV3(
        job.task,
        job.model.tierLane === 'text-code' ? answer.toString() : answer,
        this.seed
      )
      if (rendered.png) atomic(join(folder, 'render.png'), rendered.png)
      if (rendered.svg) atomic(join(folder, 'render.svg'), rendered.svg)
      save(join(folder, 'l0.json'), {
        answerHash: state.answerHash,
        pngHash: rendered.png && sha(rendered.png),
        objective: rendered.objective,
      })
    }
  }
  entries(charges: Record<string, V3Charges> = {}): V3Entry[] {
    const { records } = this.ledger()
    return this.jobs.map((job) => {
      const state = records[job.id]
      if (!state || !['complete', 'failed'].includes(state.status)) throw Error('V3_UNRESOLVED_SLOT')
      const folder = join(this.dir, job.id)
      const l0 = load<{ objective: V3Objective; answerHash?: string; pngHash?: string }>(join(folder, 'l0.json'))
      if (
        l0.answerHash !== state.answerHash ||
        sha(readFileSync(join(folder, state.pendingTaskId ? 'poll.json' : 'raw.json'))) !== state.rawHash ||
        (state.answerHash && sha(readFileSync(join(folder, 'answer'))) !== state.answerHash)
      )
        throw Error('V3_ARTIFACT_HASH')
      return {
        job,
        objective: l0.objective,
        get png() {
          if (!l0.pngHash) return undefined
          const bytes = readFileSync(join(folder, 'render.png'))
          if (sha(bytes) !== l0.pngHash) throw Error('V3_ARTIFACT_HASH')
          return bytes
        },
        elapsedMs: state.elapsedMs!,
        charges: charges[job.id] ?? noCharges,
        answerHash: state.answerHash ?? state.rawHash!,
      }
    })
  }
}
