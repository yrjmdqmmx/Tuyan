// Lazy feature entry point. No model credentials or renderer dependencies
// are required by the local transformations.
import { fetchJson } from './client.js'
import { figureRequest } from './figure-request.js'

export { patchSvgElements, patchSvgElementsRequest } from './figure-layering.js'
export const composeFigurePanels = (apiBase, payload, options) =>
  figureRequest('composeFigurePanels', apiBase, payload, options)
export const compileVectorDsl = (apiBase, payload, options) =>
  figureRequest('compileVectorDsl', apiBase, payload, options)
export const renderMappedPlot = (apiBase, payload, options) =>
  figureRequest('renderMappedPlot', apiBase, payload, options)

export async function patchSvgElementsPlus(apiBase, payload, { signal, accountId } = {}) {
  if (typeof accountId !== 'string' || !accountId.trim()) throw new TypeError('请先确认当前登录账号。')
  const base = apiBase.replace(/\/+$/, '').replace(/\/paperbanana-api$/, '')
  return fetchJson(base + '/plus/patch', {
    method: 'POST', credentials: 'include', cache: 'no-store', signal,
    headers: {'Content-Type':'application/json','X-Workspace-Account':accountId},
    body: JSON.stringify(payload)
  })
}
export const composeFigurePanelsRequest = composeFigurePanels
export const compileVectorDslRequest = compileVectorDsl
export const renderMappedPlotRequest = renderMappedPlot
export const patchSvgElementsPlusRequest = patchSvgElementsPlus
