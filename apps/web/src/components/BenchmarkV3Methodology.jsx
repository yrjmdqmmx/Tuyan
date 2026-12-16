import { ArrowLeft } from 'lucide-react'
import InfoTip from './InfoTip.jsx'
import { useBenchmarkLocale } from './BenchmarkLocale.jsx'
import { V3OrgLogo, V3Segment } from './BenchmarkV3Board.jsx'
import { BenchmarkVersionSwitch } from './BenchmarkPage.jsx'
import { V3_LANES, V3_REVIEWERS, V3_TRACKS, benchmarkHref, finite, fmtRate, fmtScore, v3CaseHref, v3ImageTrack } from './benchmarkV3.js'
import { V3_AXIS_LABELS, V3_KIND_LABELS, V3_RED_LINE_LABELS, v3CaseTrack } from './benchmarkV3Detail.js'
import './benchmarkV3.css'
import './benchmarkV3Detail.css'

const KIND_ORDER = ['image_generation', 'image_edit', 'python_plot', 'elk_topology', 'native_svg', 'svg_patch']
const percent = (value) => `${Math.round(value * 100)}%`

function Reviewer({ model }) {
  return model ? <><V3OrgLogo model={model} />{model.displayName}</> : '—'
}

function Diagnostics({ diagnostics }) {
  const { t } = useBenchmarkLocale()
  if (!diagnostics) return <p className="bench-v3-redacted">{t('当前赛道暂无评审诊断。')}</p>
  return <>
    <dl className="bench-v3-kpis">
      <div><dt><span className="bench-v3-th">Krippendorff α<InfoTip label={t('α 说明')}>{t('三家评审逐轴打分的一致性（区间尺度），1 为完全一致。')}</InfoTip></span></dt><dd>{fmtScore(diagnostics.alpha)}</dd></div>
      <div><dt><span className="bench-v3-th">{t('红线一致率')}<InfoTip label={t('红线一致率说明')}>{t('三家评审红线判断完全一致的样本比例。')}</InfoTip></span></dt><dd>{fmtRate(diagnostics.redLineAgreement)}</dd></div>
    </dl>
    <table className="bench-v3-mini-table" aria-label={t('留一排名稳定率')}>
      <thead><tr><th scope="col">{t('去掉的评审')}</th><th scope="col"><span className="bench-v3-th">{t('留一排名稳定率')}<InfoTip label={t('留一稳定性说明')}>{t('去掉一家评审、仅用另两家重新计分后，名次保持不变的模型比例。')}</InfoTip></span></th></tr></thead>
      <tbody>{(diagnostics.leaveOneOut || []).map((row) => <tr key={row.reviewerId}><th scope="row"><Reviewer model={V3_REVIEWERS[row.reviewerId]} /></th><td>{fmtRate(row.unchangedRate)}</td></tr>)}</tbody>
    </table>
  </>
}

function CaseList({ cases, query }) {
  const { t } = useBenchmarkLocale()
  return KIND_ORDER.map((kind) => {
    const group = cases.filter((item) => item.kind === kind)
    const prompts = group.filter((item) => item.visibility === 'public')
    if (!prompts.length) return null
    return <section className="bench-v3-case-group" key={kind} aria-label={t(V3_KIND_LABELS[kind])}>
      <h3>{t(V3_KIND_LABELS[kind])}<small>{t('{v0} 公开 · {v1} 保密', { v0: prompts.length, v1: group.length - prompts.length })}</small></h3>
      <ul>{prompts.map((item) => <li key={item.id}>
        <details><summary>{t(item.title)}<small>{[t(item.language === 'en' ? '英文' : '中文'), item.aspectRatio, item.quantitative ? t('定量') : ''].filter(Boolean).join(' · ')}</small></summary>
          <pre data-original-material lang={item.language === 'en' ? 'en' : 'zh-CN'}>{item.instruction}</pre>
          {Array.isArray(item.rubric) && <ul>{item.rubric.map((line, index) => <li data-original-material key={index}>{line}</li>)}</ul>}
        </details>
        <a href={v3CaseHref(item.id, { ...query, track: v3CaseTrack(item.id, query.track) })}>{t('查看全部模型结果')}<span aria-hidden="true"> →</span></a>
      </li>)}</ul>
    </section>
  })
}

export default function BenchmarkV3Methodology({ data, query, onQuery, refreshing = false, error = '', nav = null }) {
  const { t } = useBenchmarkLocale()
  const { suite = {}, scoring = {}, methodology = {} } = data
  const cases = Array.isArray(suite.cases) ? suite.cases : []
  const weights = Object.entries(scoring.trackWeights?.[data.track] || {})
  return <main className="bench-shell bench-method-page bench-v3 bench-v3-method" aria-busy={refreshing || undefined}>
    {nav}
    <header className="bench-v3-hero">
      <a className="bench-v3-back" href={benchmarkHref('/leaderboard', query)}><ArrowLeft size={15} />{t('返回榜单')}</a>
      <div className="bench-v3-title"><h1>{t('评测方法与题集')}</h1><BenchmarkVersionSwitch suite={query.suite} onSuite={(suite) => onQuery({ suite })} /></div>
    </header>
    {error ? <p className="bench-inline-error" role="alert">{t('方法说明暂不可用：')}{t('请稍后重试。')}</p> : null}

    <section className="bench-method-section" aria-labelledby="v3-review-title">
      <div className="bench-method-section-head"><span>01</span><div><h2 id="v3-review-title">{t('独立盲审')}</h2></div></div>
      <ul className="bench-v3-reviewers" aria-label={t('评审模型')}>{Object.values(V3_REVIEWERS).map((model) => <li key={model.family}><strong><Reviewer model={model} /></strong></li>)}</ul>
      <dl className="bench-v3-kpis">
        <div><dt>{t('独立打分')}</dt><dd>{t('评审看不到模型名称')}</dd></div>
        <div><dt>{t('红线确认')}<InfoTip label={t('红线确认说明')}>{t('自动检查判定的红线直接生效。仅一家评审提出的问题进入复核。')}</InfoTip></dt><dd>{t('{v0} 家确认同一处错误', { v0: scoring.reviewQuorum ?? '—' })}</dd></div>
        <div><dt>{t('触发红线')}<InfoTip label={t('红线封顶')}>{t('相关轴 ≤ {v0} 分', { v0: scoring.redLineCap ?? '—' })}</InfoTip></dt><dd>{t('该题计 0 分')}</dd></div>
        <div><dt>{t('固定复测')}</dt><dd>{t('{v0} 题 · 仅计稳定性', { v0: scoring.repetitions?.length ?? '—' })}</dd></div>
      </dl>
      <div className="bench-v3-board-switch">
        <V3Segment label="评测赛道" className="bench-v3-tracks" options={V3_TRACKS} value={query.track} onChange={(track) => onQuery({ track })} />
        {v3ImageTrack(query.track) ? <V3Segment label="分辨率档位" className="bench-v3-lanes" options={V3_LANES} value={query.lane} onChange={(lane) => onQuery({ lane })} /> : null}
      </div>
      <Diagnostics diagnostics={methodology.diagnostics} />
    </section>

    <section className="bench-method-section" aria-labelledby="v3-scoring-title">
      <div className="bench-method-section-head"><span>02</span><div><h2 id="v3-scoring-title">{t('评分与红线')}</h2></div></div>
      <div className="bench-v3-scoring-grid">
        <table className="bench-v3-mini-table" aria-label={t('赛道题型权重')}>
          <thead><tr><th scope="col">{t('题型')}</th><th scope="col">{t('赛道权重')}</th><th scope="col"><span className="bench-v3-th">{t('客观 / 视觉')}<InfoTip label={t('客观与视觉权重说明')}>{t('题目得分 = 客观权重 × 客观分 +（1 − 客观权重）× 三审视觉轴均分；出现红线即记 0。')}</InfoTip></span></th></tr></thead>
          <tbody>{weights.map(([kind, weight]) => {
            const objective = scoring.objectiveWeights?.[kind]
            return <tr key={kind}><th scope="row">{t(V3_KIND_LABELS[kind] || '—')}</th><td>{percent(weight)}</td><td>{finite(objective) === null ? '—' : `${percent(objective)} / ${percent(1 - objective)}`}</td></tr>
          })}</tbody>
        </table>
        <table className="bench-v3-mini-table" aria-label={t('红线与封顶轴')}>
          <thead><tr><th scope="col">{t('红线')}</th><th scope="col">{t('封顶轴')}</th></tr></thead>
          <tbody>{(scoring.redLines || []).map((code) => <tr key={code}><th scope="row">{t(V3_RED_LINE_LABELS[code] || '—')}</th><td>{(scoring.redLineAxes?.[code] || []).map((axis) => t(V3_AXIS_LABELS[axis] || '—')).join(' · ')}</td></tr>)}</tbody>
        </table>
      </div>
    </section>

    <section className="bench-method-section" aria-labelledby="v3-suite-title">
      <div className="bench-method-section-head"><span>03</span><div><h2 id="v3-suite-title">{t('公开题集')}</h2></div></div>
      <CaseList cases={cases} query={query} />
    </section>
  </main>
}
