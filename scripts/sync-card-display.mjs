// Package-local data keeps Core's bundle independent of Web/config COPY paths.
// Evidence remains canonical in config; --check never writes or uses network.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { catalogCardFacts, mergeCardFacts } from '../packages/api/src/catalog-card-facts.mjs'
import { auditedModelSpecs } from '../apps/web/src/lib/modelAudit.js'
import { STATIC_MODEL_REGISTRY } from '../apps/web/src/lib/staticModelCatalog.js'
import { unifiedPageTitles } from './lib/source-titles-r29.mjs'
const root = fileURLToPath(new URL('../', import.meta.url)), check = process.argv.includes('--check')
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
const write = (file, value) => {
  const target = path.join(root, file)
  if (check) assert.equal(fs.readFileSync(target, 'utf8'), value, 'Card display drift: ' + file)
  else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, value) }
}
for (const [name, source] of Object.entries({
  'reviewed-models': 'apps/web/src/data/model-card-specifications.json',
  'specific-pages': 'config/channel-audit/specific-model-page-overrides.json',
  'dead-links': 'config/channel-audit/dead-links-20261109.json',
})) write('packages/api/src/card-data/' + name + '.json', JSON.stringify(read(source)) + '\n')
const capture = read('config/channel-audit/tokendance-rendered-pages-20261110.json')
assert.equal(capture.pages.length, 74)
const novemberPages = read('config/channel-audit/tokendance-rendered-pages-20261130.json').pages
// The December detail pages were rendered against the captured public portal JSON.
// Bind the human page to the exact catalog name, not just an HTTP 200 app shell.
const tokenDance = read('config/tokendance/catalog.json').models
const decemberPages = ['20261228', '20261231'].flatMap(date => read('config/channel-audit/source-titles-' + date + '.json').captures)
  .filter(page => page.url.startsWith('https://tokendance.space/models/'))
  .map(page => {
    const model = tokenDance.find(row => row.sourceUrl === page.url)
    assert.ok(model, 'Missing approved TokenDance model for ' + page.url)
    assert.equal(page.heading, model.name)
    assert.deepEqual(page.portal.architecture.input_modalities, model.inputModalities)
    assert.deepEqual(page.portal.architecture.output_modalities, model.outputModalities)
    assert.equal(page.portal.checkedAt.slice(0, 10), model.reviewedAt)
    assert.equal(page.checkedAt.slice(0, 10), model.reviewedAt)
    const hashes = [page.sha256, page.portalSha256, page.renderedSha256]
    for (const hash of hashes) assert.match(hash, /^[a-f0-9]{64}$/)
    const evidenceSha256 = createHash('sha256').update(hashes.join('\n')).digest('hex')
    return { id: model.id, checkedAt: model.reviewedAt, verified: true, evidenceSha256, portal: page.portal }
  })
const pages = [...capture.pages, ...novemberPages, ...decemberPages]
const historical = read('config/channel-audit/tokendance-historical-links-20261110.json')
write('packages/api/src/card-data/tokendance-pages.json', JSON.stringify(Object.fromEntries(pages.map(row => [row.id, {
  verified: row.verified, checkedAt: row.checkedAt, evidenceSha256: row.evidenceSha256,
  ...(!row.verified ? { fallback: historical.rows[row.id] || null } : {}),
}]))) + '\n')
// Keep only conditional display qualifiers, never per-card status sentences.
const conditionalQualifiers = {}
for (const [provider, entry] of Object.entries(STATIC_MODEL_REGISTRY)) for (const model of entry.models) {
  const {fields} = mergeCardFacts(auditedModelSpecs(provider, model.id), catalogCardFacts(provider, model, read('packages/api/src/card-data/reviewed-models.json'), read('packages/api/src/card-data/specific-pages.json')), model)
  for (const direction of ['input', 'output']) {
    const fact = fields[direction + 'Modalities']
    if (fact.state === 'known' && /有限|需/.test(fact.displayValue || '')) conditionalQualifiers[provider + '/' + model.id + '/' + direction] = [fact.displayValue, fact.sourceUrl]
  }
}
write('packages/api/src/card-data/conditional-qualifiers.json', JSON.stringify(conditionalQualifiers) + '\n')
// Keep original captured wording separate from normalized display facts.
const snapshot = read('config/channel-audit/tokendance-catalog-snapshot-20261109b.json')
const phase2 = read('config/channel-audit/model-modality-phase2-20261109.json')
const quotes = {}
for (const row of pages.filter(row => row.verified)) {
  const portal = snapshot.portal[row.id] || (row.portal.architecture ? row.portal : {
    ...row.portal, checkedAt: row.checkedAt, architecture: JSON.parse(row.portal.body).architecture,
  })
  assert.equal(portal.status, 200)
  const architecture = portal.architecture
  assert.equal(architecture.modality, architecture.input_modalities.join(',') + '→' + architecture.output_modalities.join(','))
  quotes['https://tokendance.space/models/' + row.id] = [architecture.modality.replace(/text|image|video|audio/g, id => ({text:'文本',image:'图像',video:'视频',audio:'音频'})[id]).replaceAll(',', '、'), portal.checkedAt.slice(0, 10)]
}
for (const [key, row] of Object.entries(phase2.tables)) {
  assert.ok(phase2.pages[row.sourceUrl].excerpts.includes(row.quote))
  quotes[row.sourceUrl + '#' + key.slice(key.indexOf('/') + 1)] = [row.quote, row.verifiedAt]
}
// This exact R10 table predates the Phase 2 set; keep its literal pipe syntax.
const kimi = read('config/channel-audit/modality-table-review-r10-20261109.json').pages.find(row => row.sourceUrl === 'https://help.aliyun.com/zh/model-studio/kimi-k3')
assert.equal(kimi.quotes.length, 1)
quotes[kimi.sourceUrl + '#kimi-k3'] = [kimi.quotes[0], kimi.verifiedAt]
const groups = new Map()
for (const [url, [quote, date]] of Object.entries(quotes)) {
  const slash = url.split('#')[0].lastIndexOf('/'), prefix = url.slice(0, slash + 1)
  const key = JSON.stringify([prefix, date])
  if (!groups.has(key)) groups.set(key, new Map())
  const rows = groups.get(key)
  if (!rows.has(quote)) rows.set(quote, [])
  rows.get(quote).push(url.slice(slash + 1))
}
const compactQuotes = [...groups].map(([key, rows]) => [...JSON.parse(key), [...rows].map(([quote, ids]) => [quote, ids.join('|')])])
write('packages/api/src/card-data/modality-evidence.json', JSON.stringify(compactQuotes) + '\n')
// Only captured human page titles are included; schema-property titles are not pages.
const sourceTitles = Object.fromEntries(Object.entries(read('config/channel-audit/model-audit-supplement-20261109.json').sourceChecks).filter(([, row]) => row.title).map(([url, row]) => [url.replace(/\/+$/, ''), row.title]))
for (const channel of ['qianfan', 'sensenova', 'stepfun']) for (const row of read('config/channel-audit/v24/' + channel + '.json').sources) {
  if (row.title && /[\u4e00-\u9fff]/.test(row.title) && !/[\/]|https?:|：/.test(row.title)) sourceTitles[row.url.replace(/\/+$/, '')] = row.title
}
// I3 captures resolve ambiguous legacy namespaces and opaque page identifiers.
for (const row of [...read('config/channel-audit/source-titles-r24-i3.json').captures, ...read('config/channel-audit/source-titles-r25-i5.json').captures, ...read('config/channel-audit/source-titles-r26-i6.json').captures, ...read('config/channel-audit/source-titles-20261130.json').captures]) {
  assert.equal(row.httpStatus, 200); assert.match(row.sha256, /^[a-f0-9]{64}$/)
  for (const url of [row.url, ...(row.aliases || [])]) sourceTitles[url.split(/[?#]/)[0].replace(/\/+$/, '')] = row.displayTitle
}
for (const model of Object.values(read('config/channel-audit/review-r24-20261110.json').models)) {
  if (model.retirement) sourceTitles[model.retirement.sourceUrl] = model.retirement.title
}
for (const [url, page] of Object.entries(read('config/channel-audit/review-r27-20261110.json').pages)) {
  assert.equal(page.status, 200); assert.match(page.sha256, /^[a-f0-9]{64}$/)
  sourceTitles[url.replace(/\.md$/, '')] = page.displayTitle
  sourceTitles[url] = page.displayTitle
}
// Compile only titles referenced by card inputs. Capture indexes also contain
// authentication/protocol pages that no card links to; keep those in evidence,
// not in the client. Include all fact/notice links, not just primary rows.
const referenced = new Set()
function collectUrls(value) {
  if (typeof value === 'string' && value.startsWith('https://')) referenced.add(value.split(/[?#]/)[0].replace(/\/+$/, ''))
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) if (key !== 'sourceChecks') collectUrls(child)
}
for (const value of [STATIC_MODEL_REGISTRY, read('config/model-audit.generated.json'), read('packages/api/src/card-data/reviewed-models.json'), read('packages/api/src/card-data/specific-pages.json'), historical]) collectUrls(value)
for (const url of Object.keys(sourceTitles)) if (!referenced.has(url)) delete sourceTitles[url]
for (const [url, page] of Object.entries(read('config/channel-audit/review-r27-20261110.json').pages)) {
  if (referenced.has(url)) sourceTitles[url.replace(/\.md$/, '')] = page.displayTitle
}
for (const url of Object.keys(sourceTitles)) sourceTitles[url] = sourceTitles[url].split(/ - | \| | – |·(?=百度|阿里|DeepSeek)/)[0].trim()
// Array entries are URL-wide titles: they outrank per-card names and local
// sibling disambiguation. Existing captured evidence remains unchanged.
for (const [url, title] of Object.entries(unifiedPageTitles())) sourceTitles[url] = [title]
for (const page of Object.values(read('packages/api/src/card-data/primary-pages-r31.json'))) sourceTitles[page.url] = [page.title]
for (const date of ['20261208', '20261214', '20261221', '20261225', '20261228', '20261231']) for (const page of read('config/channel-audit/source-titles-' + date + '.json').captures) {
  assert.equal(page.httpStatus, 200)
  assert.match(page.sha256, /^[a-f0-9]{64}$/)
  for (const url of page.aliases) sourceTitles[url] = [page.displayTitle]
}
const bonsai = read('config/channel-audit/review-r31-20261110.json').bonsai
sourceTitles['https://platform.claude.com/docs/en/about-claude/models/overview'] = ['模型规格总览']
sourceTitles[bonsai.url] = [bonsai.displayTitle]
write('packages/api/src/card-data/source-titles.json', JSON.stringify(sourceTitles) + '\n')
// Package-local names keep Core independent of the Web catalog.
write('packages/api/src/card-data/source-model-names.json', JSON.stringify(Object.values(STATIC_MODEL_REGISTRY).flatMap(entry => entry.models.map(model => [model.id, model.label]))) + '\n')
console.log(`Shared card display data: ${check ? 'no drift' : 'generated'}; ${pages.filter(row => row.verified).length}/${pages.length} verified TokenDance pages`)
