// Pure view-state derivation for the generation workbench (no wx, no I/O).
import { resolutionLabel } from '../../utils/aspect-ratios'
import { INFOGRAPHIC_CATEGORIES, PLOT_CATEGORY_ID, type ImageSize, type ProviderId, type RetrievalSetting } from '../../utils/constants'
import { MODEL_CHANNEL_LABELS } from '../../utils/model-presentation'
import { findRegistryModel, type ModelProviderId, type ModelRegistry } from '../../utils/model-registry'
import { providerDefaultRoutes, requiredCreateRouteRoles, type ModelRoutes } from '../../utils/model-routing'
import { buildCreateJobPayload, type UploadedReferenceImage } from '../../utils/payload'
import type { ProviderRegions } from '../../utils/provider-regions'
import type { ReferenceImage } from '../../utils/reference-files'
import { defaultReferenceImageMode, type ReferenceImageMode } from '../../utils/reference-mode'
import { referenceBytesLabel, type activeReferenceUploadPolicy } from '../../utils/reference-upload-policy'

export interface GenerationSettings {
  providerRegions?: ProviderRegions
  configurationMode: 'simple' | 'advanced'
  simpleProvider: ModelProviderId
  modelRoutes: ModelRoutes
  outputFormat: 'png' | 'svg'
  imageSize: string
  aspectRatio: string
  pipelineMode: string
  retrievalSetting: string
  numCandidates: number
  maxCriticRounds: number
}
type Registry = ModelRegistry | null
type ReferencePolicy = ReturnType<typeof activeReferenceUploadPolicy>

export function categoryState(index: number) {
  const category = INFOGRAPHIC_CATEGORIES[index] || INFOGRAPHIC_CATEGORIES[0]
  const isPlotCategory = category.id === PLOT_CATEGORY_ID
  return { categoryIndex: INFOGRAPHIC_CATEGORIES.indexOf(category), categoryLabel: category.label, categoryDescription: category.description, isPlotCategory, libraryTaskName: isPlotCategory ? 'plot' : 'diagram' }
}

export function restoredDraft(draft: Record<string, unknown>, fallback: { methodContent: string; caption: string }) {
  const index = Number(draft.categoryIndex)
  const text = (value: unknown, max: number, otherwise: string) => typeof value === 'string' ? value.slice(0, max) : otherwise
  return {
    ...categoryState(Number.isInteger(index) ? index : 0),
    methodContent: text(draft.methodContent, 12000, fallback.methodContent),
    caption: text(draft.caption, 1000, fallback.caption),
    negativePrompt: text(draft.negativePrompt, 1000, ''),
    inputDirty: draft.inputDirty === true,
  }
}

export function mainModelReadsImages(registry: Registry, settings: GenerationSettings): boolean {
  const route = settings.modelRoutes?.main
  const entry = route ? findRegistryModel(registry, route.accessProvider, route.modelId) : null
  return Boolean(entry && (entry.inputModalities.includes('image') || entry.capabilities.referenceImages === true))
}

export function executionRoles(registry: Registry, settings: GenerationSettings, view: { categoryIndex: number; referenceImages: ReferenceImage[]; referenceImageMode: ReferenceImageMode }) {
  const image = settings.modelRoutes.image
  return requiredCreateRouteRoles({
    modelRoutes: settings.modelRoutes,
    imageRefineMode: findRegistryModel(registry, image.accessProvider, image.modelId)?.capabilities.imageEditMode,
    outputFormat: settings.outputFormat,
    taskName: categoryState(view.categoryIndex).libraryTaskName,
    pipelineMode: settings.pipelineMode,
    retrievalSetting: settings.retrievalSetting,
    imageSize: settings.imageSize,
    referenceImages: view.referenceImages,
    referenceImageMode: view.referenceImageMode,
  }, settings.maxCriticRounds)
}

export interface SubmitView {
  methodContent: string
  caption: string
  negativePrompt: string
  referenceImages: unknown[]
  manualReferenceIds: string[]
  referenceModeCanSubmit: boolean
  referenceSelectionIssue: string
  busy: boolean
}

export function submitState(settings: GenerationSettings, missingProviders: string[], view: SubmitView) {
  const hasManualReferences = settings.configurationMode !== 'advanced' || view.referenceImages.length > 0 || settings.retrievalSetting !== 'manual' || view.manualReferenceIds.length > 0
  const methodReady = view.methodContent.trim().length >= 20
  const captionReady = view.caption.trim().length >= 3
  const canSubmit = Boolean(!missingProviders.length && methodReady && captionReady && view.negativePrompt.length <= 1000 &&
    (settings.outputFormat === 'svg' || settings.imageSize) && hasManualReferences && view.referenceModeCanSubmit && !view.referenceSelectionIssue && !view.busy)
  const submitHint = missingProviders.length
    ? missingProviders.map(provider => (MODEL_CHANNEL_LABELS[provider] || provider) + (provider === 'tokendance' ? ' 未连接账户授权' : ' 缺少 API Key')).join('；')
    : !hasManualReferences ? '请至少选择一个手动参考案例。'
    : !methodReady ? '请填写至少 20 字研究方法。'
    : !captionReady ? '请填写至少 3 字目标图注。'
    : view.referenceSelectionIssue || (!view.referenceModeCanSubmit ? '请检查参考图处理方式。' : '请等待当前操作完成，并检查输出参数。')
  return { canSubmit, submitHint, missingCredentialProvider: missingProviders[0] || '' }
}

export function referenceSummary(policy: ReferencePolicy): string {
  const { platform } = policy
  return `PNG / JPG / WebP / SVG · 最多 ${policy.maxCount} 张 · 单张 ${referenceBytesLabel(platform.maxBytes)}（SVG ${referenceBytesLabel(platform.maxSvgBytes)}）· 合计 ${referenceBytesLabel(platform.maxTotalBytes)}`
}

export interface JobDraft {
  categoryIndex: number
  methodContent: string
  caption: string
  negativePrompt: string
  manualReferenceIds: string[]
  referenceImages: ReferenceImage[]
  referenceImageMode: ReferenceImageMode
}

// Descriptors are validated before any upload; the caller swaps in server-issued ones.
export function createJobPayload(registry: ModelRegistry, settings: GenerationSettings, apiKeys: Record<string, string>, draft: JobDraft) {
  const category = INFOGRAPHIC_CATEGORIES[draft.categoryIndex] || INFOGRAPHIC_CATEGORIES[0]
  const uploadedReferenceImages: UploadedReferenceImage[] = draft.referenceImages.map(image => ({ filename: image.filename, mimeType: image.mimeType, size: image.size, objectKey: '', uploadToken: '' }))
  return buildCreateJobPayload({
    configurationMode: settings.configurationMode,
    providerRegions: settings.providerRegions,
    provider: settings.modelRoutes.main.accessProvider as ProviderId,
    registry,
    modelRoutes: settings.modelRoutes,
    apiKeys,
    categoryId: category.id,
    categoryLabel: category.label,
    methodContent: draft.methodContent,
    caption: draft.caption,
    negativePrompt: draft.negativePrompt,
    outputFormat: settings.outputFormat,
    imageSize: settings.imageSize as ImageSize,
    referenceImageMode: settings.configurationMode === 'advanced' ? draft.referenceImageMode : defaultReferenceImageMode(mainModelReadsImages(registry, settings)),
    uploadedReferenceImages,
    pipelineMode: settings.pipelineMode,
    retrievalSetting: settings.retrievalSetting as RetrievalSetting,
    manualReferenceIds: draft.manualReferenceIds,
    aspectRatio: settings.aspectRatio,
    numCandidates: settings.numCandidates,
    maxCriticRounds: settings.maxCriticRounds,
  })
}

export function defaultGenerationSettings(registry: ModelRegistry): GenerationSettings {
  const simpleProvider: ModelProviderId = registry.providers.tokendance ? 'tokendance' : 'bailian'
  const routes = providerDefaultRoutes(simpleProvider, registry)
  const resolutions = findRegistryModel(registry, routes.image.accessProvider, routes.image.modelId)?.capabilities.resolutions as string[] | undefined
  return {
    configurationMode: 'simple',
    simpleProvider,
    modelRoutes: routes,
    outputFormat: 'png',
    imageSize: resolutions?.includes('1K') ? '1K' : resolutions?.[0] || '',
    aspectRatio: 'auto',
    pipelineMode: 'planner_critic',
    retrievalSetting: 'none',
    numCandidates: 1,
    maxCriticRounds: 1,
  }
}

const PIPELINE_LABELS: Record<string, string> = { planner_critic: '规划器 + 评审器', full: '完整流程', vanilla: '基础生成' }
const RETRIEVAL_LABELS: Record<string, string> = { none: '不检索', auto: '自动检索', random: '随机参考', manual: '手动参考' }

export function settingsSummary(settings: GenerationSettings, registry: Registry) {
  const routes = settings.modelRoutes
  const label = (role: 'main' | 'image' | 'vision') => findRegistryModel(registry, routes[role].accessProvider, routes[role].modelId)?.label || routes[role].modelId
  const textRoute = routes.main.accessProvider === routes.vision.accessProvider && routes.main.modelId === routes.vision.modelId ? `主 / 识图 ${label('main')}` : `主 ${label('main')} · 识图 ${label('vision')}`
  return {
    settingsSummary: `图像 ${label('image')} · ${textRoute}`,
    settingsSummaryDetails: [
      `${settings.aspectRatio === 'auto' ? '自动比例' : settings.aspectRatio} · ${settings.outputFormat.toUpperCase()}${settings.outputFormat === 'png' ? ` · ${resolutionLabel(settings.imageSize)}` : ''}`,
      `${PIPELINE_LABELS[settings.pipelineMode] || settings.pipelineMode} · ${RETRIEVAL_LABELS[settings.retrievalSetting] || settings.retrievalSetting}`,
      `${settings.numCandidates} 张候选 · ${settings.maxCriticRounds} 轮评审`,
    ],
  }
}
