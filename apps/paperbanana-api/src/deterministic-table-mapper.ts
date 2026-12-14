import { getPublicationPalette, publicationOptions } from '../../../packages/figure-taxonomy/src/index.js'

const chartTypes = ['bar', 'line', 'scatter', 'boxplot', 'violin', 'heatmap'] as const
type Cell = string | number | null
export type ParsedTable =
  | readonly Readonly<Record<string, Cell>>[]
  | { headers: readonly string[]; rows: readonly (readonly Cell[])[] }

export interface TableMapping {
  figureTypeId: (typeof chartTypes)[number]
  xColumn: string
  yColumn: string
  /** In a long-format heatmap the group is the matrix row, x the column and y the value. */
  groupColumn?: string
  errorBars?: 'none' | 'sd' | 'se' | 'ci95'
  orientation?: 'vertical' | 'horizontal'
  trendline?: 'none' | 'linear'
  showR2?: boolean
  palette?: string
  widthMm?: number
  dpi?: number
  showGrid?: boolean
  showValues?: boolean
  transparent?: boolean
  title?: string
  subtitle?: string
  xLabel?: string
  yLabel?: string
}

export const TABLE_LIMITS = Object.freeze({
  rows: 10_000, columns: 128, cells: 200_000, textBytes: 2 * 1024 * 1024,
  groups: 32, categories: 128, matrixCells: 4096, annotations: 512, codeChars: 256 * 1024
})

const fields = new Set([
  'figureTypeId', 'xColumn', 'yColumn', 'groupColumn', 'errorBars', 'orientation', 'trendline', 'showR2',
  'palette', 'widthMm', 'dpi', 'showGrid', 'showValues', 'transparent', 'title', 'subtitle', 'xLabel', 'yLabel'
])
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i
function fail(message: string, code = 'FIGURE_INPUT_INVALID'): never {
  throw Object.assign(new Error(message), { code, businessCode: code, requestState: 'not_sent' })
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).every(key => typeof key === 'string' &&
      Object.prototype.propertyIsEnumerable.call(value, key) &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value'))
}
function text(value: unknown, nonempty = false): asserts value is string {
  if (typeof value !== 'string' || value.length > 256 || (nonempty && !value.trim()) ||
      /[\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(value))
    fail('文字或列名无效，最多 256 字。')
}
function settings(m: TableMapping) {
  if (!record(m) || Object.keys(m).some(key => !fields.has(key)) || !chartTypes.includes(m.figureTypeId))
    fail('不支持的图型或映射字段。')
  const { figureTypeId: kind, xColumn, yColumn, groupColumn, errorBars = 'none', trendline = 'none' } = m
  const columns = groupColumn === undefined ? [xColumn, yColumn] : [xColumn, yColumn, groupColumn]
  for (const name of columns) text(name, true)
  if (new Set(columns).size !== columns.length) fail('映射列不能重复。')
  for (const label of [m.title, m.subtitle, m.xLabel, m.yLabel]) if (label !== undefined) text(label)
  if (!['none', 'sd', 'se', 'ci95'].includes(errorBars) ||
      (errorBars !== 'none' && !['bar', 'line', 'boxplot', 'violin'].includes(kind)))
    fail('该图型不支持所选误差类型。')
  if (!['none', 'linear'].includes(trendline) || (trendline !== 'none' && kind !== 'scatter') ||
      (m.showR2 !== undefined && (typeof m.showR2 !== 'boolean' || (m.showR2 && trendline !== 'linear'))))
    fail('仅散点图支持线性回归与 R²。')
  if (kind !== 'bar' && m.orientation === 'horizontal') fail('仅柱图支持横向。')
  publicationOptions(m, undefined, fail)
  const palette = getPublicationPalette(m.palette && m.palette !== 'default' ? m.palette : kind === 'heatmap' ? 'viridis' : 'okabe_ito')!
  const { widthMm = 120, dpi = 300, transparent = false } = m
  const aspect = kind === 'heatmap' ? 0.8 : 0.72
  const pixels = widthMm / 25.4 * dpi
  if (pixels > 8192 || pixels * pixels * aspect > 24_000_000) fail('图像超出渲染器的像素上限。')
  return {
    kind, columns, errorBars, trendline, widthMm, dpi, aspect, transparent, palette: palette.id,
    colors: palette.colors, group: groupColumn ?? null, horizontal: m.orientation === 'horizontal',
    showR2: m.showR2 ?? trendline === 'linear', showValues: m.showValues ?? false, showGrid: m.showGrid ?? false,
    title: m.title ?? '', subtitle: m.subtitle ?? '', xLabel: m.xLabel ?? xColumn, yLabel: m.yLabel ?? yColumn
  }
}

function projectedRows(input: ParsedTable, columns: string[]) {
  const matrix = 'headers' in input
  if (matrix && (!record(input) || Object.keys(input).some(k => k !== 'headers' && k !== 'rows') ||
      !Array.isArray(input.headers) || !Array.isArray(input.rows)) ||
      !matrix && !Array.isArray(input)) fail('需要对象行数组或表头和行数组。')
  const rows = matrix ? input.rows : input
  if (!rows.length || rows.length > TABLE_LIMITS.rows) fail('表格为空或行数超限。')
  const headers = new Set<string>()
  function add(name: string) {
    text(name, true)
    headers.add(name)
    if (headers.size > TABLE_LIMITS.columns || headers.size * rows.length > TABLE_LIMITS.cells)
      fail('表格列数或单元格数超限。')
  }
  if (matrix) {
    for (const header of input.headers) {
      if (headers.has(header)) fail('表头存在重复列名。')
      add(header)
    }
  } else {
    for (const row of input) {
      if (!record(row)) fail('表格行必须为普通对象。')
      for (const key of Object.keys(row)) add(key)
    }
  }
  for (const name of columns)
    if (!headers.has(name)) fail('缺少映射列 ' + name, 'TABLE_COLUMN_MISSING')
  const indices = columns.map(name => [...headers].indexOf(name))
  let bytes = 0
  function validate(cell: unknown) {
    if (cell === null || (typeof cell === 'number' && Number.isFinite(cell))) return
    text(cell)
    bytes += Buffer.byteLength(cell)
    if (bytes > TABLE_LIMITS.textBytes) fail('表格文本过长。')
  }
  return Array.from(rows, (row): Cell[] => {
    if (Array.isArray(row)) {
      if (!matrix || row.length !== headers.size) fail('行宽与表头不一致。')
      for (const cell of row) validate(cell)
      return indices.map(i => row[i])
    }
    if (matrix || !record(row)) fail('无效表格行。')
    for (const cell of Object.values(row)) validate(cell)
    return columns.map(name => Object.hasOwn(row, name) ? row[name] as Cell : null)
  })
}

function numeric(value: Cell, name: string, row: number) {
  if (typeof value === 'number' || (typeof value === 'string' && decimal.test(value.trim()))) {
    const n = Number(value)
    // Reject underflow to zero and keep squares used by OLS/SD finite.
    if (n === 0 && (typeof value === 'number' || !/[1-9]/.test(value.trim().split(/e/i)[0]))) return 0
    if (Math.abs(n) >= 1e-100 && Math.abs(n) <= 1e100) return n
  }
  return fail(`第 ${row} 条数据的 ${name} 列需要有限十进制数，非零值的绝对值须在 1e-100 至 1e100 之间。`, 'TABLE_NON_NUMERIC')
}

type Observation = { x: number | string; y: number; group: string | null; row: number }
// Compensated summation plus a corrected second pass keeps the summary and
// the rendered errors meaningful even for tightly clustered large readings.
function sum(values: number[]) {
  let total = 0, lost = 0
  for (const v of values) {
    const next = total + v
    lost += Math.abs(total) >= Math.abs(v) ? (total - next) + v : (v - next) + total
    total = next
  }
  return total + lost
}
function stats(rows: Observation[]) {
  const n = rows.length
  const mean = sum(rows.map(r => r.y)) / n
  const residuals = rows.map(r => r.y - mean)
  const m2 = sum(residuals.map(v => v * v)) - sum(residuals) ** 2 / n
  return { n, mean, sampleStdDev: n > 1 ? Math.sqrt(Math.max(0, m2) / (n - 1)) : null }
}

/**
 * Pure local compiler. sourceRows are one-based data row numbers, excluding
 * the header. Repeated (group,x) observations form one mean for bars, lines
 * and heatmap cells. Scatter and distributions keep every raw observation.
 * Send workerRequest unchanged to plot-worker, without a model repair loop.
 */
export function mapTableToPlot(input: ParsedTable, mapping: TableMapping) {
  const opt = settings(mapping)
  if (!input || typeof input !== 'object') fail('表格输入无效。')
  const rows = projectedRows(input, opt.columns)
  const missing = opt.columns.map(() => 0)
  const observations: Observation[] = []
  const quantitative = opt.kind === 'line' || opt.kind === 'scatter'
  const blank = (value: Cell) => value === null || (typeof value === 'string' && !value.trim())
  for (const [i, row] of rows.entries()) {
    for (const [j, value] of row.entries()) if (blank(value)) missing[j]++
    const x = blank(row[0]) ? null : quantitative ? numeric(row[0], opt.columns[0], i + 1) : String(row[0])
    const y = blank(row[1]) ? null : numeric(row[1], opt.columns[1], i + 1)
    if (x === null || y === null || (opt.group !== null && blank(row[2]))) continue
    observations.push({ x, y, group: opt.group === null ? null : String(row[2]), row: i + 1 })
  }
  if (!observations.length) fail('过滤空值后没有完整观测。', 'TABLE_EMPTY')
  const series = Map.groupBy(observations, r => r.group)
  const xValues = [...new Set(observations.map(r => r.x))]
  if (series.size > TABLE_LIMITS.groups || (!quantitative && xValues.length > TABLE_LIMITS.categories) ||
      (opt.kind === 'heatmap' && series.size * xValues.length > TABLE_LIMITS.matrixCells))
    fail('类别、分组或热图网格过多。')
  const groups = Array.from(series, ([group, values]) => ({ group, ...stats(values) }))
  const cells = Array.from(series, ([group, values]) => {
    const byX = Map.groupBy(values, r => r.x)
    if (opt.trendline === 'linear' && byX.size < 2) fail('每组线性回归至少需要两个不同的 x 值。')
    return Array.from(byX, ([x, samples]) => {
      if (opt.errorBars !== 'none' && samples.length < 2) fail('估计误差需要每组每个 x 至少两个重复观测。')
      return { group, x, ...stats(samples), sourceRows: samples.map(s => s.row) }
    })
  }).flat()
  if (opt.showValues && (opt.kind === 'scatter' ? observations.length : cells.length) > TABLE_LIMITS.annotations)
    fail('数值标注过多。')
  const summary = {
    figureTypeId: opt.kind, columns: opt.columns, inputRows: rows.length, usedRows: observations.length,
    droppedRows: rows.length - observations.length, missingByColumn: Object.fromEntries(opt.columns.map((k, i) => [k, missing[i]])),
    groups, cells, errorBars: opt.errorBars, palette: opt.palette
  }

  // Two layers: JSON data, then a quoted Python string literal. Encode every
  // backtick too: the worker extracts Markdown fences BEFORE compiling Python.
  const data = JSON.stringify({ ...opt, rows: observations.map(r => [r.x, r.y, r.group]) })
    .replaceAll('\x60', '\\u0060')
  const code = 'import json\nd = json.loads(' + JSON.stringify(data) + ')\n' +
    theme + programs[opt.kind] + finish
  if (code.length > TABLE_LIMITS.codeChars) fail('生成的绘图程序超过渲染器上限。')
  const workerRequest = { code, vector_output: true, width_mm: opt.widthMm, dpi: opt.dpi, transparent: opt.transparent }
  return { code, workerRequest, summary }
}

const theme = `
from math import fsum
import numpy as np
import matplotlib.pyplot as plt
from matplotlib.patches import Patch
plt.rcParams.update({
    'text.usetex': False, 'text.parse_math': False, 'svg.fonttype': 'none',
    'font.size': 8, 'axes.titlesize': 9, 'axes.labelsize': 8, 'legend.fontsize': 7,
    'xtick.labelsize': 7, 'ytick.labelsize': 7, 'axes.linewidth': 0.7,
    'axes.spines.top': False, 'axes.spines.right': False, 'axes.axisbelow': True,
    'lines.linewidth': 1.2, 'grid.linewidth': 0.45, 'grid.alpha': 0.32,
    'axes.edgecolor': '#38424A', 'text.color': '#202830'
})
width = d['widthMm'] / 25.4
fig, ax = plt.subplots(figsize=(width, width * d['aspect']), layout='constrained')
colors = d['colors']
xs = list(dict.fromkeys(row[0] for row in d['rows']))
groups = list(dict.fromkeys(row[2] for row in d['rows']))
positions = {x: i for i, x in enumerate(xs)}
series = {g: [] for g in groups}
cells = {g: {} for g in groups}
for x, y, g in d['rows']:
    y = float(y)
    series[g].append((x, y))
    cells[g].setdefault(x, []).append(y)
handles, labels = [], []
validation = {'observations': len(d['rows']), 'groups': len(groups), 'errors': [], 'r2': []}
def average(values):
    return fsum(values) / len(values)
def uncertainty(values):
    center = average(values)
    residuals = [v-center for v in values]
    m2 = fsum(v*v for v in residuals) - fsum(residuals)**2 / len(values)
    sd = float(np.sqrt(max(0, m2) / (len(values)-1)))
    if d['errorBars'] == 'sd':
        return sd
    se = sd / np.sqrt(len(values))
    if d['errorBars'] == 'ci95':
        from scipy.stats import t
        return float(t.ppf(0.975, len(values)-1)) * se
    return se
def errors(samples):
    if d['errorBars'] == 'none':
        return None
    result = [uncertainty(v) for v in samples]
    validation['errors'].extend(result)
    return result
def annotate(x, y, value):
    if d['showValues']:
        ax.annotate(format(value, '.4g'), (x,y), xytext=(0,4), textcoords='offset points', ha='center', fontsize=7)
def categories(horizontal=False):
    if horizontal:
        ax.set_yticks(range(len(xs)), xs)
        ax.invert_yaxis()
    else:
        ax.set_xticks(range(len(xs)), xs, rotation=30 if len(xs)>5 else 0)
def key(handle, name):
    if name is not None:
        handles.append(handle)
        labels.append(name)
if d['showGrid'] and d['kind'] != 'heatmap':
    ax.grid(True, axis='x' if d['horizontal'] else 'y')
`

const distributions = `
step = 0.8 / len(groups)
for j, group in enumerate(groups):
    color = colors[j % len(colors)]
    key(Patch(facecolor=color, alpha=0.7), group)
    for x, vals in cells[group].items():
        p = positions[x] + (j - (len(groups)-1)/2) * step
        if d['kind'] == 'boxplot':
            ax.boxplot([vals], positions=[p], widths=step*0.72, manage_ticks=False, patch_artist=True,
                       showfliers=False, boxprops={'facecolor':color, 'alpha':0.45},
                       medianprops={'color':'#1B2633','linewidth':1.2})
            offsets = ((np.arange(len(vals))*0.61803398875 + 0.5) % 1 - 0.5) * step*0.48
            ax.scatter(p+offsets, vals, s=8, color=color, edgecolors='white', linewidths=0.3, zorder=3)
        else:
            # Do not fabricate a density for a singleton or constant sample.
            if min(vals) != max(vals):
                parts = ax.violinplot([vals], positions=[p], widths=step*0.9, showextrema=False)
                for body in parts['bodies']:
                    body.set_facecolor(color)
                    body.set_alpha(0.55)
            q1, median, q3 = np.percentile(vals, [25,50,75])
            ax.vlines(p, q1, q3, color='#243340', linewidth=2)
            ax.hlines(median, p-step*0.12, p+step*0.12, color='#243340', linewidth=1.4)
        mean = average(vals)
        if d['errorBars'] != 'none':
            ax.errorbar([p], [mean], yerr=errors([vals]), fmt='D', ms=3, mfc='white', color='#202830', capsize=2, zorder=4)
        annotate(p, max(vals), mean)
categories()
`

const programs = {
  bar: `
step = 0.8 / len(groups)
for j, group in enumerate(groups):
    samples = list(cells[group].values())
    coords = [positions[x]+(j-(len(groups)-1)/2)*step for x in cells[group]]
    means = [average(v) for v in samples]
    err = errors(samples)
    color = colors[j % len(colors)]
    if d['horizontal']:
        bars = ax.barh(coords, means, height=step*0.92, xerr=err, color=color, capsize=2)
    else:
        bars = ax.bar(coords, means, width=step*0.92, yerr=err, color=color, capsize=2)
    key(bars, group)
    if d['showValues']:
        ax.bar_label(bars, labels=[format(v,'.4g') for v in means], padding=2, fontsize=7)
categories(d['horizontal'])
ax.margins(x=0.18 if d['horizontal'] else 0.05, y=0.05 if d['horizontal'] else 0.16)
`,
  line: `
for j, group in enumerate(groups):
    coords = sorted(cells[group])
    samples = [cells[group][x] for x in coords]
    means = np.array([average(v) for v in samples])
    color = colors[j % len(colors)]
    line, = ax.plot(coords, means, color=color, marker=['o','s','^','D'][j%4], ms=3)
    key(line, group)
    err = errors(samples)
    if err is not None:
        if len(coords) == 1:
            ax.errorbar(coords, means, yerr=err, fmt='none', color=color, capsize=2)
        else:
            ax.fill_between(coords, means-err, means+err, color=color, alpha=0.18, linewidth=0)
    for x, y in zip(coords, means):
        annotate(x, y, y)
`,
  scatter: `
for j, group in enumerate(groups):
    color = colors[j % len(colors)]
    x, y = np.asarray(series[group], dtype=float).T
    points = ax.scatter(x, y, color=color, marker=['o','s','^','D'][j%4], s=15, alpha=0.78, linewidths=0.3)
    label = group
    if d['trendline'] == 'linear':
        # Shift first so a large common offset does not lose the variation.
        xc, yc = x-x[0], y-y[0]
        xc, yc = xc-average(xc), yc-average(yc)
        slope = np.dot(xc,yc)/np.dot(xc,xc)
        xx = np.array([x.min(), x.max()])
        ax.plot(xx, average(y)+slope*((xx-x[0])-average(x-x[0])), color=color)
        r2 = None if np.all(y==y[0]) else float(np.clip(1-np.sum((yc-slope*xc)**2)/np.dot(yc,yc), 0, 1))
        validation['r2'].append(r2)
        if d['showR2']:
            label = (group+'  ' if group is not None else '') + 'R² = ' + ('N/A' if r2 is None else format(r2,'.3f'))
    key(points, label)
    if d['showValues']:
        for xx, yy in zip(x, y):
            annotate(xx, yy, yy)
`,
  boxplot: distributions,
  violin: distributions,
  heatmap: `
from matplotlib.colors import LinearSegmentedColormap
matrix = np.full((len(groups), len(xs)), np.nan)
for j, group in enumerate(groups):
    for x, vals in cells[group].items():
        matrix[j,positions[x]] = average(vals)
cmap = LinearSegmentedColormap.from_list('publication', colors)
mesh = ax.pcolormesh(np.ma.masked_invalid(matrix), cmap=cmap, shading='flat', rasterized=False,
                     edgecolors='white' if d['showGrid'] else 'none', linewidth=0.35)
fig.colorbar(mesh, ax=ax, label=d['yLabel'], pad=0.03)
ax.set_xticks(np.arange(len(xs))+0.5, xs, rotation=30 if len(xs)>5 else 0)
ax.set_yticks(np.arange(len(groups))+0.5, [g if g is not None else '' for g in groups])
ax.invert_yaxis()
if d['showValues']:
    for (j,i), value in np.ndenumerate(matrix):
        if np.isfinite(value):
            r,g,b,a = cmap(mesh.norm(value))
            ink = '#172129' if 0.299*r+0.587*g+0.114*b > 0.56 else 'white'
            ax.text(i+0.5, j+0.5, format(value,'.4g'), ha='center', va='center', color=ink, fontsize=7)
validation['populatedCells'] = int(np.isfinite(matrix).sum())
`
}

const finish = `
if handles:
    ax.legend(handles, labels, frameon=False, loc='best')
ax.set_xlabel(d['yLabel'] if d['horizontal'] else d['xLabel'])
ax.set_ylabel((d['group'] or '') if d['kind']=='heatmap' else d['xLabel'] if d['horizontal'] else d['yLabel'])
if d['title']:
    fig.suptitle(d['title'], fontsize=10, fontweight='bold')
if d['subtitle']:
    ax.set_title(d['subtitle'], fontsize=8, loc='left')
fig._tuyan_validation = validation
`.trimEnd()
