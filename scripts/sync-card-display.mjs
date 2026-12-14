// Package-local data keeps Core's bundle independent of Web/config COPY paths.
// Evidence remains canonical in config; --check never writes or uses network.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { transformSync } from 'esbuild'
import { catalogCardFacts, mergeCardFacts } from '../packages/api/src/catalog-card-facts.mjs'
import { auditedModelSpecs } from '../apps/web/src/lib/modelAudit.js'
import { STATIC_MODEL_REGISTRY } from '../apps/web/src/lib/staticModelCatalog.js'
import { unifiedPageTitles } from './lib/source-titles-r29.mjs'
const root = fileURLToPath(new URL('../', import.meta.url)), check = process.argv.includes('--check')
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
const miniWrites = new Map()
const write = (file, value) => {
  const outputArg = process.argv.indexOf('--mini-output')
  const target = outputArg >= 0 && file.startsWith('apps/miniprogram/miniprogram/') ? path.join(process.argv[outputArg + 1], file.slice('apps/miniprogram/miniprogram/'.length)) : path.join(root, file)
  if (check) assert.equal(fs.readFileSync(target, 'utf8'), value, 'Card display drift: ' + file)
  else if (outputArg < 0 && file.startsWith('apps/miniprogram/miniprogram/')) miniWrites.set(target, value)
  else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, value) }
}
function flushMini() {
  if (!miniWrites.size) return
  const files = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => e.isDirectory() ? files(path.join(dir,e.name)) : [path.join(dir,e.name)])
  const size = file => fs.existsSync(file) ? fs.statSync(file).size : 0
  const all = new Set([...files(path.join(root,'apps/miniprogram/miniprogram')), ...miniWrites.keys()])
  const bytes = [...all].reduce((n,file) => n + (miniWrites.has(file) ? Buffer.byteLength(miniWrites.get(file)) : size(file)), 0)
  if (bytes > 1572864) throw Error(`Mini source projection ${bytes} exceeds 1572864 bytes; no Mini output written`)
  for (const [file,value] of [...miniWrites].sort(([a,x],[b,y]) => (Buffer.byteLength(x)-size(a))-(Buffer.byteLength(y)-size(b)))) fs.writeFileSync(file,value)
}
// Compact the picker and its audit helper's generated JS; retain readable TS and names.
// The Mini build runs this after tsc so both size ceilings remain meaningful.
const ts = createRequire(new URL('../apps/miniprogram/package.json', import.meta.url))('typescript')
const picker = 'apps/miniprogram/miniprogram/components/model-picker/model-picker'
const options = ts.convertCompilerOptionsFromJson(read('apps/miniprogram/tsconfig.json').compilerOptions, root).options
for (const target of [picker, 'apps/miniprogram/miniprogram/utils/model-audit', 'apps/miniprogram/miniprogram/utils/unpack-model-catalog', 'apps/miniprogram/miniprogram/utils/model-presentation', 'apps/miniprogram/miniprogram/utils/model-registry', 'apps/miniprogram/miniprogram/components/generation-settings-sheet/generation-settings-sheet']) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, target + '.ts'), 'utf8'), { compilerOptions: options }).outputText
  write(target + '.js', transformSync(compiled, { minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: true, ...(target === picker ? {} : { format: 'cjs' }), charset: 'utf8', target: 'es2019' }).code)
}
if (process.argv.includes('--mini-picker')) { flushMini(); process.exit(0) }
for (const [name, source] of Object.entries({
  'reviewed-models': 'apps/web/src/data/model-card-specifications.json',
  'specific-pages': 'config/channel-audit/specific-model-page-overrides.json',
  'dead-links': 'config/channel-audit/dead-links-20261109.json',
})) write('packages/api/src/card-data/' + name + '.json', JSON.stringify(read(source)) + '\n')
const capture = read('config/channel-audit/tokendance-rendered-pages-20261110.json')
assert.equal(capture.pages.length, 74)
const novemberPages = read('config/channel-audit/tokendance-rendered-pages-20261130.json').pages
const pages = [...capture.pages, ...novemberPages]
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
  const portal = snapshot.portal[row.id] || {...row.portal, checkedAt:row.checkedAt, architecture:JSON.parse(row.portal.body).architecture}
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
// not in either client. Include all fact/notice links, not just primary rows.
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
for (const date of ['20261208', '20261214']) for (const page of read('config/channel-audit/source-titles-' + date + '.json').captures) {
  assert.equal(page.httpStatus, 200)
  assert.match(page.sha256, /^[a-f0-9]{64}$/)
  for (const url of page.aliases) sourceTitles[url] = [page.displayTitle]
}
const bonsai = read('config/channel-audit/review-r31-20261110.json').bonsai
sourceTitles['https://platform.claude.com/docs/en/about-claude/models/overview'] = ['模型规格总览']
sourceTitles[bonsai.url] = [bonsai.displayTitle]
write('packages/api/src/card-data/source-titles.json', JSON.stringify(sourceTitles) + '\n')
// Package-local names keep Core independent of the Web catalog. Mini reuses its
// existing catalog instead of shipping a second copy of these identities.
write('packages/api/src/card-data/source-model-names.json', JSON.stringify(Object.values(STATIC_MODEL_REGISTRY).flatMap(entry => entry.models.map(model => [model.id, model.label]))) + '\n')
// Mini uses the same small title/order implementation, without shipping archives.
const presentation = fs.readFileSync(path.join(root, 'packages/api/src/card-presentation.mjs'), 'utf8')
// URL canonicalization is Web/Core-only: Mini receives deduplicated source rows.
const mini = presentation.slice(0, presentation.indexOf('// Normalize identity')).replace(/^import .*\n/gm, '') + presentation.slice(presentation.indexOf('// Model subjects'))
const modality = fs.readFileSync(path.join(root, 'packages/api/src/modality-presentation.mjs'), 'utf8').replace(/^import .*\n/gm, '')
// Mini ships a smaller source projection. Compile its captured-title lookup
// against that projection, including every field and secondary vendor link.
referenced.clear()
const miniAudit = createRequire(import.meta.url)('../apps/miniprogram/miniprogram/utils/model-audit-data.js')
collectUrls(miniAudit)
// Reuse Mini's already-shipped primary URLs. Verify this compact projection
// against the captured page status; a future source-policy change must fail here.
for (const page of pages.filter(page => !miniAudit.removed['tokendance/' + page.id])) assert.equal(miniAudit.sources[miniAudit.rows['tokendance/' + page.id][5]] === 'https://tokendance.space/models/' + page.id, page.verified, page.id)
const miniPages = `const catalog = require('./static-model-catalog.js').STATIC_MODEL_REGISTRY;
const audit = require('./model-audit-data.js');
const tokenDancePages = Object.fromEntries(catalog.tokendance.models.map(({id}) => [id, {verified: audit.sources[audit.rows['tokendance/' + id][5]] === 'https://tokendance.space/models/' + id}]));
`
// Both helpers resolve every catalog URL, even when Mini displays fewer links.
const miniTitles = sourceTitles
// Reuse exact source strings already decoded in Mini; only unmatched keys are literal.
const indexedMiniTitles = Object.entries(miniTitles).map(([url, title]) => {
  const index = miniAudit.sources.indexOf(url)
  return [index < 0 ? url : index, title]
})
// Lossless prefix interning keeps the full cross-client title dictionary below
// both original Mini byte guards; numeric keys still reuse audit.sources.
const prefixes = new Map(), titleGroups = new Map()
for (const [key] of indexedMiniTitles) if (typeof key === 'string') {
  const prefix = key.slice(0, key.lastIndexOf('/') + 1)
  prefixes.set(prefix, (prefixes.get(prefix) || 0) + 1)
}
for (const [key, title] of indexedMiniTitles) {
  const prefix = typeof key === 'string' ? key.slice(0, key.lastIndexOf('/') + 1) : ''
  const shared = prefixes.get(prefix) > 1 ? prefix : ''
  if (!titleGroups.has(shared)) titleGroups.set(shared, [])
  titleGroups.get(shared).push([typeof key === 'string' ? key.slice(shared.length) : key, title])
}
const combined = `const conditionalQualifiers = ${JSON.stringify(conditionalQualifiers)};\n` + miniPages + `const knownModels = Object.values(catalog).flatMap(entry => entry.models.map(model => [model.id, model.label]));\nconst storedTitles = {}; for (const [prefix, rows] of ${JSON.stringify([...titleGroups])}) for (const [key, title] of rows) storedTitles[typeof key === 'number' ? audit.sources[key] : prefix + key] = title;\n` + mini + modality
// Explicit CommonJS exports avoid an unnecessary ESM interoperability facade
// in this native-only helper; the same public functions remain available.
const exports = [...combined.matchAll(/export (?:function|const) (\w+)/g)].map(match => match[1])
const commonjs = combined.replace(/export /g, '') + '\nmodule.exports = {' + exports.join(',') + '};\n'
write('apps/miniprogram/miniprogram/utils/card-presentation.js', '// Generated\n' + transformSync(commonjs, { minify: true, charset: 'utf8', format: 'cjs', target: 'es2019' }).code)
write('apps/miniprogram/miniprogram/utils/card-presentation.d.ts', 'export function readableEventDates(t:string):string\nexport function numericStatus(s:string):string\nexport function evidenceStatusLines(i:{tooltip:string}[],f:Record<string,{state:string;"value":unknown}>,l:string[]):string\nexport const conflictNote:string\nexport function fieldSourceLines(f:Record<string,{state:string;provenance:string|null;verifiedAt?:string|null}>,d?:string|null,t?:(s:string)=>string):string[]\nexport function cardLifecycle<T extends {sourceUrl?:string|null}>(l:T|null|undefined,a?:{lifecycleSourceUrl?:string|null;excludedSources?:string[]}):(T&{sourceUrl:string})|null\nexport function displayModalities(values: string[]): string[]\nexport function displayModalityText(value: string): string\nexport function historicalChannelIds(pages: Record<string, {verified: boolean}>): Set<string>\nexport function sourceTitle(value: string, model?: {id?: string; label?: string; displayName?: string}): string\nexport function humanSourceUrl(value: string): string\nexport function isMachineDocument(value: string): boolean\nexport function titleSourceRows<T extends {url: string; label: string}>(rows: T[], model?: {id?: string; label?: string; displayName?: string}): T[]\nexport interface ModalityIcon { id: string; label: string; state: string; detail: string; accessibleLabel: string; tooltip: string }\nexport function modalityIconStates(value: string, fact?: object, provider?: string, modelId?: string, direction?: string): ModalityIcon[]\n'.replace(/[ \t]*([:;,{}<>?])[ \t]*/g, '$1').replace(/\b(values|value|model|rows|fact|provider|modelId)(?=[?:])/g, name => ({values:'v',value:'v',model:'m',rows:'r',fact:'f',provider:'p',modelId:'i'})[name]))
flushMini()
console.log(`Shared card display data: ${check ? 'no drift' : 'generated'}; ${pages.filter(row => row.verified).length}/${pages.length} verified TokenDance pages`)
