import {
  V3_AXES,
  V3_REVIEWERS,
  V3_RED_LINES,
  V3_TRACK_WEIGHTS,
  V3_OBJECTIVE_WEIGHTS,
  v3Axes,
  type V3Axis,
  type V3Finding,
  type V3Kind,
  type V3RedLine,
  type V3Review,
  type V3Reviewer,
  type V3Slot,
  type V3Track,
  type V3Objective,
  type V3Charges,
  type V3Cost,
} from './scientific-v3-contracts.js'

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
function median(xs: number[]) {
  const sorted = xs.sort((a, b) => a - b)
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2
}
export const V3_RED_LINE_AXES: Record<V3RedLine, V3Axis[]> = {
  missing_critical_entity: ['scientific_faithfulness', 'instruction_adherence'],
  topology_direction_error: ['scientific_faithfulness'],
  quantitative_formula_error: ['scientific_faithfulness', 'quantitative_accuracy'],
  edit_target_or_preservation_failure: ['instruction_adherence', 'edit_precision_preservation'],
  execution_or_format_failure: [...V3_AXES],
}
const valid = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 10
const key = (f: V3Finding) => JSON.stringify([f.code, f.anchor])
function combine(task: V3Slot, objective: V3Objective, reviews: V3Review[]) {
  const axes = v3Axes(task)
  const confirmed = new Map<string, V3Finding>()
  const votes = new Map<string, V3Finding[]>()
  for (const f of [...objective.findings, ...reviews.flatMap((r) => r.findings)]) {
    if (!V3_RED_LINES.includes(f.code) || !f.anchor?.trim() || !f.evidence?.trim())
      throw Error('V3_RED_LINE_EVIDENCE')
  }
  for (const f of objective.findings) confirmed.set(key(f), f)
  for (const review of reviews) {
    if (
      new Set(review.findings.map(key)).size !== review.findings.length ||
      Object.keys(review.scores).length !== axes.length ||
      !axes.every((axis) => valid(review.scores[axis]))
    )
      throw Error('V3_INVALID_BALLOT')
    for (const f of review.findings) votes.set(key(f), [...(votes.get(key(f)) ?? []), f])
  }
  if (!valid(objective.score)) throw Error('V3_INVALID_OBJECTIVE')
  const reviewEscalations: V3Finding[] = []
  for (const [id, items] of votes) {
    if (items.length >= 2) confirmed.set(id, items[0])
    else if (!confirmed.has(id)) reviewEscalations.push(items[0])
  }
  const findings = [...confirmed.values()]
  const caps = new Set(findings.flatMap((f) => V3_RED_LINE_AXES[f.code]))
  const scores: Partial<Record<V3Axis, number>> = {}
  for (const axis of axes)
    scores[axis] = Math.min(caps.has(axis) ? 4 : 10, median(reviews.map((r) => r.scores[axis]!)))
  const visualScore = mean(Object.values(scores))
  const w = V3_OBJECTIVE_WEIGHTS[task.kind]
  const usable = confirmed.size === 0
  return {
    caseId: task.id,
    kind: task.kind,
    scores,
    usable,
    objectiveScore: objective.score,
    visualScore,
    score: usable ? w * objective.score + (1 - w) * visualScore : 0,
    findings,
    reviewEscalations,
  }
}
export function scoreV3(task: V3Slot, objective: V3Objective, reviews: V3Review[]) {
  if (reviews.length !== 3 || !V3_REVIEWERS.every((id) => reviews.some((r) => r.reviewerId === id)))
    throw Error('V3_TRIAD_REQUIRED')
  return combine(task, objective, reviews)
}
export type V3Score = ReturnType<typeof scoreV3>
export type V3Point = Pick<V3Score, 'caseId' | 'kind' | 'score' | 'usable'> & { source?: string }
export function v3Summary(track: V3Track, points: V3Point[]) {
  const weights = V3_TRACK_WEIGHTS[track]
  let usableRate = 0,
    effectiveScore = 0
  for (const [kind, weight] of Object.entries(weights)) {
    const rows = points.filter((p) => p.kind === kind)
    if (!rows.length) throw Error('V3_INCOMPLETE_TRACK')
    usableRate += weight * mean(rows.map((r) => Number(r.usable)))
    effectiveScore += weight * mean(rows.map((r) => (r.usable ? r.score : 0)))
  }
  return { usableRate, usableMeanScore: usableRate ? effectiveScore / usableRate : null, effectiveScore }
}
export function v3Cost(charges: V3Charges[], usableCount: number): V3Cost {
  function sum(field: keyof V3Charges) {
    if (!charges.length || charges.some((c) => c[field] === null)) return null
    return charges.reduce((s, c) => {
      const n = c[field]!
      if (!Number.isFinite(n) || n < 0) throw Error('V3_CHARGE')
      return s + n
    }, 0)
  }
  const actualApiUsageUsd = sum('actualApiUsageUsd')
  return {
    officialListPriceUsd: sum('officialListPriceUsd'),
    actualApiUsageUsd,
    netCashSpendUsd: sum('netCashSpendUsd'),
    costPerUsableFigureUsd: usableCount && actualApiUsageUsd !== null ? actualApiUsageUsd / usableCount : null,
  }
}

// Resample matched cases within kind. Editing pairs from the same source are one cluster.
export function v3PairedBootstrap(
  track: V3Track,
  left: V3Point[],
  right?: V3Point[],
  iterations = 2000,
  seed = 0x5eeda
) {
  if (!Number.isInteger(iterations) || iterations < 2) throw Error('V3_BOOTSTRAP_ITERATIONS')
  const index = new Map(right?.map((p) => [p.caseId, p]))
  if (
    new Set(left.map((p) => p.caseId)).size !== left.length ||
    (right && (right.length !== left.length || index.size !== left.length))
  )
    throw Error('V3_UNPAIRED')
  const strata = Object.entries(V3_TRACK_WEIGHTS[track]).map(([kind, weight]) => {
    const clusters = new Map<string, number[]>()
    for (const p of left.filter((p) => p.kind === kind)) {
      const q = index.get(p.caseId)
      if (right && (q?.kind !== kind || q.source !== p.source)) throw Error('V3_UNPAIRED')
      if (kind === 'image_edit' && !p.source) throw Error('V3_SOURCE_REQUIRED')
      const id = kind === 'image_edit' ? p.source! : p.caseId
      clusters.set(id, [...(clusters.get(id) ?? []), (p.usable ? p.score : 0) - (q?.usable ? q.score : 0)])
    }
    if (!clusters.size) throw Error('V3_INCOMPLETE_TRACK')
    return { weight, groups: [...clusters.values()] }
  })
  function sample(groups: number[][]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return groups[Math.floor((seed / 2 ** 32) * groups.length)]
  }
  const draws = Array.from({ length: iterations }, () =>
    strata.reduce((acc, { weight, groups }) => acc + weight * mean(groups.flatMap(() => sample(groups))), 0)
  ).sort((a, b) => a - b)
  return [draws[Math.floor(iterations * 0.025)], draws[Math.ceil(iterations * 0.975) - 1]] as const
}

// Interval metric, coincidence weighting for varying numbers of applicable axes.
export function krippendorffAlpha(units: number[][]) {
  const rows = units.filter((row) => row.length > 1)
  const values = rows.flat()
  if (values.length < 2) return null
  const centre = mean(values)
  const variance = (xs: number[], mu: number) => xs.reduce((s, x) => s + (x - mu) ** 2, 0)
  const expected = variance(values, centre) / (values.length - 1)
  const observed =
    rows.reduce((s, xs) => s + (xs.length * variance(xs, mean(xs))) / (xs.length - 1), 0) / values.length
  return expected ? 1 - observed / expected : null
}
export type V3PanelRow = {
  profileId: string
  provider: string
  task: V3Slot
  objective: V3Objective
  reviews: V3Review[]
}
const origins: Record<V3Reviewer, string> = {
  'codex-gpt-6.3-astra': 'openai',
  'claude-opus-5.5': 'anthropic',
  'antigravity-gemini-4-neon': 'gemini',
}
export function v3Diagnostics(track: V3Track, rows: V3PanelRow[]) {
  const groups = new Map<string, V3PanelRow[]>()
  const gaps: number[] = []
  let agreeing = 0
  for (const row of rows) {
    scoreV3(row.task, row.objective, row.reviews)
    groups.set(row.profileId, [...(groups.get(row.profileId) ?? []), row])
    if (new Set(row.reviews.map((r) => JSON.stringify(r.findings.map(key).sort()))).size === 1) agreeing++
    const self = row.reviews.find((r) => origins[r.reviewerId] === row.provider)
    const value = (r: V3Review) => mean(Object.values(r.scores))
    if (self) gaps.push(value(self) - mean(row.reviews.filter((r) => r !== self).map(value)))
  }
  function ranks(exclude?: V3Reviewer) {
    const results = [...groups].map(([id, rs]) => ({
      id,
      score: v3Summary(
        track,
        rs.map((r) =>
          combine(
            r.task,
            r.objective,
            r.reviews.filter((b) => b.reviewerId !== exclude)
          )
        )
      ).effectiveScore,
    }))
    return results.map((r) => ({
      profileId: r.id,
      rank: 1 + results.filter((other) => other.score > r.score).length,
    }))
  }
  const base = ranks()
  return {
    alpha: krippendorffAlpha(rows.flatMap((r) => v3Axes(r.task).map((a) => r.reviews.map((b) => b.scores[a]!)))),
    redLineAgreement: rows.length ? agreeing / rows.length : null,
    sameMinusOther: gaps.length ? mean(gaps) : null,
    leaveOneOut: V3_REVIEWERS.map((reviewerId) => {
      const without = ranks(reviewerId)
      return {
        reviewerId,
        unchangedRate: base.length ? mean(base.map((p, i) => Number(p.rank === without[i].rank))) : null,
        ranks: without.map((p, i) => ({ ...p, originalRank: base[i].rank })),
      }
    }),
  }
}
