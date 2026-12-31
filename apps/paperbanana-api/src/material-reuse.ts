import { MATERIAL_TOOL_PROTOCOL } from './material-agent.js'

// Only a completed, server-bound read from this task can cover a review.
// Partial page coverage and limitations remain visible to the reviewer.
export function canReuseMaterialRead(context: any, files: {id: string}[], phase: string): boolean {
  const source = phase === 'refine-review' ? 'refine-understanding'
    : /^(png|svg)-review-\d+-\d+$/.test(phase) ? 'input-understanding' : undefined
  if (!source || context?.phase !== source || context.protocol !== MATERIAL_TOOL_PROTOCOL ||
      context.sourceBinding !== 'tool-locations-v1' || !context.evidence?.trim() ||
      !Array.isArray(context.unreadFiles) || context.unreadFiles.length ||
      !Array.isArray(context.records) || !Array.isArray(context.usedRecordIds) ||
      !Array.isArray(context.claims) || !context.claims.length || !files.length) return false
  const reads = context.records.filter((r: any) => ['read','render'].includes(r.operation?.op) && r.recordId)
  const covered = new Set(reads.map((r: any) => r.materialId))
  if (covered.size !== files.length || !files.every(f => covered.has(f.id))) return false
  return context.claims.every((c: any) => c.text?.trim() && Array.isArray(c.sources) && c.sources.length &&
    c.sources.every((s: any) => context.usedRecordIds.includes(s.recordId) &&
      reads.some((r: any) => r.recordId === s.recordId && r.materialId === s.materialId)))
}
