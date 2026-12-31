import { currentExecution } from './stage-thinking.js'

type Policy = {
  workflowRevision?: number
  plusPreset?: { mode: string }
  configurationMode?: string
  retrievalSetting?: string
  figureTypeId?: string
  referenceImages?: unknown[]
}

// Phase 1 executions already have thinking defaults. Only a new admission may
// change the number or order of paid calls in that execution.
export const progressiveWorkflow = (body: Policy) => currentExecution() && body.workflowRevision === 2
const fast = (body: Policy) => body.plusPreset ? body.plusPreset.mode === 'fast' : body.configurationMode === 'simple'

export function topReferences<T extends Record<string, any>>(body: Policy, ranked: T[], limit: number) {
  if (!progressiveWorkflow(body) || !fast(body) || body.retrievalSetting !== 'auto' ||
      !body.figureTypeId || body.referenceImages?.length) return []
  // A compatible topic alone still needs a model decision.
  return ranked.filter(row => row.match?.level === 'exact' && row.match.requestedTypeId === body.figureTypeId)
    .slice(0, Math.min(2, limit))
    .map(row => ({...row, match: {...row.match, selection: 'deterministic_top_k'}}))
}

export function plannerStyle(body: Policy, engine: string) {
  if (!progressiveWorkflow(body) || !(fast(body) || ['plot','elk','mermaid','smiles','graphviz'].includes(engine))) return ''
  return '\nStyle the complete plan in this pass. Follow journalRules and locked project styles first. Specify a restrained accessible palette, consistent strokes and typography, clear hierarchy, aligned panels, whitespace and legible labels at publication size. Preserve exact data, units, symbols and scientific relationships. Use only supported renderer parameters and keep the required output schema unchanged.'
}
