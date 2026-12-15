import { TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js'
import { validateMcpTool } from '../../../packages/api/src/mcp-tool-contract.mjs'
import { buildDeterministicPlotCode } from '../../../packages/figure-taxonomy/src/plot.js'
import { compileVectorDsl } from './vector-dsl-engines.js'
import { renderExtendedTopology } from './extended-topology.js'
import { normalizeSvgLayers, svgElements } from './svg-semantic-layers.js'
import { renderProgrammaticSvg } from './programmatic-svg.js'
import { FigureExportError, exportInlineFigure } from './figure-export.js'
import { resolveJournalPlotOptions } from './journal-plot-options.js'
import { figureJournalSnapshot } from './figure-journal.js'
import { preflightInlineFigure } from './figure-preflight.js'
import { assertPlotWorkerAvailable, PLOT_BUSY_MESSAGE } from './plot-code-repair.js'
import { SVG_SIZE_ERROR, validSvgSize } from './svg-source-limit.cjs'
import type { PreflightFigureRequest, ExportFigureRequest } from '../../../packages/types/src/index.js'

type RenderPlot = (
  code: string,
  vector: boolean,
  options: Record<string, unknown>
) => Promise<{ error: string; base64: string; svg?: string; files?: Record<string, string> }>
function inline(args: Record<string, any>) {
  const keys = ['source', 'svg', 'pngBase64', 'layeredDocument'].filter((k) => Object.hasOwn(args, k))
  if (keys.length !== 1) throw new FigureExportError('Select one inline figure')
  const key = keys[0]
  if (key !== 'source') return { [key]: args[key] }
  const source = args.source
  const field = ({ svg: 'svg', png: 'pngBase64', layered: 'layeredDocument' } as Record<string, string>)[
    source.kind
  ]
  if (Object.keys(source).length !== 2 || !Object.hasOwn(source, field))
    throw new FigureExportError('Invalid inline source')
  return { [field]: source[field] }
}
function topology(args: Record<string, any>) {
  const entries = args.nodes.map((n: any) => ({ id: n.id, shape: n.shape, role:n.role, semanticRole:n.semanticRole, labels: [{ text: n.label }] }))
  const nodes = new Map<string, any>(entries.map((n: any) => [n.id, n]))
  if (nodes.size !== entries.length) throw new FigureExportError('Duplicate node')
  const grouped = new Set<string>()
  const containers = (args.groups || []).map((g: any) => ({
    id: g.id,
    shape: 'container',
    labels: [{ text: g.label ?? g.id }],
    children: g.nodeIds.map((id: string) => {
      if (!nodes.has(id) || grouped.has(id)) throw new FigureExportError('Invalid group member')
      grouped.add(id)
      return nodes.get(id)
    })
  }))
  return {
    id: 'root',
    children: [...entries.filter((n: any) => !grouped.has(n.id)), ...containers],
    edges: args.edges.map((e: any, i: number) => ({
      id: e.id ?? 'edge-' + i,
      arrowKind:e.arrowKind, dashed:e.dashed,
      sources: [e.source],
      targets: [e.target],
      labels: e.label ? [{ text: e.label }] : []
    })),
    layoutOptions: { 'elk.direction': args.layout?.direction ?? 'RIGHT' }
  }
}
async function plot(args: Record<string, any>, render: RenderPlot) {
  if (Boolean(args.data) === Boolean(args.figureData))
    throw new FigureExportError('Select one structured data input')
  const data = args.data ?? args.figureData,
    options = { ...data.options, ...args.options }
  if (['code', 'python', 'pythonCode', 'sourceCode', 'script'].some((key) => Object.hasOwn(options, key)))
    throw new FigureExportError('Plot options accept structured data only')
  const { renderOptions, plotFontRange } = resolveJournalPlotOptions({
    figureData: { options }, projectFontFamily: args.projectFontFamily,
    journalProfile: figureJournalSnapshot({journalId:args.journalId, journalSelection:args.journalSelection})
  })
  const code = buildDeterministicPlotCode({
    plotFontRange,
    figureTypeId: args.figureTypeId,
    figureData: { ...data, options }
  })
  if (!code) throw new FigureExportError('No deterministic renderer for this figure type')
  const formats: string[] = args.exportFormats ?? ['svg', 'png']
  if (!formats.length || new Set(formats).size !== formats.length)
    throw new FigureExportError('Invalid export formats')
  const result = await render(code, true, {
    export_formats: formats,
    ...renderOptions
  })
  assertPlotWorkerAvailable(200, result.error)
  if (result.error) throw new FigureExportError('Plot worker could not render this figure', 502)
  const files: Record<string, string> = {}
  for (const format of formats) {
    const bytes =
      format === 'png'
        ? result.base64
        : format === 'svg' && result.svg
          ? Buffer.from(result.svg).toString('base64')
          : result.files?.[format]
    if (!bytes) throw new FigureExportError('Plot worker omitted a requested format', 502)
    files[format] = bytes
  }
  return { files }
}
// No storage, model client, job context or account principal is available here.
export async function executeMcpTool(name: string, args: Record<string, any>, render: RenderPlot) {
  try {
    validateMcpTool(name, args)
    switch (name) {
      case 'tuyan.validate_svg': {
        if (!validSvgSize(args.svg)) throw new FigureExportError(SVG_SIZE_ERROR)
        const { width, height, svgHash, codeIssues } = await renderProgrammaticSvg(args.svg)
        const elements = svgElements(args.svg, true)
        const geometry: Record<string, number> = {}
        const shapes = new Set([
          'path',
          'rect',
          'circle',
          'ellipse',
          'polygon',
          'polyline',
          'line',
          'text',
          'use'
        ])
        for (const element of elements)
          if (shapes.has(element.name)) geometry[element.name] = (geometry[element.name] ?? 0) + 1
        return {
          valid: true,
          geometry,
          width,
          height,
          svgHash,
          codeIssues,
          elementCount: elements.length,
          layers: [...new Set(elements.map((el) => el.attributes['data-tuyan-layer']).filter(Boolean))]
        }
      }
      case 'tuyan.compile_dsl':
        return await compileVectorDsl(args.engine === 'elk-json' ? 'elk' : args.engine, args.content,args)
      case 'tuyan.compile_topology':
        return { svg: normalizeSvgLayers(await renderExtendedTopology(topology(args),args)) }
      case 'tuyan.render_plot':
        return await plot(args, render)
      case 'tuyan.preflight_figure':
        return await preflightInlineFigure(inline(args), args as PreflightFigureRequest)
      case 'tuyan.export_figure':
        return await exportInlineFigure(inline(args), args as ExportFigureRequest)
      default:
        throw new FigureExportError('Unknown tool')
    }
  } catch (error) {
    if (error instanceof FigureExportError) throw error
    if (error instanceof Error && error.message === TIKZ_UNAVAILABLE) throw new FigureExportError(TIKZ_UNAVAILABLE)
    if (error instanceof Error && error.message === PLOT_BUSY_MESSAGE) throw new FigureExportError(PLOT_BUSY_MESSAGE, 503)
    throw new FigureExportError('Invalid scientific tool input')
  }
}
