export async function readJobStream(
  url,
  { onSnapshot, onUpdate, onStage, onDone, onError, signal, accountId, idleTimeoutMs = 45_000, maxFrameBytes = 32 * 1024 * 1024 } = {},
  normalize
) {
  let reader
  const controller = new AbortController()
  const streamSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  // Count only time waiting on the network. Applying a snapshot can itself take time.
  async function readWithDeadline(pending) {
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Job stream idle timeout')
        reject(error)
        controller.abort(error)
      }, idleTimeoutMs)
    })
    try {
      return await Promise.race([pending, timeout])
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    const response = await readWithDeadline(fetch(url, {
      credentials: 'include',
      signal: streamSignal,
      headers: { Accept: 'text/event-stream', ...(accountId ? { 'X-Workspace-Account': accountId } : {}) }
    }))
    if (
      !response.ok ||
      !response.body ||
      !response.headers.get('content-type')?.startsWith('text/event-stream')
    ) {
      await response.body?.cancel()
      throw new Error('Job stream unavailable (HTTP ' + response.status + ')')
    }
    reader = response.body.getReader()
    const decoder = new TextDecoder()
    // Frame boundaries are ASCII even in fragmented UTF-8. Bound each frame
    // before decoding, including complete frames delivered in a single read.
    let buffer = new Uint8Array(Math.min(8192, maxFrameBytes))
    let size = 0, lineStart = 0
    for (;;) {
      const { value, done } = await readWithDeadline(reader.read())
      if (done) throw new Error('Job stream ended before completion')
      for (let start = 0; start < value.length;) {
        const lf = value.indexOf(10, start)
        const end = lf === -1 ? value.length : lf + 1
        const needed = size + end - start
        if (needed > maxFrameBytes) throw new Error('Job stream event too large')
        if (needed > buffer.length) {
          const grown = new Uint8Array(Math.min(maxFrameBytes, Math.max(needed, buffer.length * 2)))
          grown.set(buffer)
          buffer = grown
        }
        buffer.set(value.subarray(start, end), size)
        size = needed
        start = end
        if (lf === -1) continue
        const empty = size - lineStart === 1 || (size - lineStart === 2 && buffer[size - 2] === 13)
        if (!empty) {
          lineStart = size
          continue
        }
        const block = decoder.decode(buffer.subarray(0, lineStart))
        size = lineStart = 0
        let event = '',
          data = []
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
        }
        if (!data.length || !['snapshot', 'update', 'stage', 'done'].includes(event)) continue
        const job = normalize(JSON.parse(data.join('\n')))
        if (event === 'done') {
          await onDone?.(job)
          return job
        }
        const callback =
          event === 'snapshot' ? onSnapshot : event === 'stage' ? onStage || onUpdate : onUpdate
        await callback?.(job)
      }
    }
  } catch (error) {
    if (!signal?.aborted) onError?.(error)
    throw error
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  }
}
