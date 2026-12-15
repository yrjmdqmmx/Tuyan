import { TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js'
import { normalizeFigureStyle } from '../../../packages/figure-taxonomy/src/figure-style.js'
import { FIGURE_TYPES } from './figure-compiler.js'
import { FigureExportError } from './figure-export.js'
import { renderProgrammaticSvg } from './programmatic-svg.js'
import { vectorEngineMeta } from './smart-vector-route.js'
import { layeredDocumentFromSvg } from './svg-semantic-layers.js'
import { compileVectorDsl, isDsl } from './vector-dsl-engines.js'

const invalid = (message: string, businessCode = 'VECTOR_DSL_INVALID', line?: number, status = 400): never => {
  throw Object.assign(new FigureExportError(message, status), {
    businessCode, ...(line ? {line} : {}), requestState: 'not_sent'
  })
}

let active = 0
/** This action never calls generateVectorDsl or interprets a payload as a prompt. */
export async function recompileVectorSource(body: Record<string, any>) {
  const {content, figureTypeId} = body
  const engine = body.engine === 'dot' ? 'graphviz' : body.engine === 'elk-json' ? 'elk' : body.engine
  if (engine === 'tikz') invalid(TIKZ_UNAVAILABLE, 'TIKZ_UNAVAILABLE')
  if (engine === 'python')
    invalid('Python 源码仅供查看和下载。请使用表格列映射或重新生成图件。', 'PYTHON_RECOMPILE_UNAVAILABLE')
  if (typeof engine !== 'string' || !isDsl(engine)) invalid('请选择 ELK JSON、Graphviz DOT、SMILES 或 Mermaid。')
  if (typeof content !== 'string' || !content.trim() || Buffer.byteLength(content) > 48000 || content.split('\n').length > 500)
    invalid('请输入非空源码，最多 48000 字节和 500 行。')
  if (figureTypeId !== undefined && !FIGURE_TYPES.includes(figureTypeId)) invalid('不支持该结构图型。')
  if (figureTypeId === 'causal_dag' && engine !== 'elk' && engine !== 'mermaid')
    invalid('因果图须使用 ELK JSON 或 Mermaid 流程图。', 'VECTOR_ENGINE_CONFLICT')
  if (active >= 2) invalid('编译器繁忙，请稍后重试。', 'VECTOR_DSL_BUSY', undefined, 429)
  active++
  try {
    const figureStyle = normalizeFigureStyle(body.figureStyle)
    const result = await compileVectorDsl(engine, content, {
      generationPath: 'smart-v2', isolated: true, figureTypeId, figureStyle
    })
    const rendered = await renderProgrammaticSvg(result.svg)
    const layeredDocument = layeredDocumentFromSvg(result.svg)
    const warnings = [...rendered.codeIssues]
    if (result.layoutEvidence && !result.layoutEvidence.passed)
      warnings.push('当前布局仍有碰撞或印刷可读性问题，请检查布局证据。')
    return { ...result, ...vectorEngineMeta(engine), ...(layeredDocument ? {layeredDocument} : {}), warnings }
  } catch (error: any) {
    if (error.businessCode === 'CAUSAL_DAG_CYCLE') invalid('因果图包含循环，请检查箭头方向。', error.businessCode)
    if (/^FIGURE_STYLE_INVALID/.test(error.message)) invalid('请检查主题、色板和印刷尺寸。', 'FIGURE_STYLE_INVALID')
    if (/timed out|TIMEOUT/.test(error.message)) invalid('编译超时，请减少节点或简化源码。', 'VECTOR_DSL_TIMEOUT', undefined, 422)
    if (/^PROGRAMMATIC_SVG_BUSY/.test(error.message)) invalid('渲染器繁忙，请稍后重试。', 'VECTOR_DSL_BUSY', undefined, 429)
    const hint = engine === 'elk' ? '请检查 ELK JSON 语法、节点 ID 和边的端点。'
      : engine === 'mermaid' ? '请使用基础流程、状态、实体关系或顺序语句。'
      : engine === 'graphviz' ? '请检查 DOT 语法并移除链接、外部图片或交互属性。'
      : '请检查 SMILES 分子和反应式。'
    const detail = /^(?:DIAGRAM_LAYOUT_|FIGURE_SPEC_INVALID)/.test(error.message) ? ' ' + error.message : ''
    return invalid(hint + detail, error.businessCode || 'VECTOR_DSL_INVALID', error.line)
  } finally {
    active--
  }
}
