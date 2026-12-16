import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchJson } from '@paperbanana/api'
import { appPath } from '../appPaths.js'
import { leaderboardDetailHref } from '../leaderboardRoutes.js'

// Benchmark v3 (`schemaVersion === 3`) presentation helpers. Pure data in, plain
// values out: no score, interval or cost is recomputed or filled in here.

export const V3_TRACKS = Object.freeze([
  Object.freeze({ id: 'image_generation', label: '文生科研图' }),
  Object.freeze({ id: 'image_edit', label: '局部精修' }),
  Object.freeze({ id: 'image_combined', label: '双能力综合' }),
  Object.freeze({ id: 'vector_code', label: '矢量与代码' }),
])
const TRACK_IDS = V3_TRACKS.map((track) => track.id)
export const V3_LANES = Object.freeze([
  Object.freeze({ id: '2K-standard', label: '2K 标准' }),
  Object.freeze({ id: '1K-economy', label: '1K 经济' }),
])
export const V3_REVIEWERS = Object.freeze({
  'codex-gpt-6.3-astra': { family: 'GPT', displayName: 'GPT-6.3 Astra' },
  'claude-opus-5.5': { family: 'Claude', displayName: 'Claude Opus 5.5' },
  'antigravity-gemini-4-neon': { family: 'Gemini', displayName: 'Gemini 4 Neon' },
})
export const v3ImageTrack = (track) => track !== 'vector_code'

// Public v3 case IDs are a kind prefix plus two digits (g01, e05, p02, k01, s02, x01).
export const V3_CASE_PATTERN = /^[gepksx]\d{2}$/u
export const V3_FIRST_CASE = Object.freeze({ image_generation: 'g01', image_edit: 'e01', image_combined: 'g01', vector_code: 'p01' })
export const isV3CaseId = (caseId) => V3_CASE_PATTERN.test(String(caseId || ''))

export const isV3Release = (value) => Boolean(value && typeof value === 'object' && value.schemaVersion === 3)

export const V3_DEFAULT_QUERY = Object.freeze({ suite: '', track: 'image_generation', lane: '2K-standard', retired: false })
const QUERY_KEYS = ['suite', 'track', 'lane', 'retired']

export function readV3Query(search = globalThis.location?.search || '', landing = false) {
  const params = new URLSearchParams(search)
  const track = TRACK_IDS.includes(params.get('track')) ? params.get('track') : landing ? 'overview' : V3_DEFAULT_QUERY.track
  return {
    suite: params.get('suite') === 'v2' ? 'v2' : '',
    track,
    lane: params.get('lane') === '1K-economy' && v3ImageTrack(track) ? '1K-economy' : V3_DEFAULT_QUERY.lane,
    retired: params.get('retired') === '1',
  }
}

export const sameV3Query = (left, right) => QUERY_KEYS.every((key) => left[key] === right[key])

/** Generation and overview share a request, but only the overview omits track from its URL. */
export function v3QueryParams(query = V3_DEFAULT_QUERY) {
  const params = new URLSearchParams()
  if (query.suite === 'v2') {
    params.set('suite', 'v2')
    return params
  }
  if (TRACK_IDS.includes(query.track)) params.set('track', query.track)
  if (query.lane === '1K-economy' && v3ImageTrack(query.track)) params.set('lane', query.lane)
  if (query.retired) params.set('retired', '1')
  return params
}

export function writeV3Query(query) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  for (const key of QUERY_KEYS) url.searchParams.delete(key)
  for (const [key, value] of v3QueryParams(query)) url.searchParams.set(key, value)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * Request fields for the four public actions. The default view sends none, so a
 * gateway without a v3 release file keeps serving v2.5 unchanged. A non-default
 * v3 board names `suiteVersion: 'v3'`, which also lets the backend drop the
 * v3-only 1K lane before falling back to the historical release.
 */
export function v3RequestFields(query = V3_DEFAULT_QUERY) {
  if (query.suite === 'v2') return { suiteVersion: 'v2' }
  const fields = {}
  if (TRACK_IDS.includes(query.track) && query.track !== V3_DEFAULT_QUERY.track) fields.track = query.track
  if (query.lane === '1K-economy' && v3ImageTrack(query.track)) fields.lane = query.lane
  if (query.retired) fields.includeRetired = true
  return Object.keys(fields).length ? { suiteVersion: 'v3', ...fields } : {}
}

/** Shared URL state for every leaderboard route; re-read when the route changes. */
export function useV3Query(pathname) {
  const landing = pathname === '/leaderboard' || pathname === '/leaderboard/'
  const [query, setQuery] = useState(() => readV3Query(undefined, landing))
  const changed = useRef(false)
  useEffect(() => {
    const sync = () => setQuery((current) => {
      const next = readV3Query(undefined, landing)
      return sameV3Query(current, next) ? current : next
    })
    sync()
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [pathname, landing])
  // Only an explicit change rewrites the address; loading a link never does.
  useEffect(() => {
    if (!changed.current) return
    changed.current = false
    writeV3Query(query)
  }, [query])
  const update = useCallback((patch) => {
    changed.current = true
    setQuery((current) => {
      const next = { ...current, ...patch }
      if (!v3ImageTrack(next.track)) next.lane = V3_DEFAULT_QUERY.lane
      return next
    })
  }, [])
  return [query, update]
}

export function benchmarkHref(path, query = V3_DEFAULT_QUERY, extra = {}) {
  const params = v3QueryParams(query)
  for (const [key, value] of Object.entries(extra)) if (value) params.set(key, value)
  const search = params.toString()
  if (path === '/leaderboard') return `${appPath('/leaderboard')}${search ? `?${search}` : ''}`
  const href = leaderboardDetailHref(path)
  return search ? `${href}&${search}` : href
}
// A profileId is a digest. Public links instead use the gateway's other
// identity, provider + model, with spaces between words in model slugs.
export function v3ModelKey(model = {}) {
  const { provider, modelId } = model.route || model
  return provider && modelId ? `${provider}/${modelId.replaceAll('-', ' ')}` : ''
}
export function profileIdentity(id) {
  const match = /^v3\/([^/]+)\/(.+)$/u.exec(id)
  return match ? { provider: match[1], modelId: match[2].replaceAll(' ', '-') } : { profileId: id }
}
export const v3ProfileHref = (model, query) => benchmarkHref(`/leaderboard/models/v3/${encodeURIComponent(v3ModelKey(model))}`, query)
export const v3CaseHref = (caseId, query, compare = []) => benchmarkHref(`/leaderboard/cases/${encodeURIComponent(caseId)}`, query, { compare: compare.join(',') })

/** Workbench catalog prefill for a model that is still offered; never starts a generation. */
export function v3WorkbenchHref(model) {
  const modelId = model?.route?.modelId || model?.modelId
  const provider = model?.route?.provider || model?.provider
  if (!modelId || model.lifecycle !== 'active') return null
  const params = new URLSearchParams({ view: 'models', model: modelId })
  if (provider) params.set('provider', provider)
  // Model versions can coincide with reviewer slugs. Escape version separators
  // in the catalog URL without changing the exact model resolved by URLSearchParams.
  return `${appPath('/')}?${params.toString().replaceAll('.', '%2E')}`
}

export const V3_COMPARE_MIN = 2
export const V3_COMPARE_MAX = 4
export function toggleCompare(list, id) {
  if (list.includes(id)) return list.filter((item) => item !== id)
  return list.length >= V3_COMPARE_MAX ? list : [...list, id]
}

// Gateway request with the full v3 filter set. Mirrors the shared client's
// benchmark endpoint, which does not yet forward track / lane / includeRetired.
export function benchmarkPublicRequest(apiBase, backendMode, body) {
  if (backendMode && backendMode !== 'gateway') return Promise.reject(new Error('模型横评需要使用图研认证网关后端。'))
  const base = String(apiBase || '')
  const url = base.endsWith('/paperbanana-api') ? base : `${base}/paperbanana-api`
  return fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}
// Gateways may include technical identity fields in a failure response.
export function benchmarkErrorMessage(reason) {
  const message = reason?.message || String(reason)
  return /[a-f0-9]{64}|pb-scientific-figure-v3|triad-independent-blind-review-v3/iu.test(message) || Object.keys(V3_REVIEWERS).some((slug) => message.includes(slug))
    ? '请稍后重试。' : message
}
export const hasStatus = (error, code) => Number(error?.code) === code || Number(error?.status) === code

export function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
export const fmtScore = (value) => finite(value) === null ? '—' : value.toFixed(2)
export const fmtRate = (value) => finite(value) === null ? '—' : `${Number((value * 100).toFixed(1))}%`
export function validInterval(value) {
  return Array.isArray(value) && value.length === 2 && value.every((item) => finite(item) !== null) ? value : null
}
export function fmtInterval(value, signed = false) {
  const interval = validInterval(value)
  if (!interval) return '—'
  const one = (number) => `${signed && number > 0 ? '+' : ''}${number.toFixed(2)}`
  return `${one(interval[0])} – ${one(interval[1])}`
}
/** USD with enough precision for sub-cent figures; null stays unknown. */
export function fmtUsd(value) {
  const number = finite(value)
  if (number === null) return null
  const digits = number === 0 || number >= 1 ? 2 : number >= 0.01 ? 3 : 4
  return `$${number.toFixed(digits)}`
}
export function fmtDuration(ms) {
  const number = finite(ms)
  if (number === null) return '—'
  if (number < 1000) return `${Math.round(number)}ms`
  if (number < 60000) return `${(number / 1000).toFixed(1)}s`
  return `${(number / 60000).toFixed(1)}min`
}
export function fmtMargin(ci) {
  if (!validInterval(ci) || ci[1] < ci[0]) return ''
  // Round once at hundredths, including decimal ties like (9.67 - 9.38) / 2.
  return `±${(Math.round((ci[1] - ci[0]) * 50 + 1e-10) / 100).toFixed(2)}`
}
export const v3CostValue = (model) => finite(model?.cost?.costPerUsableFigureUsd)

// Never mix releases or combine image and vector/code models into one ranking.
// Only copies get each track group's independent competition rank.
export function v3OverallModels(boards, kind = 'image') {
  const tracks = kind === 'vector_code' ? ['vector_code'] : ['image_combined', 'image_generation', 'image_edit']
  const entries = new Map()
  for (const track of tracks) {
    const board = boards[track]
    if (!board || board.releaseHash !== boards.image_generation?.releaseHash) return null
    for (const model of board.models) {
      const key = v3ModelKey(model) || model.route?.modelId || model.modelId || model.profileId
      if (!entries.has(key)) entries.set(key, { ...model, track })
    }
  }
  const models = [...entries.values()].sort((a, b) => b.effectiveScore - a.effectiveScore
    || b.usableRate - a.usableRate || v3ModelName(a).localeCompare(v3ModelName(b)))
  models.forEach((model, index) => {
    const previous = models[index - 1]
    model.overallRank = previous?.effectiveScore === model.effectiveScore ? previous.overallRank : index + 1
  })
  return models
}

export function sortModels(models, key, ascending) {
  const read = key === 'price' ? v3CostValue : (model) => finite(model[key])
  return [...models].sort((a, b) => {
    const left = read(a), right = read(b)
    if (left === right) return a.overallRank - b.overallRank
    if (left === null || right === null) return left === null ? 1 : -1
    return ascending ? left - right : right - left
  })
}

/** Fail-closed shape check: a release we cannot read is not rendered as zeros. */
export function normalizeV3Release(release) {
  if (!isV3Release(release) || !Array.isArray(release.models)) return null
  const models = release.models.filter((model) => model && typeof model === 'object' && typeof model.profileId === 'string' && model.profileId
    && finite(model.effectiveScore) !== null && finite(model.usableRate) !== null && Number.isInteger(model.overallRank))
  if (models.length !== release.models.length) return null
  return { ...release, models: [...models].sort((left, right) => left.overallRank - right.overallRank || right.effectiveScore - left.effectiveScore) }
}

// Family, not the API gateway, identifies the developer. A single channel
// serves e.g. Qwen, Kimi, DeepSeek and GLM.
const ORGS = {
  Gemini: 'Google', GPT: 'OpenAI', 'GPT Image': 'OpenAI', Claude: 'Anthropic',
  Qwen: '阿里通义', 'Qwen Image': '阿里通义', Wan: '阿里通义', 'Z-Image': '阿里通义',
  Seedream: '字节豆包', Doubao: '字节豆包', GLM: '智谱', Kimi: '月之暗面',
  DeepSeek: 'DeepSeek', Kling: '快手', MiniMax: 'MiniMax', FLUX: 'Black Forest Labs',
  Ideogram: 'Ideogram', Grok: 'xAI', Recraft: 'Recraft', Riverflow: 'Sourceful',
}
export const v3Org = (model) => ORGS[model.family] || ({ gemini: 'Google', openai: 'OpenAI', ark: '字节豆包' })[model.provider || model.route?.provider] || '其他'

const CASING = { gpt: 'GPT', glm: 'GLM', flux: 'FLUX', deepseek: 'DeepSeek', minimax: 'MiniMax' }
export function v3ModelName(model) {
  const name = (model.displayName || model.exactModel || model.modelId || '').replace(/\s*·\s*(?:ark|bailian|gemini|openai|zenmux)$/iu, '').trim()
  if (!name || /[0-9a-f]{64}/iu.test(name)) return model.family || '—'
  if (name.includes(' ')) return name
  return name.replace(/^.*[/:]/u, '').replace(/^doubao-seedream-/u, 'seedream-')
    .replace(/^(seedream|doubao-seed)-(\d)-(\d)/u, '$1-$2.$3')
    .replace(/-(?:\d{6}|\d{4})$|@0$/u, '').replace(/[-@_]/gu, ' ')
    .replace(/\b[a-z]+/giu, (word) => CASING[word.toLowerCase()] || word[0].toUpperCase() + word.slice(1))
    .replace(/^GPT (?=\d)/u, 'GPT-')
}

export function matchesV3Model(model, query = '', org = '') {
  const normalize = (text) => text.trim().toLowerCase().replace(/[\s/_:-]+/gu, ' ')
  return normalize([v3ModelName(model), model.exactModel, model.family, v3Org(model), org].join(' ')).includes(normalize(query))
}
