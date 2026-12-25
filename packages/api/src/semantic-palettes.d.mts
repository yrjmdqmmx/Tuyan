export type SemanticPaletteRole = 'categorical' | 'softFill' | 'sequential' | 'diverging' | 'periodic'
export type SemanticPaletteEntry = Readonly<{
  id: string
  role: SemanticPaletteRole
  label: string
  labelZh: string
  colors: readonly string[]
  licenseId: 'BSD-3-Clause' | 'MIT' | 'Apache-2.0' | 'CC0-1.0' | 'LicenseRef-Matplotlib'
  attribution: string
  sourceUrl: string
  cvdSafe: boolean
  zeroAnchor?: true
  midpointHex?: string
  negativeLabel?: string
  positiveLabel?: string
  cyclic?: true
  wrapEndpointHex?: string
}>
export interface SemanticEntityBinding {
  id: string
  label: string
  role: 'categorical' | 'softFill' | 'emphasis' | 'baseline' | 'muted'
  color: string
  lineStyle?: 'solid' | 'dashed' | 'dotted' | 'dashdot'
  marker?: 'circle' | 'square' | 'triangle' | 'diamond' | 'none'
}
export interface ProjectVisualProfile {
  version: 1
  stylePreset?: 'journal' | 'mechanism' | 'minimal' | 'grayscale'
  fontFamily?: 'Noto Sans' | 'Arial' | 'Helvetica' | 'Times New Roman' | 'Liberation Sans' | 'DejaVu Sans'
  widthMm?: number
  minFontPt?: number
  minStrokePt?: number
  panelLabelStyle?: 'bold-lower' | 'bold-upper' | 'lower-paren' | 'upper'
  lockMode?: 'inherit' | 'strict'
  palettes: { categorical: string } & Partial<Record<SemanticPaletteRole, string>>
  entityBindings?: SemanticEntityBinding[]
}

export const SEMANTIC_PALETTE_ROLES: readonly SemanticPaletteRole[]
export const SEMANTIC_PALETTES: readonly SemanticPaletteEntry[]
export function semanticPalette(id: string): SemanticPaletteEntry | undefined
export function legacyPaletteForProfile(profile?: ProjectVisualProfile | null): 'tuyan' | 'okabe_ito' | 'tol_bright' | undefined
type Preset = Readonly<Omit<Required<ProjectVisualProfile>, 'version' | 'lockMode' | 'entityBindings' | 'palettes'> & {
  palettes: Readonly<Record<SemanticPaletteRole, string>>
}>
export const JOURNAL_VISUAL_PRESETS: Readonly<Record<string, Preset>>
export function recommendedVisualProfileForJournal(journalId?: string): Required<ProjectVisualProfile>
export function normalizeProjectVisualProfile(input: unknown): ProjectVisualProfile
export function formatVisualProfilePrompt(profile: ProjectVisualProfile, projectFontFamily?: string):
  Omit<ProjectVisualProfile, 'palettes' | 'fontFamily'> & {
    fontFamily: string
    palettes: Partial<Record<SemanticPaletteRole, Pick<SemanticPaletteEntry, 'id' | 'colors' | 'zeroAnchor' | 'midpointHex' | 'cyclic'> & {wrap?: string}>>
    instructions: string
  }
