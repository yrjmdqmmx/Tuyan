import { useContext } from 'react';
import { HostedTrial } from '../workspace/workspaceIntent.js';
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, Code2, Image, Layers, Loader2, Scan, Search } from 'lucide-react'
import { appPath } from '../appPaths.js'
import { useBenchmarkLocale } from './BenchmarkLocale.jsx'
import InfoTip from './InfoTip.jsx'
import {
  V3_COMPARE_MAX, V3_COMPARE_MIN, V3_FIRST_CASE, V3_LANES, V3_TRACKS,
  fmtDuration, fmtInterval, fmtMargin, fmtRate, fmtScore, fmtUsd, matchesV3Model, sortModels, toggleCompare,
  v3CaseHref, v3CostValue, v3ImageTrack, v3ModelKey, v3ModelName, v3Org, v3OverallModels, v3ProfileHref, v3RequestFields, v3WorkbenchHref,
} from './benchmarkV3.js'
import './benchmarkV3.css'

const BenchmarkV3Pareto = lazy(() => import('./BenchmarkV3Pareto.jsx'))
const TABS = [{ id: 'overview', label: '总览' }, ...V3_TRACKS]
const ICONS = [Image, Scan, Layers, Code2]
const VIEWS = [{ id: 'ranking', label: '列表' }, { id: 'pareto', label: '帕累托' }]
const TYPES = [{ id: 'image', label: '图像模型' }, { id: 'vector_code', label: '矢量与代码' }]
const COLUMNS = [
  { id: 'effectiveScore', label: '综合分' }, { id: 'usableRate', label: '可用率' },
  { id: 'price', label: '单图价格', ascending: true }, { id: 'medianElapsedMs', label: '耗时', ascending: true },
]
const readView = () => new URLSearchParams(globalThis.location?.search).get('view') === 'pareto' ? 'pareto' : 'ranking'

export function V3Segment({ label, options, value, onChange, className = '' }) {
  const { t } = useBenchmarkLocale()
  return <div className={`bench-v3-segment ${className}`.trim()} role="group" aria-label={t(label)}>
    {options.map((option) => <button type="button" key={option.id} aria-pressed={value === option.id} onClick={() => onChange(option.id)}>{t(option.label)}</button>)}
  </div>
}

const LOGOS = {
  Google: ['google.svg', '#4285df'], OpenAI: ['openai.svg', '#258574'], Anthropic: ['anthropic.svg', '#c26f4a'],
  阿里通义: ['alibaba.svg', '#7964d5'], 字节豆包: ['bytedance.svg', '#268baa'], 智谱: ['zhipu.svg', '#5068d0'],
  月之暗面: ['moonshot.svg', '#394253'], DeepSeek: ['deepseek.svg', '#4468ee'], 快手: ['klingai.svg', '#d97335'],
  MiniMax: ['minimax.svg', '#ca5075'], 'Black Forest Labs': ['bfl.svg'], Ideogram: ['ideogram.svg'],
  xAI: ['spacexai.svg'], Recraft: ['recraft.svg'], Sourceful: ['sourceful.ico'],
}
export function V3OrgLogo({ model }) {
  const { t } = useBenchmarkLocale()
  const org = v3Org(model)
  const [file, color] = LOGOS[org] || []
  const [failed, setFailed] = useState(null)
  return <span className="bench-v3-logo" title={t(org)} aria-hidden="true">
    {file && file !== failed
      ? <img src={appPath('/brand/catalog/' + file)} alt="" aria-hidden="true" decoding="async" onError={() => setFailed(file)} />
      : <i className="bench-v3-dot" style={{ background: color }} />}
  </span>
}

export function V3ModelIdentity({ model, query, compact = false }) {
  const { t } = useBenchmarkLocale()
  return <div className="bench-v3-identity">
    <a href={v3ProfileHref(model, query)}><V3OrgLogo model={model} /><strong>{v3ModelName(model)}</strong>
      {!compact && <small>{t(v3Org(model))}</small>}
    </a>
    {model.lifecycle === 'retired' && <span className="bench-v3-badge is-retired">{t('已退市')}</span>}
  </div>
}

function Rank({ rank }) {
  return <span className={`bench-v3-rank${rank <= 3 ? ' place-' + rank : ''}`}>{rank}</span>
}

export function V3Score({ model, compact = false }) {
  const { t } = useBenchmarkLocale()
  const margin = !compact && fmtMargin(model.ci95)
  return <span className="bench-v3-score" style={{ '--score': model.effectiveScore }}
    title={margin ? `${t('95% 置信区间')} ${fmtInterval(model.ci95)}` : undefined}>
    <b>{fmtScore(model.effectiveScore)}</b>{margin && <small> {margin}</small>}
  </span>
}

function Overview({ boards, query, open, cards, minHeight }) {
  const { t } = useBenchmarkLocale()
  return <div className="bench-v3-overview" ref={cards} style={{ minHeight }}>
    {V3_TRACKS.map(({ id, label }, index) => {
      const models = boards[id]?.models
      const Icon = ICONS[index]
      return <section key={id} aria-label={t(label)} className="bench-v3-snapshot">
        <header><h2><Icon size={18} aria-hidden="true" />{t(label)}{models && <small>{models.length}</small>}</h2>
          <button type="button" onClick={() => open(id)}>{t('查看全部')} <ArrowRight size={14} aria-hidden="true" /></button>
        </header>
        {models?.length ? <table aria-label={t(label)}><tbody>{models.slice(0, 5).map((model) =>
          <tr key={model.profileId}>
            <td><Rank rank={model.overallRank} /></td>
            <th scope="row"><V3ModelIdentity compact model={model} query={{ ...query, track: id }} /></th>
            <td><V3Score compact model={model} /></td>
          </tr>)}</tbody></table>
          : <p role="status">{models ? t('暂无参评模型') : boards[id] === null ? t('榜单暂不可用') : t('正在读取排行榜…')}</p>}
      </section>
    })}
  </div>
}

function RankingTable({ models, query, compare, onCompare, open }) {
  const tryHosted = useContext(HostedTrial)
  const { t } = useBenchmarkLocale()
  const [sort, setSort] = useState(COLUMNS[0])
  const overall = query.track === 'overview'
  return <div className="bench-v3-ranking">
    <table className="bench-v3-table" aria-label={t(overall ? '总排名' : 'v3 主榜')}>
      <thead><tr>
        {!overall && <th scope="col" className="bench-v3-pick"><span className="bench-v3-sr">{t('对比')}</span></th>}
        <th scope="col" className="bench-v3-place">{t('排名')}</th>
        <th scope="col" className="bench-v3-model">{t('模型')}</th>
        {overall && <th scope="col" className="bench-v3-track">{t('赛道')}</th>}
        {COLUMNS.map((column) => {
          const active = column.id === sort.id
          return <th scope="col" key={column.id} aria-sort={active ? sort.ascending ? 'ascending' : 'descending' : 'none'}>
            <button type="button" onClick={() => setSort(active ? { ...sort, ascending: !sort.ascending } : column)}>
              {t(column.label)}<span aria-hidden="true">{active ? sort.ascending ? '↑' : '↓' : '↕'}</span>
            </button>
          </th>
        })}
        <th scope="col"><span className="bench-v3-sr">{t('工作台')}</span></th>
      </tr></thead>
      <tbody>{sortModels(models, sort.id, sort.ascending).map((model) => {
        const name = v3ModelName(model)
        const picked = !overall && compare.includes(model.profileId)
        const workbench = v3WorkbenchHref(model)
        return <tr key={model.profileId} className={model.lifecycle === 'retired' ? 'is-retired' : undefined}>
          {!overall && <td className="bench-v3-pick"><input type="checkbox" checked={picked} disabled={!picked && compare.length >= V3_COMPARE_MAX} aria-label={t('加入对比：{v0}', { v0: name })} onChange={() => onCompare(model.profileId)} /></td>}
          <td className="bench-v3-place"><Rank rank={model.overallRank} /></td>
          <th scope="row" className="bench-v3-model"><V3ModelIdentity model={model} query={overall ? { ...query, track: model.track } : query} /></th>
          {overall && <td className="bench-v3-track"><button type="button" onClick={() => open(model.track)}>{t(V3_TRACKS.find(({ id }) => id === model.track).label)}</button></td>}
          <td><V3Score model={model} /></td>
          <td data-label={t('可用率')}><span className={model.usableRate >= .9 ? 'is-high' : model.usableRate < .5 ? 'is-low' : undefined}>{fmtRate(model.usableRate)}</span></td>
          <td data-label={t('单图价格')}>{fmtUsd(v3CostValue(model)) ?? '—'}</td>
          <td data-label={t('耗时')}>{fmtDuration(model.medianElapsedMs)}</td>
          <td>{workbench && <a className="bench-v3-try" href={workbench} onClick={event=>tryHosted?.(event,model)} aria-label={t('去工作台试用：{v0}', { v0: name })}>{t('试用')}<ArrowUpRight size={13} aria-hidden="true" /></a>}</td>
        </tr>
      })}</tbody>
    </table>
    {!models.length && <div className="bench-empty">{t('没有匹配的模型')}</div>}
  </div>
}

function CompareTray({ models, compare, query, onClear }) {
  const { t } = useBenchmarkLocale()
  if (!compare.length) return null
  const picked = compare.map((id) => models.find((model) => model.profileId === id)).filter(Boolean)
  return <section className="bench-v3-tray" aria-label={t('并排对比')}>
    <span className="bench-v3-tray-count" aria-live="polite">{t('已选 {v0}/{v1}', { v0: picked.length, v1: V3_COMPARE_MAX })}</span>
    <button type="button" className="bench-v3-link-button" onClick={onClear}>{t('清空')}</button>
    {picked.length >= V3_COMPARE_MIN
      ? <a className="bench-v3-primary" href={v3CaseHref(V3_FIRST_CASE[query.track], query, picked.map(v3ModelKey))}>{t('并排对比')}<ArrowRight size={15} aria-hidden="true" /></a>
      : <button type="button" className="bench-v3-primary" disabled>{t('并排对比')}</button>}
  </section>
}

// Only a confirmed v3 overview fans out. Each card can finish independently,
// and switching tabs while the other requests settle reuses the same promises.
function useOverview(release, query, loadBoard) {
  const [other, setOther] = useState({})
  useEffect(() => {
    if (!release || query.track !== 'overview' || query.suite) return
    let live = true
    for (const { id } of V3_TRACKS.slice(1)) {
      const key = JSON.stringify(v3RequestFields({ ...query, track: id }))
      loadBoard(key).then((result) => result.v3 ? result.release : null, () => null)
        .then((board) => {
          if (live) setOther((prev) => ({ ...prev, [key]: board }))
        })
    }
    return () => { live = false }
  }, [release, query, loadBoard])
  return Object.fromEntries(V3_TRACKS.map(({ id }, index) => [
    id, index ? other[JSON.stringify(v3RequestFields({ ...query, track: id }))] : release ?? undefined,
  ]))
}

export default function BenchmarkV3Board({ release, loadBoard, query, onQuery, refreshing = false, nav = null, versionSwitch = null, error = '' }) {
  const { t } = useBenchmarkLocale()
  const [search, setSearch] = useState('')
  const [org, setOrg] = useState('')
  const [type, setType] = useState('image')
  const [compare, setCompare] = useState([])
  const [view, setView] = useState(readView)
  const overview = query.track === 'overview'
  const boards = useOverview(release, query, loadBoard)
  const tabs = useRef(null)
  const cards = useRef(null)
  const [cardHeight, setCardHeight] = useState(0)
  useEffect(() => {
    const sync = () => setView(readView())
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  const boardKey = `${query.track}:${query.lane}:${!overview && query.retired}`
  const prevBoardKey = useRef(boardKey)
  useEffect(() => {
    if (prevBoardKey.current === boardKey) return
    prevBoardKey.current = boardKey
    setCompare([])
    setOrg('')
    setSearch('')
  }, [boardKey])
  const imageOverall = overview ? v3OverallModels(boards, 'image') : null
  const codeOverall = overview ? v3OverallModels(boards, 'vector_code') : null
  const models = overview ? (type === 'vector_code' ? codeOverall : imageOverall) : release?.models
  const totalCount = overview
    ? (imageOverall && codeOverall ? new Set([...imageOverall, ...codeOverall].map((model) => v3ModelKey(model) || model.profileId)).size : null)
    : release?.models?.length
  const loadingOverall = overview && Object.values(boards).includes(undefined)
  const orgs = [...new Set(models?.map(v3Org))]
  const activeOrg = orgs.includes(org) ? org : ''
  const visible = models?.filter((model) => (!activeOrg || v3Org(model) === activeOrg) && matchesV3Model(model, search, t(v3Org(model))))
  function changeView(next) {
    setView(next)
    const url = new URL(window.location.href)
    if (next === 'pareto') url.searchParams.set('view', 'pareto')
    else url.searchParams.delete('view')
    window.history.pushState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }
  function open(track) {
    if (overview && track !== 'overview') tabs.current?.scrollIntoView?.({ block: 'nearest' })
    onQuery({ track })
  }
  function toggleRetired() {
    // The switch is below the four cards. Reserve their space while the new
    // boards load so the user keeps both the scroll position and keyboard focus.
    if (cards.current) setCardHeight(cards.current.offsetHeight)
    onQuery({ retired: !query.retired })
  }
  const overviewPareto = overview && view === 'pareto'
  const lanes = v3ImageTrack(query.track) && !(overviewPareto && type === 'vector_code')
    && <V3Segment label="分辨率档位" className="bench-v3-lanes" options={V3_LANES} value={query.lane} onChange={(lane) => onQuery({ lane })} />
  const views = <V3Segment label="排行榜视图" className="bench-v3-views" options={VIEWS} value={view} onChange={changeView} />
  const typeSwitch = <V3Segment label="模型类型" options={TYPES} value={type} onChange={(next) => { setType(next); setOrg('') }} />
  const controls = <section className="bench-v3-controls" aria-label={t('榜单筛选')}>
    {overviewPareto && typeSwitch}
    <label className="bench-v3-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={t('搜索模型或厂商')} placeholder={t('搜索模型或厂商')} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    <button type="button" role="switch" className="bench-v3-switch" aria-checked={query.retired} onClick={toggleRetired}><i aria-hidden="true" />{t('含已退市')}</button>
    <V3Segment label="厂商" className="bench-v3-orgs" options={[{ id: '', label: '全部' }, ...orgs.map((id) => ({ id, label: id }))]} value={activeOrg} onChange={setOrg} />
  </section>
  const paretoView = <Suspense fallback={<p role="status">{t('正在更新榜单…')}</p>}><BenchmarkV3Pareto models={visible} query={query} /></Suspense>
  return <main className="bench-shell bench-v3" aria-busy={refreshing || undefined}>
    {nav}
    <header className="bench-v3-hero">
      <div className="bench-v3-title"><h1>{t('图研 Tuyan Benchmark')}</h1>{versionSwitch}</div>
      <div className="bench-v3-meta">
        {totalCount !== null && totalCount !== undefined && <span className="accent">{t('{v0} 个模型', { v0: totalCount })}</span>}
        <span>{t('三家独立盲审')}</span>
      </div>
    </header>
    <div className="bench-v3-tabs" ref={tabs}>
      <V3Segment label="评测赛道" className="bench-v3-tracks" options={TABS} value={query.track} onChange={open} />
      <div className="bench-v3-tab-tools">{lanes}{views}</div>
    </div>
    {!overview && controls}
    {error ? <p className="bench-inline-error" role="alert">{t('排行榜暂不可用：')}{t(error)}</p>
      : !release && !overview ? <p className="bench-v3-refreshing" role="status"><Loader2 className="spin" size={14} />{t('正在更新榜单…')}</p>
      : overviewPareto ? <>
        {controls}
        {models ? paretoView : <p className="bench-empty" role="status">{t(loadingOverall ? '正在读取排行榜…' : '榜单暂不可用')}</p>}
      </>
      : overview ? <>
        <Overview boards={boards} query={query} open={open} cards={cards} minHeight={loadingOverall ? cardHeight : undefined} />
        <section className="bench-v3-overall" aria-label={t('总排名')} aria-busy={loadingOverall}>
          <header>
            <div><h2>{t('总排名')}</h2>{models && <small>{models.length}</small>}
              <InfoTip label={t('总排名说明')}>{t('图像模型与矢量/代码模型分赛道独立排名，不跨类型混排；图像模型按双能力综合分排名（仅文生图者取文生科研图分）。')}</InfoTip>
            </div>
            {typeSwitch}
          </header>
          {controls}
          {models ? <RankingTable models={visible} query={query} open={open} />
            : <p className="bench-empty" role="status">{t(loadingOverall ? '正在读取排行榜…' : '榜单暂不可用')}</p>}
        </section>
      </>
      : view === 'pareto' ? paretoView
        : <><RankingTable models={visible} query={query} compare={compare} onCompare={(id) => setCompare((list) => toggleCompare(list, id))} />
          <CompareTray models={models} compare={compare} query={query} onClear={() => setCompare([])} /></>}
  </main>
}
