// Restore dated report inputs only after checking the exact reviewed batch deltas.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { cardsBeforeVersionReview } from './catalog-version-review.mjs'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = fs.readFileSync(new URL('./fixtures/retirement-projections-20261117.json.gz', import.meta.url))
assert.equal(hash(bytes), '3f7a5c02f553cd9246c2584c8dd8a76e567775dd668818a698c059f3388b3ee0')
const {scopes, sources} = JSON.parse(gunzipSync(bytes))

const november24 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261124.json.gz', import.meta.url))))
const november30 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261130.json.gz', import.meta.url))))
const additions = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-additions-20261130.json.gz', import.meta.url))))
const december7 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261207.json.gz', import.meta.url))))
const december8 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261208.json.gz', import.meta.url))))
const december9 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261209.json.gz', import.meta.url))))
const december31 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261231.json.gz', import.meta.url))))
export const december31Projection = (scope, key) => december31[scope].find(row => row.key === key)
const december28 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261228.json.gz', import.meta.url))))
export const december28Projection = (scope, key) => december28[scope].find(row => row.key === key)
const december25 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261225.json.gz', import.meta.url))))
export const december25Projection = (scope, key) => december25[scope].find(row => row.key === key)
const december21 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261221.json.gz', import.meta.url))))
const december14 = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-projections-20261214.json.gz', import.meta.url))))
export const december21Projection = (scope, key) => december21[scope].find(row => row.key === key)
export const december14Projection = (scope, key) => december14[scope].find(row => row.key === key)
export const december9Projection = (scope, key) => december9[scope].find(row => row.key === key)
export const firstDecemberUpdate = (scope, key) => december8Projection(scope,key) || december9Projection(scope,key) || december14Projection(scope,key) || december21Projection(scope,key) || december25Projection(scope,key) || december28Projection(scope,key) || december31Projection(scope,key)
export const recentCatalogProjection = (scope, key) => december31Projection(scope,key) || december28Projection(scope,key) || december25Projection(scope,key) || december21Projection(scope,key) || december14Projection(scope,key) || december9Projection(scope,key) || december8Projection(scope,key)
export const december8Projection = (scope, key) => december8[scope].find(row => row.key === key)
export const beforeDecember21 = (scope, rows) => restoreBatch(restoreBatch(restoreBatch(restoreBatch({...rows}, december31[scope]), december28[scope]), december25[scope]), december21[scope])
export function december14Registry(registry) {
  const current = Object.fromEntries(Object.entries(registry).flatMap(([p,v]) => v.models.map(m => [p+'/'+m.id, m])))
  const rows = Object.entries(beforeDecember21('catalog', current))
  return Object.fromEntries(Object.entries(registry).map(([p,v]) => [p, {...v,
    models:rows.filter(([key]) => key.startsWith(p+'/')).map(([,m]) => m),
    ...(p === 'together' ? {defaults:{...v.defaults,image:'black-forest-labs/FLUX.2-pro'}} : {}),
  }]))
}
export const beforeDecember8 = (scope, rows) => restoreBatch(restoreBatch(restoreBatch(beforeDecember21(scope, rows), december14[scope]), december9[scope]), december8[scope])
export const december7Projection = (scope, key) => december7[scope].find(row => row.key === key)
export const additionProjection = (scope, key) => additions[scope].find(row => row.key === key)
export const november30Projection = (scope, key) => november30[scope].find(row => row.key === key)
export const november24Projection = (scope, key) => november24[scope].find(row => row.key === key)
export function beforeDecember7(scope, rows) {
  const previous = restoreBatch(beforeDecember8(scope, rows), december7[scope])
  if (scope === 'catalog') {
    // PR #340 added only the reviewed dimension map for these two disabled IDs.
    // Check every current capability byte before restoring the earlier shape.
    for (const [variant, digest] of [
      ['flare', '16aa6834f3a1c88cdf39c9209d73dea1b0d0d31e4b551f907f18b05d4337970d'],
      ['sunburst', '1683ff0bf45ac8ba7d1ece4098dd4e5e31936645d54e50e2fafc7823a42962a1'],
    ]) {
      const key = 'openai/gpt-image-2.6-' + variant
      const model = previous[key]
      assert.equal(model.selectable, false, key)
      assert.equal(hash(JSON.stringify(model.capabilities)), digest, key)
      previous[key] = {...model, capabilities: {
        maxReferenceImages: 1, referenceImages: true, imageGeneration: true,
        imageEditing: true, imageEditMode: 'direct-edit', outputFormats: ['png'],
        refineResolutions: [], aspectRatios: [], refineAspectRatios: [],
      }}
    }
  }
  return previous
}
export function beforeNovember24(scope, rows) {
  return restoreBatch(restoreBatch(restoreBatch(beforeDecember7(scope, rows), additions[scope]), november30[scope]), november24[scope])
}

export function catalogBeforeNovember24(catalog) {
  const models = Object.fromEntries(Object.entries(catalog).flatMap(([provider,entry]) => entry.models.map(model => [provider+'/'+model.id, model])))
  assert.equal(catalog.tokenhub.defaults.image, '')
  assert.equal(catalog.qianfan.defaults.vision, '')
  assert.equal(catalog.tokendance.defaults.image, 'seedream-5.0-pro')
  assert.equal(catalog.together.defaults.image, '')
  assert.deepEqual(catalog.antling.defaults, {main:'Ling-3.3-flash', vision:'Ling-3.3-flash', image:''})
  assert.deepEqual(catalog.novita.defaults, {main:'inclusionai/ling-3.3-flash', vision:'inclusionai/ling-3.3-flash', image:''})
  catalog = {...catalog,
    antling:{...catalog.antling, defaults:{main:'Ling-3.0-flash', vision:'Ling-3.0-flash-VL', image:''}},
    novita:{...catalog.novita, defaults:{main:'', image:'ming-image-0.1-design', vision:''}},
    together:{...catalog.together, defaults:{...catalog.together.defaults,image:'black-forest-labs/FLUX.2-pro'}}, tokendance:{...catalog.tokendance, defaults:{...catalog.tokendance.defaults,image:'seedream-5.0-lite'}}, qianfan:{...catalog.qianfan, defaults:{...catalog.qianfan.defaults,vision:'ernie-5.0'}}, tokenhub:{...catalog.tokenhub, defaults:{...catalog.tokenhub.defaults,image:'hy-image-v3'}}}
  const before = Object.entries(beforeNovember24('catalog',models))
  return Object.fromEntries(Object.entries(catalog).map(([provider,entry]) =>
    [provider, {...entry, models:before.filter(([key]) => key.startsWith(provider+'/')).map(([,model]) => model)}]))
}

export function beforeRetirements(scope, rows) {
  rows = beforeNovember24(scope, rows)
  const {patches, rows:count} = scopes[scope]
  assert.equal(Object.keys(rows).length, count, scope + ' historical identity count drift')
  const previous = scope === 'cards' ? cardsBeforeVersionReview(rows) : {...rows}
  return restoreBatch(previous, patches)
}

function restoreBatch(copy, patches) {
  const missing = []
  for (const {key, before, afterSha256, index, moved} of patches) {
    const actual = copy[key] ?? null
    assert.equal(hash(JSON.stringify(actual)), afterSha256, key + ' unreviewed current presentation drift')
    if (actual === null) missing.push([index, key, before])
    else if (moved) {
      delete copy[key]
      missing.push([index, key, before])
    }
    else if (before === null) delete copy[key]
    else copy[key] = structuredClone(before)
  }
  const entries = Object.entries(copy)
  for (const [index, key, value] of missing.sort((a,b) => a[0]-b[0])) entries.splice(index, 0, [key, structuredClone(value)])
  return Object.fromEntries(entries)
}
export function previousSourceReview(review) {
  return Object.fromEntries(Object.entries(review).map(([client, rows]) => [client,
    Object.values(beforeRetirements(client, Object.fromEntries(rows.map(row => [row.card, row]))))]))
}
export function batchSourceRows(client, key, prior) {
  const change = sources[client][key]
  if (!change) return prior
  assert.deepEqual(prior.map(r => r.url), change.before.map(r => r.url), key + ' previous source order')
  return structuredClone(change.after)
}
export function batchPrimary(key, fallback) {
  return november30Projection('web',key)?.after?.rows[0] || sources.web[key]?.after[0] || fallback
}

export function previousBatchSources(client, key, rows) {
  const change = sources[client][key]
  if (!change) return rows
  assert.deepEqual(rows, change.after, key+' batch source drift')
  return structuredClone(change.before)
}
