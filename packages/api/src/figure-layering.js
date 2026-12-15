import { figureRequest } from './figure-request.js'

export const decomposeImageLayers = (apiBase, payload, options) =>
  figureRequest('decomposeImageLayers', apiBase, payload, options)
export const patchSvgElements = (apiBase, payload, options) =>
  figureRequest('patchSvgElements', apiBase, payload, options)
export const decomposeImageLayersRequest = decomposeImageLayers
export const patchSvgElementsRequest = patchSvgElements
