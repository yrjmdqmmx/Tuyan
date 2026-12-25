export interface Measurement {
  raw: string;
  value: number;
  unit: string;
  key?: string;
}
export interface CaptionTokens {
  panelLabels: string[];
  symbols: string[];
  units: string[];
  unitNotations: string[];
  measurements: Measurement[];
  abbreviations: string[];
  quantitative: boolean;
}
export interface FigureEvidence extends Partial<CaptionTokens> {
  text?: string;
  title?: string;
  subtitle?: string;
  entityLabels?: string[];
}
export interface CaptionInput {
  figureEvidence?: FigureEvidence;
  journalId?: string;
  methodContent?: string;
}
export interface DraftInput extends CaptionInput {
  figureNumber?: number | string;
  title?: string;
  subtitle?: string;
  existingCaption?: string;
  entityBindings?: (string | {label?: string; name?: string; entity?: string})[];
}
export interface CaptionDraft {
  zh: string;
  en: string;
  journalConvention: {prefix: string; separator: string; recommended: number | null; max: number | null};
  missingEvidence: string[];
  enWordCount: number;
  zhCharCount: number;
}
export interface ConsistencyInput extends CaptionInput {
  captionZh?: string;
  captionEn?: string;
  manuscriptText?: string;
}
export type FindingCode = 'panel_missing_in_caption' | 'panel_missing_in_figure' | 'panel_case_mismatch'
  | 'unit_mismatch' | 'unit_notation_drift' | 'symbol_missing_in_caption' | 'bilingual_symbol_drift'
  | 'abbreviation_undefined' | 'number_conflict' | 'unverified_stat_claim' | 'journal_caption_word_limit' | 'unresolved_placeholder';
export interface CaptionFinding {
  id: string;
  code: FindingCode;
  severity: 'error' | 'warning' | 'info';
  location: 'captionZh' | 'captionEn' | 'manuscriptText' | 'caption';
  expected: string;
  actual: string;
  messageZh: string;
  messageEn: string;
}
export interface ConsistencyReport {
  status: 'pass' | 'warn' | 'fail';
  counts: Record<CaptionFinding['severity'],number>;
  metrics: {enWordCount: number; zhCharCount: number; journalWordLimit: number | null};
  findings: CaptionFinding[];
}
export function extractTokensFromText(text?: string): CaptionTokens;
export function buildBilingualCaptionDraft(input?: DraftInput): CaptionDraft;
export function checkFigureCaptionConsistency(input?: ConsistencyInput): ConsistencyReport;
