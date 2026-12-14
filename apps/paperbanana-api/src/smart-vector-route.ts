import { materialOptions } from './material-plot-style.js'
import { layeredDocumentFromSvg } from './svg-semantic-layers.js'
import { getFigureType } from '../../../packages/figure-taxonomy/src/index.js'
import { isExtendedTopologyDiagram } from './diagram-topology.js'
import { checkCausalSource, isDsl } from './vector-dsl-engines.js'
import { smartPlot, explicitVectorSource, TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js'

export function smartVectorCompiler(body: Record<string, any>, native: boolean): string {
  if (body.generationPath !== 'smart-v2') return native ? 'recraft' : 'llm-svg'
  if (
    body.vectorEngine === 'elk' &&
    explicitVectorSource(body.requirements ?? body.methodContent)?.engine === 'mermaid'
  )
    return 'mermaid'
  if (body.vectorEngine && body.vectorEngine !== 'auto') return body.vectorEngine
  return (
    explicitVectorSource(body.requirements ?? body.methodContent)?.engine ||
    (native
      ? 'recraft'
      : isExtendedTopologyDiagram(body.figureTypeId) || body.figureTypeId === 'mechanism'
        ? 'elk'
        : body.figureTypeId === 'chemical_reaction'
          ? 'smiles'
          : 'llm-svg')
  )
}
export function smartVectorEngine(body: Record<string, any>, native: boolean) {
  const compiler = smartVectorCompiler(body, native)
  return compiler === 'mermaid' ? 'elk' : compiler
}
export function vectorEngineMeta(compiler: string) {
  return compiler === 'mermaid'
    ? { vectorEngineUsed: 'elk', vectorInputSyntax: 'mermaid' }
    : { vectorEngineUsed: compiler }
}
export function smartAdmission(body: Record<string, any>) {
  const source = explicitVectorSource(body.requirements ?? body.methodContent)
  const reject = (message: string, businessCode = 'VECTOR_ENGINE_CONFLICT') => {
    throw Object.assign(Error(message), { businessCode, requestState: 'not_sent' })
  }
  if (body.vectorEngine === 'tikz' || (body.generationPath === 'smart-v2' && source?.engine === 'tikz'))
    reject(TIKZ_UNAVAILABLE, 'TIKZ_UNAVAILABLE')
  if (body.generationPath !== 'smart-v2') return
  if (
    body.vectorEngine !== undefined &&
    !['auto', 'recraft', 'llm-svg', 'plot'].includes(body.vectorEngine) &&
    !isDsl(body.vectorEngine)
  )
    throw Error('Invalid vectorEngine')
  const selected = body.vectorEngine || 'auto'
  if (body.figureTypeId === 'causal_dag') {
    if (source) checkCausalSource(source.engine, source.content)
    if (!['auto', 'elk', 'mermaid'].includes(selected))
      reject('因果图需要 ELK 检查有向关系，请选择自动或 ELK。')
  }
  if (
    source &&
    selected !== 'auto' &&
    selected !== source.engine &&
    !(selected === 'elk' && source.engine === 'mermaid')
  )
    reject('所选引擎 ' + selected + ' 与输入源码 ' + source.engine + ' 不兼容，请选择自动或对应引擎。')
  body.methodContent ??= ''
  body.caption ??= ''
  const kind = getFigureType(body.figureTypeId)?.kind
  if (kind === 'data' && !smartPlot(body)) reject('统计图型需要 plot 引擎，请更换图型或移除非表格源码。')
  if (kind === 'composite' && (source || selected === 'plot'))
    reject('组合图须分别指定面板，不能直接使用单幅源码或 plot 引擎。')
  if (
    kind === 'data' &&
    !body.figureData?.rows?.length &&
    !body.materialFiles?.length &&
    !body.sourceMaterials?.length
  )
    throw Error('Data figures require supplied rows or material files')
  if (kind === 'schematic' && selected === 'plot') reject('所选示意图型与 plot 不兼容，请选择统计图型。')
  if (kind !== 'composite' && smartPlot(body)) {
    body.taskName = 'plot'
    if (materialPlot(body)) materialOptions(body)
  } else body.taskName = 'diagram'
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
    ? {
        ...body,
        requestedPlotType: body.figureTypeId,
        ...(body.figureData || body.figureStyle ? { figureData: { ...body.figureData, options: materialOptions(body) } } : {})
      }
    : body
}
export function vectorResultMeta(value: any) {
  return Object.fromEntries(
    ['vectorEngineUsed', 'vectorInputSyntax', 'sourceCode', 'layeredDocument', 'layoutEvidence']
      .filter((k) => value?.[k] !== undefined)
      .map((k) => [k, value[k]])
  )
}
