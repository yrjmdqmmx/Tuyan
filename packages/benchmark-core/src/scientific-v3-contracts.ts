export const V3_IDENTITY = {
  suiteId: 'pb-scientific-figure-v3',
  protocol: 'triad-independent-blind-review-v3',
  schemaVersion: 3,
} as const
export const V3_TRACKS = ['image_generation', 'image_edit', 'image_combined', 'vector_code'] as const
export type V3Track = (typeof V3_TRACKS)[number]
export const V3_SCENARIOS = ['python_plot', 'elk_topology', 'native_svg', 'svg_patch'] as const
export type V3Kind = Exclude<V3Track, 'image_combined' | 'vector_code'> | (typeof V3_SCENARIOS)[number]
export const V3_AXES = [
  'scientific_faithfulness',
  'text_symbol_accuracy',
  'quantitative_accuracy',
  'instruction_adherence',
  'publication_readability',
  'edit_precision_preservation',
] as const
export type V3Axis = (typeof V3_AXES)[number]
export const V3_RED_LINES = [
  'missing_critical_entity',
  'topology_direction_error',
  'quantitative_formula_error',
  'edit_target_or_preservation_failure',
  'execution_or_format_failure',
] as const
export type V3RedLine = (typeof V3_RED_LINES)[number]
// A shared rubric anchor distinguishes two different defects in the same category.
export type V3Finding = { code: V3RedLine; anchor: string; evidence: string }
export const V3_REVIEWERS = ['codex-gpt-6.3-astra', 'claude-opus-5.5', 'antigravity-gemini-4-neon'] as const
export type V3Reviewer = (typeof V3_REVIEWERS)[number]
export type V3Review = {
  reviewerId: V3Reviewer
  itemId: string
  scores: Partial<Record<V3Axis, number>>
  findings: V3Finding[]
  rationale: string
}
export type V3Lane = '2K-standard' | '1K-economy' | 'text-code'
export type V3Lifecycle = 'active' | 'retired' | 'withdrawn'
export type V3Model = {
  family: string
  exactModel: string
  route: { provider: string; modelId: string }
  config: {
    resolution?: '2K' | '1K'
    quality?: 'high'
    complexity?: 'high'
    thinking?: 'provider-default' | 'enabled' | 'high' | 'xhigh'
    outputType?: 'vector'
  }
  tierLane: V3Lane
  lifecycle: V3Lifecycle
  wave: 1 | 2
  tracks: V3Track[]
}
export type V3Charges = {
  officialListPriceUsd: number | null
  actualApiUsageUsd: number | null
  netCashSpendUsd: number | null
}
export type V3Cost = V3Charges & { costPerUsableFigureUsd: number | null }
export type V3Plot = {
  kind: 'bar' | 'line' | 'scatter' | 'forest'
  labels: string[]
  values: number[]
  low?: number[]
  high?: number[]
  ticks: number[]
  axis: string
}
export type V3Graph = {
  causal: boolean
  nodes: { label: string; container?: string }[]
  edges: {
    from: string
    to: string
    label: string
    kind: 'arrow' | 'inhibition' | 'bidirectional' | 'reversible'
    dashed: boolean
  }[]
}
export type V3Patch = { svg: string; targets: Record<string, Record<string, string>> }
export type V3Slot = {
  id: string
  kind: V3Kind
  language: 'en' | 'zh'
  aspectRatio: '16:9' | '4:3' | '1:1'
  quantitative: boolean
  visibility: 'public' | 'private_holdout'
  commitmentHash?: string
}
export type V3Content = {
  title: string
  instruction: string
  rubric: string[]
  anchors: string[]
  source?: 'a' | 'b' | 'c'
  plot?: V3Plot
  graph?: V3Graph
  patch?: V3Patch
  requiredText?: string[]
}
export type V3Case = V3Slot & V3Content
export type V3Objective = { score: number; findings: V3Finding[]; facts: Record<string, unknown> }
export function v3Axes(task: V3Slot) {
  return V3_AXES.filter(
    (axis) =>
      (axis !== 'quantitative_accuracy' || task.quantitative) &&
      (axis !== 'edit_precision_preservation' || task.kind === 'image_edit' || task.kind === 'svg_patch')
  )
}
export function v3TrackIncludes(track: V3Track, kind: V3Kind) {
  return track === 'image_combined'
    ? kind === 'image_generation' || kind === 'image_edit'
    : track === 'vector_code'
      ? V3_SCENARIOS.some((s) => s === kind)
      : track === kind
}
export const V3_OBJECTIVE_WEIGHTS: Record<V3Kind, number> = {
  image_generation: 0.3,
  image_edit: 0.5,
  python_plot: 0.75,
  elk_topology: 0.75,
  native_svg: 0.5,
  svg_patch: 0.75,
}
export const V3_TRACK_WEIGHTS: Record<V3Track, Partial<Record<V3Kind, number>>> = {
  image_generation: { image_generation: 1 },
  image_edit: { image_edit: 1 },
  image_combined: { image_generation: 0.7, image_edit: 0.3 },
  vector_code: { python_plot: 0.25, elk_topology: 0.25, native_svg: 0.25, svg_patch: 0.25 },
}

export type V3PublicFilters = {
  suiteVersion?: 'v3' | 'v2'
  track?: V3Track
  lane?: Exclude<V3Lane, 'text-code'>
  includeRetired?: boolean
}
export type V3PublicQuery = V3PublicFilters &
  (
    | { action: 'benchmarkLeaderboard' | 'benchmarkMethodology' }
    | ({ action: 'benchmarkModelProfile' } & ({ profileId: string } | { modelId: string; provider?: string }))
    | { action: 'benchmarkCaseEvidence'; caseId: string; limit?: number; cursor?: string | null }
  )
