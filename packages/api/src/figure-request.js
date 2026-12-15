import { fetchJson } from './client.js'

export function figureRequest(action, apiBase, payload, { signal, accountId } = {}) {
  const base = apiBase.replace(/\/+$/, '').replace(/\/paperbanana-api$/, '')
  return fetchJson(base + '/paperbanana-api', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Tuyan-Figure-Export': '1',
      ...(accountId ? { 'X-Workspace-Account': accountId } : {})
    },
    body: JSON.stringify({ ...payload, action })
  })
}
