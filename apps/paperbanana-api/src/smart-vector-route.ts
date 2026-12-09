import { layeredDocumentFromSvg } from './svg-semantic-layers.js'
import { getFigureType } from '../../../packages/figure-taxonomy/src/index.js'
import { isExtendedTopologyDiagram } from './diagram-topology.js'
import { isDsl } from './vector-dsl-engines.js'
import { smartPlot, explicitVectorSource } from '../../../packages/api/src/smart-vector.js'

export function smartVectorEngine(body: Record<string, any>, native: boolean): string {
  if (body.generationPath !== 'smart-v2') return native ? 'recraft' : 'llm-svg'
  if (body.vectorEngine && body.vectorEngine !== 'auto') return body.vectorEngine
  return (
    explicitVectorSource(body.methodContent || '')?.engine ||
    (native
      ? 'recraft'
      : isExtendedTopologyDiagram(body.figureTypeId)
        ? 'elk'
        : body.figureTypeId === 'chemical_reaction'
          ? 'smiles'
          : 'llm-svg')
  )
}
export function smartAdmission(body: Record<string, any>) {
  if (body.generationPath !== 'smart-v2') return
  if (
    body.vectorEngine !== undefined &&
    !['auto', 'recraft', 'llm-svg', 'plot'].includes(body.vectorEngine) &&
    !isDsl(body.vectorEngine)
  )
    throw Error('Invalid vectorEngine')
  body.methodContent ??= ''
  body.caption ??= ''
  const kind = getFigureType(body.figureTypeId)?.kind
  if (
    kind === 'data' &&
    !body.figureData?.rows?.length &&
    !body.materialFiles?.length &&
    !body.sourceMaterials?.length
  )
    throw Error('Data figures require supplied rows or material files')
  if (kind !== 'composite' && smartPlot(body)) body.taskName = 'plot'
  else body.taskName = 'diagram'
  if (body.taskName === 'diagram' && !body.outputFormat && !body.output_format) body.outputFormat = 'svg'
}
export async function deliverVectorCandidate<
  T extends { content: string; mimeType: string; encoding: string }
>(result: T, format: string | undefined, render: (svg: string) => Promise<{ png: Buffer }>) {
  const layeredDocument = layeredDocumentFromSvg(result.content)
  const vector = layeredDocument ? { ...result, layeredDocument } : result
  if (format !== 'png') return vector
  const { png } = await render(result.content)
  return { ...vector, content: png.toString('base64'), mimeType: 'image/png', encoding: 'base64' as const }
}
export function materialPlot(body: Record<string, any>) {
  const kind = getFigureType(body.figureTypeId)?.kind
  return kind !== 'composite' && smartPlot(body) && (!body.figureData?.rows?.length || kind !== 'data')
}
export function smartPlotBody<T extends Record<string, any>>(body: T): T {
  return materialPlot(body)
    ? { ...body, requestedPlotType: body.figureTypeId, figureTypeId: undefined }
    : body
}
export function vectorResultMeta(value: any) {
  return Object.fromEntries(
    ['vectorEngineUsed', 'sourceCode', 'layeredDocument']
      .filter((k) => value?.[k] !== undefined)
      .map((k) => [k, value[k]])
  )
}
