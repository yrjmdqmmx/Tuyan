import { AsyncLocalStorage } from 'node:async_hooks'
import { compileThinkingSelection, selectionThinkingProfile } from '../../../packages/api/src/thinking.js'
import type { ThinkingSelection, ThinkingSnapshotRole, ThinkingConfiguration, ThinkingSnapshot } from '../../../packages/types/src/thinking.js'

type Role = 'main' | 'vision'
type Identity = Omit<ThinkingSelection, 'options'>
type Settings = { plusPreset?: unknown; thinkingConfig?: ThinkingConfiguration; thinkingSnapshot?: ThinkingSnapshot }
const budgets: Record<string, number> = {
  reference_selection: 512, reference_analysis: 512, observation: 512, material_read: 512,
  styling: 1024, review: 1024, planning: 2048, code: 4096, svg: 4096, rendering: 4096,
}

export function stageThinking(body: Settings, identity: Identity, role: Role, stage: string) {
  const budget = budgets[stage]
  if (!budget || body.plusPreset || Object.keys(body.thinkingConfig?.roles[role]?.options ?? {}).length ||
      Object.keys(body.thinkingSnapshot?.roles[role]?.options ?? {}).length) return
  const profile = selectionThinkingProfile(identity, role)
  if (profile?.status !== 'supported') return
  const control = (key: string) => profile.controls.find((item: any) => item.key === key)
  const mode = control('mode'), limit = control('budget'), effort = control('effort')
  // Do not enable a disabled, opt-in, or adaptive-only reasoning mode.
  if (limit?.default === 0 || [mode?.default,effort?.default].some(v =>
    [false, 'disabled', 'none', 'off'].includes(typeof v === 'string' ? v.toLowerCase() : v))) return
  const options: ThinkingSelection['options'] = {}
  if (limit?.type === 'integer' && !profile.budgetRequiresEnabled && mode?.default !== 'adaptive') {
    options.budget = Math.min(limit.max, limit.default > 0 ? limit.default : Infinity, Math.max(limit.min, budget))
  } else if (effort?.type === 'enum') {
    const values = effort.values.map((v: any) => v?.value ?? v)
    const order = budget === 512 ? ['minimal','low','medium','high']
      : budget <= 1024 ? ['medium','low','minimal','high'] : ['medium','high','low','minimal']
    const value = order.find(v => values.includes(v))
    if (!value) return
    const ranking = ['minimal','low','medium','high','xhigh','max']
    const baseline = ranking.indexOf(effort.default)
    // A ceiling must never raise the provider's lower default.
    options.effort = baseline >= 0 && baseline < ranking.indexOf(value) ? effort.default : value
  } else return
  if (mode?.default === true || mode?.default === 'enabled') options.mode = mode.default
  try { return compileThinkingSelection({ ...identity, options }, role) }
  catch (error: any) {
    if (error.name !== 'ThinkingConfigValidationError') throw error
    // A verified control can still have incompatible mode/effort combinations.
    return undefined
  }
}

// Frozen in the encrypted admission snapshot. No field on old tasks means
// historical prompts, rasters and paid-call digests must remain unchanged.
export type StageDefaults = Partial<Record<Role, Record<number, ThinkingSnapshotRole>>>
export function stageDefaults(body: Settings, identities: Partial<Record<Role, Identity>>): StageDefaults {
  const result: StageDefaults = {}
  for (const role of ['main', 'vision'] as const) {
    const identity = identities[role]
    if (!identity) continue
    for (const stage of ['observation','review','planning','code']) {
      const snapshot = stageThinking(body, identity, role, stage)
      if (snapshot) (result[role] ??= {})[budgets[stage]] = snapshot
    }
  }
  return result
}

const execution = new AsyncLocalStorage<StageDefaults | null>()
const phase = new AsyncLocalStorage<string>()
const selected = new AsyncLocalStorage<ThinkingSnapshotRole>()
export const withExecutionDefaults = <T>(defaults: StageDefaults | undefined, run: () => T) => execution.run(defaults ?? null, run)
export const currentExecution = () => execution.getStore() !== null
export const inThinkingStage = <T>(stage: string, run: () => T) => phase.run(stage, run)
export const activeStageThinking = () => selected.getStore()
export function withTextThinking<T>(role: Role, provider: string, model: string, run: () => T) {
  const stage = phase.getStore() || ''
  const snapshot = execution.getStore()?.[role]?.[budgets[stage === 'review' && role === 'vision' ? 'observation' : stage]]
  if (!snapshot || snapshot.provider !== provider || snapshot.modelId !== model) return run()
  return selected.run(snapshot, run)
}
