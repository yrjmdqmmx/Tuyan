import { createHash } from 'node:crypto'
import { mapTableToPlot } from './deterministic-table-mapper.js'
import { FigureExportError } from './figure-export.js'
import { assertPlotWorkerAvailable } from './plot-code-repair.js'
import type { JobReadPrincipal } from './server.js'

export type MappedPlotTools = {
  loadTable?: (owner: string, id: string, sheet?: string) => Promise<{
    table: unknown; source: {materialFileId: string; sha256: string; format: string; sheet?: string}
  }>
  renderPlot?: (code: string, vector: boolean, options: Record<string, unknown>) =>
    Promise<{base64: string; error: string; svg?: string; validation?: any}>
}

function parsedTable(value: any) {
  if (value && typeof value === 'object' && !Array.isArray(value) &&
      Array.isArray(value.columns) && Object.keys(value).every(k => k === 'columns' || k === 'rows'))
    return {headers: value.columns, rows: value.rows}
  return value
}

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export async function renderMappedPlot(body: any, principal: JobReadPrincipal, tools: MappedPlotTools) {
  const inline = Object.hasOwn(body,'table')
  if (inline === Object.hasOwn(body,'materialFileId') || (inline && body.sheet !== undefined))
    throw new FigureExportError('请选择一份表格或已上传的材料文件。')
  let input = body.table, origin
  if (!inline) {
    if (typeof body.materialFileId !== 'string' || !/^[-\w]{1,80}$/.test(body.materialFileId) ||
        (body.sheet !== undefined && (typeof body.sheet !== 'string' || !body.sheet.trim() || body.sheet.length > 128)))
      throw new FigureExportError('请检查材料 ID 和工作表名。')
    if (!tools.loadTable) throw new FigureExportError('材料读取不可用。',503)
    const loaded = await tools.loadTable(principal.userId || principal.guestOwner!, body.materialFileId, body.sheet)
    input = loaded.table
    origin = loaded.source
  }
  let mapped
  try { mapped = mapTableToPlot(parsedTable(input), body.mapping) }
  catch (error: any) {
    throw Object.assign(new FigureExportError(error.businessCode ? error.message : '表格数据或映射无效。'),
      {businessCode:error.businessCode || 'FIGURE_INPUT_INVALID'})
  }
  if (!tools.renderPlot) throw new FigureExportError('绘图服务未配置。',503)
  // Only this compiler can supply program text and worker flags. Never spread
  // caller-supplied settings into the worker request or enter a repair loop.
  const {code, width_mm, dpi, transparent} = mapped.workerRequest
  let result
  try {
    result = await tools.renderPlot(code, true, {width_mm, dpi, transparent})
    assertPlotWorkerAvailable(200, result.error)
  } catch (error: any) {
    if (error.businessCode === 'PLOT_WORKER_BUSY')
      throw Object.assign(new FigureExportError(error.message,503),{businessCode:error.businessCode})
    throw new FigureExportError('绘图服务暂不可用。',503)
  }
  const {svg,base64:pngBase64,validation:v} = result
  if (result.error || !svg || !pngBase64 || v?.vector !== true || v.sameScene !== true ||
      v.codeHash !== hash(code.trim()) || v.svgHash !== hash(svg) || v.pngHash !== hash(Buffer.from(pngBase64,'base64')) ||
      !pngBase64.startsWith('iVBORw0KGgo') || /<(?:[\w.-]+:)?(?:image|script|foreignObject)\b/i.test(svg))
    throw new FigureExportError('未获得同源矢量图和 PNG 预览，请检查数据或稍后重试。',502)
  const warnings: string[] = []
  if (mapped.summary.droppedRows) warnings.push(`已略过 ${mapped.summary.droppedRows} 行缺失值，详见统计摘要。`)
  if (origin?.format === 'xlsx') warnings.push('公式采用文件中保存的缓存结果，日期可能为序列值。')
  if (Buffer.byteLength(code) > 48 * 1024) warnings.push('Python 源码超过 48 KiB，仅供本地下载，工作区同步时请省略源码。')
  return {svg, pngBase64, vectorEngineUsed:'plot', warnings,
    summary:{...mapped.summary, ...(origin ? {source:origin} : {}), codeHash:v.codeHash, svgHash:v.svgHash, pngHash:v.pngHash},
    sourceCode:{language:'python', content:code, filename:'figure.py'}}
}
