import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import {
  V3_DEFAULT_QUERY, V3_TRACKS, benchmarkHref, fmtMargin, fmtDuration, profileIdentity, v3ModelKey, v3ModelName, v3Org, v3ProfileHref, fmtInterval, fmtRate, fmtScore, fmtUsd, isV3CaseId,
  normalizeV3Release, readV3Query, toggleCompare, v3CaseHref, v3CostValue, v3QueryParams, v3RequestFields,
  v3WorkbenchHref, validInterval,
} from './benchmarkV3.js'
import { readCompareParam, v3CaseTrack, v3Frontier, v3ParetoRows } from './benchmarkV3Detail.js'
import { v3CaseFields } from './BenchmarkV3Evidence.jsx'
import { v3Scale } from './BenchmarkV3Pareto.jsx'
import { readModelPrefill } from '../workspace/WorkspaceModelCatalog.jsx'

afterEach(() => { window.history.replaceState(null, '', '/') })

const query = (patch = {}) => ({ ...V3_DEFAULT_QUERY, ...patch })

test('the default view sends no extra request fields so a gateway without v3 keeps serving v2.5', () => {
  assert.deepEqual(v3RequestFields(), {})
  assert.deepEqual(v3RequestFields(query()), {})
  assert.deepEqual(v3RequestFields(query({ suite: 'v2', track: 'image_edit', retired: true })), { suiteVersion: 'v2' })
  assert.equal(v3QueryParams(query()).toString(), 'track=image_generation')
  const landing = readV3Query('', true)
  assert.equal(landing.track, 'overview')
  assert.deepEqual(v3RequestFields(landing), {})
  assert.equal(v3QueryParams(landing).toString(), '')
  assert.equal(readV3Query('?track=image_generation', true).track, 'image_generation')
})

test('all four tracks map to explicit v3 request fields and only image tracks carry the 1K lane', () => {
  assert.deepEqual(V3_TRACKS.map((track) => track.id), ['image_generation', 'image_edit', 'image_combined', 'vector_code'])
  assert.deepEqual(v3RequestFields(query({ track: 'image_edit' })), { suiteVersion: 'v3', track: 'image_edit' })
  assert.deepEqual(v3RequestFields(query({ track: 'image_combined', lane: '1K-economy' })), { suiteVersion: 'v3', track: 'image_combined', lane: '1K-economy' })
  assert.deepEqual(v3RequestFields(query({ track: 'vector_code', lane: '1K-economy' })), { suiteVersion: 'v3', track: 'vector_code' })
  assert.deepEqual(v3RequestFields(query({ lane: '1K-economy' })), { suiteVersion: 'v3', lane: '1K-economy' })
  assert.deepEqual(v3RequestFields(query({ retired: true })), { suiteVersion: 'v3', includeRetired: true })
})

test('URL state round-trips, rejects unknown values and drops the lane on the vector track', () => {
  assert.deepEqual(readV3Query('?track=vector_code&lane=1K-economy&retired=1'), { suite: '', track: 'vector_code', lane: '2K-standard', retired: true })
  assert.deepEqual(readV3Query('?track=nope&lane=4K-standard&suite=v9'), V3_DEFAULT_QUERY)
  assert.deepEqual(readV3Query('?suite=v2&track=image_edit'), { suite: 'v2', track: 'image_edit', lane: '2K-standard', retired: false })
  const state = query({ track: 'image_edit', lane: '1K-economy', retired: true })
  assert.deepEqual(readV3Query(`?${v3QueryParams(state)}`), state)
  assert.equal(benchmarkHref('/leaderboard', state), '/leaderboard?track=image_edit&lane=1K-economy&retired=1')
  assert.equal(benchmarkHref('/leaderboard', query({ suite: 'v2', track: 'image_edit' })), '/leaderboard?suite=v2')
  assert.match(v3CaseHref('e02', state, ['a', 'b']), /^\/leaderboard\?__route=%2Fleaderboard%2Fcases%2Fe02&track=image_edit&lane=1K-economy&retired=1&compare=a%2Cb$/u)
})

test('case IDs resolve their board; the combined track keeps image cases on the combined board', () => {
  for (const id of ['g01', 'e06', 'p02', 'k01', 's02', 'x01', 'g12']) assert.equal(isV3CaseId(id), true, id)
  for (const id of ['scientific-edit-01-text-label', 'complex_topology-05', 'g1', 'z01', '']) assert.equal(isV3CaseId(id), false, id)
  assert.equal(v3CaseTrack('g03', 'image_edit'), 'image_generation')
  assert.equal(v3CaseTrack('e03', 'image_combined'), 'image_combined')
  assert.equal(v3CaseTrack('k01', 'image_combined'), 'vector_code')
  assert.equal(v3CaseTrack('nope', 'image_generation'), null)
  assert.deepEqual(v3CaseFields('g01', query({ lane: '1K-economy', retired: true })), { suiteVersion: 'v3', track: 'image_generation', lane: '1K-economy', includeRetired: true })
  assert.deepEqual(v3CaseFields('p01', query({ lane: '1K-economy' })), { suiteVersion: 'v3', track: 'vector_code' })
})

test('missing values never become zero: costs stay unknown and intervals stay dashes', () => {
  assert.equal(fmtUsd(null), null)
  assert.equal(fmtUsd(undefined), null)
  assert.equal(fmtUsd(Number.NaN), null)
  assert.equal(fmtUsd(0), '$0.00')
  assert.equal(fmtUsd(0.0042), '$0.0042')
  assert.equal(fmtUsd(0.042), '$0.042')
  assert.equal(fmtUsd(1.5), '$1.50')
  assert.equal(fmtScore(null), '—')
  assert.equal(fmtRate(0.8125), '81.3%')
  assert.equal(fmtInterval([6.1, 6.9]), '6.10 – 6.90')
  assert.equal(fmtInterval([-1.2, 0.3], true), '-1.20 – +0.30')
  assert.equal(fmtInterval(null), '—')
  assert.equal(validInterval([1, Number.NaN]), null)
  assert.equal(fmtDuration(850), '850ms')
  assert.equal(fmtDuration(12_400), '12.4s')
  assert.equal(fmtDuration(90_000), '1.5min')
  const model = { cost: { officialListPriceUsd: 0.04, actualApiUsageUsd: 0.05, netCashSpendUsd: null, costPerUsableFigureUsd: 0.0625 } }
  assert.equal(v3CostValue(model), 0.0625)
  assert.equal(v3CostValue({ cost: { officialListPriceUsd: 0.05 } }), null)
  assert.equal(fmtRate(1), '100%')
  assert.equal(fmtMargin([9.38, 9.67]), '±0.15')
  assert.equal(fmtMargin([0, 0]), '±0.00')
  assert.equal(fmtMargin(null), '')
  assert.equal(fmtMargin([4, 1]), '')
  assert.equal(v3CostValue({}, 'usable'), null)
})

test('public model links use the exact provider and model, including nested routes, without a digest', () => {
  for (const [family, provider, modelId, org, name] of [
    ['Seedream', 'ark', 'doubao-seedream-5-5-261028', '字节豆包', 'Seedream 5.5'],
    ['Kimi', 'bailian', 'kimi-k3.1-pro', '月之暗面', 'Kimi K3.1 Pro'],
    ['Qwen Image', 'bailian', 'qwen-image-3.0-pro', '阿里通义', 'Qwen Image 3.0 Pro'],
    ['GLM', 'bailian', 'glm-5.4', '智谱', 'GLM 5.4'],
    ['DeepSeek', 'bailian', 'deepseek-v4-pro-0813', 'DeepSeek', 'DeepSeek V4 Pro'],
    ['Claude', 'zenmux', 'anthropic/claude-opus-5.5', 'Anthropic', 'Claude Opus 5.5'],
    ['Gemini', 'gemini', 'gemini-4-neon', 'Google', 'Gemini 4 Neon'],
    ['GPT', 'openai', 'gpt-6.3-astra', 'OpenAI', 'GPT-6.3 Astra'],
    ['GPT Image', 'openai', 'gpt-image-2.6-sunburst', 'OpenAI', 'GPT Image 2.6 Sunburst'],
  ]) {
    const model = { family, route: { provider, modelId }, profileId: 'f'.repeat(64), displayName: modelId, lifecycle: 'active' }
    assert.equal(v3Org(model), org)
    assert.equal(v3ModelName(model), name)
    assert.deepEqual(profileIdentity('v3/' + v3ModelKey(model)), model.route)
    assert.doesNotMatch(v3ProfileHref(model, query()), /[a-f0-9]{64}|claude-opus-5.5/u)
    const prefill = readModelPrefill(new URL(v3WorkbenchHref(model), 'https://x.test'))
    assert.deepEqual(prefill, { provider, model: modelId })
  }
})

test('model labels drop routing suffixes in display names', () => {
  assert.equal(v3ModelName({ displayName: 'Seedream · ark' }), 'Seedream')
  assert.equal(v3ModelName({ displayName: 'Qwen Image · bailian' }), 'Qwen Image')
})

test('Pareto rows exclude unknown cost or time and boards without a usable sample instead of plotting zero', () => {
  const models = [
    { profileId: 'a', effectiveScore: 7, usableRate: 0.9, medianElapsedMs: 9000, cost: { costPerUsableFigureUsd: 0.08 } },
    { profileId: 'b', effectiveScore: 6, usableRate: 0.8, medianElapsedMs: 4000, cost: { costPerUsableFigureUsd: 0.02 } },
    { profileId: 'c', effectiveScore: 5, usableRate: 0.7, medianElapsedMs: 5000, cost: { costPerUsableFigureUsd: 0.05 } },
    { profileId: 'd', effectiveScore: 0, usableRate: 0, medianElapsedMs: 1000, cost: { costPerUsableFigureUsd: null } },
    { profileId: 'e', effectiveScore: 8, usableRate: 0.95, medianElapsedMs: null, cost: { costPerUsableFigureUsd: null } },
  ]
  const cost = v3ParetoRows(models, 'usable')
  assert.deepEqual(cost.included.map((row) => row.model.profileId), ['a', 'b', 'c'])
  assert.deepEqual(cost.excluded.map(({ model, reason }) => [model.profileId, reason]), [['d', '无科学可用样本'], ['e', '价格未知']])
  assert.deepEqual(v3Frontier(cost.included).map((row) => row.model.profileId), ['b', 'a'])
  const elapsed = v3ParetoRows(models, 'elapsed')
  assert.deepEqual(elapsed.excluded.map(({ reason }) => reason), ['无科学可用样本', '耗时未知'])
  assert.deepEqual(v3Frontier(elapsed.included).map((row) => row.model.profileId), ['b', 'a'])
  const log = v3Scale([0.002, 0.08])
  assert.ok(log.ticks.includes(0.01))
  assert.equal(log.at(0.001), 0)
  const linear = v3Scale([0.02, 0.05])
  assert.equal(linear.at(0), 0)
})

test('comparison holds two to four distinct models and the workbench link is only offered for active models', () => {
  assert.deepEqual(toggleCompare(['a', 'b', 'c', 'd'], 'e'), ['a', 'b', 'c', 'd'])
  assert.deepEqual(toggleCompare(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(readCompareParam('?compare=a,b,a,,c,d,e'), ['a', 'b', 'c', 'd'])
  const active = { lifecycle: 'active', route: { provider: 'openai', modelId: 'gpt-image-2' } }
  assert.equal(v3WorkbenchHref(active), '/?view=models&model=gpt-image-2&provider=openai')
  assert.equal(v3WorkbenchHref({ ...active, lifecycle: 'retired' }), null)
  assert.equal(v3WorkbenchHref({ lifecycle: 'active' }), null)
  assert.deepEqual(readModelPrefill(new URL('https://x.test/?view=models&model=gpt-image-2&provider=openai')), { model: 'gpt-image-2', provider: 'openai' })
  assert.equal(readModelPrefill(new URL('https://x.test/?view=models')), null)
})

test('a v3 release with a malformed row fails closed instead of rendering zeros', () => {
  const row = (rank, patch = {}) => ({ profileId: `p${rank}`, effectiveScore: 8 - rank, usableRate: 0.9, overallRank: rank, ...patch })
  assert.deepEqual(normalizeV3Release({ schemaVersion: 3, models: [row(2), row(1)] }).models.map((model) => model.profileId), ['p1', 'p2'])
  assert.equal(normalizeV3Release({ schemaVersion: 3, models: [row(1), row(2, { effectiveScore: null })] }), null)
  assert.equal(normalizeV3Release({ schemaVersion: 2, models: [row(1)] }), null)
})
