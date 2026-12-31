import { useContext } from 'react';
import { HostedTrial } from '../workspace/workspaceIntent.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowUpRight, Columns3, Image as ImageIcon, Loader2, X, ZoomIn } from 'lucide-react'
import AccessibleDialog from './AccessibleDialog.jsx'
import InfoTip from './InfoTip.jsx'
import { useBenchmarkLocale } from './BenchmarkLocale.jsx'
import { V3OrgLogo, V3ModelIdentity, V3Score } from './BenchmarkV3Board.jsx'
import {
  V3_COMPARE_MAX, V3_COMPARE_MIN, V3_TRACKS, V3_LANES, benchmarkHref, benchmarkPublicRequest, finite, fmtDuration,
  fmtRate, fmtScore, fmtUsd, v3CostValue, v3ModelKey, v3ModelName, v3Org, hasStatus, toggleCompare, v3CaseHref, v3ImageTrack, v3WorkbenchHref,
} from './benchmarkV3.js'
import { V3_AXIS_LABELS, V3_KIND_LABELS, V3_RED_LINE_LABELS, readCompareParam, v3CaseTrack, v3TrackKinds } from './benchmarkV3Detail.js'
import './benchmarkV3.css'
import './benchmarkV3Detail.css'

/** Request fields for a case page: the case's own board plus the current lane and retirement filter. */
export function v3CaseFields(caseId, query) {
  const track = v3CaseTrack(caseId, query.track)
  return {
    suiteVersion: 'v3', track,
    ...(query.lane === '1K-economy' && v3ImageTrack(track) ? { lane: query.lane } : {}),
    ...(query.retired ? { includeRetired: true } : {}),
  }
}

function V3Image({ src, alt }) {
  const { t } = useBenchmarkLocale()
  const [open, setOpen] = useState(false)
  const opener = useRef(null)
  if (!src) return <div className="bench-v3-image is-missing"><ImageIcon aria-hidden="true" />{t('未生成图像')}</div>
  return <>
    <button ref={opener} type="button" className="bench-v3-image" aria-label={t('查看{v0}高清图', { v0: alt })} onClick={() => setOpen(true)}>
      <img src={src} alt={alt} loading="lazy" decoding="async" />
      <ZoomIn size={17} aria-hidden="true" />
    </button>
    {open && createPortal(<AccessibleDialog open={open} onClose={() => setOpen(false)} label={t('{v0}高清图', { v0: alt })} returnFocusRef={opener} className="bench-evidence-lightbox-panel" backdropClassName="bench-evidence-lightbox bench-v3-lightbox">
      <button type="button" className="bench-evidence-lightbox-close" aria-label={t('关闭高清图')} onClick={() => setOpen(false)} data-autofocus><X aria-hidden="true" /></button>
      <img src={src} decoding="async" alt={t('{v0}高清图', { v0: alt })} />
    </AccessibleDialog>, document.body)}
  </>
}

function RedLines({ item }) {
  const { t } = useBenchmarkLocale()
  if (!item.redLines?.length) return <span className="bench-v3-badge is-usable">{t('科学可用')}</span>
  return <ul className="bench-v3-redlines" aria-label={t('红线')}>{item.redLines.map((code) => <li key={code}>{t(V3_RED_LINE_LABELS[code] || '红线')}</li>)}</ul>
}

function SampleScores({ item }) {
  const { t } = useBenchmarkLocale()
  return <>
    <dl className="bench-v3-sample-scores">
      <div><dt>{t('题目得分')}</dt><dd>{fmtScore(item.score)}</dd></div>
      <div><dt>{t('客观分')}</dt><dd>{fmtScore(item.objectiveScore)}</dd></div>
      <div><dt>{t('视觉分')}</dt><dd>{fmtScore(item.visualScore)}</dd></div>
    </dl>
    <RedLines item={item} />
    <dl className="bench-v3-axes">{Object.entries(item.scores || {}).map(([axis, value]) => <div key={axis}><dt>{t(V3_AXIS_LABELS[axis] || '—')}</dt><dd style={{ '--score': finite(value) }}>{fmtScore(value)}</dd></div>)}</dl>
  </>
}

function CaseMeta({ benchmarkCase }) {
  const { t } = useBenchmarkLocale()
  return <span className="bench-v3-case-meta">{[t(V3_KIND_LABELS[benchmarkCase.kind] || ''), t(benchmarkCase.language === 'en' ? '英文' : '中文'), benchmarkCase.aspectRatio].filter(Boolean).join(' · ')}</span>
}

function PublicCase({ benchmarkCase, item, profile, query }) {
  const { t } = useBenchmarkLocale()
  const title = t(benchmarkCase.title || '实测图集')
  return <article className="bench-v3-case" aria-label={title}>
    <header><h3>{title}</h3><CaseMeta benchmarkCase={benchmarkCase} /></header>
    <V3Image src={item.imageUrl} alt={`${v3ModelName(profile)} · ${title}`} />
    <SampleScores item={item} />
    <footer><span>{t('耗时')} {fmtDuration(item.elapsedMs)}</span><a href={v3CaseHref(benchmarkCase.id, query, [v3ModelKey(profile)])}>{t('同题对比')}<span aria-hidden="true"> →</span></a></footer>
  </article>
}

export function V3ModelProfile({ profile, query, nav = null }) {
  const tryHosted = useContext(HostedTrial)
  const { t } = useBenchmarkLocale()
  const evidence = useMemo(() => new Map((profile.evidence || []).filter((item) => item.imageUrl && !item.redacted && item.visibility !== 'private_holdout').map((item) => [item.caseId, item])), [profile.evidence])
  const cases = profile.cases || []
  const privateCount = cases.filter((item) => item.visibility === 'private_holdout').length
  const figures = cases.filter((item) => item.visibility === 'public' && evidence.has(item.id))
  const lane = V3_LANES.find((item) => item.id === profile.tierLane)
  const track = V3_TRACKS.find((item) => item.id === (profile.track || query.track))
  const workbench = v3WorkbenchHref(profile)
  return <main className="bench-shell bench-v3 bench-v3-detail">
    {nav}
    <header className="bench-v3-detail-hero">
      <a className="bench-v3-back" href={benchmarkHref('/leaderboard', query)}><ArrowLeft size={15} />{t('返回榜单')}</a>
      <div className="bench-v3-detail-title">
        <div><h1><V3OrgLogo model={profile} />{v3ModelName(profile)}</h1><p>{t(v3Org(profile))}
          <span className="bench-v3-badge">{[t(track?.label), t(lane?.label)].filter(Boolean).join(' · ')}</span>
          {profile.lifecycle === 'retired' && <span className="bench-v3-badge is-retired">{t('已退市')}</span>}</p></div>
        {workbench && <a className="bench-v3-primary" href={workbench} onClick={event=>tryHosted?.(event,profile)}>{t('去工作台试用')}<ArrowUpRight size={15} aria-hidden="true" /></a>}
      </div>
      <dl className="bench-v3-kpis">
        <div><dt>{t('排名')}</dt><dd>#{profile.overallRank ?? '—'}</dd></div>
        <div><dt>{t('综合分')}</dt><dd><V3Score model={profile} /></dd></div>
        <div><dt>{t('可用率')}</dt><dd>{fmtRate(profile.usableRate)}</dd></div>
        <div><dt>{t('单图价格')}</dt><dd>{fmtUsd(v3CostValue(profile)) ?? '—'}</dd></div>
        <div><dt>{t('中位耗时')}</dt><dd>{fmtDuration(profile.medianElapsedMs)}</dd></div>
      </dl>
    </header>
    <section className="bench-v3-section" aria-labelledby="v3-profile-cases">
      <h2 id="v3-profile-cases">{t('实测图集')}</h2>
      {figures.length ? <div className="bench-v3-case-grid">{figures.map((benchmarkCase) =>
        <PublicCase benchmarkCase={benchmarkCase} item={evidence.get(benchmarkCase.id)} profile={profile} query={query} key={benchmarkCase.id} />)}</div>
        : <p className="bench-v3-redacted">{t('暂无公开图片')}</p>}
      {privateCount > 0 && <p className="bench-v3-redacted">{t('另有 {v0} 道非公开评测题参与综合计分', { v0: privateCount })}</p>}
    </section>
  </main>
}

function bestIndexes(values, lower = false) {
  const numbers = values.map(finite)
  const known = numbers.filter((value) => value !== null)
  if (known.length < 2 || known.every((value) => value === known[0])) return new Set()
  const target = lower ? Math.min(...known) : Math.max(...known)
  return new Set(numbers.flatMap((value, index) => value === target ? [index] : []))
}

export function V3SideBySide({ benchmarkCase, items, open, onClose, returnFocusRef }) {
  const { t } = useBenchmarkLocale()
  const title = t(benchmarkCase?.title || '')
  const axes = [...new Set(items.flatMap((item) => Object.keys(item.scores || {})))]
  const rows = [
    ['题目得分', (item) => item.score], ['客观分', (item) => item.objectiveScore], ['视觉分', (item) => item.visualScore],
    ...axes.map((axis) => [V3_AXIS_LABELS[axis] || '—', (item) => item.scores?.[axis]]),
  ]
  const elapsedBest = bestIndexes(items.map((item) => item.elapsedMs), true)
  return <AccessibleDialog open={open} onClose={onClose} label={t('并排对比：{v0}', { v0: title })} returnFocusRef={returnFocusRef} className="bench-v3-compare-panel" backdropClassName="bench-v3-compare-backdrop">
    <header className="bench-v3-compare-head"><h2>{t('并排对比')}<small>{title}</small></h2><button type="button" aria-label={t('关闭并排对比')} onClick={onClose} data-autofocus><X aria-hidden="true" /></button></header>
    <div className="bench-v3-compare-scroll" tabIndex="0" aria-label={t('可横向滚动的并排对比')}>
      <table className="bench-v3-compare-table" style={{ '--v3-columns': items.length }}>
        <thead><tr><th scope="col"><span className="bench-v3-sr">{t('指标')}</span></th>{items.map((item) => <th scope="col" key={item.profileId}>
          <V3OrgLogo model={item.model || {}} />{v3ModelName(item.model || {})}<small>#{item.model?.overallRank ?? '—'}</small>
        </th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">{t('原图')}</th>{items.map((item) => <td key={item.profileId}><V3Image src={item.imageUrl} alt={`${v3ModelName(item.model || {})} · ${title}`} /></td>)}</tr>
          {rows.map(([label, read]) => {
            const best = bestIndexes(items.map(read))
            return <tr key={label}><th scope="row">{t(label)}</th>{items.map((item, index) => <td key={item.profileId} className={best.has(index) ? 'is-best' : undefined}>{fmtScore(read(item))}</td>)}</tr>
          })}
          <tr><th scope="row">{t('红线')}</th>{items.map((item) => <td key={item.profileId}><RedLines item={item} /></td>)}</tr>
          <tr><th scope="row">{t('耗时')}</th>{items.map((item, index) => <td key={item.profileId} className={elapsedBest.has(index) ? 'is-best' : undefined}>{fmtDuration(item.elapsedMs)}</td>)}</tr>
        </tbody>
      </table>
    </div>
  </AccessibleDialog>
}

function writeCompareParam(ids) {
  const url = new URL(window.location.href)
  if (ids.length) url.searchParams.set('compare', ids.join(','))
  else url.searchParams.delete('compare')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export function V3CaseEvidence({ apiBase, backendMode, caseId, query, onQuery, nav = null }) {
  const { t } = useBenchmarkLocale()
  const fields = useMemo(() => v3CaseFields(caseId, query), [caseId, query])
  const fieldKey = JSON.stringify(fields)
  const [page, setPage] = useState({ benchmarkCase: null, items: [], next: null })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cases, setCases] = useState([])
  const [compare, setCompare] = useState(readCompareParam)
  const [comparing, setComparing] = useState(false)
  const autoOpen = useRef(compare.length >= V3_COMPARE_MIN)
  const busy = useRef(false)
  const generation = useRef(0)
  const releaseHash = useRef('')
  const compareButton = useRef(null)
  const restartRef = useRef(() => {})

  const load = useCallback(async (cursor) => {
    if (busy.current && cursor) return
    busy.current = true
    const run = generation.current
    setLoading(true)
    setError('')
    try {
      const body = { action: 'benchmarkCaseEvidence', caseId, ...JSON.parse(fieldKey), limit: 12, ...(cursor ? { cursor } : {}) }
      const response = await benchmarkPublicRequest(apiBase, backendMode, body)
      if (run !== generation.current) return
      // A cursor belongs to one release; a different hash means the board moved underneath it.
      if (cursor && releaseHash.current && response.releaseHash !== releaseHash.current) {
        setNotice('榜单已更新，已从第一页重新加载。')
        restartRef.current()
        return
      }
      releaseHash.current = response.releaseHash || ''
      setPage((current) => {
        const known = cursor ? current.items : []
        const added = (response.items || []).filter((item) => !known.some((row) => row.profileId === item.profileId))
        return { benchmarkCase: response.case || current.benchmarkCase, items: [...known, ...added], next: response.nextCursor ?? null }
      })
    } catch (reason) {
      if (run !== generation.current) return
      if (cursor && hasStatus(reason, 409)) {
        setNotice('榜单已更新，已从第一页重新加载。')
        restartRef.current()
      } else setError('请稍后重试。')
    } finally {
      if (run === generation.current) { busy.current = false; setLoading(false) }
    }
  }, [apiBase, backendMode, caseId, fieldKey])
  const restart = useCallback(() => {
    generation.current += 1
    busy.current = false
    releaseHash.current = ''
    setPage({ benchmarkCase: null, items: [], next: null })
    void load(undefined)
  }, [load])
  restartRef.current = restart
  useEffect(() => { restart() }, [restart])

  useEffect(() => {
    let cancelled = false
    benchmarkPublicRequest(apiBase, backendMode, { action: 'benchmarkMethodology', suiteVersion: 'v3', track: fields.track })
      .then((response) => {
        if (cancelled || response?.schemaVersion !== 3 || !Array.isArray(response.suite?.cases)) return
        const kinds = v3TrackKinds(fields.track)
        setCases(response.suite.cases.filter((item) => item.visibility === 'public' && kinds.includes(item.kind)))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [apiBase, backendMode, fields.track])

  // Resolve historical digest links in memory only. Task links and manual
  // selections use the public model route, even when we arrived via an old URL.
  const caseQuery = { ...query, track: fields.track }
  const picked = compare.map((id) => page.items.find((item) => item.profileId === id || v3ModelKey(item.model) === id)).filter(Boolean)
  const selection = picked.map((item) => v3ModelKey(item.model))
  // Arriving with a selection: page forward until every chosen model is loaded, then open the comparison once.
  useEffect(() => {
    if (loading || error || !page.benchmarkCase) return
    if (picked.length < compare.length && page.next) { void load(page.next); return }
    if (autoOpen.current) {
      autoOpen.current = false
      if (picked.length >= V3_COMPARE_MIN) setComparing(true)
    }
  }, [loading, error, page, compare.length, picked.length, load])

  function choose(id) {
    const next = toggleCompare(selection, id)
    setCompare(next)
    writeCompareParam(next)
  }
  const benchmarkCase = page.benchmarkCase
  if (!benchmarkCase && loading) return <main className="bench-state"><Loader2 className="spin" />{t('正在读取题目生成证据…')}</main>
  if (!benchmarkCase && error) return <main className="bench-state bench-state-error">{t('题目证据暂不可用：')}{t(error)}</main>
  const title = t(benchmarkCase?.title || '')
  return <main className="bench-shell bench-v3 bench-v3-detail">
    {nav}
    <header className="bench-v3-detail-hero">
      <a className="bench-v3-back" href={benchmarkHref('/leaderboard', caseQuery)}><ArrowLeft size={15} />{t('返回榜单')}</a>
      <div className="bench-v3-detail-title"><div><h1>{title}</h1><p>{benchmarkCase && <CaseMeta benchmarkCase={benchmarkCase} />}</p></div></div>
      {benchmarkCase?.instruction ? <details className="bench-v3-instruction"><summary>{t('完整题目与评分要点')}</summary><pre data-original-material lang={benchmarkCase.language === 'en' ? 'en' : 'zh-CN'}>{benchmarkCase.instruction}</pre>{Array.isArray(benchmarkCase.rubric) ? <ul>{benchmarkCase.rubric.map((line, index) => <li data-original-material key={index}>{line}</li>)}</ul> : null}</details> : null}
      {cases.length > 1 ? <nav className="bench-v3-case-nav" aria-label={t('切换题目')}>{cases.map((item, index) => item.id === caseId
        ? <span key={item.id} aria-current="page" aria-label={item.title}>{index + 1}</span>
        : <a key={item.id} href={v3CaseHref(item.id, caseQuery, selection)} title={item.title} aria-label={item.title}>{index + 1}</a>)}</nav> : null}
      <div className="bench-v3-case-tools">
        <span>{t('已加载 {v0} 个模型', { v0: page.items.length })}</span>
        <button type="button" role="switch" className="bench-v3-switch" aria-checked={query.retired} onClick={() => onQuery({ retired: !query.retired })}><i aria-hidden="true" />{t('含已退市')}</button>
      </div>
    </header>
    {notice ? <p className="bench-v3-notice" role="status">{t(notice)}<button type="button" aria-label={t('关闭提示')} onClick={() => setNotice('')}><X size={13} aria-hidden="true" /></button></p> : null}
    <section className="bench-v3-case-grid" aria-label={t('各模型本题结果')}>
      {page.items.map((item) => {
        const model = item.model || {}
        const checked = selection.includes(v3ModelKey(model))
        return <article className={`bench-v3-case${checked ? ' is-picked' : ''}`} key={item.profileId}>
          <header className="bench-v3-case-model"><V3ModelIdentity model={model} query={caseQuery} /><span>#{model.overallRank ?? '—'} · {fmtScore(model.effectiveScore)}</span>
            <input type="checkbox" checked={checked} disabled={!checked && selection.length >= V3_COMPARE_MAX} aria-label={t('加入对比：{v0}', { v0: v3ModelName(model) })} onChange={() => choose(v3ModelKey(model))} /></header>
          <V3Image src={item.imageUrl} alt={`${v3ModelName(model)} · ${title}`} />
          <SampleScores item={item} />
          <footer><span>{t('耗时')} {fmtDuration(item.elapsedMs)}</span></footer>
        </article>
      })}
    </section>
    {error ? <p className="bench-inline-error" role="alert">{t('加载失败：')}{t(error)}</p> : null}
    <div className="bench-evidence-sentinel">
      {page.next ? <button type="button" onClick={() => load(page.next)} disabled={loading}>{t('加载更多模型')}</button> : null}
      {loading ? <Loader2 className="spin" /> : null}
    </div>
    {selection.length ? <section className="bench-v3-tray" aria-label={t('并排对比')}>
      <span className="bench-v3-tray-count">{t('已选 {v0}/{v1}', { v0: selection.length, v1: V3_COMPARE_MAX })}<InfoTip label={t('并排对比说明')}>{t('勾选 2–4 个模型，同屏比较原图、客观分、视觉分、各轴分与红线。')}</InfoTip></span>
      <button type="button" className="bench-v3-link-button" onClick={() => { setCompare([]); writeCompareParam([]) }}>{t('清空')}</button>
      <button ref={compareButton} type="button" className="bench-v3-primary" disabled={picked.length < V3_COMPARE_MIN} onClick={() => setComparing(true)}><Columns3 size={15} aria-hidden="true" />{t('并排对比')}</button>
    </section> : null}
    <V3SideBySide benchmarkCase={benchmarkCase} items={picked} open={comparing && picked.length >= V3_COMPARE_MIN} onClose={() => setComparing(false)} returnFocusRef={compareButton} />
  </main>
}
