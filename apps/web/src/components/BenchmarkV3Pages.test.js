import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test, { afterEach } from 'node:test'
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import BenchmarkPage from './BenchmarkPage.jsx'
import BenchmarkMethodologyPage from './BenchmarkMethodologyPage.jsx'
import BenchmarkPareto from './BenchmarkPareto.jsx'
import BenchmarkV3Pareto from './BenchmarkV3Pareto.jsx'
import { BenchmarkLocaleProvider } from './BenchmarkLocale.jsx'
import { APP_LANGUAGE_KEY, loadLocaleMessages } from './benchmarkLocale.js'
import { OFFICIAL_PRICES } from './benchmarkParetoMath.js'
import { V3_DEFAULT_QUERY } from './benchmarkV3.js'
import WorkspaceModelCatalog from '../workspace/WorkspaceModelCatalog.jsx'

const h = React.createElement
const previousFetch = globalThis.fetch
afterEach(() => {
  cleanup()
  globalThis.fetch = previousFetch
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

// ---- fixtures ---------------------------------------------------------------

const hash = (character) => character.repeat(64)
const RELEASE = hash('9')
const profileIdOf = (index) => hash(String(index))
const meta = (track = 'image_generation', lane = '2K-standard', releaseHash = RELEASE) => ({
  suiteId: 'pb-scientific-figure-v3', protocol: 'triad-independent-blind-review-v3', schemaVersion: 3, suiteVersion: 'v3', releaseHash, suiteHash: hash('8'), track, lane,
})

function v3Model(index, patch = {}) {
  const id = `model-${index + 1}`
  return {
    profileId: profileIdOf(index), family: `Family ${index + 1}`, exactModel: id, route: { provider: 'openai', modelId: id }, config: {},
    tierLane: '2K-standard', lifecycle: 'active', wave: 1, tracks: ['image_generation'], catalogLifecycle: 'active', provider: 'openai', modelId: id,
    displayName: `Model ${index + 1}`, lane: '2K-standard', track: 'image_generation',
    usableRate: 0.9 - index * 0.1, usableMeanScore: 8 - index * 0.5, effectiveScore: 7.2 - index, overallScore: 7.2 - index,
    ci95: [6.8 - index, 7.6 - index], sampleCount: 180, rawSampleCount: 216, visibleSampleCount: 132,
    repeatStability: { count: 6, meanAbsoluteDifference: 0.25 },
    cost: { officialListPriceUsd: 0.04, actualApiUsageUsd: 0.05, netCashSpendUsd: null, costPerUsableFigureUsd: 0.0625 },
    medianElapsedMs: 12_400, reviewEscalations: 0, differenceVsLeaderCI95: index ? [-1.4 * index, -0.6 * index] : null, overallRank: index + 1,
    ...patch,
  }
}

function v3Leaderboard({ track = 'image_generation', lane = '2K-standard', count = 3, retired = false } = {}) {
  const models = Array.from({ length: count }, (_, index) => v3Model(index, { track, lane, displayName: `Model ${index + 1}` }))
  if (retired) models.push(v3Model(count, { track, lane, displayName: 'Old Model', lifecycle: 'retired', catalogLifecycle: 'retired' }))
  return { code: 0, ...meta(track, lane), release: { ...meta(track, lane), rawSampleCount: 216, visibleSampleCount: 132, sampleCount: 180, reviewProjectCostUsd: 12.5, models } }
}

const AXES_SCORES = { scientific_faithfulness: 7, text_symbol_accuracy: 8, quantitative_accuracy: 6.5, instruction_adherence: 7.5, publication_readability: 8 }
function sample(index, caseId, patch = {}) {
  return {
    profileId: profileIdOf(index), caseId, kind: 'image_generation', visibility: 'public', score: 7.5 - index, objectiveScore: 8 - index, visualScore: 7.2 - index,
    scores: Object.fromEntries(Object.entries(AXES_SCORES).map(([axis, value]) => [axis, value - index])), redLines: [], elapsedMs: 11_000 + index * 1000,
    imageUrl: 'data:image/png;base64,iVBORw0KGgo=', ...patch,
  }
}

const publicCase = (id, kind = 'image_generation') => ({ id, kind, language: 'zh', aspectRatio: '16:9', quantitative: false, visibility: 'public', title: `题目 ${id}`, instruction: `指令 ${id}`, rubric: [`要点 ${id}`], source: 'original' })
const privateCase = (id, kind = 'image_generation') => ({ id, kind, language: 'zh', aspectRatio: '16:9', quantitative: false, visibility: 'private_holdout', commitmentHash: hash(id.at(-1)) })

const PUBLIC_IDS = ['g01', 'g02', 'g03', 'g04', 'g05', 'g06', 'g07', 'g08', 'e01', 'e02', 'e03', 'e04', 'e05', 'e06', 'p01', 'p02', 'k01', 'k02', 's01', 's02', 'x01', 'x02']
const PRIVATE_IDS = ['g09', 'g10', 'g11', 'g12', 'p03', 'p04', 'k03', 's03']
const KIND = { g: 'image_generation', e: 'image_edit', p: 'python_plot', k: 'elk_topology', s: 'native_svg', x: 'svg_patch' }
const SUITE_CASES = [...PUBLIC_IDS.map((id) => publicCase(id, KIND[id[0]])), ...PRIVATE_IDS.map((id) => privateCase(id, KIND[id[0]]))]

function v3Methodology(track = 'image_generation', diagnostics = true) {
  return {
    code: 0, ...meta(track),
    suite: { suiteId: 'pb-scientific-figure-v3', protocol: 'triad-independent-blind-review-v3', schemaVersion: 3, caseCount: 30, manifestHash: hash('7'), cases: SUITE_CASES },
    scoring: {
      axes: Object.keys(AXES_SCORES), redLines: ['missing_critical_entity', 'quantitative_formula_error'],
      objectiveWeights: { image_generation: 0.3, image_edit: 0.5, python_plot: 0.75, elk_topology: 0.75, native_svg: 0.5, svg_patch: 0.75 },
      trackWeights: { image_generation: { image_generation: 1 }, image_edit: { image_edit: 1 }, image_combined: { image_generation: 0.7, image_edit: 0.3 }, vector_code: { python_plot: 0.25, elk_topology: 0.25, native_svg: 0.25, svg_patch: 0.25 } },
      scoreMin: 0, scoreMax: 10, redLineCap: 4,
      redLineAxes: { missing_critical_entity: ['scientific_faithfulness', 'instruction_adherence'], quantitative_formula_error: ['scientific_faithfulness', 'quantitative_accuracy'] },
      reviewQuorum: 2, repetitions: ['g01', 'g05', 'e02', 'p01', 'k02', 's01'], repeatPolicy: 'stability_only', bootstrapIterations: 2000,
    },
    methodology: {
      ...(diagnostics ? { diagnostics: { alpha: 0.71, redLineAgreement: 0.88, sameMinusOther: 0.12, leaveOneOut: [
        { reviewerId: 'codex-gpt-6.3-astra', unchangedRate: 0.9, ranks: {} },
        { reviewerId: 'claude-opus-5.5', unchangedRate: 0.85, ranks: {} },
        { reviewerId: 'antigravity-gemini-4-neon', unchangedRate: 0.8, ranks: {} },
      ] } } : {}),
      perturbationHash: hash('6'), reviewHash: hash('5'),
    },
  }
}

// Minimal v2.5 release, as served when no v3 release file is configured.
const LEGACY_AXES = ['faithfulness', 'conciseness', 'readability', 'aesthetics', 'text_accuracy', 'topology', 'instruction_adherence']
function legacyModel(index, patch = {}) {
  const rank = index + 1
  return {
    profileId: `profile-${rank}`, modelId: `model-${rank}`, displayName: index ? `Legacy ${rank}` : 'Banana Prime', overallScore: 9.9 - index * 0.4, overallRank: rank,
    dimensions: Object.fromEntries(LEGACY_AXES.map((axis) => [axis, { mean: 9.5 - index * 0.3 }])),
    dimensionRanks: Object.fromEntries(LEGACY_AXES.map((axis) => [axis, rank])), ...patch,
  }
}
const LEGACY = {
  releaseId: 'release-arena', profileStatus: 'published', evaluationMode: 'codex_single', suiteId: 'pb-image-light-v1', presentationVersion: 'arena-leaderboard-v1',
  eligibleModelCount: 3, sourceReleaseHash: 'source-hash', rankingMethod: { id: 'equal_weight_mean_v1', tieMethod: 'competition' },
  models: [legacyModel(0), legacyModel(1), legacyModel(2, { catalogLifecycle: 'retired' })],
}

/** Records every request body; a handler result with `status` >= 400 becomes an HTTP error. */
function mockFetch(handler) {
  const bodies = []
  globalThis.fetch = async (_url, options = {}) => {
    const body = JSON.parse(options.body)
    bodies.push(body)
    const result = await handler(body)
    const status = result?.status || 200
    return { ok: status < 400, status, async text() { return JSON.stringify(result) } }
  }
  return bodies
}
const gateway = { apiBase: 'https://gateway.example', backendMode: 'gateway', enabled: true }
const boardRows = () => within(screen.getByRole('table', { name: 'v3 主榜' })).getAllByRole('row').slice(1)

// ---- main board ------------------------------------------------------------

function assertPublicDOM() {
  const html = document.body.innerHTML
  assert.doesNotMatch(html, /[a-f0-9]{64}|pb-scientific-figure-v3|triad-independent-blind-review-v3|codex-gpt-6\.3-astra|claude-opus-5\.5|antigravity-gemini-4-neon|哈希|承诺|Suite ID|协议|g09|g10|g11|g12/iu)
  assert.doesNotMatch(html, /评审项目总成本|成本口径|主试次|含复测|可用均分|vs 榜首|官方标价|实耗|净现金|单张可用图| · (ark|bailian|gemini)/iu)
}
const directBoard = () => window.history.replaceState(null, '', '/leaderboard?track=image_generation')
const trackBodies = (body) => v3Leaderboard({ track: body.track, lane: body.lane, retired: body.includeRetired, count: 6 })

function assertLogo(container, file) {
  const logo = container.querySelector('img[src="/brand/catalog/' + file + '"]')
  assert.ok(logo, file)
  assert.equal(logo.alt, '')
  assert.equal(logo.getAttribute('aria-hidden'), 'true')
  assert.equal(logo.getAttribute('decoding'), 'async')
  return logo
}

test('all known v3 families use shipped catalog assets, including the Sourceful icon', async () => {
  directBoard()
  const logos = [
    ['Gemini', 'google.svg'], ['GPT Image', 'openai.svg'], ['Claude', 'anthropic.svg'], ['Qwen', 'alibaba.svg'],
    ['Seedream', 'bytedance.svg'], ['GLM', 'zhipu.svg'], ['Kimi', 'moonshot.svg'], ['DeepSeek', 'deepseek.svg'],
    ['Kling', 'klingai.svg'], ['MiniMax', 'minimax.svg'], ['FLUX', 'bfl.svg'], ['Ideogram', 'ideogram.svg'],
    ['Grok', 'spacexai.svg'], ['Recraft', 'recraft.svg'], ['Riverflow', 'sourceful.ico'],
  ]
  const response = v3Leaderboard()
  response.release.models = logos.map(([family], index) => v3Model(index, { family, effectiveScore: 9 - index / 10, usableRate: 1 }))
  mockFetch(() => response)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  const rows = boardRows()
  logos.forEach(([, file], index) => {
    assertLogo(rows[index], file)
    assert.ok(existsSync(new URL('../../public/brand/catalog/' + file, import.meta.url)), file)
  })
  assertPublicDOM()
})

test('overview requests generation first, then three parallel boards and links each top five to its own full board', async () => {
  let confirm
  const pending = new Promise((resolve) => { confirm = resolve })
  const bodies = mockFetch((body) => body.track ? trackBodies(body) : pending)
  render(h(React.StrictMode, null, h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' })))
  assert.deepEqual(bodies, [{ action: 'benchmarkLeaderboard' }])
  confirm(trackBodies({}))
  const cards = await screen.findAllByRole('button', { name: '查看全部' })
  assert.equal(cards.length, 4)
  await waitFor(() => assert.equal(screen.getAllByRole('table').length, 5))
  assert.deepEqual(bodies.slice(1), ['image_edit', 'image_combined', 'vector_code'].map((track) => ({ action: 'benchmarkLeaderboard', suiteVersion: 'v3', track })))
  assert.ok(screen.getByText('6 个模型'))
  for (const [index, name] of ['文生科研图', '局部精修', '双能力综合', '矢量与代码'].entries()) {
    const table = within(screen.getByRole('table', { name }))
    assert.equal(table.getAllByRole('row').length, 5)
    assertLogo(table.getAllByRole('row')[0], 'openai.svg')
    assert.deepEqual(table.getAllByRole('link').map((link) => link.textContent), ['Model 1', 'Model 2', 'Model 3', 'Model 4', 'Model 5'])
    assert.equal(new URL(table.getAllByRole('link')[0].href).searchParams.get('track'), ['image_generation','image_edit','image_combined','vector_code'][index])
  }
  assertPublicDOM()
  fireEvent.click(cards[0])
  await screen.findByRole('table', { name: 'v3 主榜' })
  assert.equal(location.search, '?track=image_generation')
  assert.equal(boardRows().length, 6)
  assert.equal(screen.queryByRole('button', { name: '查看全部' }), null)
  assertPublicDOM()
  fireEvent.click(screen.getByRole('button', { name: '总览' }))
  assert.equal(location.search, '')
  fireEvent.click(screen.getAllByRole('button', { name: '查看全部' })[3])
  await screen.findByRole('table', { name: 'v3 主榜' })
  assert.equal(location.search, '?track=vector_code')
  assert.equal(screen.queryByRole('group', { name: '分辨率档位' }), null)
  assert.equal(bodies.length, 4)
})

function mixedBoards({ track = 'image_generation', lane, includeRetired }) {
  const dual = v3Model(0, { family: 'Gemini', displayName: 'Gemini Pro', effectiveScore: 10 })
  const models = {
    image_generation: [dual, v3Model(1, { family: 'Z-Image', displayName: 'Z Image Turbo', effectiveScore: 8.23, usableRate: .8, cost: {}, medianElapsedMs: null })],
    image_edit: [dual, v3Model(2, { family: 'Seedream', displayName: 'Edit Only', effectiveScore: 8.23, usableRate: .8 })],
    image_combined: [{ ...dual, profileId: hash('a'), overallRank: 1, effectiveScore: 9.63, ci95: [9.54, 9.72], usableRate: .95, cost: { costPerUsableFigureUsd: .018 }, medianElapsedMs: 30_100 }],
    vector_code: [v3Model(3, { family: 'DeepSeek', displayName: 'Vector Pro', effectiveScore: 9.63, usableRate: 1 }),
      v3Model(4, { route: { provider: 'other', modelId: 'unknown' }, provider: 'other', displayName: 'New Brand', effectiveScore: 7 })],
  }[track]
  if (includeRetired) models.push(v3Model(5, { lifecycle: 'retired', displayName: 'Retired' }))
  const response = v3Leaderboard({ track, lane })
  response.release.models = models.map((model) => ({ ...model, track }))
  return response
}

test('overall ranking splits image and vector/code tracks independently without mixing them', async () => {
  const bodies = mockFetch(mixedBoards)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  const table = await screen.findByRole('table', { name: '总排名' })
  assert.deepEqual(bodies[0], { action: 'benchmarkLeaderboard' })
  assert.equal(bodies.length, 4)
  assert.equal(screen.queryByRole('checkbox'), null)
  assert.ok(screen.getByText('5 个模型'))
  const typeGroup = within(screen.getByRole('group', { name: '模型类型' }))
  assert.equal(typeGroup.queryByRole('button', { name: '全部' }), null)
  assert.equal(typeGroup.getByRole('button', { name: '图像模型' }).getAttribute('aria-pressed'), 'true')
  const rows = () => Array.from(table.tBodies[0].rows)
  const names = () => rows().map((row) => row.querySelector('strong').textContent)
  const imageOrder = ['Gemini Pro', 'Edit Only', 'Z Image Turbo']
  assert.deepEqual(names(), imageOrder)
  assert.deepEqual(rows().map((row) => row.cells[0].textContent), ['1', '2', '2'])
  const imageTracks = ['image_combined', 'image_edit', 'image_generation']
  assert.deepEqual(rows().map((row) => new URL(row.querySelector('a').href).searchParams.get('track')), imageTracks)
  assert.deepEqual(rows().map((row) => row.cells[2].textContent), ['双能力综合', '局部精修', '文生科研图'])
  const logo = assertLogo(rows()[0], 'google.svg')
  assertLogo(rows()[1], 'bytedance.svg')
  assertLogo(rows()[2], 'alibaba.svg')
  fireEvent.error(logo)
  assert.ok(rows()[0].querySelector('.bench-v3-dot'))
  assert.ok(within(rows()[0]).getByTitle('95% 置信区间 9.54 – 9.72'))
  assert.deepEqual([...rows()[0].cells].slice(3, 7).map((cell) => cell.textContent), ['9.63 ±0.09', '95%', '$0.018', '30.1s'])
  assert.ok(within(rows()[0]).getByRole('link', { name: '去工作台试用：Gemini Pro' }))
  assertPublicDOM()
  const sort = (label) => fireEvent.click(within(table).getByRole('button', { name: label }))
  sort('综合分')
  assert.equal(names()[0], 'Edit Only')
  assert.equal(rows()[0].cells[0].textContent, '2')
  sort('可用率')
  assert.equal(names()[0], 'Gemini Pro')
  for (const label of ['单图价格', '耗时']) {
    sort(label)
    assert.equal(names().at(-1), 'Z Image Turbo')
    sort(label)
    assert.equal(names().at(-1), 'Z Image Turbo')
  }
  sort('综合分')
  assert.deepEqual(names(), imageOrder)
  const select = (group, name) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }))
  select('厂商', '阿里通义')
  assert.deepEqual(names(), ['Z Image Turbo'])
  select('模型类型', '矢量与代码')
  assert.deepEqual(names(), ['Vector Pro', 'New Brand'])
  assert.deepEqual(rows().map((row) => row.cells[0].textContent), ['1', '2'])
  assert.deepEqual(rows().map((row) => new URL(row.querySelector('a').href).searchParams.get('track')), ['vector_code', 'vector_code'])
  assertLogo(rows()[0], 'deepseek.svg')
  assert.ok(rows()[1].querySelector('.bench-v3-dot'))
  select('模型类型', '图像模型')
  const search = screen.getByRole('searchbox', { name: '搜索模型或厂商' })
  fireEvent.change(search, { target: { value: 'Google' } })
  assert.deepEqual(names(), ['Gemini Pro'])
  assert.equal(bodies.length, 4)
  fireEvent.click(within(table).getByRole('button', { name: '双能力综合' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  assert.equal(location.search, '?track=image_combined')
  assert.equal(boardRows().length, 1)
  assertLogo(boardRows()[0], 'google.svg')
  assert.ok(screen.getByRole('checkbox', { name: '加入对比：Gemini Pro' }))
  assertPublicDOM()
})

test('overview retirement is shared by all four boards and never adds a try link for retired models', async () => {
  const bodies = mockFetch(mixedBoards)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: '总排名' })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Retired' } })
  const toggle = screen.getByRole('switch', { name: '含已退市' })
  toggle.focus()
  fireEvent.click(toggle)
  await screen.findByText('6 个模型')
  assert.equal(document.activeElement, toggle)
  assert.equal(screen.getByRole('searchbox').value, 'Retired')
  assert.equal(location.search, '?retired=1')
  assert.equal(bodies.length, 8)
  assert.ok(bodies.slice(4).every((body) => body.includeRetired))
  const table = within(screen.getByRole('table', { name: '总排名' }))
  assert.equal(table.getAllByText('Retired').length, 1)
  assert.equal(table.queryByRole('link', { name: '去工作台试用：Retired' }), null)
  assert.equal(new URL(table.getByText('Retired').closest('a').href).searchParams.get('retired'), '1')
  assertPublicDOM()
})

test('overview never presents a provisional ranking across pending or mismatched releases', async () => {
  let finish
  const pending = new Promise((resolve) => { finish = resolve })
  mockFetch((body) => body.track === 'image_combined' ? pending : mixedBoards(body))
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: '矢量与代码' })
  assert.equal(screen.queryByRole('table', { name: '总排名' }), null)
  const stale = mixedBoards({ track: 'image_combined' })
  stale.release.releaseHash = hash('e')
  finish(stale)
  await screen.findByText('榜单暂不可用')
  assert.equal(screen.getAllByRole('table').length, 4)
  assertPublicDOM()
})

test('overview caches by lane and retirement, leaving vector results independent of image resolution', async () => {
  const bodies = mockFetch(trackBodies)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await waitFor(() => assert.equal(screen.getAllByRole('table').length, 5))
  fireEvent.click(screen.getByRole('button', { name: '1K 经济' }))
  await waitFor(() => assert.equal(bodies.length, 7))
  assert.ok(bodies.slice(4).every((body) => body.lane === '1K-economy' && body.track !== 'vector_code'))
  fireEvent.click(screen.getByRole('button', { name: '2K 标准' }))
  await waitFor(() => assert.equal(screen.getAllByRole('table').length, 5))
  assert.equal(bodies.length, 7)
  fireEvent.click(within(screen.getByRole('group', { name: '评测赛道' })).getByRole('button', { name: '双能力综合' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  fireEvent.click(screen.getByRole('switch', { name: '含已退市' }))
  const row = (await screen.findByText('Old Model')).closest('tr')
  assert.ok(within(row).getByText('已退市'))
  assert.equal(screen.queryByRole('link', { name: '去工作台试用：Old Model' }), null)
  assert.equal(location.search, '?track=image_combined&retired=1')
  fireEvent.click(screen.getByRole('button', { name: '总览' }))
  await waitFor(() => assert.equal(screen.getAllByRole('table').length, 5))
  assert.equal(bodies.length, 11)
  assert.ok(bodies.slice(7).every((body) => body.includeRetired))
})

test('direct track shows one clean sortable table, preserves official rank and sorts missing metrics last in either direction', async () => {
  directBoard()
  const response = v3Leaderboard()
  Object.assign(response.release.models[0], { family: 'Gemini', usableRate: 0.6, medianElapsedMs: 12000, cost: { costPerUsableFigureUsd: 0.068 } })
  Object.assign(response.release.models[1], { family: 'Qwen Image', usableRate: 1, medianElapsedMs: null, cost: { officialListPriceUsd: 4 } })
  Object.assign(response.release.models[2], { family: 'Gemini', usableRate: 0.4, medianElapsedMs: 3300, cost: { costPerUsableFigureUsd: 0.05 } })
  const bodies = mockFetch(() => response)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  assert.deepEqual(bodies, [{ action: 'benchmarkLeaderboard' }])
  const rows = boardRows()
  assertLogo(rows[0], 'google.svg')
  assertLogo(rows[1], 'alibaba.svg')
  assert.match(rows[0].textContent, /7\.20 ±0\.40/u)
  assert.match(rows[0].textContent, /\$0\.068/u)
  assert.match(rows[0].textContent, /12\.0s/u)
  assert.match(rows[1].textContent, /100%——/u)
  assert.ok(within(rows[0]).getByTitle('95% 置信区间 6.80 – 7.60'))
  assert.equal(screen.getByRole('link', { name: '去工作台试用：Model 1' }).getAttribute('href'), '/?view=models&model=model-1&provider=openai')
  assertPublicDOM()
  const ranks = () => boardRows().map((row) => row.cells[1].textContent).join('')
  const header = (name) => screen.getByRole('columnheader', { name })
  assert.equal(header('综合分').getAttribute('aria-sort'), 'descending')
  assert.equal(header('耗时').getAttribute('aria-sort'), 'none')
  assert.equal(ranks(), '123')
  for (const [label, first, second, dir] of [
    ['综合分', '321', '123', 'ascending'], ['可用率', '213', '312', 'descending'],
    ['单图价格', '312', '132', 'ascending'], ['耗时', '312', '132', 'ascending'],
  ]) {
    const button = within(header(label)).getByRole('button')
    fireEvent.click(button)
    assert.equal(header(label).getAttribute('aria-sort'), dir)
    assert.equal(ranks(), first)
    fireEvent.click(button)
    assert.equal(ranks(), second)
  }
  fireEvent.click(screen.getByRole('button', { name: 'Google' }))
  assert.equal(ranks(), '13')
  const search = screen.getByRole('searchbox', { name: '搜索模型或厂商' })
  fireEvent.change(search, { target: { value: 'Model 3' } })
  assert.equal(ranks(), '3')
  fireEvent.click(screen.getByRole('button', { name: '全部' }))
  fireEvent.change(search, { target: { value: '阿里通义' } })
  assert.equal(ranks(), '2')
  assert.equal(bodies.length, 1)
})

test('a link that opens a filtered board sends those filters on the first request', async () => {
  window.history.replaceState(null, '', '/leaderboard?track=image_edit&lane=1K-economy&retired=1')
  const bodies = mockFetch((body) => v3Leaderboard({ track: body.track, lane: body.lane }))
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  assert.deepEqual(bodies, [{ action: 'benchmarkLeaderboard', suiteVersion: 'v3', track: 'image_edit', lane: '1K-economy', includeRetired: true }])
})

test('the compare tray holds two to four models and links to the side-by-side case view', async () => {
  directBoard()
  mockFetch(() => v3Leaderboard({ count: 5 }))
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 1' }))
  const tray = () => within(screen.getByRole('region', { name: '并排对比' }))
  assert.ok(tray().getByText('已选 1/4'))
  assert.equal(tray().getByRole('button', { name: '并排对比' }).disabled, true)
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 2' }))
  const link = tray().getByRole('link', { name: '并排对比' })
  assertPublicDOM()
  assert.equal(new URL(link.href).searchParams.get('__route'), '/leaderboard/cases/g01')
  assert.equal(new URL(link.href).searchParams.get('compare'), 'openai/model 1,openai/model 2')
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 3' }))
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 4' }))
  assert.ok(tray().getByText('已选 4/4'))
  assert.equal(screen.getByRole('checkbox', { name: '加入对比：Model 5' }).disabled, true)
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 4' }))
  assert.equal(screen.getByRole('checkbox', { name: '加入对比：Model 5' }).disabled, false)
  fireEvent.click(tray().getByRole('button', { name: '清空' }))
  assert.equal(screen.queryByRole('region', { name: '并排对比' }), null)
})

test('the v3 Pareto view lazy-loads and never plots unknown cost or an unusable board as zero', async () => {
  directBoard()
  const response = v3Leaderboard({ count: 3 })
  response.release.models.push(
    v3Model(3, { displayName: 'No Usable', usableRate: 0, usableMeanScore: null, effectiveScore: 0, overallRank: 4, cost: { officialListPriceUsd: 0.01, actualApiUsageUsd: 0.01, netCashSpendUsd: 0.01, costPerUsableFigureUsd: null } }),
    v3Model(4, { displayName: 'No Price', overallRank: 5, effectiveScore: 3, cost: { officialListPriceUsd: null, actualApiUsageUsd: null, netCashSpendUsd: null, costPerUsableFigureUsd: null } }),
  )
  mockFetch(() => response)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: 'v3 主榜' })
  fireEvent.click(screen.getByRole('button', { name: '帕累托' }))
  const view = await screen.findByRole('region', { name: '帕累托视图' })
  assert.equal(new URLSearchParams(location.search).get('view'), 'pareto')
  const excluded = view.querySelector('.bench-v3-excluded')
  assertLogo(view.querySelector('.bench-v3-readout'), 'openai.svg')
  assertLogo(view.querySelector('.bench-v3-frontier li'), 'openai.svg')
  assert.match(excluded.textContent, /未纳入比较 2 个/u)
  assert.match(excluded.textContent, /No Usable.*无科学可用样本/u)
  assert.match(excluded.textContent, /No Price.*价格未知/u)
  const plot = within(view).getByRole('group', { name: '综合分与单图价格（USD）散点图' })
  assert.equal(plot.querySelectorAll('a').length, 3)
  assertPublicDOM()
  fireEvent.click(within(view).getByRole('button', { name: '中位耗时' }))
  assert.ok(within(view).getByRole('group', { name: '综合分与中位耗时散点图' }))
  // Elapsed time is known for "No Price", so only the unusable board stays out.
  assert.match(view.querySelector('.bench-v3-excluded').textContent, /未纳入比较 1 个/u)
})

test('overview offers the Pareto toggle in the top bar and keeps image and vector/code frontiers separate', async () => {
  mockFetch(mixedBoards)
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('table', { name: '总排名' })
  const views = within(screen.getByRole('group', { name: '排行榜视图' }))
  assert.equal(views.getByRole('button', { name: '列表' }).getAttribute('aria-pressed'), 'true')
  fireEvent.click(views.getByRole('button', { name: '帕累托' }))
  const region = await screen.findByRole('region', { name: '帕累托视图' })
  assert.equal(new URLSearchParams(location.search).get('view'), 'pareto')
  assert.equal(screen.queryByRole('table', { name: '总排名' }), null)
  assert.ok(screen.getByRole('group', { name: '分辨率档位' }))
  const imageLinks = [...region.querySelectorAll('svg a')].map((node) => new URL(node.getAttribute('href'), location.origin).searchParams.get('track'))
  assert.deepEqual(imageLinks, ['image_combined', 'image_edit'])
  fireEvent.click(within(screen.getByRole('group', { name: '模型类型' })).getByRole('button', { name: '矢量与代码' }))
  assert.equal(screen.queryByRole('group', { name: '分辨率档位' }), null)
  const codeLinks = [...region.querySelectorAll('svg a')].map((node) => new URL(node.getAttribute('href'), location.origin).searchParams.get('track'))
  assert.deepEqual(codeLinks, ['vector_code', 'vector_code'])
  fireEvent.click(views.getByRole('button', { name: '列表' }))
  await screen.findByRole('table', { name: '总排名' })
  assert.equal(new URLSearchParams(location.search).get('view'), null)
  assertPublicDOM()
})

test('Pareto readout follows keyboard and pointer selection, including missing costs on the latency axis', () => {
  const models = [
    v3Model(0, { family: 'Gemini', provider: 'gemini' }),
    v3Model(1, { medianElapsedMs: 3900, cost: {} }),
  ]
  render(h(BenchmarkV3Pareto, { models, query: V3_DEFAULT_QUERY }))
  fireEvent.click(screen.getByRole('button', { name: '中位耗时' }))
  const points = screen.getByRole('group', { name: '综合分与中位耗时散点图' }).querySelectorAll('a')
  const readout = document.querySelector('.bench-v3-readout')
  const values = () => [...readout.querySelectorAll('dd')].map((node) => node.textContent)
  fireEvent.focus(points[1])
  assert.equal(readout.querySelector('strong').textContent, 'Model 2')
  assert.deepEqual(values(), ['6.20', '80%', '—', '3.9s'])
  fireEvent.pointerEnter(points[0])
  assert.equal(readout.querySelector('small').textContent, 'Google')
  assert.deepEqual(values(), ['7.20', '90%', '$0.063', '12.4s'])
})

test('the frontier uses the per-figure price and lists only non-dominated models', () => {
  const models = [
    v3Model(0, { effectiveScore: 7, cost: { costPerUsableFigureUsd: 0.08, officialListPriceUsd: 0.02 } }),
    v3Model(1, { effectiveScore: 6, cost: { costPerUsableFigureUsd: 0.02, officialListPriceUsd: 0.03 } }),
    v3Model(2, { effectiveScore: 5, cost: { costPerUsableFigureUsd: 0.05, officialListPriceUsd: 0.05 } }),
  ]
  render(h(BenchmarkV3Pareto, { models, query: V3_DEFAULT_QUERY }))
  const frontier = () => [...screen.getByRole('complementary', { name: '帕累托最优' }).querySelectorAll('li strong')].map((node) => node.textContent)
  assert.deepEqual(frontier(), ['Model 2', 'Model 1'])
  assertPublicDOM()
})

// ---- v2.5 compatibility ----------------------------------------------------

test('without a v3 release the board renders v2.5 unchanged; ?suite=v2 pins history and v3 can be restored', async () => {
  let v3Available = false
  const bodies = mockFetch((body) => v3Available && body.suiteVersion !== 'v2' ? v3Leaderboard() : { code: 0, release: LEGACY })
  const first = render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findByRole('heading', { name: '图研 Tuyan Benchmark' })
  assert.deepEqual(bodies, [{ action: 'benchmarkLeaderboard' }])
  assert.equal(screen.queryByRole('group', { name: '榜单版本' }), null)
  assert.ok(screen.getAllByText('Banana Prime').length >= 1)
  // Catalog-retired models stay ranked but are labelled as archived.
  assert.equal(screen.getAllByText('已归档').length >= 1, true)
  first.unmount()

  v3Available = true
  bodies.length = 0
  window.history.replaceState(null, '', '/leaderboard?suite=v2')
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  await screen.findAllByText('Banana Prime')
  assert.deepEqual(bodies, [{ action: 'benchmarkLeaderboard', suiteVersion: 'v2' }])
  const versions = screen.getByRole('group', { name: '榜单版本' })
  assert.equal(within(versions).getByRole('button', { name: 'v2.5 历史' }).getAttribute('aria-pressed'), 'true')
  fireEvent.click(within(versions).getByRole('button', { name: 'v3' }))
  await screen.findByRole('button', { name: '总览' })
  assert.deepEqual(bodies[1], { action: 'benchmarkLeaderboard' })
  assert.equal(location.search, '')
})

test('v2.5 Pareto leaves catalog-retired models out of the frontier unless archived models are included', () => {
  const priced = (id, score, patch = {}) => {
    const entry = OFFICIAL_PRICES.models.find((item) => item.modelId === id)
    return { modelId: id, profileId: `profile-${id}`, displayName: id, developer: id.split('/')[0], overallScore: score, overallRank: 1, dimensions: { scientific_faithfulness: { mean: score } },
      evidence: entry.binding?.map((slot) => ({ ...slot, actualOutputPixels: { width: slot.width, height: slot.height } })) || [], ...patch }
  }
  const models = [priced('krea/krea-2-medium', 7), priced('krea/krea-2-large', 9.5, { catalogLifecycle: 'retired' })]
  render(h(BenchmarkPareto, { models, axes: [{ id: 'scientific_faithfulness', label: '科研忠实度' }] }))
  const frontier = () => screen.getByRole('complementary', { name: '帕累托最优模型' })
  assert.equal(within(frontier()).queryByText('krea/krea-2-large'), null)
  const toggle = screen.getByRole('button', { name: '含已归档 1' })
  assert.equal(toggle.getAttribute('aria-pressed'), 'false')
  const exclusions = document.querySelector('.pareto-exclusions')
  assert.match(exclusions.textContent, /krea\/krea-2-large.*已归档：目录已下线，默认不参与前沿推荐。/u)
  fireEvent.click(toggle)
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  assert.ok(within(frontier()).getByText('krea/krea-2-large'))
  assert.doesNotMatch(document.querySelector('.pareto-exclusions').textContent, /已归档/u)
})

// ---- model profile ---------------------------------------------------------

function v3ProfileResponse() {
  const ids = ['g01', 'g02', 'g03', 'g04', 'g05', 'g06', 'g07', 'g08']
  const privates = ['g09', 'g10', 'g11', 'g12']
  const evidence = [
    ...ids.slice(0, 7).map((caseId, index) => sample(0, caseId, index === 1 ? { redLines: ['missing_critical_entity'], imageUrl: null, score: 0 } : {})),
    ...privates.map((caseId) => ({ caseId, visibility: 'private_holdout', redacted: true })),
  ]
  return { code: 0, ...meta(), profile: { ...v3Model(0), release: meta(), cases: [...ids.map((id) => publicCase(id)), ...privates.map((id) => privateCase(id))], evidence } }
}

test('v3 profile shows only actual public images, five metrics and a single private count', async () => {
  const bodies = mockFetch(() => v3ProfileResponse())
  render(h(BenchmarkPage, { ...gateway, pathname: `/leaderboard/models/${profileIdOf(0)}` }))
  assertLogo(await screen.findByRole('heading', { name: 'Model 1', level: 1 }), 'openai.svg')
  assert.deepEqual(bodies, [{ action: 'benchmarkModelProfile', profileId: profileIdOf(0) }])
  assertPublicDOM()
  assert.equal(screen.getAllByRole('article').length, 6)
  assert.equal(screen.getAllByRole('img').length, 6)
  assert.ok(screen.getByText('另有 4 道非公开评测题参与综合计分'))
  assert.equal(screen.queryByText('未生成图像'), null)
  assert.ok(within(screen.getByRole('article', { name: '题目 g01' })).getByText('科学可用'))
  assert.deepEqual([...document.querySelectorAll('.bench-v3-kpis dt')].map((node) => node.textContent), ['排名', '综合分', '可用率', '单图价格', '中位耗时'])
  assert.equal(screen.getByRole('link', { name: /去工作台试用/u }).getAttribute('href'), '/?view=models&model=model-1&provider=openai')
  assert.equal(new URL(screen.getAllByRole('link', { name: /同题对比/u })[0].href).searchParams.get('compare'), 'openai/model 1')
})

test('public model links open the matching profile without a digest, including namespaced models', async () => {
  const board = v3Leaderboard({ track: 'vector_code', count: 1 })
  const route = { provider: 'zenmux', modelId: 'anthropic/claude-opus-5.5' }
  const model = { ...board.release.models[0], ...route, route, family: 'Claude', displayName: route.modelId }
  board.release.models[0] = model
  const bodies = mockFetch(({ action }) => action === 'benchmarkLeaderboard' ? board : {
    ...meta('vector_code'), profile: { ...model, evidence: [], cases: [] },
  })
  window.history.replaceState(null, '', '/leaderboard?track=vector_code')
  const page = render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard' }))
  const href = new URL((await screen.findByText('Claude Opus 5.5')).closest('a').href)
  assertPublicDOM()
  window.history.replaceState(null, '', href)
  page.rerender(h(BenchmarkPage, { ...gateway, pathname: href.searchParams.get('__route') }))
  await screen.findByRole('heading', { level: 1, name: 'Claude Opus 5.5' })
  assert.deepEqual(bodies.at(-1), { action: 'benchmarkModelProfile', ...route, suiteVersion: 'v3', track: 'vector_code' })
  assertPublicDOM()
})

test('a v2.5 profile link falls back to the historical release after a v3 404', async () => {
  const bodies = mockFetch((body) => body.suiteVersion === 'v2'
    ? { code: 0, profile: { ...legacyModel(0), cases: [], evidence: [], release: { releaseHash: 'release-hash' } } }
    : { status: 404, code: 404, error: 'Benchmark model not found' })
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/models/profile-1' }))
  await screen.findByRole('heading', { name: 'Banana Prime' })
  assert.deepEqual(bodies, [{ action: 'benchmarkModelProfile', profileId: 'profile-1' }, { action: 'benchmarkModelProfile', profileId: 'profile-1', suiteVersion: 'v2' }])
})

test('a v2.5 case page always names the historical release', async () => {
  const bodies = mockFetch(() => ({ code: 0, case: { id: 'complex_topology-05', title: '拓扑关系题' }, items: [], nextCursor: null }))
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/cases/complex_topology-05' }))
  await screen.findByRole('heading', { name: '拓扑关系题' })
  assert.deepEqual(bodies, [{ action: 'benchmarkCaseEvidence', caseId: 'complex_topology-05', suiteVersion: 'v2', limit: 12 }])
})

// ---- case evidence ---------------------------------------------------------

const casePage = (items, nextCursor, releaseHash = RELEASE) => ({
  code: 0, ...meta('image_generation', '2K-standard', releaseHash), case: publicCase('g01'), rawSampleCount: 216, visibleSampleCount: 132,
  items: items.map((index) => ({ ...sample(index, 'g01', index === 1 ? { redLines: ['missing_critical_entity'] } : {}), model: v3Model(index) })), nextCursor,
})
const caseBodies = (bodies) => bodies.filter((body) => body.action === 'benchmarkCaseEvidence')
const FIRST_PAGE = { action: 'benchmarkCaseEvidence', caseId: 'g01', suiteVersion: 'v3', track: 'image_generation', limit: 12 }

test('public comparison links resolve by model across pagination and keep the dialog free of technical IDs', async () => {
  window.history.replaceState(null, '', '/leaderboard?track=image_generation&compare=openai%2Fmodel+2,openai%2Fmodel+1')
  mockFetch((body) => body.action === 'benchmarkMethodology' ? v3Methodology() : body.cursor ? casePage([1], null) : casePage([0], 'next'))
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/cases/g01' }))
  const dialog = await screen.findByRole('dialog', { name: '并排对比：题目 g01' })
  assertLogo(document.querySelector('.bench-v3-case-model'), 'openai.svg')
  assert.equal(dialog.querySelectorAll('thead img[src="/brand/catalog/openai.svg"]').length, 2)
  assert.match(within(dialog).getAllByRole('columnheader').map((cell) => cell.textContent).join('|'), /Model 2.*Model 1/u)
  assertPublicDOM()
})

test('a stale cursor (409) clears paging, reloads the first page and shows a light notice', async () => {
  let firstPages = 0
  const bodies = mockFetch((body) => {
    if (body.action === 'benchmarkMethodology') return v3Methodology()
    if (body.cursor) return { status: 409, code: 409, error: 'Benchmark cursor is stale' }
    firstPages += 1
    return firstPages === 1 ? casePage([0], 'cursor-1') : casePage([1], null)
  })
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/cases/g01' }))
  await screen.findByRole('heading', { name: '题目 g01', level: 1 })
  assert.ok(screen.getByText('Model 1'))
  fireEvent.click(screen.getByRole('button', { name: '加载更多模型' }))
  await screen.findByText('榜单已更新，已从第一页重新加载。')
  await screen.findByText('Model 2')
  assert.equal(screen.queryByText('Model 1'), null)
  assert.equal(screen.queryByRole('button', { name: '加载更多模型' }), null)
  assert.deepEqual(caseBodies(bodies), [FIRST_PAGE, { ...FIRST_PAGE, cursor: 'cursor-1' }, FIRST_PAGE])
  assert.deepEqual(bodies.find((body) => body.action === 'benchmarkMethodology'), { action: 'benchmarkMethodology', suiteVersion: 'v3', track: 'image_generation' })
  const nav = screen.getByRole('navigation', { name: '切换题目' })
  assert.deepEqual([...nav.children].map((node) => node.textContent), ['1', '2', '3', '4', '5', '6', '7', '8'])
  fireEvent.click(screen.getByRole('button', { name: '关闭提示' }))
  assert.equal(screen.queryByText('榜单已更新，已从第一页重新加载。'), null)
})

test('a release change between pages also restarts from the first page', async () => {
  let firstPages = 0
  const bodies = mockFetch((body) => {
    if (body.action === 'benchmarkMethodology') return v3Methodology()
    if (body.cursor) return casePage([2], null, hash('4'))
    firstPages += 1
    return firstPages === 1 ? casePage([0], 'cursor-1') : casePage([1], null, hash('4'))
  })
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/cases/g01' }))
  await screen.findByText('Model 1')
  fireEvent.click(screen.getByRole('button', { name: '加载更多模型' }))
  await screen.findByText('榜单已更新，已从第一页重新加载。')
  await screen.findByText('Model 2')
  assert.equal(screen.queryByText('Model 3'), null)
  assert.equal(caseBodies(bodies).length, 3)
})

test('a comparison link pages until every chosen model is loaded and opens the side-by-side view', async () => {
  window.history.replaceState(null, '', `/leaderboard?compare=${profileIdOf(0)},${profileIdOf(1)}`)
  const bodies = mockFetch((body) => {
    if (body.action === 'benchmarkMethodology') return v3Methodology()
    return body.cursor ? casePage([1], null) : casePage([0, 2], 'cursor-1')
  })
  render(h(BenchmarkPage, { ...gateway, pathname: '/leaderboard/cases/g01' }))
  const dialog = await screen.findByRole('dialog', { name: '并排对比：题目 g01' })
  assert.deepEqual(caseBodies(bodies), [FIRST_PAGE, { ...FIRST_PAGE, cursor: 'cursor-1' }])
  assertPublicDOM()
  const table = within(dialog).getByRole('table')
  const headers = within(table).getAllByRole('columnheader').map((cell) => cell.textContent)
  assert.equal(headers.length, 3)
  assert.match(headers[1], /Model 1/u)
  assert.match(headers[2], /Model 2/u)
  for (const label of ['原图', '题目得分', '客观分', '视觉分', '科研忠实度', '数值准确', '红线', '耗时']) assert.ok(within(table).getByRole('rowheader', { name: label }), label)
  const scoreRow = within(table).getByRole('rowheader', { name: '题目得分' }).closest('tr')
  const cells = within(scoreRow).getAllByRole('cell')
  assert.deepEqual(cells.map((cell) => cell.textContent), ['7.50', '6.50'])
  assert.equal(cells[0].classList.contains('is-best'), true)
  assert.equal(cells[1].classList.contains('is-best'), false)
  const redLineRow = within(table).getByRole('rowheader', { name: '红线' }).closest('tr')
  assert.match(redLineRow.textContent, /科学可用.*缺失关键实体/u)
  assert.equal(within(dialog).getAllByRole('img').length, 2)
  const preview = within(dialog).getAllByRole('button', { name: /高清图/u })[0]
  fireEvent.click(preview)
  const lightbox = screen.getByRole('dialog', { name: /高清图/u })
  assert.equal(dialog.contains(lightbox), false)
  fireEvent.keyDown(window, { key: 'Escape' })
  assert.equal(screen.getByRole('dialog'), dialog)
  assert.equal(document.activeElement, preview)
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭并排对比' }))
  assert.equal(screen.queryByRole('dialog'), null)

  // Manual selection: a single model cannot open the comparison.
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 2' }))
  assert.equal(new URLSearchParams(location.search).get('compare'), 'openai/model 1')
  const tray = within(screen.getByRole('region', { name: '并排对比' }))
  assert.equal(tray.getByRole('button', { name: '并排对比' }).disabled, true)
  fireEvent.click(screen.getByRole('checkbox', { name: '加入对比：Model 3' }))
  fireEvent.click(tray.getByRole('button', { name: '并排对比' }))
  const reopened = await screen.findByRole('dialog', { name: '并排对比：题目 g01' })
  assert.match(within(reopened).getAllByRole('columnheader').map((cell) => cell.textContent).join('|'), /Model 1.*Model 3/u)
})

// ---- methodology -----------------------------------------------------------

test('v3 methodology discloses the three reviewers, diagnostics, scoring weights and only public prompts with private counts', async () => {
  const bodies = mockFetch((body) => v3Methodology(body.track || 'image_generation', body.track !== 'vector_code'))
  render(h(BenchmarkMethodologyPage, { ...gateway }))
  await screen.findByRole('heading', { name: '评测方法与题集', level: 1 })
  assert.deepEqual(bodies, [{ action: 'benchmarkMethodology' }])
  assertPublicDOM()
  assert.ok(screen.getByText('8 公开 · 4 保密'))
  const reviewers = screen.getByRole('list', { name: '评审模型' })
  for (const file of ['openai.svg', 'anthropic.svg', 'google.svg']) assertLogo(reviewers, file)
  assert.deepEqual([...reviewers.querySelectorAll('strong')].map((node) => node.textContent), ['GPT-6.3 Astra', 'Claude Opus 5.5', 'Gemini 4 Neon'])
  assert.ok(screen.getByText('0.71'))
  assert.ok(screen.getByText('88%'))
  assert.equal(within(screen.getByRole('table', { name: '留一排名稳定率' })).getAllByRole('row').length, 4)
  const weights = within(screen.getByRole('table', { name: '赛道题型权重' }))
  assert.match(weights.getByRole('rowheader', { name: '生成' }).closest('tr').textContent, /100%30% \/ 70%/u)
  assert.equal(document.querySelectorAll('.bench-v3-case-group > ul > li').length, 22)
  const links = screen.getAllByRole('link', { name: '查看全部模型结果' })
  assert.equal(links.length, 22)
  assert.equal(new URL(links[8].href).searchParams.get('track'), 'image_edit')
  assert.equal(new URL(links[14].href).searchParams.get('track'), 'vector_code')

  fireEvent.click(within(screen.getByRole('group', { name: '评测赛道' })).getByRole('button', { name: '矢量与代码' }))
  await waitFor(() => assert.deepEqual(bodies.at(-1), { action: 'benchmarkMethodology', suiteVersion: 'v3', track: 'vector_code' }))
  await screen.findByText('当前赛道暂无评审诊断。')
  assert.equal(screen.queryByRole('group', { name: '分辨率档位' }), null)
})

// ---- localisation ----------------------------------------------------------

test('the v3 board and methodology have complete English text', async () => {
  await loadLocaleMessages('en')
  window.localStorage.setItem(APP_LANGUAGE_KEY, 'en')
  mockFetch((body) => body.action === 'benchmarkMethodology' ? v3Methodology() : mixedBoards(body))
  const board = render(h(BenchmarkLocaleProvider, null, h(BenchmarkPage, { ...gateway, pathname: '/leaderboard', showNavigation: false })))
  await waitFor(() => assert.equal(screen.getAllByRole('button', { name: 'View all' }).length, 4))
  const ranking = await screen.findByRole('table', { name: 'Overall Ranking' })
  assert.ok(within(ranking).getByRole('columnheader', { name: 'Track' }))
  fireEvent.click(screen.getByRole('button', { name: 'About the overall ranking' }))
  assert.match(screen.getByRole('tooltip').textContent, /ranked separately/u)
  assert.doesNotMatch(document.querySelector('main').innerHTML, /[㐀-鿿]/u)
  fireEvent.click(screen.getByRole('button', { name: 'Image models' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Alibaba' } })
  assert.equal(within(ranking).getAllByRole('rowheader').length, 1)
  assert.ok(within(ranking).getByText('Z Image Turbo'))
  assertPublicDOM()
  fireEvent.click(within(ranking).getByRole('button', { name: 'Text to figure' }))
  await screen.findByRole('table', { name: 'v3 ranking' })
  assert.doesNotMatch(document.querySelector('main').textContent, /[㐀-鿿]/u)
  board.unmount()
  render(h(BenchmarkLocaleProvider, null, h(BenchmarkMethodologyPage, { ...gateway, showNavigation: false })))
  await screen.findByRole('heading', { name: 'Methodology and task set', level: 1 })
  // Original task titles and instructions stay in their source language.
  const text = [...document.querySelector('main').querySelectorAll('*')].filter((node) => !node.closest('details, [data-original-material]') && node.children.length === 0).map((node) => node.textContent).join(' ')
  assert.doesNotMatch(text, /[㐀-鿿]/u)
})

// ---- workbench handoff -----------------------------------------------------

test('a leaderboard "try" link only focuses the workbench catalog entry and never saves or generates', async () => {
  window.history.replaceState(null, '', '/?view=models&model=gpt-image-2&provider=openai')
  let fetches = 0
  globalThis.fetch = async () => { fetches += 1; throw new Error('no network') }
  let saves = 0
  const roles = []
  const registry = { providers: {
    tokendance: { models: [{ id: 'seedream', vendorId: 'bytedance', label: 'Seedream', roles: ['image'] }, { id: 'gpt-image-2', vendorId: 'openai', label: 'GPT Image 2', roles: ['image'] }] },
    openai: { models: [{ id: 'gpt-image-2', vendorId: 'openai', label: 'GPT Image 2', roles: ['image'] }, { id: 'gpt-text', vendorId: 'openai', label: 'GPT Text', roles: ['main'] }] },
  } }
  const models = { registry, library: { revision: 1, connections: [], models: [] }, registryStatus: 'ready', ready: true, busy: false, save: async () => { saves += 1; return true } }
  render(h(WorkspaceModelCatalog, { models, role: 'main', onRoleChange: (role) => roles.push(role), onConnection: () => {} }))
  await waitFor(() => assert.equal(screen.getByLabelText('搜索模型目录').value, 'gpt-image-2'))
  assert.deepEqual(roles, [''])
  assert.ok(within(screen.getByRole('complementary', { name: '模型渠道筛选' })).getByRole('button', { name: /OpenAI/u, pressed: true }))
  assert.equal(location.search, '?view=models')
  assert.equal(saves, 0)
  assert.equal(fetches, 0)
})
