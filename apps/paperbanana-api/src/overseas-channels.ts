import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  OVERSEAS_IMAGE_ENDPOINT, OVERSEAS_TEXT_ENDPOINT, parseRunwareImageReceipt, parseZenMuxChatReceipt,
  resolveOverseasImageModel, resolveOverseasTextModel, runwareDimensionsFor,
  type RunwareReceipt, type ZenMuxReceipt,
} from '../../../packages/api/src/overseas-channels.mjs'
import { referenceSubmissionPolicy } from '../../../packages/api/src/reference-upload.js'
import { readResponseWithLimit } from './bounded-asset-read.js'
import type { UniversalTransport } from './universal-transport.js'

type ChannelIO<Receipt> = {
  fetch(url:string, init:RequestInit): Promise<Response>
  record(receipt:Receipt): Promise<void>
}
type ChatInput = {
  model:string; apiKey:string; prompt:string; system?:string; images?:string[]
  maxTokens?:number; allowSmallMaxTokensForProbe?:boolean; signal?:AbortSignal
}
type ImageInput = {
  model:string; apiKey:string; prompt:string; kind?:'generate'|'edit'; referenceImages?:string[]; maskImage?:string
  imageSize?:string; aspectRatio?:string; outputFormat?:string; deliveryMethod?:'sync'|'async'; signal?:AbortSignal
}
type RunwareCheckpoint = {provider:'runware'; modelId:string; taskUUID:string}
type ImageIO = ChannelIO<RunwareReceipt> & {
  // Scoped to one workflow step. The journal must durably claim a fresh step
  // before resolving checkpoint, and reject competing writes to that step.
  pending(): Promise<RunwareCheckpoint|undefined>
  checkpoint(value:RunwareCheckpoint): Promise<void>
  assets: Pick<UniversalTransport,'request'>
  pollIntervalMs?:number
}

function invalid(message:string): never {
  throw Object.assign(new Error(message), {requestState:'not_sent', localInputFailure:true})
}
function validateCall(input:{apiKey:string; prompt:string; signal?:AbortSignal}) {
  if (typeof input.apiKey !== 'string' || !input.apiKey || /[^A-Za-z0-9._~+/=-]/.test(input.apiKey)) invalid('OVERSEAS_INVALID_API_KEY')
  if (typeof input.prompt !== 'string' || !input.prompt.trim()) invalid('OVERSEAS_EMPTY_PROMPT')
  if (input.signal?.aborted) invalid('OVERSEAS_ABORTED')
}

const inlineImage = /^data:image\/(?:png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/
export function isDataImage(value:unknown) {
  if (typeof value !== 'string') return false
  const payload = inlineImage.exec(value)?.[1]
  if (!payload) return false
  return Buffer.from(payload, 'base64').toString('base64') === payload
}
function isStrictHttps(value:unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('https://') || /[\s\\\x00-\x1f\x7f]/.test(value)) return false
  try {
    const url = new URL(value)
    return Boolean(url.hostname) && !url.username && !url.password && !value.slice(8).split(/[/?#]/,1)[0].includes('@')
      && value[8] !== '/'
  } catch { return false }
}
async function providerJson(response:Response) {
  const bytes = await readResponseWithLimit(response, 8 * 1024 * 1024, 'Overseas channel JSON')
  // JSON numbers near the safe nano-USD boundary can lose decimal digits even
  // before the receipt parser runs. Keep the original numeric cost token.
  return JSON.parse(bytes.toString('utf8'), (key, value, context?:{source?:string}) =>
    key === 'cost' && typeof value === 'number' ? context?.source ?? value : value)
}
function post(io:Pick<ChannelIO<unknown>,'fetch'>, url:string, apiKey:string, body:string, signal:AbortSignal) {
  return io.fetch(url, {method:'POST', headers:{Authorization:'Bearer ' + apiKey, 'Content-Type':'application/json'},
    body, redirect:'error', signal})
}
function httpError(provider:string, status:number) {
  return Object.assign(new Error(provider + ' HTTP ' + status), {status, requestState:status >= 400 && status < 500 ? 'rejected' : 'unknown'})
}
function deadline(ms:number, signal?:AbortSignal) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([timeout, signal]) : timeout
}

export async function callZenMuxChat(input:ChatInput, io:ChannelIO<ZenMuxReceipt>) {
  const model = resolveOverseasTextModel(input.model)
  validateCall(input)
  const images = input.images ?? []
  if (!Array.isArray(images) || !images.every(isDataImage)) invalid('ZENMUX_INLINE_IMAGE_REQUIRED')
  const requested = input.maxTokens ?? 8192
  if (!Number.isSafeInteger(requested) || requested < 1) invalid('ZENMUX_INVALID_MAX_TOKENS')
  const floor = input.allowSmallMaxTokensForProbe === true ? 1 : model.minMaxTokens ?? 1
  const content = images.length ? [{type:'text', text:input.prompt}, ...images.map(url => ({type:'image_url', image_url:{url}}))] : input.prompt
  const body = {model:model.modelId, stream:false, max_tokens:Math.max(floor, Math.min(32768,requested)),
    messages:[...(input.system ? [{role:'system', content:input.system}] : []), {role:'user', content}]}
  const payload = JSON.stringify(body)
  if (Buffer.byteLength(payload) > referenceSubmissionPolicy('zenmux', model.modelId).requestMaxBytes) invalid('ZENMUX_REQUEST_TOO_LARGE')
  const response = await post(io, OVERSEAS_TEXT_ENDPOINT, input.apiKey, payload, deadline(180000, input.signal))
  let data
  try { data = await providerJson(response) } catch (error) {
    if (!response.ok) throw httpError('ZenMux', response.status)
    throw error
  }
  const receipt = parseZenMuxChatReceipt(model.modelId, data)
  if (response.ok || data?.usage) await io.record(receipt)
  if (!response.ok) throw httpError('ZenMux', response.status)
  const choice = data?.choices?.[0]
  const text = choice?.message?.content
  if (choice?.finish_reason !== 'stop' || typeof text !== 'string' || !text.trim()) {
    throw Object.assign(new Error('ZENMUX_INCOMPLETE_OUTPUT'), {requestState:'unknown'})
  }
  const reasoning = choice.message.reasoning_content ?? choice.message.reasoning
  return {text, reasoning:typeof reasoning === 'string' ? reasoning : '', receipt, rawModel:typeof data.model === 'string' ? data.model : null}
}

export const runwareTaskUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function runwareSource(value:unknown) {
  return typeof value === 'string' && (runwareTaskUuid.test(value) || isStrictHttps(value) || isDataImage(value))
}
export function runwareInferenceBody(input:Omit<ImageInput,'apiKey'>) {
  const model = resolveOverseasImageModel(input.model)
  const referenceImages = input.referenceImages ?? []
  if (!Array.isArray(referenceImages) || referenceImages.length > model.maxReferenceImages || !referenceImages.every(runwareSource)) invalid('RUNWARE_INVALID_REFERENCES')
  const kind = input.kind ?? (referenceImages.length ? 'edit' : 'generate')
  if (kind !== 'generate' && kind !== 'edit') invalid('RUNWARE_INVALID_OPERATION')
  if (kind === 'edit' && (model.generateOnly || !referenceImages.length)) invalid('RUNWARE_EDIT_UNSUPPORTED')
  if (input.maskImage !== undefined && (
    !model.supportsMask || !referenceImages.length || !runwareSource(input.maskImage)
    || (model.maxMaskReferenceImages !== undefined && referenceImages.length > model.maxMaskReferenceImages)
  )) invalid('RUNWARE_INVALID_MASK')
  const imageSize = input.imageSize ?? model.generateSizes[0]
  if (!(kind === 'edit' || referenceImages.length ? model.editSizes : model.generateSizes).includes(imageSize)) invalid('RUNWARE_UNSUPPORTED_SIZE')
  const explicitRatio = input.aspectRatio && input.aspectRatio !== 'auto' ? input.aspectRatio : null
  const dimensions = runwareDimensionsFor(model, explicitRatio ?? '1:1', imageSize)
  const deliveryMethod = input.deliveryMethod ?? 'async'
  if (deliveryMethod !== 'async' && deliveryMethod !== 'sync') invalid('RUNWARE_INVALID_DELIVERY')
  const outputFormat = input.outputFormat ?? model.outputFormat ?? 'PNG'
  if (model.outputFormat ? outputFormat !== model.outputFormat : !['PNG','JPG','WEBP',...(model.supportsSvg ? ['SVG'] : [])].includes(outputFormat)) invalid('RUNWARE_INVALID_OUTPUT_FORMAT')
  return {
    taskType:'imageInference', model:model.modelId, positivePrompt:input.prompt, outputType:'URL', outputFormat,
    deliveryMethod, numberResults:1, includeCost:true, ...(model.supportsUsage ? {includeUsage:true} : {}),
    ...(model.sizeMode === 'resolution' && !explicitRatio ? {resolution:imageSize} : dimensions),
    ...(referenceImages.length ? {inputs:{referenceImages, ...(input.maskImage ? {maskImage:input.maskImage} : {})}} : {}),
  }
}
function runwareResult(data:any, taskUUID:string) {
  if (data?.errors?.length || data?.error) throw new Error('RUNWARE_TASK_FAILED')
  if (!Array.isArray(data?.data)) throw new Error('RUNWARE_INVALID_RESPONSE')
  const row = data.data.find((item:any) => item?.taskUUID === taskUUID)
  if (!row && data.data.some((item:any) => item?.taskUUID || item?.imageURL)) throw new Error('RUNWARE_TASK_MISMATCH')
  if (row?.error || ['failed','error','cancelled','canceled'].includes(row?.status)) throw new Error('RUNWARE_TASK_FAILED')
  return row?.status !== 'processing' && row?.imageURL ? row : null
}

export async function callRunwareOverseasImage(input:ImageInput, io:ImageIO) {
  validateCall(input)
  const body = runwareInferenceBody(input)
  const previous = await io.pending()
  if (previous && (previous.provider !== 'runware' || previous.modelId !== body.model || !runwareTaskUuid.test(previous.taskUUID))) invalid('RUNWARE_CHECKPOINT_MISMATCH')
  const taskUUID = previous?.taskUUID ?? randomUUID()
  const signal = deadline(600000, input.signal)
  const request = async (task:{taskType:string; taskUUID:string}) => {
    const response = await post(io, OVERSEAS_IMAGE_ENDPOINT, input.apiKey, JSON.stringify([task]), signal)
    if (!response.ok) {
      await response.body?.cancel()
      throw httpError('Runware', response.status)
    }
    return runwareResult(await providerJson(response), taskUUID)
  }

  let row
  let polling = Boolean(previous)
  if (!previous) await io.checkpoint({provider:'runware', modelId:body.model, taskUUID})
  try {
    signal.throwIfAborted()
    if (!previous) row = await request({...body, taskUUID})
    polling = true
    while (!row) {
      signal.throwIfAborted()
      row = await request({taskType:'getResponse', taskUUID})
      if (!row) await delay(io.pollIntervalMs ?? 1500, undefined, {signal})
    }
  } catch (error) {
    if (error instanceof Error && ['RUNWARE_TASK_FAILED','RUNWARE_TASK_MISMATCH'].includes(error.message)) throw error
    // A rejected poll says nothing about whether the original inference was billed.
    if (!polling && ['rejected','not_sent'].includes((error as {requestState?:string})?.requestState ?? '')) throw error
    throw Object.assign(new Error('RUNWARE_RESULT_PENDING', {cause:error}), {taskUUID, pollOnly:true, recoveryAction:'resume', requestState:'unknown'})
  }
  const receipt = parseRunwareImageReceipt(body.model, row)
  if (!isStrictHttps(row.imageURL)) {
    await io.record({...receipt, imageURL:null})
    throw new Error('RUNWARE_INVALID_IMAGE_URL')
  }
  await io.record(receipt)
  // Use the bounded, DNS-pinned asset transport, without inference headers or credentials.
  let image
  try {
    image = await io.assets.request({url:row.imageURL, method:'GET', kind:'asset', maxResponseBytes:64 * 1024 * 1024, signal})
    if (image.status < 200 || image.status >= 300 || !image.bytes.length) throw new Error('Empty or unavailable image')
  } catch (cause) {
    throw Object.assign(new Error('RUNWARE_IMAGE_DOWNLOAD_FAILED', {cause}), {taskUUID, pollOnly:true, recoveryAction:'resume', requestState:'unknown'})
  }
  const mimeType = image.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!mimeType || !['image/png','image/jpeg','image/webp','image/svg+xml'].includes(mimeType)) throw new Error('RUNWARE_INVALID_IMAGE_TYPE')
  return {imageURL:row.imageURL as string, bytes:Buffer.from(image.bytes), mimeType, receipt}
}
