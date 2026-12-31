import {MAX_SVG_BYTES, SVG_SIZE_ERROR, validSvgSize} from './svg-source-limit.cjs'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

/** Bounds apply to the exact source and the real raster, never a truncated proxy. */
export const SVG_REVIEW_LIMITS = Object.freeze({
  maxBytes: MAX_SVG_BYTES,
  maxEdge: 4096,
  maxPixels: 8_000_000,
  maxElements: 20_000,
  maxDepth: 64,
  maxAttributes: 80,
  maxExpandedElements: 50_000,
  maxTextCharacters: 100_000,
  maxWasmMemoryBytes: 256 * 1024 * 1024,
  timeoutMs: 15_000,
  maxConcurrent: Math.min(8, Math.max(1, Math.trunc(Number(process.env.PAPERBANANA_SVG_REVIEW_CONCURRENCY)) || 2)),
  maxQueued: 12,
})

export interface SvgReviewRender {
  svg: string
  svgHash: string
  png: Buffer
  pngHash: string
  width: number
  height: number
  codeIssues: string[]
  renderer: string
  localQuality?: {
    checker: string
    scope: string
    status: 'issues_found' | 'uncertain' | 'clear' | 'not_applicable'
    declared: number
    checked: number
    checks: Array<{element:string;position:string;markerId:string;changedPixels:number;status:string}>
    limitations: string[]
  }
  fontInfo: {
    families: string[]
    sha256: Record<string, string>
    requestedFamilies: string[]
  }
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

/** A model's positive verdict cannot override measured local evidence or missing coverage.
 * Preserve its original verdict fields; do not invent a paid revision plan. */
export function applyLocalSvgQuality(decision: {passed:boolean;plan:string;assessment:string}, current: SvgReviewRender) {
  const quality = current.localQuality
  const blocked = quality?.status === 'issues_found' || quality?.status === 'uncertain'
  return {
    ...decision,
    passed: decision.passed && !blocked,
    stopAfterModelPass: decision.passed && blocked,
    localStatus: quality?.status,
    assessment: quality ? JSON.stringify({...JSON.parse(decision.assessment),
      localQuality:quality,svgHash:current.svgHash,pngHash:current.pngHash,
      localAccepted:decision.passed && !blocked}) : decision.assessment,
  }
}

function workerPath(): string {
  // The existing server bundle replaces import.meta.url for benchmark code. CWD
  // roots intentionally come first so CJS/temp fixture bundles use packaged assets.
  const candidates = [
    path.resolve(process.cwd(), 'assets/svg-review/renderer-worker.cjs'),
    path.resolve(process.cwd(), 'apps/paperbanana-api/assets/svg-review/renderer-worker.cjs'),
  ]
  if (import.meta.url?.startsWith('file:')) {
    candidates.push(fileURLToPath(new URL('../assets/svg-review/renderer-worker.cjs', import.meta.url)))
  }
  const located = candidates.find(candidate => existsSync(candidate))
  if (!located) throw new Error('SVG_REVIEW_RUNTIME_UNAVAILABLE: packaged SVG renderer/fonts are missing')
  return located
}

type Job = {
  svg: string
  localQualityChecks: boolean
  resolve: (result: SvgReviewRender) => void
  reject: (error: Error) => void
  timer?: NodeJS.Timeout
}
type Slot = { worker: Worker; filename: string; job?: Job; stopping?: Promise<void> }
const pool = new Set<Slot>()
const queue: Job[] = []

function finish(job: Job, message: any) {
  if (!message?.ok) throw new Error(typeof message?.error === 'string' ? message.error : 'SVG_REVIEW_RENDER_FAILED')
  if (job.localQualityChecks && !['issues_found','uncertain','clear','not_applicable'].includes(message.localQuality?.status))
    throw new Error('SVG_REVIEW_RENDER_FAILED: requested local marker check is missing or invalid')
  const png = Buffer.from(message.png)
  const { width, height, codeIssues, renderer, fontInfo, localQuality } = message
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > SVG_REVIEW_LIMITS.maxEdge || height > SVG_REVIEW_LIMITS.maxEdge
    || width * height > SVG_REVIEW_LIMITS.maxPixels
    || !png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    throw new Error('SVG_REVIEW_RENDER_FAILED: invalid renderer output')
  job.resolve({ svg: job.svg, svgHash: sha256(job.svg), png, pngHash: sha256(png),
    width, height, codeIssues, renderer, fontInfo, ...(localQuality ? { localQuality } : {}) })
}

function retire(slot: Slot, error: Error, replace = true) {
  if (slot.stopping) return slot.stopping
  const job = slot.job
  clearTimeout(job?.timer)
  // Count the slot against capacity until termination completes. An idle
  // startup failure must not create an unbounded respawn loop.
  slot.stopping = slot.worker.terminate().then(() => {
    pool.delete(slot)
    if (replace && job && !closing) {
      try { spawn() } catch { /* dispatch will surface a missing runtime */ }
    }
    job?.reject(error)
    dispatch()
  })
  return slot.stopping
}

function spawn() {
  const filename = workerPath()
  const worker = new Worker(filename, {
    workerData: { limits: SVG_REVIEW_LIMITS },
    resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    execArgv: [],
  })
  const slot: Slot = { worker, filename }
  pool.add(slot)
  worker.on('message', message => {
    if (slot.stopping) return
    const job = slot.job
    if (!job || message?.fatal) {
      void retire(slot, new Error(message?.error || 'SVG_REVIEW_RENDER_FAILED'))
      return
    }
    clearTimeout(job.timer)
    try { finish(job, message) }
    catch (error) { job.reject(error as Error) }
    slot.job = undefined
    worker.unref()
    dispatch()
  })
  worker.on('error', error => {
    const code = (error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY'
      ? 'SVG_REVIEW_RESOURCE_LIMIT' : 'SVG_REVIEW_RENDER_FAILED'
    void retire(slot, new Error(`${code}: ${error.message}`))
  })
  worker.on('exit', code => void retire(slot, new Error(`SVG_REVIEW_RENDER_FAILED: worker exited (${code}) before returning a raster`)))
  worker.unref()
  return slot
}

function dispatch() {
  while (queue.length && !closing) {
    let slot = [...pool].find(s => !s.job && !s.stopping)
    try {
      if (slot && slot.filename !== workerPath()) {
        void retire(slot, new Error('SVG_REVIEW_RUNTIME_UNAVAILABLE'), false)
        continue
      }
      if (!slot && pool.size >= SVG_REVIEW_LIMITS.maxConcurrent) return
      slot ??= spawn()
    } catch (error) {
      const job = queue.shift()!
      clearTimeout(job.timer)
      job.reject(error as Error)
      continue
    }
    const job = slot.job = queue.shift()!
    const assigned = slot
    clearTimeout(job.timer)
    job.timer = setTimeout(() => void retire(assigned,
      new Error('SVG_REVIEW_TIMEOUT: SVG parsing/rendering exceeded 15000ms')), SVG_REVIEW_LIMITS.timeoutMs)
    slot.worker.ref()
    try { slot.worker.postMessage({ svg: job.svg, localQualityChecks: job.localQualityChecks }) }
    catch (error) { void retire(slot, error as Error) }
  }
}

let closing: Promise<void> | undefined
export function closeSvgReviewPool(): Promise<void> {
  if (closing) return closing
  const error = new Error('SVG_REVIEW_CLOSED: renderer pool closed')
  for (const job of queue.splice(0)) { clearTimeout(job.timer); job.reject(error) }
  closing = Promise.all([...pool].map(slot => retire(slot, error, false))).then(() => { closing = undefined })
  return closing
}

/** Does not certify visual quality. codeIssues are structural hints for the critic. */
export async function renderSvgForReview(svg: string, options: {localQualityChecks?:boolean} = {}): Promise<SvgReviewRender> {
  if (!validSvgSize(svg)) throw new Error('SVG_REVIEW_SIZE: ' + SVG_SIZE_ERROR)
  if (closing) await closing
  if (queue.length >= SVG_REVIEW_LIMITS.maxQueued) throw new Error('SVG_REVIEW_BUSY: renderer queue is full')
  return new Promise((resolve, reject) => {
    const job: Job = { svg, localQualityChecks: options.localQualityChecks === true, resolve, reject }
    job.timer = setTimeout(() => {
      const index = queue.indexOf(job)
      if (index >= 0) queue.splice(index, 1)
      reject(new Error('SVG_REVIEW_TIMEOUT: waiting for a renderer slot'))
    }, SVG_REVIEW_LIMITS.timeoutMs)
    queue.push(job)
    dispatch()
  })
}
