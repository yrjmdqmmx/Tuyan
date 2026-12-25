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

// A failed GET, a thrown exception, an error embedded in a generated result,
// or even an auth error alongside usage is not proof of zero execution.
export async function managedAuthDenial(response: Response): Promise<401 | 403 | undefined> {
  if (response.redirected || ![400, 401, 403].includes(response.status)) return
  try {
    const raw = await readResponseWithLimit(response.clone(), 32 * 1024, 'Provider rejection')
    const data = JSON.parse(raw.toString('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    const denial = data.error ?? data
    const code = denial.code ?? data.code ?? denial.type
    const reason = typeof denial === 'string' ? denial : denial.message
    if (![code, reason].some((text) => typeof text === 'string' && text.trim())) return
    if (typeof code === 'string' && /timeout|internal|unavailable|content[_-]?filter|moderation/i.test(code)) return
    for (const record of [data, denial]) {
      if (typeof record === 'string') continue
      if (!record || typeof record !== 'object' || Array.isArray(record)) return
      if (record.status !== undefined && ![response.status, String(response.status), 'error'].includes(record.status))
        return
      if (record === denial && record !== data && Object.hasOwn(record, 'error')) return
      if (
        Object.keys(record).some(
          (key) =>
            !['error', 'code', 'type', 'message', 'param', 'request_id', 'requestId', 'status', 'usage'].includes(key),
        )
      )
        return
      if (
        record.usage !== undefined &&
        (!record.usage ||
          typeof record.usage !== 'object' ||
          Array.isArray(record.usage) ||
          Object.values(record.usage).some((value) => value !== 0))
      )
        return
    }
    if (response.status === 401 || response.status === 403) return response.status
    if (code === 'invalid_api_key') return 401
    if (code === 'MODEL_PERMISSION') return 403
  } catch {
    /* A truncated or unparseable denial cannot release a reservation. */
  }
}
