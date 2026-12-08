export async function readResponseWithLimit(response: Response, maxBytes: number, label: string): Promise<Buffer> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new Error('Response byte limit must be a positive integer')
  const advertised = Number(response.headers.get('content-length'))
  if (Number.isFinite(advertised) && advertised > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`${label} exceeds ${maxBytes} byte limit`)
  }
  if (!response.body) throw new Error(`${label} returned no response body`)

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error(`${label} exceeds ${maxBytes} byte limit`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}

export async function readStoredObject(bucket: any, key: string, maxBytes: number, label: string): Promise<Buffer> {
  if (typeof bucket?.readFile === 'function') {
    const value = await bucket.readFile(key, maxBytes)
    if (Buffer.isBuffer(value)) return value
    if (value instanceof Uint8Array) return Buffer.from(value)
    if (Buffer.isBuffer(value?.content)) return value.content
    if (value?.content instanceof Uint8Array) return Buffer.from(value.content)
    throw new Error(`${label} returned unsupported object bytes`)
  }
  throw new Error('Bounded internal object download is unavailable')
}
