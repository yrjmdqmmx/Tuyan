import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { appRelativePath } from './appPaths.js'
import { changelogForEdition, compareVersions, groupChangesByTopic, groupPublishedUpdates, isChangelogPath, publishedVersions, publicEvents, resolveChangelogAnchor, validateChangelog, versionLabel } from './changelog.js'
import { benchmarkText, loadLocaleMessages } from './components/benchmarkLocale.js'
const data = JSON.parse(readFileSync(new URL('./data/changelog.json', import.meta.url), 'utf8'))
for (const [id, count] of [['v5-0', 7], ['v4-0-0', 12]]) test(`${id} groups every original update and its evidence exactly once`, async () => {
  await loadLocaleMessages('en')
  const entry = data.entries.find(item => item.id === id), before = structuredClone(entry)
  const groups = groupChangesByTopic(entry)
  const changes = groups.flatMap(group => group.changes)
  assert.equal(groups.length, count)
  assert.equal(changes.length, entry.changes.length)
  assert.equal(new Set(changes).size, entry.changes.length)
  for (const change of entry.changes) assert.ok(changes.includes(change))
  assert.deepEqual(entry, before)
  for (const group of groups) {
    assert.doesNotMatch(benchmarkText('en', group.title), /[\u4e00-\u9fff]/)
    assert.doesNotMatch(benchmarkText('en', group.summary), /[\u4e00-\u9fff]/)
  }
  assert.deepEqual(groupChangesByTopic(data.entries.find(item => item.id === 'v3-8-1')), [])
  const extended = structuredClone(entry)
  extended.changes.push({ ...entry.changes[0], topic: 'unassigned', text: 'Future update' })
  assert.equal(groupChangesByTopic(extended).at(-1).changes[0].text, 'Future update')
})
test('independent product lines contain only published versions with their own numbering', () => {
  assert.deepEqual(validateChangelog(data), [])
  assert.equal(publishedVersions(data, 'tuyan').length, 16)
  assert.equal(publishedVersions(data, 'benchmark').length, 5)
  assert.equal(publishedVersions(data, 'openacad').length, 4)
  assert.equal(publicEvents(data).length, 4)
  assert.equal(versionLabel(data.entries[0]), 'Tuyan 5.0')
  assert.equal(versionLabel(data.entries[1]), 'Tuyan v4.0.0')
  assert.equal(data.entries[1].release.date, '2026-10-21')
  assert.equal(data.entries[1].changes.length, 71)
  assert.equal(versionLabel(publishedVersions(data, 'benchmark')[0]), 'Tuyan Benchmark v2.5')
  assert.equal(versionLabel(publishedVersions(data, 'openacad')[0]), 'OpenAcad v1.1.0')
  assert.ok(compareVersions('2.10', '2.9') > 0)
  assert.ok(compareVersions('3.10.0', '3.9.0') > 0)
  assert.ok(compareVersions('4.0.1', '4.0') > 0)
  assert.ok(compareVersions('5.0', '4.0.0') > 0)
  assert.ok(compareVersions('4.0.0', '5.0') < 0)
  assert.equal(compareVersions('4.0', '4.0.0'), 0)
  assert.equal(compareVersions('4.0.0', '4.0'), 0)
})
test('Tuyan 5.0 leads with subscription plans in both grouped and flat views', () => {
  const entry = changelogForEdition(data, 'cn').entries.find(item => item.id === 'v5-0')
  assert.equal(entry.topics[0].id, 'plans')
  const groups = groupChangesByTopic(entry)
  assert.deepEqual(groups.map(group => group.id), ['plans', 'journals', 'export', 'infographics', 'vector', 'workspace', 'agents'])
  assert.equal(groups[0].changes.length, 4)
  assert.deepEqual(entry.changes, groups.flatMap(group => group.changes))
})
test('the 5.0 milestone keeps domestic plans when readers switch to English', async () => {
  await loadLocaleMessages('en')
  const entry = changelogForEdition(data, 'cn').entries[0]
  const lines = [entry.title, entry.summary, ...entry.topics.flatMap(t => [t.title, t.summary]),
    ...entry.changes.map(c => c.text), ...entry.sources.map(s => s.label)]
  const cn = lines.join('\n')
  const cnEnglish = lines.map(key => benchmarkText('en', key)).join('\n')
  assert.match(entry.summary, /免费版.*自有密钥.*Plus.*出版.*拼版.*Pro.*期刊风格.*信息图.*双语图注.*PPTX.*Max.*积分.*并发/)
  assert.match(benchmarkText('en', entry.summary), /BYOK Free.*Plus.*multi-panel.*Pro.*journal styles.*Max/)
  assert.match(cn, /Plus ¥29、Pro ¥79、Max ¥199.*30 个自然日.*支付宝和微信支付.*不自动续费/)
  assert.match(cn, /24 个命名对象.*颜色、线型和标记/)
  assert.match(cn, /积分用尽.*降档或到期.*查看、编辑和删除/)
  assert.doesNotMatch(cn, /306 个|6 套精选|负向提示词|10 种固定|Ultra|Creem|ZenMux|Runware|\$/)
  assert.match(cnEnglish, /¥29.*¥79.*¥199.*Alipay.*WeChat Pay/)
  assert.doesNotMatch(cnEnglish, /\p{Script=Han}|Ultra|\$/u)
  assert.match(cnEnglish, /20 designed for readers with color vision deficiencies/)
})
test('owner-confirmed early versions and announcement-based 3.0.0 date are retained', () => {
  const versions = publishedVersions(data, 'tuyan')
  for (const [version, date] of [['1.0.0', '2026-05-14'], ['1.1.0', '2026-05-14'], ['1.3.0', '2026-05-19'], ['3.0.0', '2026-08-24']]) {
    const entry = versions.find(entry => entry.version === version)
    assert.equal(entry.release.date, date)
    assert.equal(entry.release.status, 'released')
  }
  assert.equal(versions.find(entry => entry.version === '3.0.2').announcementDate, '2026-09-03')
  assert.equal(versions.find(entry => entry.version === '3.0.2').release.date, '2026-09-02')
})
test('the deployed model supplement belongs to the original Tuyan v3.8.0 release', () => {
  const versions = publishedVersions(data, 'tuyan')
  const matches = versions.filter(entry => entry.version === '3.8.0')
  assert.equal(matches.length, 1)
  const entry = matches[0]
  assert.equal(entry.release.date, '2026-09-22')
  assert.ok(entry.notes.some(note => note.includes('2026-09-23 追加模型更新')))
  const changes = entry.changes.filter(change => change.text.includes('GPT-6 Sol'))
  assert.equal(changes.length, 1)
  assert.match(changes[0].text, /GPT-6 Luna.*Claude Opus 5.5.*OpenRouter/)
  const sources = entry.sources.filter(source => changes[0].sourceIds.includes(source.id))
  assert.equal(sources.filter(source => source.kind === 'deployment').length, 2)
  assert.ok(sources.some(source => source.kind === 'commit'))
  assert.equal(groupPublishedUpdates(data).flatMap(group => group.items).filter(item => item.entry.id === entry.id).length, 1)
  for (const product of ['benchmark', 'openacad']) {
    assert.doesNotMatch(JSON.stringify(publishedVersions(data, product)), /GPT-6 Sol|Claude Opus 5.5/)
  }
})

test('published Pareto and bilingual improvements belong to Benchmark v2.5 only', () => {
  const entry = publishedVersions(data, 'benchmark').find(entry => entry.version === '2.5')
  assert.equal(entry.release.date, '2026-09-17')
  assert.ok(entry.changes.some(change => change.text.includes('帕累托视图')))
  assert.ok(entry.changes.some(change => change.text.includes('中英文切换')))
  assert.ok(entry.changes.some(change => change.text.includes('缺少可比较成本的型号仍保留在排名视图')))
  const pareto = entry.changes.find(change => change.text.includes('新增帕累托视图'))
  assert.ok(entry.sources.some(source => pareto.sourceIds.includes(source.id) && source.kind === 'deployment'))
  assert.doesNotMatch(JSON.stringify(publishedVersions(data, 'tuyan')), /新增帕累托视图/)
  const pending = JSON.parse(readFileSync(new URL('../../../docs/changelog-audit/pending-updates.json', import.meta.url), 'utf8'))
  assert.equal(pending.benchmark, null)
})
for (const [name, mutate, expected] of [
  ...[[], ['both'], 'cn', null, ['cn','cn'], ['cn','global'], [0]].map(value =>
    [`invalid edition scope ${JSON.stringify(value)}`, copy => { copy.entries[0].changes[0].editions = value }, /invalid editions/]),
  ['unknown event edition', copy => { copy.events[0].editions = ['us'] }, /invalid editions/],
  ['empty Global title', copy => { copy.entries[0].globalTitle = ' ' }, /invalid globalTitle/],
  ['domestic Global summary', copy => { copy.entries[0].globalSummary = 'Plus ¥29' }, /invalid globalSummary/],
  ['invalid Global topic summary', copy => { copy.entries[0].topics[0].globalSummary = [] }, /invalid globalSummary/],
  ['empty topic in one edition', copy => { for (const c of copy.entries[0].changes) if (c.topic === 'agents') c.editions = ['cn'] }, /empty topic for global/],
  ['duplicate topic', copy => { copy.entries[0].topics.push(copy.entries[0].topics[0]) }, /duplicate topic/],
  ['missing topic', copy => { delete copy.entries[0].changes[0].topic }, /existing topic/],
  ['unknown topic', copy => { copy.entries[0].changes[0].topic = 'unknown' }, /existing topic/],
  ['empty topic', copy => { copy.entries[0].topics.push({ id: 'empty', title: 'Empty', summary: 'Empty' }) }, /empty topic/],
  ['private topic field', copy => { copy.entries[0].topics[0].privateNotes = 'hidden' }, /unsupported field/],
  ['draft version', copy => { copy.entries.find(e => e.id === 'v3-7-1').release.status = 'unreleased' }, /only released versions/],
  ['local change', copy => { copy.entries[0].changes[0].state = 'local-verified' }, /unreleased changes/],
  ['invalid date', copy => { copy.entries[0].release.date = '2026-02-30' }, /calendar date/],
  ['future date', copy => { copy.entries[0].release.date = '2027-01-01' }, /calendar date/],
  ['duplicate product version', copy => { copy.entries[1].version = copy.entries[0].version }, /numerically descending/],
  ['lexical sorting', copy => { copy.entries[1].version = '3.9.0'; copy.entries[2].version = '3.10.0' }, /numerically descending/],
  ['two-part release without milestone', copy => { delete copy.entries[0].milestone }, /product version format/],
  ['three-part milestone', copy => { copy.entries[0].version = '4.0.1' }, /product version format/],
  ['Benchmark milestone', copy => { copy.entries.find(e => e.product === 'benchmark').milestone = true }, /invalid milestone/],
  ['three-part Benchmark', copy => { copy.entries.find(e => e.product === 'benchmark').version = '2.5.0' }, /product version format/],
  ['two-part OpenAcad', copy => { copy.entries.find(e => e.product === 'openacad').version = '1.1' }, /product version format/],
  ['separate PaperBanana product', copy => { copy.entries[0].product = 'paperbanana' }, /product version format/],
  ['event version', copy => { copy.events[0].version = '3.8.0' }, /unsupported field/],
  ['event ordering', copy => { copy.events.at(-1).date = '2026-09-22' }, /events must be dated descending/],
  ['pending event', copy => { copy.events[0].status = 'pending' }, /only recorded events/],
  ['duplicate anchor', copy => { copy.entries[1].legacyAnchors.push(copy.entries[0].id) }, /unique and URL-safe/],
  ['PR without release evidence', copy => { copy.entries[1].sources = copy.entries[1].sources.filter(s => s.kind === 'pull-request') }, /alone does not prove version publication/],
  ['missing item evidence', copy => { copy.entries[0].changes[0].sourceIds = ['missing'] }, /existing source IDs/],
  ['unsafe link', copy => { copy.entries[0].sources[0].url = 'javascript:alert(1)' }, /safe public URL/],
  ['mislabelled source', copy => { copy.entries[0].sources[0].kind = 'deployment' }, /safe public URL/],
  ['fabricated archive link', copy => { copy.entries.at(-1).sources[0].url = 'https://github.com/yrjmdqmmx/OpenAcad/commit/0b146dd' }, /fabricate a public URL/],
  ['private address', copy => { copy.entries[0].summary = 'server 10.0.0.12' }, /private addresses/],
  ['account detail', copy => { copy.entries[0].summary = 'reader@example.com' }, /account details/],
  ['hidden ops content', copy => { copy.entries[0].privateNotes = 'operations' }, /unsupported field/],
  ['unsupported client release', copy => { copy.entries[0].release.surfaces.push('微信小程序') }, /release surfaces/],
  ['mini inside workbench', copy => { copy.entries[0].surfaces.push('微信小程序') }, /ecosystem events/],
]) test(`validation rejects ${name}`, () => { const copy = structuredClone(data); mutate(copy); assert.match(validateChangelog(copy).join('\n'), expected) })
test('runtime selection and anchors never expose a pending version or event', () => {
  const copy = structuredClone(data)
  copy.entries.find(e => e.id === 'v3-7-1').release.status = 'unreleased'
  copy.events[0].status = 'pending'
  assert.equal(publishedVersions(copy, 'tuyan').length, 15)
  assert.equal(publicEvents(copy).length, 3)
  assert.equal(resolveChangelogAnchor(copy, 'watcha-login'), undefined)
  assert.equal(resolveChangelogAnchor(data, 'watcha-login'), 'v3-7-1')
  assert.equal(resolveChangelogAnchor(data, 'early-ranking-mai'), 'benchmark-v2-1')
  assert.equal(resolveChangelogAnchor(data, 'early-agent-tools'), 'agent-tools-release')
  assert.equal(resolveChangelogAnchor(data, 'reference-budget'), 'v3-8-0')
})
test('drafts and independent drawing module stay outside the public archive', () => {
  assert.doesNotMatch(JSON.stringify(data), /figure-studio|论文画布|历史微信公告整理稿/)
  assert.doesNotMatch(JSON.stringify(publishedVersions(data, 'tuyan')), /Benchmark v|微信小程序/)
  assert.ok(publishedVersions(data, 'tuyan').some(e => e.changes.some(c => c.text.includes('精修'))))
  assert.ok(publishedVersions(data, 'openacad').some(e => e.changes.some(c => c.text.includes('AB1'))))
})
test('direct, trailing-slash, static and base-path routes remain valid', () => {
  for (const path of ['/changelog', '/changelog/', '/changelog/index.html']) { assert.equal(isChangelogPath(path), true); assert.equal(isChangelogPath(appRelativePath(`/Tuyan${path}`, '/Tuyan/')), true) }
  for (const path of ['/changelog/unknown', '/changelog-extra', '/leaderboard', '/', undefined]) assert.equal(isChangelogPath(path), false)
})

test('overview merges every public entry once and groups confirmed dates in descending order', () => {
  const before = structuredClone(data)
  const groups = groupPublishedUpdates(data)
  assert.equal(groups[0].date, '2026-12-31')
  assert.equal(groups[0].items[0].entry.id, 'v5-0')
  assert.equal(groups[1].date, '2026-10-21')
  assert.deepEqual(groups.map(group => group.date), [...new Set(groups.map(group => group.date))].sort().reverse())
  const ids = groups.flatMap(group => group.items.map(item => item.entry.id))
  assert.equal(new Set(ids).size, 29)
  assert.deepEqual([...ids].sort(), [...data.entries, ...data.events].map(entry => entry.id).sort())
  assert.deepEqual(groups.find(group => group.date === '2026-09-07').items.map(item => item.entry.id), ['v3-5-0', 'openacad-v1-1-0', 'openacad-v1-0-2', 'openacad-v1-0-1', 'openacad-v1-0-0'])
  assert.equal(groups.find(group => group.date === '2026-09-04').items.length, 2)
  assert.ok(groups.find(group => group.date === '2026-09-02').items.some(item => item.entry.id === 'v3-0-2'))
  assert.deepEqual(data, before)
})
test('new source records automatically appear in both views without dates or publication being inferred', () => {
  const copy = structuredClone(data)
  const next = { ...structuredClone(copy.entries[1]), id: 'next-release', version: '5.0.1', release: { status: 'released', date: '2026-12-31', surfaces: ['Web'] } }
  copy.entries.unshift(next)
  assert.equal(groupPublishedUpdates(copy)[0].items[0].entry, next)
  assert.equal(publishedVersions(copy, 'tuyan')[0], next)
  for (const state of ['unreleased', 'unverified']) {
    next.release.status = state
    assert.ok(!groupPublishedUpdates(copy).flatMap(g => g.items).some(item => item.entry === next))
    assert.ok(!publishedVersions(copy, 'tuyan').includes(next))
  }
  next.release.status = 'released'; next.release.date = null
  assert.ok(!publishedVersions(copy, 'tuyan').includes(next))
  assert.ok(!groupPublishedUpdates(copy).flatMap(g => g.items).some(item => item.entry === next))
  copy.events[0].date = null
  assert.ok(!publicEvents(copy).includes(copy.events[0]))
  assert.ok(!groupPublishedUpdates(copy).flatMap(g => g.items).some(item => item.entry === copy.events[0]))
})

test('5.0 publishes only post-October changes once per site and retains each visible source', () => {
  const before = structuredClone(data)
  assert.equal(data.coverage.through, '2026-12-31')
  const previous = new Set(data.entries.slice(1, 4).flatMap(entry => entry.changes.map(c => c.text)))
  for (const edition of ['cn', 'global']) {
    const archive = changelogForEdition(data, edition), entry = archive.entries[0]
    assert.equal(entry.release.date, data.coverage.through)
    assert.equal(entry.id, 'v5-0')
    assert.equal(entry.milestone, true)
    const items = groupChangesByTopic(entry).flatMap(group => group.changes)
    assert.deepEqual(items, entry.changes)
    assert.equal(new Set(items.map(c => c.text)).size, 22)
    assert.deepEqual(new Set(entry.sources.map(s => s.id)), new Set(items.flatMap(c => c.sourceIds)))
    assert.ok(items.every(c => !previous.has(c.text)))
    assert.ok(items.every(c => !c.editions || c.editions.includes(edition)))
    assert.equal(entry.sources.some(s => s.id === 'badge'), edition === 'cn')
    assert.equal(entry.sources.some(s => s.id === 'billing'), edition === 'global')
    const copy = items.map(c => c.text).join('\n')
    assert.doesNotMatch(copy, /他山|Semiotic|VizNoir|DataViz|优化输入|快速或完整|逐轮查看|遮罩|图层|断线|多标签|个人图片库|搜索项目|模型管理|思考强度|预检栏宽|查询期刊要求/)
    for (const detail of ['18 本期刊','60 项','40 本','7 场','9 家','4 套模板','12 张','28 套','20 套','24 个命名对象',
      '6 种拼版','1×2','2×3','600 DPI','12 套结构化模板','162 枚','CSV、TSV 或 Excel','480 px WebP','5 个榜单','2 至 4 个','Skill v2','1.3.0']) {
      assert.ok(copy.includes(detail), detail)
    }
  }
  assert.deepEqual(data, before)
})
