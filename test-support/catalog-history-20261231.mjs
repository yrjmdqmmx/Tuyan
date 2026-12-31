import assert from 'node:assert/strict'
import batch from './fixtures/catalog-20261231.json' with { type: 'json' }
import { december31Projection } from './retirement-projections.mjs'
import { MODEL_AUDIT_DATA as audit } from '../apps/web/src/lib/modelAudit.js'
import { STATIC_MODEL_REGISTRY } from '../apps/web/src/lib/staticModelCatalog.js'

// Only for the pre-cutoff badge, dialog and timezone tests. First prove the
// current catalog retired the exact row, then replay its last published notice.
export function replayDecember28Notices(t, provider) {
  const channel = STATIC_MODEL_REGISTRY[provider]
  const models = channel.models
  t.after(() => { channel.models = models })
  for (const prior of batch.previousNotices.filter(row => row.channel === provider)) {
    const { apiModelId, stopDate, replacement, sourceUrl, displayName, replacementDisplayName } = prior
    const key = provider + '/' + apiModelId
    const retired = audit.removed[key]
    assert.equal(models.find(row => row.id === apiModelId), undefined)
    assert.equal(audit.notices[key], undefined)
    assert.deepEqual([retired.stopDate, retired.sourceUrl, retired.replacementApiId], [stopDate, sourceUrl, replacement])
    channel.models = [...channel.models, december31Projection('catalog', key).before]
    delete audit.removed[key]
    audit.notices[key] = { stopDate, scope:'full', replacement, sourceUrl, displayName, replacementDisplayName }
    t.after(() => {
      delete audit.notices[key]
      audit.removed[key] = retired
    })
  }
}
