import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  V3_SLOTS,
  V3_PUBLIC_CASES,
  V3_HOLDOUT_SLOTS,
  V3_REPEATS,
  V3_MODELS,
  V3_REVIEWERS,
  readV3Source,
  v3Axes,
  scoreV3,
  v3Summary,
  v3Cost,
  loadV3Holdouts,
  v3Commitment,
  v3PairedBootstrap,
  v3Diagnostics,
  krippendorffAlpha,
  v3ProfileId,
  v3Prompt,
  type V3Review,
  type V3Finding,
  type V3Point,
} from '../src/index.js'

test('registered suite, independent cohorts, weights and language balance', () => {
  assert.equal(V3_PUBLIC_CASES.length, 22)
  assert.equal(V3_HOLDOUT_SLOTS.length, 8)
  assert.equal(new Set(V3_SLOTS.map((t) => t.id)).size, 30)
  for (const [kind, n] of Object.entries({
    image_generation: 12,
    image_edit: 6,
    python_plot: 4,
    elk_topology: 3,
    native_svg: 3,
    svg_patch: 2,
  }))
    assert.equal(V3_SLOTS.filter((t) => t.kind === kind).length, n)
  for (const lang of ['en', 'zh'])
    assert.equal(V3_SLOTS.filter((t) => t.kind === 'image_generation' && t.language === lang).length, 6)
  for (const t of V3_PUBLIC_CASES) {
    assert.equal(v3Axes(t).includes('quantitative_accuracy'), t.quantitative)
    assert.equal(v3Axes(t).includes('edit_precision_preservation'), ['image_edit', 'svg_patch'].includes(t.kind))
    if (t.source) {
      const source = readV3Source(t.source)
      assert.equal(source.width, source.png.readUInt32BE(16))
      assert.match(source.svg, /Noto Sans/)
      assert.equal(Object.keys(source.tasks[t.id]).length, 4)
      for (const boxes of Object.values(source.tasks[t.id]))
        for (const [x, y, w, h] of boxes) assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1)
    }
    if (t.plot) assert.match(v3Prompt(t), /draw\(data\)/)
  }
  assert.equal(V3_REPEATS.length, 6)
  assert.equal(new Set(V3_MODELS.map(v3ProfileId)).size, 46)
  assert.equal(V3_MODELS.filter((m) => m.wave === 1 && m.tierLane === 'text-code').length, 15)
  assert.equal(V3_MODELS.filter((m) => m.wave === 1 && m.tracks.includes('image_combined')).length, 18)
  assert.equal(V3_MODELS.filter((m) => m.tierLane === '1K-economy').length, 1)
  assert.ok(
    V3_MODELS.filter((m) => m.exactModel.startsWith('gpt-image-2.6')).every(
      (m) => m.config.quality === 'high' && m.config.complexity === 'high'
    )
  )
})
test('external holdout fixture reuses only public examples and invalidates on changes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'v3-fixture-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const rows = V3_HOLDOUT_SLOTS.map((slot, i) => {
    const { id, kind, language, aspectRatio, quantitative, visibility, ...content } = V3_PUBLIC_CASES.find(
      (x) => x.kind === slot.kind
    )!
    return { id: slot.id, salt: String(i).repeat(32), content }
  })
  const hashes = Object.fromEntries(rows.map((r) => [r.id, v3Commitment(r)]))
  const f = join(dir, 'input'),
    h = join(dir, 'commitments')
  writeFileSync(f, JSON.stringify(rows))
  writeFileSync(h, JSON.stringify(hashes))
  const tasks = loadV3Holdouts(f, h)
  assert.equal(tasks.length, 8)
  assert.ok(tasks.every((row) => row.commitmentHash === hashes[row.id] && !('salt' in row)))
  rows[0].content.title += '!'
  writeFileSync(f, JSON.stringify(rows))
  assert.throws(() => loadV3Holdouts(f, h), /COMMITMENT/)
})
const task = V3_PUBLIC_CASES[0]
const error: V3Finding = { code: 'topology_direction_error', anchor: 'EGFR', evidence: 'EGFR points to EGF' }
const objective = { score: 10, findings: [], facts: {} }
function votes(): V3Review[] {
  return V3_REVIEWERS.map((reviewerId, i) => ({
    reviewerId,
    itemId: String(i),
    scores: Object.fromEntries(v3Axes(task).map((a) => [a, [6, 7, 10][i]])),
    findings: [],
    rationale: 'EGFR at membrane',
  }))
}
test('median, single escalation, distinct anchors, quorum and trusted hard cap', () => {
  const reviews = votes()
  reviews[0].findings = [error]
  const one = scoreV3(task, objective, reviews)
  assert.equal(one.usable, true)
  assert.equal(one.reviewEscalations.length, 1)
  assert.equal(one.visualScore, 7)
  assert.ok(Math.abs(one.score - 7.9) < 1e-9)
  reviews[1].findings = [{ ...error, anchor: 'ELK1' }]
  assert.equal(scoreV3(task, objective, reviews).usable, true)
  reviews[1].findings = [{ ...error, evidence: 'EGFR arrow is reversed' }]
  const two = scoreV3(task, objective, reviews)
  assert.equal(two.score, 0)
  assert.equal(two.scores.scientific_faithfulness, 4)
  assert.equal(scoreV3(task, { ...objective, findings: [error] }, votes()).usable, false)
  assert.throws(() => scoreV3(task, objective, [reviews[0], reviews[0], reviews[2]]))
  assert.throws(() => scoreV3(task, { ...objective, findings: [{ ...error, evidence: '' }] }, votes()))
})
test('effective quality, null cost gaps and paired, source-clustered bootstrap', () => {
  const rows: V3Point[] = [
    { caseId: 'a', kind: 'image_generation', score: 8, usable: true },
    { caseId: 'b', kind: 'image_edit', score: 0, usable: false, source: 'b' },
    { caseId: 'c', kind: 'image_edit', score: 0, usable: false, source: 'b' },
  ]
  const result = v3Summary('image_combined', rows)
  assert.equal(result.usableRate, 0.7)
  assert.equal(result.effectiveScore, 5.6)
  assert.equal(result.usableMeanScore, 8)
  assert.deepEqual(v3PairedBootstrap('image_combined', rows, rows), [0, 0])
  assert.throws(() => v3PairedBootstrap('image_combined', rows, rows.slice(1)))
  const cost = { officialListPriceUsd: 2, actualApiUsageUsd: 1, netCashSpendUsd: null }
  assert.equal(v3Cost([cost], 0).costPerUsableFigureUsd, null)
  assert.equal(v3Cost([cost, cost], 1).costPerUsableFigureUsd, 2)
  assert.equal(v3Cost([cost], 1).netCashSpendUsd, null)
  assert.equal(
    krippendorffAlpha([
      [1, 1, 1],
      [2, 2, 2],
    ]),
    1
  )
  assert.equal(krippendorffAlpha([[2, 2, 2]]), null)
  const stats = v3Diagnostics('image_generation', [
    { profileId: 'a', provider: 'openai', task, objective, reviews: votes() },
  ])
  assert.equal(stats.redLineAgreement, 1)
  assert.equal(stats.sameMinusOther, -2.5)
  assert.equal(stats.leaveOneOut.length, 3)
})
