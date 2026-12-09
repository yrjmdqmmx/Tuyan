import { setTimeout as delay } from 'node:timers/promises'
import { readResponseWithLimit } from './bounded-asset-read.js'
import { FigureExportError } from './figure-export.js'

const endpoint = 'https://queue.fal.run/fal-ai/qwen-image-layered'

export async function requestFalLayers(
  input: string,
  key: string,
  n: number,
  fetcher: typeof fetch,
  signal: AbortSignal
) {
  const headers = { Authorization: 'Key ' + key, 'Content-Type': 'application/json' }
  const json = async (url: string, init: RequestInit = {}) => {
    const response = await fetcher(url, { headers, redirect: 'error', signal, ...init })
    if (!response.ok) {
      await response.body?.cancel()
      throw new FigureExportError(
        'fal request failed (HTTP ' + response.status + '). Check the provider request before resubmitting.',
        502
      )
    }
    return JSON.parse((await readResponseWithLimit(response, 65536, 'fal task')).toString())
  }
  // Submit exactly once. All subsequent requests are GETs tied to this job's
  // provider ID and the original queue origin, including an immediate completion.
  const job = await json(endpoint, {
    method: 'POST',
    body: JSON.stringify({ image_url: 'data:image/png;base64,' + input, num_layers: n, output_format: 'png' })
  })
  if (typeof job.request_id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(job.request_id))
    throw new FigureExportError('Invalid fal request ID', 502)
  const result = endpoint + '/requests/' + job.request_id
  let status = job.status ?? 'IN_QUEUE'
  while (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
    status = (await json(result + '/status')).status
    if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') await delay(1000, undefined, { signal })
  }
  if (status !== 'COMPLETED') throw new FigureExportError('fal layer task did not complete', 502)
  return json(result)
}
