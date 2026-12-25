import { normalizeBailianWorkspace } from '../../../packages/api/src/bailian-workspace.js'
import { BAILIAN_ASYNC_IMAGE_URL, BAILIAN_MULTIMODAL_URL, BAILIAN_TASK_PREFIX } from './bailian-image-task.js'
import { readResponseWithLimit } from './bounded-asset-read.js'

const dashscope = 'https://dashscope.aliyuncs.com'
const managedEndpoints = new Set([
  dashscope + '/compatible-mode/v1/chat/completions',
  BAILIAN_ASYNC_IMAGE_URL,
  BAILIAN_MULTIMODAL_URL,
])

// Budget, thinking and checkpoint validation keep using the canonical URL.
// Change only the origin of a managed submission or its bound task poll.
export function managedBailianUrl(url: string, value: unknown) {
  if (value == null || !(managedEndpoints.has(url) || url.startsWith(BAILIAN_TASK_PREFIX))) return url
  const workspace = normalizeBailianWorkspace(value)!
  return `https://${workspace.workspaceId}.${workspace.region}.maas.aliyuncs.com${url.slice(dashscope.length)}`
}

const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0
const uncertainCode = /timeout|internal|unavailable|content[_-]?filter|moderation/i

function pureErrorFields(record: unknown, status: number): record is Record<string, unknown> {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false
  return Object.entries(record).every(([key, value]) => {
    if (key === 'status') return value === status || value === String(status) || value === 'error'
    if (key === 'usage')
      return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.values(value).every((count) => count === 0)
      )
    if (key === 'param' && value === null) return true
    if (key === 'code' || key === 'type') return typeof value === 'string' && !uncertainCode.test(value)
    return ['message', 'param', 'parameter', 'id', 'request_id', 'requestId'].includes(key) && typeof value === 'string'
  })
}

// A failed GET, a thrown exception, an error embedded in a generated result,
// or even an auth error alongside usage is not proof of zero execution.
export async function managedAuthDenial(response: Response): Promise<401 | 403 | undefined> {
  if (response.redirected || ![400, 401, 403].includes(response.status)) return
  try {
    const raw = await readResponseWithLimit(response.clone(), 32 * 1024, 'Provider rejection')
    const data = JSON.parse(raw.toString('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    if (Object.hasOwn(data, 'errors')) {
      // Runware can mix errors and successful results. Only an error-only
      // envelope with complete, independently validated denials is conclusive.
      if (response.status !== 401 && response.status !== 403) return
      const { errors, ...metadata } = data
      if (Object.keys(metadata).some((key) => !['request_id', 'requestId', 'status'].includes(key))) return
      if (!pureErrorFields(metadata, response.status) || !Array.isArray(errors) || !errors.length) return
      for (const item of errors) {
        if (!pureErrorFields(item, response.status) || !hasText(item.code) || !hasText(item.message)) return
      }
      return response.status
    }
    const { error, ...outer } = data
    if (!pureErrorFields(outer, response.status)) return
    const denial = error === undefined ? outer : error
    if (typeof denial !== 'string' && !pureErrorFields(denial, response.status)) return
    const code = typeof denial === 'string' ? outer.code : denial.code ?? outer.code ?? denial.type
    const reason = typeof denial === 'string' ? denial : denial.message
    if (!hasText(code) && !hasText(reason)) return
    if (response.status === 401 || response.status === 403) return response.status
    if (code === 'invalid_api_key') return 401
    if (code === 'MODEL_PERMISSION') return 403
  } catch {
    /* A truncated or unparseable denial cannot release a reservation. */
  }
}
