import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

// Historical R23–R31 reports and retirement patches hash the complete two-client
// rows. Keep the retired half as data only. Web rows must still be rendered live.
// Captured at a43ac123 with imageInputPresentations and collectSourceReview
// using their original frozen clocks. No application code is loaded from it.
const bytes = readFileSync(new URL('./fixtures/retired-card-evidence-a43ac123.json.gz', import.meta.url))
assert.equal(createHash('sha256').update(bytes).digest('hex'), 'aea145eace1cfe7d37c12663ff6bfc984e1a36971b28d32437e561be6e5798be')
const { revision, cards, sources } = JSON.parse(gunzipSync(bytes))
assert.equal(revision, 'a43ac123')
assert.equal(Object.keys(cards).length, 993)
assert.equal(sources.length, 993)

export const historicalCard = key => structuredClone(cards[key])
export const historicalSources = () => structuredClone(sources)
