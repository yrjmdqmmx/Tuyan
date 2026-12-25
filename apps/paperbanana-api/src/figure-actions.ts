import { FigureExportError, domesticExport, exportFigure, type FigureStorage } from './figure-export.js'
import { decomposeImageLayers } from './image-layering.js'
import { patchSvgElements, type Ask } from './svg-patch.js'
import type { JobReadPrincipal } from './server.js'

import {preflightFigure} from './figure-preflight.js'
import {LOCAL_FIGURE_INPUTS} from '../../../packages/api/src/figure-actions.js'
import {renderMappedPlot, type MappedPlotTools} from './figure-mapped-plot.js'
import {composeFigurePanels} from './figure-composition.js'
import {recompileVectorSource} from './figure-recompile.js'

export async function figureAction(
  body: any,
  principal: JobReadPrincipal | undefined,
  storage: FigureStorage,
  tools: { main: (body: any) => Ask; fetcher: typeof fetch } & MappedPlotTools
) {
  if (!principal?.userId && !principal?.guestOwner) throw new FigureExportError('Sign in required', 401)
  if (body.action === 'preflightFigure') return preflightFigure(body, principal, storage)
  if (body.action === 'exportFigure' && body.auditedDownload && process.env.SITE_EDITION?.trim() !== 'global') return domesticExport(body, principal, storage)
  if (body.action === 'exportFigure') return exportFigure(body, principal, storage)
  if (Object.hasOwn(LOCAL_FIGURE_INPUTS,body.action)) {
    const fields = LOCAL_FIGURE_INPUTS[body.action]
    if (Object.keys(body).some(k => k !== 'gatewayToken' && k !== 'action' && !fields.includes(k)))
      throw new FigureExportError('不支持的参数。请仅提交指定的原图、轻量源码或表格列映射。')
    if (body.action === 'compileVectorDsl') return recompileVectorSource(body)
    if (body.action === 'composeFigurePanels') return composeFigurePanels(body,principal,storage)
    if (body.action === 'renderMappedPlot') return renderMappedPlot(body,principal,tools)
  }
  const ask: Ask = (system, context, png) => tools.main(body)(system, context, png)
  if (body.action === 'patchSvgElements') return patchSvgElements(body, ask)
  if (body.action === 'decomposeImageLayers') return decomposeImageLayers(body, principal, storage, ask, tools.fetcher)
  throw new FigureExportError('未知图件操作。')
}

// Route normalization, registry authority and provider transport come from the
// same runtime as ordinary BYOK requests. No managed preset or server key.
export function figureMainModel(body: any, services: any): Ask {
  return async (system, context, png) => {
    const route = services.normalize(body.mainRoute || body.modelRoutes?.main, 'main')
    const provider = route.accessProvider
    const key = body.apiKeys?.[provider] || (provider !== 'tokendance' ? body.apiKey : '')
    if (typeof key !== 'string' || !key.trim())
      throw new FigureExportError('BYOK main model credential required')
    services.assertAvailable(provider, route.modelId)
    const registry = await services.registry(route)
    const entry = registry.models.find(
      (m: any) => m.id === route.modelId && m.selectable && m.roles.includes('main')
    )
    if (!entry) throw new FigureExportError('Main model unavailable')
    if (png && (await services.vision(provider, route.modelId, route.custom)).status !== 'supported')
      throw new FigureExportError('Vision-capable main model required')
    const images = png ? [await services.image('data:image/png;base64,' + png, route)] : []
    const region = services.regions(body.providerRegions, { main: route })?.[provider]
    const credential =
      provider === 'custom' && route.custom?.auth !== 'bearer-expiring'
        ? services.credential(route, key)
        : key.trim()
    return services.call(provider, route.modelId, credential, system, context, images, {
      region,
      bailian: route.bailian,
      custom: route.custom,
      ...(body.plusBilling ? {signal: AbortSignal.timeout(55000)} : {}),
      attempts: 1
    })
  }
}
