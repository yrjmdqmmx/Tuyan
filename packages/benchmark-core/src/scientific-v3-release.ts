import { canonicalHash } from './hash.js'
import {
  V3_IDENTITY,
  V3_TRACKS,
  V3_REVIEWERS,
  V3_RED_LINES,
  V3_OBJECTIVE_WEIGHTS,
  V3_TRACK_WEIGHTS,
  V3_AXES,
  v3Axes,
  v3TrackIncludes,
  type V3Model,
  type V3Lane,
  type V3Track,
  type V3RedLine,
  type V3Charges,
  type V3Axis,
  type V3Lifecycle,
} from './scientific-v3-contracts.js'
import { V3_MODELS, v3ProfileId } from './scientific-v3-models.js'
import { PB_SCIENTIFIC_FIGURE_V3, V3_REPEATS, V3_SLOTS, V3_PUBLIC_CASES } from './scientific-v3-suite.js'
import {
  V3_RED_LINE_AXES,
  v3Summary,
  v3PairedBootstrap,
  v3Cost,
  type v3Diagnostics,
} from './scientific-v3-scoring.js'

export const V3_SCORING = {
  axes: V3_AXES,
  redLines: V3_RED_LINES,
  objectiveWeights: V3_OBJECTIVE_WEIGHTS,
  trackWeights: V3_TRACK_WEIGHTS,
  scoreMin: 0,
  scoreMax: 10,
  redLineCap: 4,
  redLineAxes: V3_RED_LINE_AXES,
  reviewQuorum: 2,
  repetitions: V3_REPEATS,
  repeatPolicy: 'stability_only',
  bootstrapIterations: 2000,
}
export type V3Sample = {
  profileId: string
  caseId: string
  repeat: boolean
  usable: boolean
  score: number
  objectiveScore: number
  visualScore: number
  scores: Partial<Record<V3Axis, number>>
  redLines: V3RedLine[]
  reviewEscalations: number
  elapsedMs: number
  charges: V3Charges
  imageHash: string | null
}
export type V3Board = { track: V3Track; lane: V3Lane; diagnostics: ReturnType<typeof v3Diagnostics> }
export type V3ReleaseInput = {
  commitments: Record<string, string>
  samples: V3Sample[]
  lifecycles: Record<string, V3Lifecycle>
  boards: V3Board[]
  reviewProjectCostUsd: number | null
  perturbationHash: string
  reviewHash: string
}
export function v3SuiteHash(input: Pick<V3ReleaseInput, 'commitments' | 'perturbationHash'>) {
  return canonicalHash({
    suite: PB_SCIENTIFIC_FIGURE_V3,
    scoring: V3_SCORING,
    commitments: input.commitments,
    perturbationHash: input.perturbationHash,
  })
}
export function sealV3(input: V3ReleaseInput) {
  const base = { ...V3_IDENTITY, ...input, suiteHash: v3SuiteHash(input), profileStatus: 'published' as const }
  return { ...base, releaseHash: canonicalHash(base) }
}
export type V3Release = ReturnType<typeof sealV3>
const hash = (x: string) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const money = (x: number | null) => x === null || (Number.isFinite(x) && x >= 0)
const score = (x: number) => Number.isFinite(x) && x >= 0 && x <= 10
function requireValue(ok: unknown): asserts ok {
  if (!ok) throw Error('V3_INVALID_RELEASE')
}
function keys(value: object, expected: string[]) {
  requireValue(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      canonicalHash(Object.keys(value).sort()) === canonicalHash(expected.sort())
  )
}
export function verifyV3Release(value: V3Release) {
  keys(value, [
    'suiteId',
    'protocol',
    'schemaVersion',
    'releaseHash',
    'suiteHash',
    'profileStatus',
    'commitments',
    'perturbationHash',
    'reviewHash',
    'samples',
    'lifecycles',
    'boards',
    'reviewProjectCostUsd',
  ])
  const { releaseHash, ...base } = value
  requireValue(
    canonicalHash(base) === releaseHash &&
      value.suiteHash === v3SuiteHash(value) &&
      value.profileStatus === 'published' &&
      value.protocol === V3_IDENTITY.protocol &&
      value.suiteId === V3_IDENTITY.suiteId &&
      value.schemaVersion === 3 &&
      money(value.reviewProjectCostUsd) &&
      hash(value.reviewHash) &&
      hash(value.perturbationHash) &&
      Array.isArray(value.samples) &&
      value.samples.length &&
      Array.isArray(value.boards)
  )
  keys(
    value.commitments,
    V3_SLOTS.filter((t) => t.visibility === 'private_holdout').map((t) => t.id)
  )
  requireValue(Object.values(value.commitments).every(hash))
  const models = V3_MODELS.filter((model) => Object.hasOwn(value.lifecycles, v3ProfileId(model)))
  requireValue(models.length && models.length === Object.keys(value.lifecycles).length)
  const slots = new Set<string>(),
    boards = new Set<string>()
  for (const model of models) {
    const id = v3ProfileId(model)
    requireValue(['active', 'retired', 'withdrawn'].includes(value.lifecycles[id]))
    for (const track of model.tracks) boards.add(track + model.tierLane)
    for (const task of V3_SLOTS.filter((t) => model.tracks.some((track) => v3TrackIncludes(track, t.kind)))) {
      slots.add(id + task.id + 'false')
      if (V3_REPEATS.includes(task.id)) slots.add(id + task.id + 'true')
    }
  }
  for (const row of value.samples) {
    const task = V3_SLOTS.find((t) => t.id === row.caseId)
    requireValue(task && slots.delete(row.profileId + row.caseId + row.repeat))
    keys(row, [
      'profileId',
      'caseId',
      'repeat',
      'usable',
      'score',
      'objectiveScore',
      'visualScore',
      'scores',
      'redLines',
      'reviewEscalations',
      'elapsedMs',
      'charges',
      'imageHash',
    ])
    keys(row.charges, ['officialListPriceUsd', 'actualApiUsageUsd', 'netCashSpendUsd'])
    const axes = v3Axes(task)
    keys(row.scores, axes)
    const w = V3_OBJECTIVE_WEIGHTS[task.kind]
    requireValue(
      hash(row.profileId) &&
        typeof row.repeat === 'boolean' &&
        Array.isArray(row.redLines) &&
        row.redLines.every((code) => V3_RED_LINES.includes(code)) &&
        new Set(row.redLines).size === row.redLines.length &&
        row.redLines
          .flatMap((code) => V3_RED_LINE_AXES[code])
          .every((axis) => row.scores[axis] === undefined || row.scores[axis]! <= V3_SCORING.redLineCap) &&
        row.usable === (row.redLines.length === 0) &&
        Number.isSafeInteger(row.elapsedMs) &&
        row.elapsedMs >= 0 &&
        Number.isSafeInteger(row.reviewEscalations) &&
        row.reviewEscalations >= 0 &&
        Object.values(row.charges).every(money) &&
        [row.score, row.objectiveScore, row.visualScore, ...Object.values(row.scores)].every(score) &&
        Math.abs(row.visualScore - axes.reduce((s, a) => s + row.scores[a]!, 0) / axes.length) < 1e-8 &&
        Math.abs(row.score - (row.usable ? w * row.objectiveScore + (1 - w) * row.visualScore : 0)) < 1e-8 &&
        (row.imageHash === null || (task.visibility === 'public' && !row.repeat && hash(row.imageHash)))
    )
  }
  requireValue(slots.size === 0)
  for (const board of value.boards) {
    keys(board, ['track', 'lane', 'diagnostics'])
    requireValue(V3_TRACKS.includes(board.track) && boards.delete(board.track + board.lane))
    const d = board.diagnostics
    keys(d, ['alpha', 'redLineAgreement', 'sameMinusOther', 'leaveOneOut'])
    requireValue([d.alpha, d.redLineAgreement, d.sameMinusOther].every((v) => v === null || Number.isFinite(v)))
    requireValue(
      (d.redLineAgreement === null || (d.redLineAgreement >= 0 && d.redLineAgreement <= 1)) &&
        (d.alpha === null || d.alpha <= 1) &&
        (d.sameMinusOther === null || Math.abs(d.sameMinusOther) <= 10)
    )
    requireValue(
      Array.isArray(d.leaveOneOut) &&
        d.leaveOneOut.length === 3 &&
        new Set(d.leaveOneOut.map((r) => r.reviewerId)).size === 3
    )
    for (const result of d.leaveOneOut) {
      keys(result, ['reviewerId', 'unchangedRate', 'ranks'])
      requireValue(
        V3_REVIEWERS.includes(result.reviewerId) &&
          Number.isFinite(result.unchangedRate) &&
          result.unchangedRate! >= 0 &&
          result.unchangedRate! <= 1 &&
          Array.isArray(result.ranks)
      )
      for (const rank of result.ranks) {
        keys(rank, ['profileId', 'rank', 'originalRank'])
        requireValue(
          hash(rank.profileId) &&
            Object.hasOwn(value.lifecycles, rank.profileId) &&
            Number.isSafeInteger(rank.rank) &&
            rank.rank > 0 &&
            Number.isSafeInteger(rank.originalRank) &&
            rank.originalRank > 0
        )
      }
    }
  }
  requireValue(!boards.size)
  return value
}
export function v3Rows(release: V3Release, track: V3Track, lane: V3Lane, includeRetired: boolean) {
  const models = V3_MODELS.filter((m) => m.tierLane === lane && m.tracks.includes(track))
  const rows = models
    .flatMap((model: V3Model) => {
      const profileId = v3ProfileId(model),
        lifecycle = release.lifecycles[profileId]
      if (!lifecycle || lifecycle === 'withdrawn' || (lifecycle === 'retired' && !includeRetired)) return []
      const samples = release.samples.filter(
        (row) =>
          row.profileId === profileId && v3TrackIncludes(track, V3_SLOTS.find((x) => x.id === row.caseId)!.kind)
      )
      const main = samples.filter((s) => !s.repeat),
        repeats = samples.filter((s) => s.repeat)
      const points = main.map((s) => {
        const task = PB_SCIENTIFIC_FIGURE_V3.cases.find((t) => t.id === s.caseId)!
        return {
          kind: task.kind,
          caseId: s.caseId,
          score: s.score,
          usable: s.usable,
          source: V3_PUBLIC_CASES.find((t) => t.id === s.caseId)?.source,
        }
      })
      const summary = v3Summary(track, points)
      return [
        {
          points,
          ...model,
          lifecycle,
          catalogLifecycle: lifecycle,
          profileId,
          ...model.route,
          displayName: model.exactModel,
          lane,
          track,
          ...summary,
          overallScore: summary.effectiveScore,
          ci95: v3PairedBootstrap(track, points),
          sampleCount: main.length,
          rawSampleCount: samples.length,
          visibleSampleCount: main.filter((s) => V3_SLOTS.find((t) => t.id === s.caseId)?.visibility === 'public')
            .length,
          repeatStability: {
            count: repeats.length,
            meanAbsoluteDifference: repeats.length
              ? repeats.reduce(
                  (n, s) => n + Math.abs(main.find((m) => m.caseId === s.caseId)!.score - s.score),
                  0
                ) / repeats.length
              : null,
          },
          cost: v3Cost(
            samples.map((s) => s.charges),
            samples.filter((s) => s.usable).length
          ),
          medianElapsedMs: (() => {
            if (!main.length) return null
            const sorted = main.map((s) => s.elapsedMs).sort((a, b) => a - b)
            const mid = Math.floor(sorted.length / 2)
            return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
          })(),
          reviewEscalations: main.reduce((n, s) => n + s.reviewEscalations, 0),
        },
      ]
    })
    .sort((a, b) => b.effectiveScore - a.effectiveScore)
  return rows.map(({ points, ...row }) => ({
    ...row,
    differenceVsLeaderCI95: v3PairedBootstrap(track, points, rows[0].points),
    overallRank: 1 + rows.filter((m) => m.effectiveScore > row.effectiveScore).length,
  }))
}

export type V3PublicModel = ReturnType<typeof v3Rows>[number]
export type V3PublicEvidence =
  | { caseId: string; visibility: 'private_holdout'; redacted: true }
  | (V3Sample & { visibility: 'public'; imageUrl: string | null })
