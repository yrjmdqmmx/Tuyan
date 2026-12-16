import { finite, isV3CaseId, v3CostValue, V3_COMPARE_MAX } from './benchmarkV3.js'

// Labels and helpers used only by the lazily loaded v3 detail views (profile,
// case, comparison, Pareto, methodology), kept off the ranking's first screen.

export const V3_AXIS_LABELS = Object.freeze({
  scientific_faithfulness: '科研忠实度',
  text_symbol_accuracy: '文字符号',
  quantitative_accuracy: '数值准确',
  instruction_adherence: '指令遵从',
  publication_readability: '出版可读性',
  edit_precision_preservation: '编辑精度与保持',
})
export const V3_RED_LINE_LABELS = Object.freeze({
  missing_critical_entity: '缺失关键实体',
  topology_direction_error: '拓扑或方向错误',
  quantitative_formula_error: '数值或公式错误',
  edit_target_or_preservation_failure: '编辑目标或保持失败',
  execution_or_format_failure: '执行或格式失败',
})
export const V3_KIND_LABELS = Object.freeze({
  image_generation: '生成',
  image_edit: '局部精修',
  python_plot: 'Python 绘图',
  elk_topology: 'ELK 拓扑',
  native_svg: '原生 SVG',
  svg_patch: 'SVG Patch',
})
const TRACK_KINDS = Object.freeze({
  image_generation: ['image_generation'],
  image_edit: ['image_edit'],
  image_combined: ['image_generation', 'image_edit'],
  vector_code: ['python_plot', 'elk_topology', 'native_svg', 'svg_patch'],
})
export const v3TrackKinds = (track) => TRACK_KINDS[track] || []
const CASE_TRACK = Object.freeze({ g: 'image_generation', e: 'image_edit', p: 'vector_code', k: 'vector_code', s: 'vector_code', x: 'vector_code' })

/** The board a case page reads: the current track when it contains the case, otherwise the case's own track. */
export function v3CaseTrack(caseId, preferred) {
  const own = CASE_TRACK[String(caseId || '')[0]]
  if (!own || !isV3CaseId(caseId)) return null
  return preferred === 'image_combined' && own !== 'vector_code' ? preferred : own
}

export function readCompareParam(search = globalThis.location?.search || '') {
  const value = new URLSearchParams(search).get('compare') || ''
  return [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))].slice(0, V3_COMPARE_MAX)
}

/**
 * Pareto rows for quality vs. cost or vs. median latency. Unknown values and
 * boards with no scientifically usable sample are listed separately, never
 * plotted as zero.
 */
export function v3ParetoRows(models, axis = 'cost') {
  const included = []
  const excluded = []
  for (const model of models) {
    const x = axis === 'elapsed' ? finite(model.medianElapsedMs) : v3CostValue(model)
    const y = finite(model.effectiveScore)
    if (!(finite(model.usableRate) > 0)) excluded.push({ model, reason: '无科学可用样本' })
    else if (x === null || y === null) excluded.push({ model, reason: axis === 'elapsed' ? '耗时未知' : '价格未知' })
    else included.push({ model, x, y })
  }
  return { included, excluded }
}
export function v3Frontier(rows) {
  return rows.filter((a) => !rows.some((b) => b.x <= a.x && b.y >= a.y && (b.x < a.x || b.y > a.y)))
    .sort((left, right) => left.x - right.x || right.y - left.y)
}
