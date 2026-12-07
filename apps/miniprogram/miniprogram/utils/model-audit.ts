// Generated card helpers from packages/api/src/model-audit.ts
import { STATIC_MODEL_REGISTRY } from './static-model-catalog'
const MODEL_AUDIT_DATA = require('./model-audit-data.js')

export interface AuditFact {
  value: string[] | string | number | null
  state: 'known' | 'unknown' | 'unsupported' | 'not-applicable'
  provenance: 'channel' | 'vendor' | 'catalog' | 'product' | null
  sourceUrl: string | null
  sourceUrls?: string[]
  verifiedAt: string | null
  suffix?: string
  unknownModalities?: string[]
  modalityMasks?: string[]
  approximate?: boolean
  unsupportedModalities?: string[]
  suppressFallback?: boolean
}
export function auditedModelSpecs(channel: string, id: string) {
  const row = MODEL_AUDIT_DATA.rows[channel + '/' + id]
  const details = MODEL_AUDIT_DATA.details?.[channel + '/' + id]
  const verifiedAt = row ? details?.verifiedAt || MODEL_AUDIT_DATA.verifiedAt : null
  const result: Record<string, AuditFact> = {}
  MODEL_AUDIT_DATA.fields.forEach((field: string, index: number) => {
    const fact = row ? MODEL_AUDIT_DATA.facts[row[index]] : [null, 'unknown', null, null]
    result[field] = { value: fact[0], state: fact[1], provenance: fact[2], sourceUrl: fact[3] === null ? null : MODEL_AUDIT_DATA.sources[fact[3]], verifiedAt }
  })
  for (const [field, date] of Object.entries(details?.fieldVerifiedAt || {})) result[field].verifiedAt = date as string
  for (const [field, url] of Object.entries(details?.fieldSources || {})) result[field].sourceUrl = url as string | null
  result.totalContextTokens.suffix = details?.suffix
  if (details?.unknownInputModalities) result.inputModalities.unknownModalities = details.unknownInputModalities
  for (const [field, values] of Object.entries(details?.modalityMasks || {})) result[field].modalityMasks = values as string[]
  for (const [field, values] of Object.entries(details?.unsupportedModalities || {})) result[field].unsupportedModalities = values as string[]
  for (const field of details?.suppressFallback || []) result[field].suppressFallback = true
  return { fields: result, unverified: !row || row[4] === 1, verifiedAt, sourceUrl: row && row[5] !== null ? MODEL_AUDIT_DATA.sources[row[5]] : null, sourceUrls: details?.sourceUrls || [], sourceLabel: row?.[6] || '官方文档', specificationSourceUrl: details?.specificationSourceUrl, vendorSources: details?.vendorSources || [], retirementSources: details?.retirementSources || [], excludedSources: details?.excludedSources || [], lifecycleSourceUrl: details?.lifecycleSourceUrl || null, note: details?.note || '' }
}

export function removedModel(channel: string, id: string, now = Date.now()) {
  const key = channel + '/' + String(id).trim()
  const removed = MODEL_AUDIT_DATA.removed?.[key]
  if (removed) return removed as { displayName: string; developer?: string; replacementDisplayName?: string; stopDate: string; replacementApiId: string | null; sourceUrl: string }
  const notice = MODEL_AUDIT_DATA.notices[key]
  return notice && now >= Date.parse(notice.stopDate)
    ? { ...notice, replacementApiId: notice.replacement } : null
}

export function modelDisplayName(channel: string, id: string): string {
  return removedModel(channel, id)?.displayName
    || STATIC_MODEL_REGISTRY[channel]?.models.find((model: { id: string }) => model.id === id)?.label
    || id.replace(/^accounts\/[^/]+\/models\//, '')
}

export function removedModelHint(channel: string, id: string, now = Date.now()) {
  const removed = removedModel(channel, id, now)
  return removed ? `${removed.displayName}：原型号已不可用，请重新选择。${removed.replacementApiId ? `推荐：${removed.replacementDisplayName}` : ''}` : ''
}

export function auditedModelLifecycle(channel: string, id: string, now = Date.now()) {
  const notice = MODEL_AUDIT_DATA.notices[channel + '/' + String(id).trim()]
  if (!notice || notice.scope === 'serverless' && channel !== 'fireworks') return null
  const elapsed = now >= Date.parse(notice.stopDate)
  if (elapsed) return null
  const replacement = notice.replacement || null
  const stopLabel = notice.stopDate.includes('T') ? notice.stopDate.replace('T', ' ').replace(':00+08:00', ' (UTC+8)') : notice.stopDate
  return { ...notice, replacement, state: 'scheduled', label: '将下线', blocked: false, message: `将于${stopLabel}下线${replacement ? `；可改选 ${notice.replacementDisplayName}` : ''}` }
}

export function withModelAudit<T extends { id: string }>(channel: string, model: T, now = Date.now()) {
  const lifecycle = auditedModelLifecycle(channel, model.id, now)
  return { ...model, auditChannel: channel, auditSpecifications: auditedModelSpecs(channel, model.id), auditLifecycle: lifecycle,
    ...(removedModel(channel, model.id, now) ? { selectable: false, disabledReason: removedModelHint(channel, model.id, now) } : {}) }
}