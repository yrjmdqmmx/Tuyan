import { defaultJournalSelection, journalError, journalSnapshot, type JournalSelection } from '../../../packages/api/src/journal-rules.js'

// Only rebuild trusted, versioned definitions. A client-supplied profile, rule
// set, or operation cannot change the publisher policies or asset provenance.
type JournalInput = {
  journalSelection?: JournalSelection | null
  journalId?: string
  widthMm?: number
} & Partial<Pick<JournalSelection, 'stage'|'purpose'|'contentType'|'rasterKind'>>

export function figureJournalSnapshot(input: JournalInput) {
  if (input.journalSelection != null && input.journalId !== undefined) journalError('Select one journal')
  if (input.journalSelection == null && input.journalId === undefined) return null
  if (input.widthMm !== undefined && (!Number.isFinite(input.widthMm) || input.widthMm < 10 || input.widthMm > 1000))
    journalError('Invalid journal width (10–1000 mm)')
  if (input.journalSelection != null) {
    const snapshot = journalSnapshot(input.journalSelection)!
    if (input.widthMm !== undefined) {
      // An explicit final placement must override the saved default for both
      // the measurement and the report, without changing the caller's object.
      snapshot.selection.widthMm = input.widthMm
    }
    return snapshot
  }
  if (input.journalId === undefined) return null
  const base = defaultJournalSelection(input.journalId)
  if (!base) journalError('Unknown journal')
  const fields = ['stage','purpose','widthMm','rasterKind','contentType'] as const
  return journalSnapshot({
    ...base, ...Object.fromEntries(fields.filter(k => input[k] !== undefined).map(k => [k,input[k]]))
  })
}
