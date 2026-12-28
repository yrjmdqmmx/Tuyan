import catalogUpdates from '../../config/model-catalog-updates.json' with { type: 'json' }
// Offline, exact-pair evidence overrides. No name inference or provider requests.
import deadLinks from '../../config/channel-audit/dead-links-20261109.json' with { type: 'json' }
import { isDeadSource } from '../../apps/web/src/lib/modelCardSources.js'
import tokenDance from '../../config/channel-audit/tokendance-catalog-snapshot-20261109b.json' with { type: 'json' }
import novemberPages from '../../config/channel-audit/tokendance-rendered-pages-20261130.json' with { type: 'json' }
const novemberPortal = Object.fromEntries(novemberPages.pages.map(page => [page.id, {
  status: page.portal.status, checkedAt: page.checkedAt, architecture: JSON.parse(page.portal.body).architecture,
}]))
import tokenDanceCatalog from '../../config/tokendance/catalog.json' with { type: 'json' }
import { applyPhase2 } from './model-modality-phase2.mjs'
import { applyEvidenceR28 } from './model-evidence-r28.mjs'
import { applyEvidenceR27 } from './model-evidence-r27.mjs'
import { applyEvidenceR24 } from './model-evidence-r24.mjs'
import { applyEvidenceR25 } from './model-evidence-r25.mjs'
import { applyEvidenceR26 } from './model-evidence-r26.mjs'
export function supplementModelAudit(snapshot, supplement, removed, addendum = { scheduledDeprecations: [] }) {
  const data = { ...structuredClone(snapshot), removed }
  const intern = (list, value) => {
    const index = list.findIndex(item => JSON.stringify(item) === JSON.stringify(value))
    return index < 0 ? list.push(value) - 1 : index
  }
  for (const [key, row] of Object.entries(removed)) {
    if (!row.displayName?.trim() || row.replacementApiId && !row.replacementDisplayName?.trim()) throw new Error(`Missing display name: ${key}`)
    delete data.rows[key]; delete data.notices[key]
  }
  for (const notice of addendum.scheduledDeprecations) {
    const key = notice.channel + '/' + notice.apiModelId
    const url = new URL(notice.sourceUrl)
    if ((!data.rows[key] && !catalogUpdates.lifecycle[notice.channel]?.[notice.apiModelId]) || removed[key] || !Number.isFinite(Date.parse(notice.stopDate)) || url.protocol !== 'https:' || url.username || url.password) throw new Error(`Invalid scheduled notice: ${key}`)
    data.notices[key] = { stopDate: notice.stopDate, scope: 'full', replacement: notice.replacement, sourceUrl: notice.sourceUrl, displayName: notice.displayName, replacementDisplayName: notice.replacementDisplayName }
  }
  data.details = {}
  data.sourceChecks = { ...supplement.sourceChecks, ...Object.fromEntries(deadLinks.map(({ url, ...check }) => [url, check])) }
  for (const [key, model] of Object.entries(supplement.models)) {
    const fields = data.fields.map(field => {
      const value = model[field]
      const state = value === 'N/A' ? 'not-applicable' : value === null ? 'unknown' : 'known'
      return intern(data.facts, [state === 'known' ? value : null, state, 'channel', intern(data.sources, model.fieldSources[field])])
    })
    data.rows[key] = [...fields, 0, intern(data.sources, model.sourceUrls[0])]
    data.details[key] = { ...(model.verifiedAt ? {verifiedAt:model.verifiedAt} : {}), unknownInputModalities: model.unknownInputModalities, sourceUrls: model.sourceUrls, note: model.note, ...(model.suppressFallback ? {suppressFallback:model.suppressFallback} : {}) }
  }
  for (const [key, override] of Object.entries(supplement.fieldOverrides || {})) {
    for (const field of data.fields.filter(field => Object.hasOwn(override, field))) {
      data.rows[key][data.fields.indexOf(field)] = intern(data.facts, [override[field], override[field] === null ? 'unknown' : 'known', 'channel', intern(data.sources, override.sourceUrl)])
      data.details[key] = { ...data.details[key], note: override.note, suppressFallback: [field] }
    }
  }
  for (const [key, links] of Object.entries(supplement.sourceLinks || {})) {
    for (const link of links) {
      const url = new URL(link.url)
      if (!/^[a-z][a-z0-9-]*\/.+/.test(key) || !['channel', 'vendor'].includes(link.scope) || !link.kind
        || !/^\d{4}-\d{2}-\d{2}$/.test(link.checkedAt) || url.protocol !== 'https:' || url.username || url.password)
        throw new Error(`Invalid card source: ${key}`)
    }
    data.details[key] = { ...data.details[key], sourceLinks: links }
  }
  // Core/API exposes source pointers, while field URLs remain historical evidence.
  // Mini resolves the same filtered card links at build time, without a runtime denylist.
  for (const [key, row] of Object.entries(data.rows)) {
    const detail = data.details[key]
    if (detail?.sourceLinks) detail.sourceLinks = detail.sourceLinks.filter(link => !isDeadSource(link.url))
    if (detail?.sourceUrls) detail.sourceUrls = detail.sourceUrls.filter(url => !isDeadSource(url))
    if (isDeadSource(data.sources[row[5]])) {
      const url = detail?.sourceLinks?.[0]?.url || detail?.sourceUrls?.[0]
      row[5] = url ? intern(data.sources, url) : null
    }
  }
  // Only reviewed, verbatim channel evidence can exclude individual modalities.
  for (const [key, exclusions] of Object.entries(supplement.modalityExclusions || {})) {
    for (const [field, evidence] of Object.entries(exclusions)) {
      const fact = data.facts[data.rows[key]?.[data.fields.indexOf(field)]]
      if (!['inputModalities', 'outputModalities'].includes(field) || !fact || fact[1] !== 'known' || fact[2] !== 'channel'
        || data.sources[fact[3]] !== evidence.sourceUrl || !evidence.quote?.trim() || evidence.verifiedAt !== (supplement.models[key]?.verifiedAt ?? data.verifiedAt)
        || !Array.isArray(evidence.values) || !evidence.values.length
        || evidence.values.some(value => !['text', 'image', 'audio', 'video'].includes(value) || fact[0].includes(value)))
        throw new Error(`Invalid modality exclusion: ${key}/${field}`)
      data.details[key] ||= {}
      data.details[key].unsupportedModalities ||= {}
      data.details[key].unsupportedModalities[field] = evidence.values
    }
  }
  // The portal architecture is the model page's exhaustive channel declaration.
  // A missing capture/404 supplies no capability or delisting evidence.
  for (const model of tokenDanceCatalog.models.filter(model => model.roles.length)) {
    const key = 'tokendance/' + model.id
    if (!removed[key] && !data.rows[key]) data.rows[key] = [...data.fields.map(() => intern(data.facts, [null, 'unknown', null, null])), 0, null]
  }
  for (const [key, row] of Object.entries(data.rows)) {
    if (!key.startsWith('tokendance/')) continue
    const id = key.slice('tokendance/'.length), capture = novemberPortal[id] || tokenDance.portal[id]
    // Later exact-pair directory evidence is independent of the November portal crawl.
    const later = supplement.models[key]
    if (!capture && later?.verifiedAt > data.verifiedAt && later.inputModalities && later.outputModalities) {
      const entry = tokenDanceCatalog.models.find(model => model.id === id)
      if (!entry?.roles.length || entry.reviewedAt !== later.verifiedAt ||
          !entry.supported_protocols?.includes(entry.selectedProtocol) ||
          ['inputModalities', 'outputModalities'].some(field => JSON.stringify(entry[field]) !== JSON.stringify(later[field]))) {
        throw new Error('Missing reviewed TokenDance channel evidence for ' + key)
      }
      continue
    }
    const sourceUrl = 'https://tokendance.space/models/' + id
    const detail = data.details[key] ||= {}
    for (const [field, portalField] of [['inputModalities', 'input_modalities'], ['outputModalities', 'output_modalities']]) {
      const values = capture?.status === 200 ? capture.architecture?.[portalField] : null
      const known = Array.isArray(values) && values.length > 0
      if (known && (capture.checkedAt.slice(0, 10) !== (novemberPortal[id] ? '2026-11-30' : data.verifiedAt) || values.some(value => !['text', 'image', 'audio', 'video', 'file', 'document', 'embedding'].includes(value))))
        throw new Error(`Invalid TokenDance architecture: ${key}/${field}`)
      row[data.fields.indexOf(field)] = intern(data.facts, known
        ? [values, 'known', 'channel', intern(data.sources, sourceUrl)] : [null, 'unknown', null, null])
      detail.suppressFallback = [...new Set([...(detail.suppressFallback || []), field])]
      if (known) {
        if (novemberPortal[id]) (detail.fieldVerifiedAt ||= {})[field] = capture.checkedAt
        detail.unsupportedModalities ||= {}
        detail.unsupportedModalities[field] = ['text', 'image', 'audio', 'video'].filter(value => !values.includes(value))
      }
    }
    if (capture?.status === 200) {
      detail.sourceLinks = [{ url: sourceUrl, scope: 'channel', kind: 'model-page', checkedAt: capture.checkedAt.slice(0, 10) },
        ...(detail.sourceLinks || []).filter(link => link.url !== sourceUrl)]
      row[5] = intern(data.sources, sourceUrl)
    }
  }
  applyPhase2(data)
  applyEvidenceR24(data)
  applyEvidenceR25(data)
  applyEvidenceR26(data)
  applyEvidenceR27(data)
  applyEvidenceR28(data)
  for (const [key, lifecycleSourceUrl] of Object.entries(supplement.lifecycleSourceUrls || {})) {
    data.details[key] = {...data.details[key], lifecycleSourceUrl}
  }
  // Drop unused facts/sources as well as removed rows, keeping regeneration stable.
  const facts = [], sources = []
  for (const row of Object.values(data.rows)) {
    for (let i = 0; i < data.fields.length; i++) {
      const fact = [...data.facts[row[i]]]
      fact[3] = fact[3] === null ? null : intern(sources, data.sources[fact[3]])
      row[i] = intern(facts, fact)
    }
    row[5] = row[5] === null ? null : intern(sources, data.sources[row[5]])
  }
  return { ...data, facts, sources, removed }
}
