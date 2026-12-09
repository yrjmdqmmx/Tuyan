export async function readJobStream(
  url,
  { onSnapshot, onUpdate, onStage, onDone, onError, signal, accountId } = {},
  normalize
) {
  let reader
  try {
    const response = await fetch(url, {
      credentials: 'include',
      signal,
      headers: { Accept: 'text/event-stream', ...(accountId ? { 'X-Workspace-Account': accountId } : {}) }
    })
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
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let separator
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, separator.index)
        buffer = buffer.slice(separator.index + separator[0].length)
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
      if (buffer.length > 32 * 1024 * 1024) throw new Error('Job stream event too large')
      if (done) throw new Error('Job stream ended before completion')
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
