import assert from 'node:assert/strict'
import batch from '../config/channel-audit/retirements-20261117.json' with {type:'json'}
import fs from 'node:fs'
import {gunzipSync} from 'node:zlib'
import additions from './fixtures/catalog-additions-20261124.json' with {type:'json'}
import november24 from '../config/channel-audit/retirements-20261124.json' with {type:'json'}
import november30 from '../config/channel-audit/retirements-20261130.json' with {type:'json'}
import december from './fixtures/catalog-20261207.json' with {type:'json'}
import december31 from './fixtures/catalog-20261231.json' with {type:'json'}
import december25 from './fixtures/catalog-20261225.json' with {type:'json'}
import december21 from './fixtures/catalog-20261221.json' with {type:'json'}
import december14 from './fixtures/catalog-20261214.json' with {type:'json'}
import december8 from './fixtures/catalog-20261208.json' with {type:'json'}
import prior from '../config/channel-audit/review-r26-20261110.json' with {type:'json'}
import {verifiedRetirement as verifiedCapture} from '../scripts/lib/model-evidence-r26.mjs'
import addendum from '../config/channel-audit/deprecations-addendum-20261109.json' with {type:'json'}
import {modelRows, readExecutionFixture} from './execution-capability.mjs'
import {correctedVersions} from './catalog-version-review.mjs'
const keyOf = row => row.provider+'/'+row.id
const priorRetired = new Set([...batch.remove.map(keyOf), ...november24.remove.map(keyOf), ...november30.remove.map(keyOf)])
export const retiredKeys = new Set([...priorRetired, ...december31.removed.map(row => row.key), ...december.removed.map(row => row.key), ...december8.removed.map(row => row.key), ...december25.removed.map(row => row.key), ...december21.removed.map(row => row.key), ...december14.removed.map(row => row.key)])
export function verifiedRetirement(key, source, stopDate) {
  const current = [...december31.lifecycle, ...december25.lifecycle, ...december14.lifecycle, ...december.lifecycle].find(row => row.key === key)
  if (current) {
    assert.equal(source, current.displaySource, key)
    assert.equal(stopDate, current.date, key)
    return
  }
  const notice = [...batch.upcoming, ...november24.upcoming, ...november30.upcoming].find(row => keyOf(row) === key)
  assert.ok(notice, key)
  assert.equal(source,notice.source)
  assert.equal(stopDate,notice.time || notice.date)
  if (prior.models[key]) verifiedCapture(key,source,stopDate)
}

// Independent execution oracle: start from the frozen baseline and apply only
// the delistings and exact notice records approved on main.
export function batchExecutionFixture(includeDecember = true) {
  const fixture = readExecutionFixture()
  const priorNotices = addendum.scheduledDeprecations.filter(row => ![...december31.lifecycle, ...december14.lifecycle, ...december25.lifecycle].some(entry => entry.key === row.channel + '/' + row.apiModelId))
  const notices = new Map([...priorNotices, ...december31.previousNotices.filter(row => row.channel !== 'antling'), ...december25.previousNotices, ...december21.previousNotices, ...december14.previousNotices].map(({channel,apiModelId,stopDate,replacement,sourceUrl,displayName,replacementDisplayName}) => {
    // Build the previous batch's input before applying its reviewed December changes.
    if (channel === 'qianfan' && ['glm-5.1','glm-5.2'].includes(apiModelId)) {
      replacement = null
      replacementDisplayName = null
    }
    const deadline = stopDate.replace('T',' ').replace(':00+08:00',' (UTC+8)')
    return [channel+'/'+apiModelId, {stopDate,scope:'full',replacement,sourceUrl,displayName,replacementDisplayName,
      state:'scheduled',label:'将下线',blocked:false,message:'将于'+deadline+'下线'+(replacement ? '；可改选 '+replacementDisplayName : '')}]
  }))
  for (const name of ['core','web','mini','miniNormalizedStatic','miniNormalizedLive']) {
    for (const [provider, entry] of Object.entries(fixture[name])) {
      if (provider === 'qianfan' && entry.defaults) entry.defaults.vision = ''
      if (provider === 'tokenhub' && entry.defaults) entry.defaults.image = ''
      entry.models = entry.models.filter(model => !priorRetired.has(provider+'/'+model.id))
      for (const model of entry.models) {
        if (provider === 'ark' && model.id === 'doubao-seed-2-0-pro-260215') Object.assign(model, {
          expirationDate: '2027-01-22', expirationAt: '2027-01-22T14:00:00+08:00',
          availabilityNotes: '方舟公告：服务截止 2027-01-22 14:00（UTC+8）。',
        })
        const key = provider+'/'+model.id
        const deadline = november30.upcoming.find(row => keyOf(row) === key)
        if (deadline && !model.expirationDate) {
          model.expirationDate = deadline.date
          if (key !== 'together/deepseek-ai/DeepSeek-V4-Pro-0813') model.lifecycle = 'legacy'
          model.lifecycleSourceUrl = deadline.source
          const replacement = notices.get(key)?.replacement
          if (replacement) model.replacementModelId = replacement
          if (key === 'together/deepseek-ai/DeepSeek-V4-Pro-0813') model.availabilityNotes = '官方公告停服日期为 2026-12-09。'
        }
        const version = correctedVersions.get(provider+'/'+model.id)
        if (version) model.version = version
        const notice = notices.get(provider+'/'+model.id)
        if (notice && Object.hasOwn(model,'auditLifecycle')) model.auditLifecycle = notice
      }
    }
  }
  for (const name of ['coreReferenceModes','normalizedCatalog','webStaticDecisions','webLiveDecisions','miniInputPolicy','miniStaticDecisions','miniLiveDecisions'])
    for (const key of priorRetired) delete fixture[name][key]
  const novemberAdditions = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-additions-20261130.json.gz', import.meta.url))))
  for (const batch of [additions, novemberAdditions]) for (const [name, rows] of Object.entries(batch)) {
    if (Array.isArray(rows)) {
      for (const {provider,index,model} of rows) fixture[name][provider].models.splice(index,0,structuredClone(model))
    } else Object.assign(fixture[name], structuredClone(rows))
  }
  for (const date of includeDecember ? ['20261207','20261208','20261209','20261214','20261221','20261225','20261228','20261231'] : []) {
    if (date === '20261231') for (const name of ['core','web']) {
      const {antling, novita} = fixture[name]
      assert.deepEqual(antling.defaults, {main:'Ling-3.0-flash', vision:'Ling-3.0-flash-VL', image:''})
      assert.deepEqual(novita.defaults, {main:'', image:'ming-image-0.1-design', vision:''})
      antling.defaults = {main:'Ling-3.3-flash', vision:'Ling-3.3-flash', image:''}
      novita.defaults = {main:'inclusionai/ling-3.3-flash', vision:'inclusionai/ling-3.3-flash', image:''}
    }
    if (date === '20261221') for (const name of ['core', 'web']) {
      assert.equal(fixture[name].together.defaults.image, 'black-forest-labs/FLUX.2-pro')
      fixture[name].together.defaults.image = ''
    }
    if (date === '20261214') for (const name of ['core','web','mini','miniNormalizedStatic','miniNormalizedLive']) {
      assert.equal(fixture[name].tokendance.defaults.image, 'seedream-5.0-lite')
      fixture[name].tokendance.defaults.image = 'seedream-5.0-pro'
    }
    const delta = JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/catalog-execution-'+date+'.json.gz', import.meta.url))))
    for (const [scope, patches] of Object.entries(delta)) {
      for (const patch of patches) {
        if (patch.provider) {
          const models = fixture[scope][patch.provider].models
          const index = models.findIndex(model => model.id === patch.id)
          assert.deepEqual(models[index] ?? null, patch.before, scope+'/'+patch.provider+'/'+patch.id)
          if (index !== -1) models.splice(index, 1)
        } else {
          assert.deepEqual(fixture[scope][patch.key] ?? null, patch.before, scope+'/'+patch.key)
          if (patch.after === null) delete fixture[scope][patch.key]
          else fixture[scope][patch.key] = patch.after
        }
      }
      for (const patch of patches.filter(row => row.model).sort((left,right) => left.index-right.index))
        fixture[scope][patch.provider].models.splice(patch.index, 0, patch.model)
    }
  }
  // The two 2.6 routes inherit only the frozen gpt2 dimensions. Keep every
  // selection, reference-mode and availability assertion from the baseline.
  if (includeDecember) for (const scope of ['core','web','mini','miniNormalizedStatic','miniNormalizedLive']) {
    const models = fixture[scope].openai.models
    const dimensions = models.find(m => m.id === 'gpt-image-2.5-flare').capabilities
    for (const id of ['gpt-image-2.6-flare','gpt-image-2.6-sunburst']) {
      const caps = models.find(m => m.id === id).capabilities
      for (const key of ['resolutions','refineResolutions','aspectRatios','refineAspectRatios','requiresSourceImage',
        'aspectRatiosByResolution','refineAspectRatiosByResolution']) caps[key] = structuredClone(dimensions[key])
      if (dimensions.sizeReviewedAt) {
        caps.sizeReviewedAt = '2026-12-16'
        caps.sizeSourceUrls = ['https://developers.openai.com/api/docs/models/' + id]
      }
    }
  }
  fixture.counts.coreModels = modelRows(fixture.core).length
  fixture.counts.staticModels = modelRows(fixture.web).length
  return fixture
}
