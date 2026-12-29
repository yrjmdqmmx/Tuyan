export interface JobImageUrls {
  url: string;
  thumbUrl?: string;
}

export type WorkspaceResultDelivery =
  | ({ delivery: 'url'; format: 'png' | 'svg'; expiresAt: string; size: number } & JobImageUrls)
  | { delivery: 'inline'; format: 'png' | 'svg'; base64: string; size?: number };

export type ActiveClientPlatform = "web";
export type HistoricalClientPlatform = ActiveClientPlatform | "miniprogram" | "desktop" | "android" | "ios" | "windows" | "macos" | "harmony";
/** Compatible with stored jobs from current and retired clients. */
export type PaperBananaClientPlatform = HistoricalClientPlatform;

export type { ImageSizeContract, ResolvedImageSize } from './image-size-contract.js'

export type { RefineInputs, RefineControls, RefineInputMetadata, AuditedProviderCallRecord, ProviderMoney, ProviderPublicPrice } from './refine.js'

export type { ProviderRegions } from './provider-regions.js'

export { MODEL_CHANNEL_LABELS, orderModelChannels, modelVersionLabel, modelVersionDetail, normalizeModelVersion, modelLifecycleLabel, modelDeveloper, modelDeveloperName, modelDeveloperAliases, presentRegistryModel, sortModelsNewestFirst } from './model-presentation.js'
export { buildAspectRatioOptions, normalizeSelectedAspectRatio } from './aspect-ratios.js'

/** TokenDance API v1. Wallet amounts are integer microyuan; payment amounts integer yuan. */
export interface TokenDanceConnection { available: boolean; connected: boolean; connectedAt: string | null; appUrl: 'https://www.paperbanana.asia/'; remoteRevokeSupported: false }
export interface TokenDanceWallet { balance: number; credits: number; credits_used: number; unit: 'microyuan'; microyuanPerYuan: 1000000; keyLimit: null; keyLimitStatus: 'not_available' }
export interface TokenDancePayment { id: string; amount: number; status: 'pending' | 'paid' | 'closed' | 'failed' | 'refunded'; payment_url?: string; alipay_url?: string; expired_at: number; created_at: number; paid_at?: number }
export interface ProviderJobRecovery { channel: string; canResume: boolean; action: 'top_up_balance' | 'reauthorize_api_key' | 'api_key_quota' | 'rate_limit' | 'retry_request' | 'review_request' | 'resume' | 'change_input' | 'check_request'; message: string; retryAt?: string; expiresAt?: string }
export interface TokenDanceCallRecord { channel: 'tokendance'; requestedModel: string; actualModel: string | null; requestId: string | null; protocol: string; supplier: null; routing: 'selected-model-auto-provider' }

export type ProviderCallRecord = TokenDanceCallRecord | import('./refine.js').AuditedProviderCallRecord | {channel:'custom'; model:string; protocol:string; status:'succeeded'; billingStatus:'unconfirmed'}

/** Recent recharge attempts, newest first; amount is integer yuan, timestamps ISO 8601. */
export interface TokenDancePaymentAttempt { attemptId: string; amount: number; state: string; createdAt?: string; checkedAt?: string; session?: TokenDancePayment }

/** Optional custom routes use the strict, versioned BYOK descriptor. Existing preset routes remain unchanged. */
export type { UniversalRoute, UniversalCustomConfig, UniversalProtocol, UniversalInputLimits, UniversalOutputLimits, UniversalLimitPolicy, UniversalCatalogMetadata } from '../../api/src/universal-api.js'

export type { ModelVersion } from './model-presentation.js'

export type { ThinkingOptions, ThinkingSelection, ThinkingConfiguration, ThinkingSnapshot, ThinkingSnapshotRole } from './thinking.js'

export type { VisionMode, CandidateReview, CandidateProgress, WorkflowSettings } from './workflow.js'
export type { ModelSpecifications, SpecificationSupport } from './model-specifications.js'

export type { FigureStyle, FigureStyleToken, FigureStylePreset, FigureNodeRole, FigureArrowKind } from '../../figure-taxonomy/src/figure-style.js'
export { normalizeFigureStyle, figureStyleForRequest, resolveFigureStyle, createFigureStyleToken,
  FIGURE_STYLE_PRESETS, FIGURE_NODE_ROLES, FIGURE_ARROW_KINDS } from '../../figure-taxonomy/src/figure-style.js'
export type { FigureRequest } from "./figure-taxonomy.js"
export type * from './figure-p2.js'

export type { BailianWorkspace } from '../../api/src/bailian-workspace.js'

export type VectorEngine = 'auto' | 'plot' | 'elk' | 'graphviz' | 'mermaid' | 'smiles' | 'recraft' | 'llm-svg'
export interface VectorJobMetadata {
  readonly vectorEngineUsed?: string
  readonly vectorInputSyntax?: 'mermaid'
  readonly sourceCode?: {language:'python' | 'dot' | 'mermaid' | 'tikz' | 'smiles' | 'elk-json'; content:string; filename?:string}
  readonly layeredDocument?: LayeredFigureDocument
  readonly layoutEvidence?: import('./figure-p2.js').LayoutEvidence
}
export interface LayeredFigureLayer {
  id: string
  name: string
  kind: 'svg' | 'raster' | 'text' | 'group'
  semanticRole?: 'background' | 'axes' | 'data' | 'shapes' | 'connectors' | 'labels' | 'annotations' | 'panel' | 'custom'
  visible: boolean
  locked: boolean
  opacity: number
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  zIndex: number
  svgContent?: string
  imageBase64?: string
  imageMimeType?: 'image/png'
  metadata?: Record<string, unknown>
}

export interface LayeredFigureDocument {
  schemaVersion: 1
  width: number
  height: number
  unit?: 'px' | 'mm'
  background?: string
  layers: LayeredFigureLayer[]
}

export type LayeringMode = 'text-extract' | 'diagram-vectorize' | 'ai-rgba-layers'
export interface DecomposeImageLayersResponse {
  code:0
  mode:LayeringMode
  layeredDocument:LayeredFigureDocument
  degradations:string[]
  warnings:string[]
}
export interface PatchSvgElementsResponse {
  code:0
  mode:'operations'|'replacements'
  appliedOps?:number
  warnings?:string[]
  svg:string
  patchedIds:string[]
  summary:string
}
export type FigureExportFormat = 'svg' | 'png' | 'tiff' | 'pdf' | 'eps' | 'pptx'
export type FigureExportSource =
  | {kind: 'svg'; svg: string}
  | {kind: 'png'; pngBase64: string}
  | {kind: 'layered'; layeredDocument: LayeredFigureDocument}

export type FigureSourceRequest = (
  | {source: FigureExportSource}
  | {svg: string} | {pngBase64: string} | {layeredDocument: LayeredFigureDocument}
  | {jobId: string; candidateId: number} | {resultId: string}
)
export type ExportFigureRequest = FigureSourceRequest & {
  format: FigureExportFormat | 'jpeg' | 'jpg'
  watermarkMode?: 'explicit' | 'none'
  confirmedNoWatermark?: boolean
  widthMm?: number
  heightMm?: number
  dpi?: 300 | 600
  background?: 'white' | 'transparent'
  slideLayout?: 'fit' | '16:9' | '4:3'
  /** Only opt in to non-uniform scaling for an explicitly sized canvas. */
  stretch?: boolean
  journalSelection?: JournalSelection | null
  journalId?: string
  preserveNativePixels?: boolean
}
export interface FigurePixelFacts {
  nativeWidth: number | null
  nativeHeight: number | null
  exportedWidth: number
  exportedHeight: number
  resampled: boolean
  effectiveDpi: number
  sha256: string
}
export interface JournalExportReport {
  schema: number
  checkedAt: string
  journal: string
  ruleVersion: string
  selection: JournalSelection
  sourceSha256: string
  exportSha256: string
  facts: {
    format: string
    width: number
    height: number
    widthMm: number
    heightMm: number | null
    effectiveDpi: number | null
    size: number
    [key: string]: unknown
  }
  conversions: string[]
  checks: PreflightCheckItem[]
  policy: PreflightFigureResponse['policy']
  sources: JournalSource[]
  notice: string
}
export interface ExportFigureResponse {
  watermarkMode?: 'explicit'
  file: {filename: string; mimeType: string; base64: string}
  widthMm: number
  heightMm: number
  degradations: string[]
  pixelFacts?: FigurePixelFacts
  journalReport?: JournalExportReport
}

import type { JournalSelection, JournalAiPolicy, JournalSource } from '../../api/src/journal-rules.js'
import type { JournalCheckMode, EffectiveJournalSpecs, ResolvedJournalSpecs } from '../../api/src/journal-specs.js'
export type { JournalSelection, JournalCheckMode }

export type PaperProjectKind = 'paper' | 'grant' | 'thesis' | 'poster' | 'other'
export type { ProjectVisualProfile, SemanticEntityBinding, SemanticPaletteRole, SemanticPaletteEntry } from '../../api/src/semantic-palettes.mjs'
export interface PaperProject {
  visualProfile?: import('../../api/src/semantic-palettes.mjs').ProjectVisualProfile
  id: string
  title: string
  kind?: PaperProjectKind
  journalSelection?: JournalSelection
  paletteId?: import('../../api/src/publication-palettes.mjs').PublicationPaletteId | 'okabe-ito' | 'tol-bright'
  fontFamily?: 'Noto Sans' | 'Arial' | 'Helvetica' | 'Times New Roman' | 'Liberation Sans' | 'DejaVu Sans'
  widthMm?: number
  figureOrder?: string[]
  createdAt: number
  updatedAt: number
}

export type ColorblindMode = 'normal' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia'
export interface PreflightAutoFixOptions {
  scaleMinFontPt?: number
  minStrokePt?: number
  whiteBackground?: boolean
}
export type PreflightFigureRequest = FigureSourceRequest &
  Partial<Pick<JournalSelection, 'widthMm' | 'stage' | 'purpose' | 'contentType' | 'rasterKind'>> & {
    journalSelection?: JournalSelection | null
    journalId?: string
    checkMode?: JournalCheckMode
    autoFix?: PreflightAutoFixOptions
  }
export interface PreflightCheckItem {
  id: string
  field: string
  status: 'checked' | 'unmet' | 'uncheckable' | 'pending'
  text: string
  requirement: string
  sourceIds: string[]
  sourceStage?: JournalSelection['stage']
  advisoryInCurrentStage?: boolean
}
export interface PreflightColorPair {
  a: string
  b: string
  cvd: 'protanopia' | 'deuteranopia' | 'tritanopia'
  normalDeltaE: number
  simulatedDeltaE: number
}
export interface PreflightFix {
  id: string
  kind:
    | 'scale-min-font'
    | 'widen-thin-strokes'
    | 'flatten-white-background'
    | 'export-tiff-300dpi'
    | 'export-pdf-vector'
    | 'switch-palette'
  label: string
  description: string
  autoApplicable: boolean
}
export interface PreflightSummary {
  /** Pairs of text runs that may newly overlap after enlarging text. */
  textOverlapWarnings?: string[]
  widthMm: number
  heightMm: number
  typography: {
    textCount: number
    minFontPt: number | null
    maxFontPt: number | null
    fontFamilies: string[]
    smallTextCount: number
    minRequiredPt: number
  }
  strokes: {
    strokedCount: number
    minStrokePt: number | null
    thinStrokeCount: number
    minRequiredPt: number
  }
  embeddedRasterMinDpi: number | null
  panelLabels: { labels: string[]; consistent: boolean }
  hasWhiteBackground: boolean | null
  colorblind: {
    status: 'pass' | 'warn' | 'fail'
    sampledColors: string[]
    confusablePairs: PreflightColorPair[]
    recommendedPalette: 'okabe_ito'
  }
  checks: PreflightCheckItem[]
}
export interface PreflightResolvedSpecs extends EffectiveJournalSpecs {
  sourceStage: JournalSelection['stage']
  sourceStages: ResolvedJournalSpecs['sourceStages']
  advisoryInCurrentStage: boolean
}
export interface PreflightFigureResponse extends PreflightSummary {
  resolvedSpecs?: PreflightResolvedSpecs
  code: 0
  journalSelection: JournalSelection | null
  policy: Array<{
    code: string
    blocking: boolean
    kind: string
    text: string
    operation?: JournalAiPolicy['operation']
    sourceIds?: string[]
  }>
  notice: string
  fixes: PreflightFix[]
  fixedSvg?: string
  fixedLayeredDocument?: LayeredFigureDocument
  appliedFixes?: string[]
  afterSummary?: PreflightSummary
}

export type SubscriptionTier = 'free' | 'plus' | 'pro' | 'max' | 'ultra'
export type TierEntitlements = Readonly<{
  tier: SubscriptionTier
  managedModes: readonly ('fast' | 'balanced' | 'extreme')[]
  maxCandidates: number
  maxReviewRounds: number
  allowedImageSizes: readonly ('1K' | '2K' | '4K')[]
  exportFormats: readonly FigureExportFormat[]
  maxExportDpi: 300 | 600
  allJournals: boolean
  allowedJournalIds: readonly string[] | null
  journalStyleCards: boolean
  allPublicationPalettes: boolean
  allowedPublicationPaletteIds: readonly string[] | null
  allSemanticPalettes: boolean
  allowedSemanticPaletteIds: readonly string[] | null
  maxProjects: number
  maxSyncedTasks: number
  panelComposer: boolean
  projectEntityLock: boolean
  bilingualCaptionCheck: boolean
  allInfographicTemplates: boolean
  allowedInfographicTemplateIds: readonly string[] | null
  scientificIconMode: 'starter' | 'half' | 'all'
}>

export type TierEntitlementErrorCode = 'TIER_ENTITLEMENT_REQUIRED'
export interface TierEntitlementError {
  code: TierEntitlementErrorCode | 403
  businessCode: TierEntitlementErrorCode
  error: string
  feature: string
  currentTier: SubscriptionTier
  requiredTier: 'plus' | 'pro' | 'max'
  requestState: 'not_sent'
}
