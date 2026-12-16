import { readFileSync } from 'node:fs'
import { Agent } from 'undici'
import { renderSvgForReview } from '../../../paperbanana-api/src/svg-review.js'
import { readV3Source, v3Prompt, type V3Model } from '@paperbanana/benchmark-core'
import { resolveImageSize } from '../../../../packages/types/src/image-size-contract.js'
import {
  BAILIAN_ASYNC_IMAGE_URL,
  BAILIAN_MULTIMODAL_URL,
  BAILIAN_TASK_PREFIX,
  validBailianTaskId,
  checkpointedMultimodalModel,
} from '../../../paperbanana-api/src/bailian-image-task.js'
import type { V3Job, V3Reply } from './v3-runner.js'
const sizes = JSON.parse(
  readFileSync(new URL('../../../../config/image-size-contracts.json', import.meta.url), 'utf8')
)
const bases: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  ark: 'https://ark.cn-beijing.volces.com/api/v3',
  bailian: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  zenmux: 'https://zenmux.ai/api/v1',
  runware: 'https://api.runware.ai/v1',
}
function credential(provider: string) {
  const name = 'TUYAN_V3_' + provider.toUpperCase() + '_KEY'
  const path = process.env[name + '_FILE']
  const key = (
    process.env[name] ||
    (path ? readFileSync(path, 'utf8') : '') ||
    (provider === 'gemini' ? process.env.GEMINI_API_KEY : '') ||
    ''
  ).trim()
  if (!key || /[\r\n]/.test(key)) throw Error('V3_KEY_REQUIRED')
  return provider === 'gemini'
    ? ({ 'x-goog-api-key': key } as Record<string, string>)
    : { Authorization: 'Bearer ' + key }
}
export function validateV3Provider(job: V3Job) {
  credential(job.model.route.provider)
  v3Request(job)
}
export async function preflightV3(model: V3Model, send = fetch) {
  const { provider, modelId } = model.route
  if (provider === 'runware') return 'unverified'
  const url = bases[provider] + '/models'
  const res = await send(url, {
    method: 'GET',
    headers: credential(provider),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) return 'unverified'
  const data = (await res.json()) as any
  const list = data.models ?? data.data
  return Array.isArray(list) && list.some((x) => x.id === modelId || x.name === 'models/' + modelId)
    ? 'listed'
    : 'unverified'
}
export function v3Request(job: V3Job, pending?: string) {
  const {
    task,
    model: {
      route: { provider, modelId: model },
      config,
      tierLane,
    },
  } = job
  const base = bases[provider],
    prompt = v3Prompt(task),
    ratio = task.aspectRatio
  if (pending) {
    if (provider !== 'bailian' || !validBailianTaskId(pending)) throw Error('V3_TASK_ID')
    return { url: BAILIAN_TASK_PREFIX + pending, method: 'GET' as const }
  }
  const post = (url: string, payload: unknown, asyncTask = false) => ({
    url,
    method: 'POST' as const,
    payload,
    asyncTask,
  })
  const code = tierLane === 'text-code'
  const source = task.source ? readV3Source(task.source).png : undefined
  const dataUrl = source ? 'data:image/png;base64,' + source.toString('base64') : undefined
  if (provider === 'gemini') {
    return post(base + '/models/' + encodeURIComponent(model) + ':generateContent', {
      contents: [
        {
          role: 'user',
          parts: [
            ...(source ? [{ inlineData: { mimeType: 'image/png', data: source.toString('base64') } }] : []),
            { text: prompt },
          ],
        },
      ],
      generationConfig: code
        ? { thinkingConfig: { thinkingLevel: 'HIGH' } }
        : { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: ratio, imageSize: config.resolution } },
    })
  }
  if (code && provider === 'openai')
    return post(base + '/responses', {
      model,
      input: prompt,
      reasoning: { effort: config.thinking },
      store: false,
    })
  if (code)
    return post(base + '/chat/completions', {
      model,
      messages: [{ role: 'user', content: prompt }],
      ...(provider === 'ark' ? { thinking: { type: 'enabled' } } : {}),
    })
  const route = sizes.routes[provider + '/' + model]
  // Wave 2 candidate has no native Runware profile in this catalog yet.
  const profile =
    sizes.profiles[route?.[source ? 'editing' : 'generation']] ??
    (provider === 'runware' && model === 'bfl:flux@3.1-image'
      ? sizes.profiles['runware:bfl-flux-3-image']
      : undefined)
  if (!profile) throw Error('V3_SIZE_CONTRACT')
  const resolution = config.resolution!
  const size = resolveImageSize(profile, ratio, resolution)
  if (provider === 'openai') {
    const body = {
      model,
      prompt,
      size: size.size!,
      quality: config.quality!,
      ...(config.complexity ? { complexity: config.complexity } : {}),
    }
    if (!source) return post(base + '/images/generations', body)
    const form = new FormData()
    for (const [key, value] of Object.entries(body)) form.set(key, value)
    form.set('image', new Blob([new Uint8Array(source)], { type: 'image/png' }), 'input.png')
    return post(base + '/images/edits', form)
  }
  if (provider === 'ark')
    return post(base + '/images/generations', {
      model,
      prompt,
      image: dataUrl,
      size: size.size,
      watermark: false,
      response_format: 'b64_json',
    })
  if (provider === 'bailian') {
    const kling = model.startsWith('kling/'),
      asyncTask = kling || checkpointedMultimodalModel.test(model)
    return post(
      asyncTask ? BAILIAN_ASYNC_IMAGE_URL : BAILIAN_MULTIMODAL_URL,
      {
        model,
        input: {
          messages: [{ role: 'user', content: [...(dataUrl ? [{ image: dataUrl }] : []), { text: prompt }] }],
        },
        parameters: {
          n: 1,
          watermark: false,
          ...(kling ? { resolution: resolution.toLowerCase(), aspect_ratio: ratio } : { size: size.size }),
        },
      },
      asyncTask
    )
  }
  if (provider === 'runware') {
    const [width, height] = size.size?.split(/[x*]/).map(Number) ?? []
    if (!height) throw Error('V3_SIZE_CONTRACT')
    return post(base, [
      {
        taskType: 'imageInference',
        taskUUID: crypto.randomUUID(),
        positivePrompt: prompt,
        model,
        width,
        height,
        numberResults: 1,
        outputType: 'base64Data',
        outputFormat: config.outputType ? 'SVG' : 'PNG',
      },
    ])
  }
  throw Error('V3_PROVIDER')
}
const longHttpDispatcher = new Agent({ headersTimeout: 900_000, bodyTimeout: 900_000 })
const max429RetriesDefault = 4
export async function dispatchV3(job: V3Job, pending?: string, send = fetch): Promise<V3Reply> {
  if (!pending && process.env.TUYAN_V3_ALLOW_PAID !== 'yes') throw Error('V3_PAID_DISABLED')
  const spec = v3Request(job, pending)
  const headers = credential(job.model.route.provider)
  let body: FormData | string | undefined
  if (spec.method === 'POST') {
    if (spec.asyncTask) headers['X-DashScope-Async'] = 'enable'
    if (spec.payload instanceof FormData) body = spec.payload
    else {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(spec.payload)
    }
  }
  const max429Retries = send === fetch ? max429RetriesDefault : 0
  let res!: Response
  let rawBytes!: Buffer
  let raw: any
  for (let attempt = 0; ; attempt++) {
    res = await send(spec.url, {
      method: spec.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(900_000),
      ...(send === fetch ? ({ dispatcher: longHttpDispatcher } as any) : {}),
    })
    rawBytes = Buffer.from(await res.arrayBuffer())
    raw = undefined
    try {
      raw = JSON.parse(rawBytes.toString('utf8'))
    } catch {
      return { raw: null, rawBytes, unknown: true }
    }
    if (res.status === 429 && raw && !raw.output?.task_id && attempt < max429Retries) {
      const retryAfter = Number(res.headers.get('retry-after'))
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 60
          ? retryAfter * 1000
          : (attempt + 1) * 12000
      await new Promise((r) => setTimeout(r, waitMs))
      continue
    }
    break
  }
  if (!res.ok || !raw) {
    const confirmedReject = Boolean(raw) && [400, 401, 403, 404, 422].includes(res.status)
    return {
      raw,
      rawBytes,
      ...(confirmedReject ? { failed: true } : { unknown: true }),
      usage: raw?.usage ?? raw?.usageMetadata,
      returnedModel: raw?.model,
    }
  }
  const parts = raw.candidates?.[0]?.content?.parts?.filter((p: any) => !p.thought) ?? []
  const output = raw.output
  const reply: V3Reply = {
    raw,
    rawBytes,
    usage: raw.usage ?? raw.usageMetadata ?? null,
    returnedModel: raw.modelVersion ?? raw.model,
  }
  // Preserve the actual provider response even if decoding or downloading
  // its artifact fails after a possibly billable submission.
  try {
    if (output?.task_id || pending) {
      if (output?.task_status === 'UNKNOWN') return { ...reply, unknown: true }
      if (output?.task_id && pending && output.task_id !== pending) throw Error('V3_TASK_MISMATCH')
      reply.taskId = output?.task_id ?? pending
      if (['CANCELED', 'FAILED'].includes(output?.task_status)) return { ...reply, failed: true }
      if (output?.task_status !== 'SUCCEEDED') return reply
    }
    if (job.model.tierLane === 'text-code') {
      const message = raw.output?.find?.((x: any) => x.type === 'message' && x.role === 'assistant')
      const text =
        raw.output_text ??
        message?.content
          ?.filter((p: any) => p.type === 'output_text')
          .map((p: any) => p.text)
          .join('') ??
        raw.choices?.[0]?.message?.content ??
        parts.map((p: any) => p.text ?? '').join('')
      if (typeof text !== 'string') throw Error('V3_TEXT_MISSING')
      return { ...reply, answer: text }
    }
    const b64 =
      raw.data?.[0]?.b64_json ??
      raw.data?.[0]?.imageBase64Data ??
      parts.find((p: any) => p.inlineData)?.inlineData.data
    if (b64) {
      const bytes = Buffer.from(b64, 'base64')
      if (job.model.config.outputType === 'vector') {
        const rendered = await renderSvgForReview(bytes.toString())
        return { ...reply, answer: rendered.png }
      }
      return { ...reply, answer: bytes }
    }
    const link =
      output?.results?.[0]?.url ??
      output?.choices?.[0]?.message?.content?.find((x: any) => x.image)?.image ??
      raw.data?.[0]?.url
    if (!link) {
      const finishReason = String(raw.candidates?.[0]?.finishReason || '')
      if (
        job.model.route.provider === 'gemini' &&
        (finishReason === 'NO_IMAGE' || /SAFETY|BLOCK|PROHIBITED|RECITATION|OTHER/i.test(finishReason))
      )
        return { ...reply, failed: true }
      throw Error('V3_IMAGE_MISSING')
    }
    const url = new URL(link)
    if (
      url.protocol !== 'https:' ||
      !/(?:^|\.)(?:aliyuncs\.com|volces\.com|volccdn\.com|blob\.core\.windows\.net)$/i.test(url.hostname)
    )
      throw Error('V3_IMAGE_URL')
    const data = await send(url, { redirect: 'error', signal: AbortSignal.timeout(60000) })
    if (!data.ok || Number(data.headers.get('content-length')) > 32000000) throw Error('V3_IMAGE_DOWNLOAD')
    if (!data.body) throw Error('V3_IMAGE_DOWNLOAD')
    const chunks: Uint8Array[] = []
    let total = 0
    for await (const chunk of data.body) {
      total += chunk.byteLength
      if (total > 32000000) throw Error('V3_IMAGE_DOWNLOAD')
      chunks.push(chunk)
    }
    return { ...reply, answer: Buffer.concat(chunks) }
  } catch {
    if (pending) return { ...reply, taskId: pending }
    return { ...reply, unknown: true }
  }
}
