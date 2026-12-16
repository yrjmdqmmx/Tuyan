import { useEffect, useMemo, useRef, useState } from 'react'
import InfoTip from './InfoTip.jsx'
import { useBenchmarkLocale } from './BenchmarkLocale.jsx'
import { V3ModelIdentity, V3Segment } from './BenchmarkV3Board.jsx'
import { v3ModelName, fmtDuration, fmtRate, fmtScore, fmtUsd, v3CostValue, v3ProfileHref } from './benchmarkV3.js'
import { v3Frontier, v3ParetoRows } from './benchmarkV3Detail.js'
import './benchmarkV3Detail.css'

const AXES = [{ id: 'cost', label: '单图价格' }, { id: 'elapsed', label: '中位耗时' }]
const PAD = { left: 34, right: 34, top: 38, bottom: 54 }
const modelQuery = (model, query) => query.track === 'overview' && model.track ? { ...query, track: model.track } : query

function niceStep(span, count = 5) {
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw) || raw
}

/** Log scale when every value is positive and spans a decade; linear from zero otherwise. */
export function v3Scale(values) {
  const min = Math.min(...values), max = Math.max(...values)
  if (min > 0 && max / min >= 8) {
    const low = 10 ** Math.floor(Math.log10(min)), high = 10 ** Math.ceil(Math.log10(max))
    const ticks = []
    for (let power = Math.log10(low); power <= Math.log10(high) + 1e-9; power++) for (const n of [1, 2, 5]) {
      const value = Number((n * 10 ** power).toPrecision(6))
      if (value >= low && value <= high) ticks.push(value)
    }
    return { at: (value) => Math.log(value / low) / Math.log(high / low), ticks }
  }
  if (max === 0) return { at: () => 0, ticks: [0] }
  const step = niceStep(Math.max(max, 1e-9))
  const high = Math.ceil(max / step) * step || 1
  const ticks = Array.from({ length: Math.round(high / step) + 1 }, (_, index) => Number((index * step).toPrecision(6)))
  return { at: (value) => value / high, ticks }
}

// Reserve space for the point cloud first. Prefer the full name on the
// inward side, then a rank. The adjacent list always shows every name.
function placeLabel(point, boxes, width, bottom) {
  const { model, cx, cy } = point
  const left = cx > width / 2
  for (const text of [v3ModelName(model), `#${model.overallRank}`]) {
    const size = Array.from(text).reduce((sum, char) => sum + (/[il. -]/u.test(char) ? 4 : /[a-z0-9]/u.test(char) ? 8 : 13), 4)
    for (const dy of [-13, 13, 0]) {
      for (const end of [left, !left]) {
        const x = cx + (end ? -11 : 11)
        const y = cy + dy
        const l = end ? x - size : x
        const r = l + size
        if (l < PAD.left || r > width - 4 || y < PAD.top - 8 || y > bottom - 6) continue
        if (boxes.some((box) => l < box.right && r > box.left && Math.abs(y - box.y) < 19)) continue
        boxes.push({ left: l - 3, right: r + 3, y })
        return <text key={model.profileId} className="bench-v3-point-label" x={x} y={y} textAnchor={end ? 'end' : 'start'} dominantBaseline="middle">{text}</text>
      }
    }
  }
  return null
}

function Plot({ rows, frontier, axis, query, format, selected, activate }) {
  const { t } = useBenchmarkLocale()
  const svg = useRef(null)
  const [width, setWidth] = useState(640)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))))
    observer.observe(svg.current)
    return () => observer.disconnect()
  }, [])
  const height = Math.min(420, Math.max(300, Math.round(width * .55)))
  const bottom = height - PAD.bottom
  const x = v3Scale(rows.map((row) => row.x))
  const lowY = Math.max(0, Math.floor(Math.min(...rows.map((row) => row.y)) - .5))
  const highY = Math.min(10, Math.ceil(Math.max(...rows.map((row) => row.y)) + .5))
  const px = (value) => PAD.left + x.at(value) * (width - PAD.left - PAD.right)
  const py = (value) => bottom - ((value - lowY) / Math.max(highY - lowY, 1)) * (bottom - PAD.top)
  const yTicks = Array.from({ length: highY - lowY + 1 }, (_, index) => lowY + index)
  const xTicks = []
  for (const tick of x.ticks) {
    if (!xTicks.length || px(tick) - px(xTicks.at(-1)) >= 62) xTicks.push(tick)
  }
  const points = new Map(rows.map((row) => [row, { model: row.model, cx: px(row.x), cy: py(row.y) }]))
  const boxes = Array.from(points.values(), ({ cx, cy }) => ({ left: cx - 8, right: cx + 8, y: cy }))
  const path = frontier.map((row, index) => `${index ? 'L' : 'M'}${px(row.x)},${py(row.y)}`).join(' ')
  const xLabel = axis === 'elapsed' ? t('中位耗时') : t('单图价格（USD）')
  return <>
    <svg ref={svg} className="bench-v3-plot" viewBox={`0 0 ${width} ${height}`} role="group" aria-label={t('综合分与{v0}散点图', { v0: xLabel })}>
      {yTicks.map((tick) => <g key={`y${tick}`} className="bench-v3-grid"><line x1={PAD.left} x2={width - PAD.right} y1={py(tick)} y2={py(tick)} /><text x={PAD.left - 10} y={py(tick) + 4} textAnchor="end">{tick}</text></g>)}
      {xTicks.map((tick) => <g key={`x${tick}`} className="bench-v3-grid"><line x1={px(tick)} x2={px(tick)} y1={PAD.top} y2={bottom} /><text x={px(tick)} y={bottom + 19} textAnchor="middle">{format(tick)}</text></g>)}
      <text className="bench-v3-axis-label" x={width - 4} y={height - 6} textAnchor="end">{xLabel}</text>
      <text className="bench-v3-axis-label" x={4} y={16}>{t('综合分')}</text>
      {path ? <path className="bench-v3-frontier-line" d={path} /> : null}
      {frontier.map((row) => placeLabel(points.get(row), boxes, width, bottom))}
      {/* The workspace intercepts HTML anchors using .href, an SVGAnimatedString
          here. Keep native link navigation, including keyboard and new tabs. */}
      {rows.map((row) => {
        const { model, cx, cy } = points.get(row)
        const best = frontier.includes(row)
        return <a key={model.profileId} href={v3ProfileHref(model, modelQuery(model, query))} aria-label={`${v3ModelName(model)} · ${t('综合分')} ${fmtScore(row.y)} · ${format(row.x)}`} onClick={(event) => event.stopPropagation()} onFocus={() => activate(row)} onPointerEnter={() => activate(row)}>
          <circle cx={cx} cy={cy} r={best ? 6 : 5} className={`bench-v3-point${best ? ' is-frontier' : ''}${model.lifecycle === 'retired' ? ' is-retired' : ''}`} />
        </a>
      })}
      <circle className="bench-v3-halo" cx={px(selected.x)} cy={py(selected.y)} r="10" />
    </svg>
    <figcaption className="bench-v3-legend">
      <span className="is-frontier">{t('帕累托前沿')}</span><span>{t('其他模型')}</span>
      {rows.some(({ model }) => model.lifecycle === 'retired') && <span className="is-retired">{t('已退市')}</span>}
    </figcaption>
  </>
}

export default function BenchmarkV3Pareto({ models, query }) {
  const { t } = useBenchmarkLocale()
  const [axis, setAxis] = useState('cost')
  const [activeId, setActiveId] = useState('')
  const { included, excluded } = useMemo(() => v3ParetoRows(models, axis), [models, axis])
  const frontier = useMemo(() => v3Frontier(included), [included])
  const format = axis === 'elapsed' ? fmtDuration : (value) => fmtUsd(value) ?? '—'
  const selected = included.find((row) => row.model.profileId === activeId) || frontier.at(-1)
  const activate = (row) => setActiveId(row.model.profileId)
  return <section className="bench-v3-pareto" aria-label={t('帕累托视图')}>
    <div className="bench-v3-pareto-layout">
      <figure className="bench-v3-plot-frame">
        <V3Segment label="帕累托横轴" options={AXES} value={axis} onChange={setAxis} />
        {selected ? <Plot rows={included} frontier={frontier} axis={axis} query={query} format={format} selected={selected} activate={activate} /> : <p className="bench-empty">{t('暂无可比较的模型')}</p>}
      </figure>
      <aside className="bench-v3-frontier" aria-label={t('帕累托最优')}>
        {selected && <div className="bench-v3-readout" aria-live="polite" aria-atomic="true">
          <V3ModelIdentity model={selected.model} query={modelQuery(selected.model, query)} />
          <dl>
            <div><dt>{t('综合分')}</dt><dd>{fmtScore(selected.y)}</dd></div>
            <div><dt>{t('可用率')}</dt><dd>{fmtRate(selected.model.usableRate)}</dd></div>
            <div><dt>{t('单图价格')}</dt><dd>{fmtUsd(v3CostValue(selected.model)) ?? '—'}</dd></div>
            <div><dt>{t('中位耗时')}</dt><dd>{fmtDuration(selected.model.medianElapsedMs)}</dd></div>
          </dl>
        </div>}
        <h2>{t('帕累托最优')}<span>{frontier.length}</span><InfoTip label={t('帕累托最优说明')}>{t('没有其他模型能以更低的价格或更短的耗时达到同等或更高的综合分。')}</InfoTip></h2>
        <ol>{frontier.map((row) => <li key={row.model.profileId} onPointerEnter={() => activate(row)} onFocus={() => activate(row)}>
          <span className="bench-v3-frontier-rank">#{row.model.overallRank}</span><V3ModelIdentity model={row.model} query={modelQuery(row.model, query)} /><span><b>{fmtScore(row.y)}</b><small>{format(row.x)}</small></span>
        </li>)}</ol>
      </aside>
    </div>
    {excluded.length ? <details className="bench-v3-excluded"><summary>{t('未纳入比较 {v0} 个', { v0: excluded.length })}</summary><ul>{excluded.map(({ model, reason }) => <li key={model.profileId}><V3ModelIdentity model={model} query={modelQuery(model, query)} /><span>{t(reason)}</span></li>)}</ul></details> : null}
  </section>
}
