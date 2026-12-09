import { fetchJson } from './client.js'

function figureRequest(action, apiBase, payload, { signal, accountId } = {}) {
  const base = apiBase.replace(/\/+$/, '').replace(/\/paperbanana-api$/, '')
  return fetchJson(base + '/paperbanana-api', {
    method: 'POST',
    credentials: 'include',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'X-Tuyan-Figure-Export': '1',
      ...(accountId ? { 'X-Workspace-Account': accountId } : {})
    },
    body: JSON.stringify({ ...payload, action })
  })
}
export const decomposeImageLayers = (apiBase, payload, options) =>
  figureRequest('decomposeImageLayers', apiBase, payload, options)
export const patchSvgElements = (apiBase, payload, options) =>
  figureRequest('patchSvgElements', apiBase, payload, options)
export const decomposeImageLayersRequest = decomposeImageLayers
export const patchSvgElementsRequest = patchSvgElements
