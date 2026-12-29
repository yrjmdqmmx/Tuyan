import { markRaster, markSvg } from './figure-export/aigc.cjs'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { figureJournalSnapshot } from './figure-journal.js'
import { inspectJournalExport, inspectJournalFile } from './journal-export.js'
import type { JournalOperation } from '../../../packages/api/src/journal-rules.js'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import type { ExportFigureRequest, ExportFigureResponse, FigureSourceRequest, FigureExportSource } from '../../../packages/types/src/index.js'
import type { JobReadPrincipal } from './server.js'

export class FigureExportError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export interface FigureStorage {
  job(id: string): Promise<any>
  deleted(id: string): Promise<unknown>
  library?: (owner: string, id: string) => Promise<{format: string; base64?: string}>
  readObject(key: string, owner: string): Promise<Buffer>
}

export function mayReadJob(owner: string, principal: JobReadPrincipal) {
  return principal.isAdmin || Boolean(owner && (owner === principal.userId || owner === principal.guestOwner))
}

function directSource(source: FigureExportSource) {
  const fields = {svg:'svg', png:'pngBase64', layered:'layeredDocument'}
  if (!source || !Object.hasOwn(fields, source.kind)) throw new FigureExportError('Invalid figure source')
  const key = fields[source.kind]
  if (!key || !Object.hasOwn(source, key) || Object.keys(source).some(k => k !== key && k !== 'kind'))
    throw new FigureExportError('Invalid figure source')
  return { [key]: (source as any)[key] }
}

// Creation records historically omit jobType. Never infer a stored operation
// from request fields, an image filename, or a standalone library result.
export function figureJobOperation(job: {jobType?: string; job_type?: string}): 'generate' | 'generative-refine' | undefined {
  const kind = job.jobType ?? job.job_type ?? 'generate'
  if (kind === 'generate') return 'generate'
  if (kind === 'refine') return 'generative-refine'
}

export async function resolveSource(input: FigureSourceRequest, principal: JobReadPrincipal, storage: FigureStorage, panel = false) {
  return (await resolveFigureAsset(input, principal, storage, panel)).source
}

export async function resolveFigureAsset(input: FigureSourceRequest, principal: JobReadPrincipal, storage: FigureStorage, panel = false) {
  const keys = ['source','svg','pngBase64','layeredDocument','jobId','resultId'].filter(k => Object.hasOwn(input, k))
  if (keys.length !== 1 || ('candidateId' in input && !('jobId' in input))) throw new FigureExportError('Select exactly one figure source')
  const library = async (owner: string, id: string) => {
    if (!storage.library) throw new FigureExportError('Image library unavailable', 503)
    const row = await storage.library(owner, id)
    if (!row?.base64) throw new FigureExportError('Result unavailable', 404)
    if (row.format === 'svg') return {svg:Buffer.from(row.base64,'base64').toString('utf8')}
    if (row.format === 'png' || panel && ['jpg','jpeg','webp'].includes(row.format)) return {pngBase64:row.base64}
    throw new FigureExportError('Unsupported result image')
  }
  if ('resultId' in input) {
    if (!principal.userId) throw new FigureExportError('Sign in required', 403)
    if (typeof input.resultId !== 'string' || !/^[a-f0-9]{64}$/.test(input.resultId)) throw new FigureExportError('Invalid resultId')
    return {source:await library(principal.userId, input.resultId)}
  }
  if ('jobId' in input) {
    const {jobId, candidateId} = input
    if (typeof jobId !== 'string' || !/^[\w-]{1,120}$/.test(jobId) || !Number.isSafeInteger(candidateId) || candidateId < 0)
      throw new FigureExportError('Invalid candidate reference')
    const job = await storage.job(jobId)
    if (!job || await storage.deleted(jobId)) throw new FigureExportError('Task not found', 404)
    const owner = String(job.userId || job.user_id || '').trim()
    if (!mayReadJob(owner, principal)) throw new FigureExportError('Job access denied', 403)
    const images = job.resultImages || job.result_images || []
    let item = images.find((v: any, i: number) => v && (v.candidateId ?? v.candidate_id ?? i) === candidateId)
    if (panel && 'stageIndex' in input) {
      const index = input.stageIndex
      if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) throw new FigureExportError('Invalid stage')
      const stage = job.stages?.[index]
      if (!stage || (stage.candidateId ?? stage.candidate_id ?? 0) !== candidateId) throw new FigureExportError('Stage unavailable',404)
      item = stage.image
    }
    if (!item) throw new FigureExportError('Result not found', 404)
    let source
    if (item.libraryId || item.library_id) {
      source = await library(owner, item.libraryId || item.library_id)
    } else {
      const key = item.objectKey || item.object_key || item.filename
      if (typeof key !== 'string' || !key.startsWith(jobId + '/') || key.split('/').some(s => !s || !/^[\w.-]+$/.test(s) || s === '.' || s === '..'))
        throw new FigureExportError('Result unavailable', 404)
      const bytes = await storage.readObject(key, owner)
      source = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex')) ||
        panel && (bytes[0] === 0xff || bytes.toString('ascii',0,4) === 'RIFF')
        ? {pngBase64:bytes.toString('base64')} : {svg:bytes.toString('utf8')}
    }
    if (await storage.deleted(jobId)) throw new FigureExportError('Task not found', 404)
    return {source, operation:figureJobOperation(job)}
  }
  if ('source' in input) return {source:directSource(input.source)}
  return {source:{[keys[0]]: (input as any)[keys[0]]}}
}

// Both src/ (tsx) and dist/ (esbuild) contain a sibling figure-export directory.
function workerPath() {
  if (typeof __dirname === 'string') return join(__dirname, 'figure-export/worker.cjs')
  if (import.meta.url.startsWith('file:')) return join(dirname(fileURLToPath(import.meta.url)), 'figure-export/worker.cjs')
  const relative = 'src/figure-export/worker.cjs'
  return join(process.cwd(), existsSync(relative) ? relative : 'apps/paperbanana-api/' + relative)
}
let active = 0
export async function exportFigure(input: ExportFigureRequest, principal: JobReadPrincipal | undefined, storage: FigureStorage): Promise<ExportFigureResponse> {
  if (!principal?.userId && !principal?.guestOwner) throw new FigureExportError('Sign in required', 401)
  return runExport(() => resolveFigureAsset(input, principal, storage), input)
}

type DownloadOptions = {
  format?: string
  auditedDownload?: boolean
  watermarkMode?: 'explicit' | 'none'
  confirmedNoWatermark?: boolean
}

function explicitDownload({watermarkMode = 'none', format, confirmedNoWatermark}: DownloadOptions) {
  if (watermarkMode === 'explicit') {
    if (!format || !['original','png','jpeg','jpg','tiff','svg'].includes(format))
      throw new FigureExportError('Unsupported watermark format')
    return true
  }
  if (watermarkMode !== 'none' || confirmedNoWatermark !== true)
    throw new FigureExportError('DOWNLOAD_CONFIRMATION_REQUIRED')
  return false
}

async function originalFile(source:Record<string,unknown>, produceId:string, explicit:boolean) {
  if (typeof source.svg==='string') {
    const svg=markSvg(source.svg,produceId,explicit)
    return {filename:'tuyan-original.svg',mimeType:'image/svg+xml',base64:Buffer.from(svg).toString('base64')}
  }
  if (typeof source.pngBase64!=='string') throw new FigureExportError('Expected a raster or SVG image')
  if (explicit) return (await runExport(()=>({source}),{format:'original'},produceId,true)).file
  const raster=Buffer.from(source.pngBase64,'base64')
  const format=raster[0]===255 ? 'jpeg' : 'png'
  const base64=markRaster(raster,produceId).toString('base64')
  return {base64,filename:'tuyan-original.'+format,mimeType:'image/'+format}
}

// Called only by the authenticated domestic download path. Bind provenance
// to the resolved job candidate or bytes, never a caller-supplied metadata ID.
export async function domesticExport(body:any, principal:JobReadPrincipal, storage:FigureStorage) {
  if (!principal.userId) throw new FigureExportError('Sign in required',401)
  const explicit = explicitDownload(body)
  const original = body.format === 'original'
  const asset = await resolveFigureAsset(body, {userId:principal.userId}, storage, original)
  const source:Record<string,unknown> = asset.source
  const raster = typeof source.pngBase64==='string' ? Buffer.from(source.pngBase64,'base64') : null
  const assetId = body.savedAsset?.id || body.resultId || createHash('sha256').update(raster ?? JSON.stringify(source)).digest('hex')
  const suffix = body.stageIndex === undefined ? '' : '/stage-'+body.stageIndex
  const origin = body.savedAsset?.origin
  const jobId = body.jobId || origin?.jobId || assetId
  const produceId = body.jobId || origin?.jobId ? jobId+'/'+(body.candidateId ?? origin.candidateId)+suffix : assetId
  const identity = {jobId,assetId,produceId}
  const receipt = explicit ? {watermarkMode:'explicit'} : {identity}
  if (original) return {...receipt,file:await originalFile(source,produceId,explicit)}
  const options = body.format==='jpg' ? {...body,format:'jpeg'} : body
  return {...await runExport(()=>asset,options,produceId,explicit),...receipt}
}

// This entry point has no storage or account principal.
type ExportOptions = Pick<ExportFigureRequest,'format'|'widthMm'|'heightMm'|'dpi'|'background'|'slideLayout'|'stretch'|
  'journalSelection'|'journalId'|'preserveNativePixels'>
type ExportAsset = {source: Record<string,unknown>; operation?:JournalOperation}
export function exportInlineFigure(source: Record<string,unknown>, input: ExportOptions) {
  return runExport(() => ({source}), input)
}

async function runExport(loadSource:()=>ExportAsset|Promise<ExportAsset>, input:ExportOptions | (Omit<ExportOptions,'format'> & {format:'original'}), produceId?:string, explicit=false):Promise<ExportFigureResponse> {
  if (active >= 2) throw new FigureExportError('Figure export busy', 429)
  active++
  try {
    const {format, heightMm, dpi, background, slideLayout, stretch, journalId, journalSelection, preserveNativePixels} = input
    const snapshot = figureJournalSnapshot({journalId, journalSelection, widthMm:input.widthMm})
    const widthMm = input.widthMm ?? snapshot?.selection.widthMm
    const {source, operation} = await loadSource()
    const worker = new Worker(workerPath(), {workerData:{...source, produceId, explicit, format, widthMm, heightMm, dpi, background, slideLayout, stretch, preserveNativePixels},
      execArgv:[], resourceLimits:{maxOldGenerationSizeMb:320, stackSizeMb:4}})
    let result: ExportFigureResponse
    try {
      result = await new Promise<ExportFigureResponse>((resolve, reject) => {
        const timer = setTimeout(() => reject(new FigureExportError('Figure export timed out', 503)), 45000)
        worker.once('message', message => { clearTimeout(timer); if (message.error) reject(new FigureExportError(message.error)); else resolve(message.result) })
        worker.once('error', () => { clearTimeout(timer); reject(new FigureExportError('Export worker failed', 503)) })
        worker.once('exit', () => { clearTimeout(timer); reject(new FigureExportError('Export worker stopped', 503)) })
      })
    } finally { await worker.terminate() }
    if (snapshot && (format === 'png' || format === 'tiff' || format === 'svg')) {
      const bytes = Buffer.from(result.file.base64, 'base64')
      const original = typeof source.pngBase64 === 'string' ? Buffer.from(source.pngBase64, 'base64') :
        typeof source.svg === 'string' ? Buffer.from(source.svg) : undefined
      const conversions = [...result.degradations]
      if (preserveNativePixels) conversions.push('保留原始像素尺寸，密度仅记录排版尺寸。')
      if (format === 'tiff') conversions.push('白底 TIFF（LZW）。')
      result.journalReport = await inspectJournalExport(bytes, snapshot, format, operation,
        original && createHash('sha256').update(original).digest('hex'), conversions)
    }
    return result
  } finally { active-- }
}


// Legacy endpoint: the job, selection and operation must all come from the
// same owned record. Only the server chooses the larger 40 MiB storage budget.
export async function exportJournalFigure(
  body: DownloadOptions & {jobId:string; candidateId:number; userId?:string; flattenWhite?:boolean; download?:boolean},
  storage: FigureStorage
) {
  const jobId = String(body.jobId || '')
  const candidateId = Number(body.candidateId)
  if (!Number.isSafeInteger(candidateId) || candidateId < 0) throw new FigureExportError('Invalid candidateId')
  const job = await storage.job(jobId)
  if (!job || !body.userId || (job.userId ?? job.user_id) !== body.userId) throw new FigureExportError('Task not found', 404)
  const snapshot = job.journalProfile ?? job.generationContext?.journalProfile
  if (!snapshot) throw new FigureExportError('任务没有保存期刊规则；请先选择规则创建任务。')
  const asset = await resolveFigureAsset({jobId,candidateId}, {userId:body.userId}, {...storage,job:async () => job})
  const source: Record<string,unknown> = asset.source
  const bytes = typeof source.pngBase64 === 'string' ? Buffer.from(source.pngBase64, 'base64') : Buffer.from(String(source.svg))
  const produceId = jobId+'/'+candidateId
  const domestic = body.download === true && body.auditedDownload && process.env.SITE_EDITION?.trim() !== 'global'
  const explicit = domestic && explicitDownload(body)
  const marked = domestic ? Buffer.from((await originalFile(source,produceId,!!explicit)).base64,'base64') : bytes
  const {bytes:output,report} = await inspectJournalFile(marked, snapshot, {
    format:body.format, flattenWhite:body.flattenWhite, operation:asset.operation
  })
  const format = report.facts.format
  return {report, ...(explicit ? {watermarkMode:'explicit'} : domestic && {identity:{jobId,produceId,assetId:createHash('sha256').update(bytes).digest('hex')}}), ...(body.download === true && {file:{
    filename:`tuyan-candidate-${candidateId+1}.${format}`,
    mimeType: format === 'svg' ? 'image/svg+xml' : `image/${format}`, base64:output.toString('base64')
  }})}
}
