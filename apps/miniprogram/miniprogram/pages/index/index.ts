import { readUiSettings, saveUiSettings } from '../../utils/ui-settings'
import { hasTokenDanceConnection, openTokenDance, refreshTokenDanceConnection, rememberWorkPage } from '../../utils/tokendance'
import { activeReferenceUploadPolicy, referenceUploadSelectionError, referencePolicyHint, referenceProcessingHint } from '../../utils/reference-upload-policy'
import { selectRegionApiKeys } from '../../utils/provider-regions'
import { formatError, requestHealth, requestJson, uploadReferenceFile } from '../../utils/api'
import {
  INFOGRAPHIC_CATEGORIES,
  MANUAL_REFERENCE_LIMIT,
  PLOT_NOTE,
  PROVIDERS,
  QUICK_START_EXAMPLES,
  REFERENCE_IMAGE_MODES,
  STATUS_LABELS,
  mainModelCanReadImages,
  readDatasetBoolean,
} from '../../utils/constants'
import { appendLocalJob, normalizeJob, toCurrentJobSummary, type Job } from '../../utils/jobs'
import { downloadShareFile, saveImageToAlbum } from '../../utils/media'
import type { UploadedReferenceImage } from '../../utils/payload'
import { getApiKeys, replaceApiKeys } from '../../utils/api-keys'
import { attachFeaturedTemplateImages, FEATURED_TEMPLATES, featuredTemplateRequest, type FeaturedTemplate } from '../../utils/featured-templates'
import { findRegistryModel } from '../../utils/model-registry'
import { getModelRegistryState, loadModelRegistry, subscribeModelRegistry, type ModelRegistryState } from '../../utils/model-registry-store'
import { uniqueProvidersForRoles } from '../../utils/model-routing'
import type { ReferenceImage } from '../../utils/reference-files'
import { buildReferenceModeState, defaultReferenceImageMode, normalizeReferenceImageMode } from '../../utils/reference-mode'
import { getCurrentUser, isSessionChecked, subscribeSession } from '../../utils/session'
import {
  categoryState,
  createJobPayload,
  defaultGenerationSettings,
  executionRoles,
  mainModelReadsImages,
  referenceSummary,
  restoredDraft,
  settingsSummary,
  submitState,
  type GenerationSettings,
} from './index-helpers'
import { acceptImage, acceptSvg, precheckImage } from './index-references'

interface ReferenceUpload {
  filename?: string
  clientId: string
  objectKey: string
  uploadUrl: string
  uploadToken: string
  expiresAt?: number
  mimeType: string
  size: number
}

const DRAFT_STORAGE_KEY = 'paperbanana_mini_draft'
const DEFAULT_MAIN_READS_IMAGES = mainModelCanReadImages(PROVIDERS[0].id, PROVIDERS[0].mainModel)

Component({
  data: {
    emptyObject: {},
    settingsPurpose: 'create',
    optimizationBusy: false, optimizationInputs: {} as Record<string, string>,
    logoSrc: '/images/logo.png',
    isAdvancedMode: false,
    retrievalSetting: 'none',
    manualReferenceIds: [] as string[],
    showReferenceLibrary: false,
    libraryTaskName: 'diagram',
    referenceImageModeOptions: REFERENCE_IMAGE_MODES,
    referenceImageMode: defaultReferenceImageMode(DEFAULT_MAIN_READS_IMAGES),
    referenceImages: [] as ReferenceImage[],
    referenceCanAddImage: true,
    referenceLimitHint: '', referenceSummary: '', referenceDetailsOpen: false,
    referenceProcessingHint: '',
    referenceSelectionIssue: '',
    referenceModeNote: '',
    referenceModeCanSubmit: true,
    referenceNeedsVisionModel: false,
    shouldShowReferenceModeSelector: false,
    canSelectMainModelDirect: DEFAULT_MAIN_READS_IMAGES,
    referenceUploadError: '',
    isUploadingReferences: false,
    isInspectingReferences: false,
    categories: INFOGRAPHIC_CATEGORIES,
    categoryIndex: 0,
    categoryLabel: INFOGRAPHIC_CATEGORIES[0].label,
    categoryDescription: INFOGRAPHIC_CATEGORIES[0].description,
    isPlotCategory: false,
    plotNote: PLOT_NOTE,
    methodContent: QUICK_START_EXAMPLES[0].methodContent,
    caption: QUICK_START_EXAMPLES[0].caption,
    featuredTemplates: attachFeaturedTemplateImages([]),
    featuredTemplatesLoading: true,
    registryReady: false,
    registryVersion: '等待服务端目录',
    registryError: '',
    settings: {} as GenerationSettings | Record<string, never>,
    settingsSummary: '正在读取服务端默认路线…',
    settingsSummaryDetails: [] as string[],
    showGenerationSettings: false,
    apiKeysForSheet: {} as Record<string, string>,
    settingsExecutionRoles: [] as string[],
    negativePrompt: '',
    inputDirty: false,
    healthText: '检测中',
    healthOk: false,
    healthChecked: false,
    canSubmit: false, submitHint: '', missingCredentialProvider: '', credentialFocusProvider: '', editingInput: false, templateConfirmOpen: false, optimizationOpen: false, libraryDetailOpen: false,
    isSubmitting: false,
    currentJobId: '',
    job: null as Job | null,
    error: '',
    statusLabel: '',
    resultImages: [] as Job['result_images'],
    currentUserEmail: '',
    isLoggedIn: false,
    isAuthChecking: true,
    showAuthPanel: false,
    showFeedbackPanel: false,
  },

  lifetimes: {
    attached() {
      this.ownerId = getCurrentUser()?.id || ''
      this.ownerEpoch = 0
      this.isPageVisible = true
      this.restoreDraft()
      this.unsubscribeSession = subscribeSession((user) => {
        if (this.ownerId !== (user?.id || '')) {
          this.ownerId = user?.id || ''; this.ownerEpoch++
          this.stopPolling()
          this.setData({ currentJobId: '', job: null, resultImages: [], statusLabel: '', error: '', referenceImages: [], referenceUploadError: '', isSubmitting: false, isUploadingReferences: false, isInspectingReferences: false, apiKeysForSheet: {}, showGenerationSettings: false })
        }
        this.setData({
          isLoggedIn: Boolean(user),
          currentUserEmail: user ? user.email : '',
          isAuthChecking: false,
        })
        this.refreshCanSubmit()
        if (user && this.isPageVisible) void refreshTokenDanceConnection().then(() => this.refreshCanSubmit())
      })
      const user = getCurrentUser()
      this.setData({
        isLoggedIn: Boolean(user),
        currentUserEmail: user ? user.email : '',
        isAuthChecking: !isSessionChecked(),
      })
      this.refreshCanSubmit()
      this.checkHealth()
      this.unsubscribeRegistry = subscribeModelRegistry((state) => this.applyRegistryState(state))
      void loadModelRegistry()
      void this.loadFeaturedTemplates()
    },
    detached() {
      this.ownerEpoch++; this.detached = true
      this.stopPolling()
      if (this.draftTimer) clearTimeout(this.draftTimer)
      this.persistDraft()
      this.unsubscribeSession?.()
      this.unsubscribeRegistry?.()
    },
  },

  pageLifetimes: {
    show() { rememberWorkPage('/pages/index/index');
      void refreshTokenDanceConnection().then(() => this.refreshCanSubmit())
      this.isPageVisible = true
      // tabBar 页不销毁：回到本页时若任务未到终态则恢复轮询
      if (this.pollingTimer) return
      const status = this.data.job ? this.data.job.status : ''
      if (this.data.currentJobId && status !== 'succeeded' && status !== 'failed') {
        this.startPolling(this.data.currentJobId)
      }
    },
    hide() {
      this.isPageVisible = false
      this.stopPolling()
    },
  },

  methods: {
    openTokenDance,
    restoreDraft() {
      try {
        const draft = wx.getStorageSync(DRAFT_STORAGE_KEY) as Record<string, unknown>
        if (!draft || typeof draft !== 'object') return
        this.setData(restoredDraft(draft, this.data))
      } catch { /* 损坏草稿忽略 */ }
    },
    schedulePersistDraft() {
      if (this.draftTimer) clearTimeout(this.draftTimer)
      this.draftTimer = setTimeout(() => this.persistDraft(), 300)
    },
    persistDraft() {
      wx.setStorageSync(DRAFT_STORAGE_KEY, { categoryIndex: this.data.categoryIndex, methodContent: this.data.methodContent, caption: this.data.caption, negativePrompt: this.data.negativePrompt, inputDirty: this.data.inputDirty })
    },
    applyRegistryState(state: ModelRegistryState) {
      if (!state.registry) {
        this.setData({ registryReady: false, registryVersion: '目录不可用', registryError: state.error })
        this.refreshCanSubmit()
        return
      }
      const current = this.data.settings as GenerationSettings
      const settings = current.modelRoutes ? current : readUiSettings('create', defaultGenerationSettings(state.registry))
      this.setData({
        registryReady: true,
        registryVersion: state.registry.registryVersion,
        registryError: state.error,
        settings,
        ...settingsSummary(settings, state.registry),
      })
      this.syncSettingsView(settings)
      this.refreshCanSubmit()
      this.schedulePersistDraft()
    },

    async retryRegistry() { await loadModelRegistry(true) },

    async loadFeaturedTemplates() {
      this.setData({ featuredTemplatesLoading: true })
      try {
        const response = await requestJson<{ references?: unknown[] }>({ action: 'referenceLibrary', ...featuredTemplateRequest() }, { auth: false })
        this.setData({ featuredTemplates: attachFeaturedTemplateImages(response.references || []), featuredTemplatesLoading: false })
      } catch {
        this.setData({ featuredTemplates: attachFeaturedTemplateImages([]), featuredTemplatesLoading: false })
      }
    },

    openGenerationSettings() {
      if (!this.data.registryReady) {
        wx.showToast({ title: '模型目录不可用', icon: 'none' })
        return
      }
      const settings = this.data.settings as GenerationSettings
      this.setData({ settingsPurpose: 'create', showGenerationSettings: true, apiKeysForSheet: getApiKeys(), settingsExecutionRoles: executionRoles(getModelRegistryState().registry, settings, this.data) })
    },

    closeGenerationSettings() { this.setData({ showGenerationSettings: false, credentialFocusProvider: '', apiKeysForSheet: {} }) },

    saveGenerationSettings(event: WechatMiniprogram.CustomEvent<{ settings: GenerationSettings; apiKeys: Record<string, string>; manualReferenceIds: string[] }>) {
      const settings = event.detail.settings
      replaceApiKeys(event.detail.apiKeys)
      const manualReferenceIds = settings.retrievalSetting === 'manual' ? event.detail.manualReferenceIds || [] : []
      if (this.data.referenceImages.length && settings.retrievalSetting !== 'none') settings.retrievalSetting = 'none'
      this.setData({
        settings,
        ...settingsSummary(settings, getModelRegistryState().registry),
        manualReferenceIds: settings.retrievalSetting === 'manual' ? manualReferenceIds : [],
        showGenerationSettings: false, credentialFocusProvider: '',
        apiKeysForSheet: {},
      })
      saveUiSettings('create', settings)
      this.syncSettingsView(settings)
      this.refreshCanSubmit()
    },

    toggleReferenceDetails() { this.setData({ referenceDetailsOpen: !this.data.referenceDetailsOpen }) },
    syncSettingsView(settings: GenerationSettings) {
      this.setData({
        isAdvancedMode: settings.configurationMode === 'advanced',
        retrievalSetting: settings.retrievalSetting,
        showReferenceLibrary: settings.retrievalSetting === 'manual' && this.data.referenceImages.length === 0,
      })
      this.refreshReferenceModeState()
    },

    onFeaturedTemplateApply(event: WechatMiniprogram.CustomEvent<{ id: string }>) {
      const template = FEATURED_TEMPLATES.find((item) => item.id === event.detail.id)
      if (!template) return
      if (!this.data.inputDirty) {
        this.applyFeaturedTemplate(template)
        return
      }
      this.setData({templateConfirmOpen: true})
      wx.showModal({
        title: '替换当前内容？',
        content: '你已经修改了类别、方法、图注或负向提示词。套用模板会替换这些内容。',
        confirmText: '继续套用',
        success: (result) => { if (result.confirm) this.applyFeaturedTemplate(template) },
        complete: () => this.setData({templateConfirmOpen: false}),
      })
    },

    applyFeaturedTemplate(template: FeaturedTemplate) {
      this.setData({
        ...categoryState(INFOGRAPHIC_CATEGORIES.findIndex((item) => item.id === template.category)),
        methodContent: template.methodContent, caption: template.caption, negativePrompt: template.negativePrompt,
        inputDirty: false, manualReferenceIds: [],
      })
      this.refreshCanSubmit()
      this.persistDraft()
      wx.showToast({ title: '模板已套用', icon: 'success' })
    },

    refreshRetrievalState() {
      this.setData({
        showReferenceLibrary:
          this.data.isAdvancedMode &&
          this.data.retrievalSetting === 'manual' &&
          this.data.referenceImages.length === 0,
      })
    },

    onManualReferenceToggle(event: WechatMiniprogram.CustomEvent<{ id: string }>) {
      const id = String(event.detail.id || '')
      if (!id) return
      const current = this.data.manualReferenceIds
      let next: string[]
      if (current.indexOf(id) >= 0) {
        next = current.filter((item) => item !== id)
      } else if (current.length >= MANUAL_REFERENCE_LIMIT) {
        wx.showToast({ title: `最多选择 ${MANUAL_REFERENCE_LIMIT} 个案例`, icon: 'none' })
        return
      } else {
        next = [...current, id]
      }
      this.setData({ manualReferenceIds: next })
      this.refreshCanSubmit()
    },

    onCategoryChange(event: WechatMiniprogram.PickerChange) {
      const category = categoryState(Number(event.detail.value || 0))
      this.setData({
        ...category,
        // diagram/plot 是两个不同参考库，类别切换后清空已选，避免把错库的 id 发给后端
        manualReferenceIds: category.libraryTaskName === this.data.libraryTaskName ? this.data.manualReferenceIds : [],
        inputDirty: true,
      })
      this.refreshCanSubmit()
      this.schedulePersistDraft()
    },

    onMethodInput(event: WechatMiniprogram.TextareaInput) {
      this.setData({ methodContent: event.detail.value, inputDirty: true })
      this.refreshCanSubmit()
      this.schedulePersistDraft()
    },

    onCaptionInput(event: WechatMiniprogram.Input) {
      this.setData({ caption: event.detail.value, inputDirty: true })
      this.refreshCanSubmit()
      this.schedulePersistDraft()
    },

    onNegativePromptInput(event: WechatMiniprogram.TextareaInput) {
      this.setData({ negativePrompt: event.detail.value, inputDirty: true })
      this.refreshCanSubmit()
      this.schedulePersistDraft()
    },

    chooseReferenceFile() {
      if (!this.data.referenceCanAddImage || this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences) return
      wx.showActionSheet({
        itemList: ['图片 / 相册 / 拍照', 'SVG 文件'],
        success: (res) => {
          if (res.tapIndex === 0) {
            this.chooseReferenceImages()
            return
          }
          if (res.tapIndex === 1) {
            this.chooseReferenceSvgFile()
          }
        },
      })
    },

    // Remaining slots, or 0 after surfacing the limit.
    remainingReferenceSlots(): number {
      const maxCount = this.activeReferencePolicy().platform.maxCount
      const remaining = maxCount - this.data.referenceImages.length
      if (remaining <= 0) this.setData({ referenceUploadError: `最多只能上传 ${maxCount} 张参考图。` })
      return Math.max(0, remaining)
    },

    chooseReferenceImages() {
      const epoch = this.ownerEpoch
      const current = () => epoch === this.ownerEpoch && !this.detached
      if (this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences) return
      const remaining = this.remainingReferenceSlots()
      if (!remaining) return

      wx.chooseMedia({
        count: remaining,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['original'],
        success: async (res) => {
          if (!current()) return
          this.setData({ isInspectingReferences: true })
          this.refreshCanSubmit()
          try {
            const accepted: ReferenceImage[] = []
            let error = ''
            for (const [index, file] of res.tempFiles.entries()) {
              const path = file.tempFilePath
              const size = Number(file.size || 0)
              const checked = precheckImage(path, size, this.activeReferencePolicy().platform.maxBytes)
              if (checked.error !== undefined) { error = checked.error; continue }
              let info: { width?: number; height?: number; type?: string }
              try {
                info = await new Promise<WechatMiniprogram.GetImageInfoSuccessCallbackResult>((resolve, reject) => wx.getImageInfo({ src: path, success: resolve, fail: reject }))
              } catch { error = '无法读取图片尺寸，请重新导出静态图片。'; continue }
              const picked = acceptImage(path, size, checked.mimeType, info, index, accepted.length + this.data.referenceImages.length + 1)
              if (picked.image) accepted.push(picked.image)
              else error = picked.error
            }

            if (current()) this.appendReferenceImages(accepted, error)
          } finally {
            if (current()) {
              this.setData({ isInspectingReferences: false })
              this.refreshCanSubmit()
            }
          }
        },
      })
    },

    chooseReferenceSvgFile() {
      const epoch = this.ownerEpoch
      if (this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences) return
      const remaining = this.remainingReferenceSlots()
      if (!remaining) return

      wx.chooseMessageFile({
        count: remaining,
        type: 'file',
        extension: ['svg'],
        success: (res) => {
          if (epoch !== this.ownerEpoch || this.detached) return
          const accepted: ReferenceImage[] = []
          let error = ''
          res.tempFiles.forEach((file, index) => {
            const picked = acceptSvg(file, index, accepted.length + this.data.referenceImages.length + 1, this.activeReferencePolicy().platform.maxSvgBytes)
            if (picked.image) accepted.push(picked.image)
            else error = picked.error
          })

          this.appendReferenceImages(accepted, error)
        },
      })
    },

    setReferenceImages(referenceImages: ReferenceImage[], referenceUploadError: string) {
      this.setData({
        referenceImages,
        referenceCanAddImage: referenceImages.length < this.activeReferencePolicy().platform.maxCount,
        referenceUploadError,
      })
      this.refreshReferenceModeState()
      this.refreshRetrievalState()
      this.refreshCanSubmit()
    },

    appendReferenceImages(accepted: ReferenceImage[], error: string) {
      if (accepted.length) this.setReferenceImages([...this.data.referenceImages, ...accepted].slice(0, this.activeReferencePolicy().platform.maxCount), error)
      else if (error) this.setData({ referenceUploadError: error })
    },

    removeReferenceImage(event: WechatMiniprogram.TouchEvent) {
      const id = String(event.currentTarget.dataset.id || '')
      this.setReferenceImages(this.data.referenceImages.filter((image) => image.id !== id), '')
    },

    previewReferenceImage(event: WechatMiniprogram.TouchEvent) {
      const path = String(event.currentTarget.dataset.path || '')
      if (!path) return
      const current = this.data.referenceImages.find((image) => image.path === path)
      if (!current || !current.canPreview) {
        wx.showToast({ title: 'SVG 参考图会在服务端解析', icon: 'none' })
        return
      }
      const urls = this.data.referenceImages.filter((image) => image.canPreview).map((image) => image.path)
      wx.previewImage({ current: path, urls: urls.length ? urls : [path] })
    },

    onReferenceModeTap(event: WechatMiniprogram.TouchEvent) {
      const mode = normalizeReferenceImageMode(String(event.currentTarget.dataset.mode || ''), this.data.referenceImageMode)
      if (mode === 'main_model' && !this.data.canSelectMainModelDirect) {
        wx.showToast({ title: '当前主模型不支持直读', icon: 'none' })
        return
      }
      this.setData({ referenceImageMode: mode })
      this.refreshReferenceModeState()
      this.refreshCanSubmit()
    },

    activeReferencePolicy() {
      const settings = this.data.settings as GenerationSettings
      const mode = this.data.referenceNeedsVisionModel ? 'vision' : 'main'
      return activeReferenceUploadPolicy(getModelRegistryState().registry?.referenceUpload, settings.modelRoutes?.[mode])
    },

    refreshReferenceModeState() {
      const settings = this.data.settings as GenerationSettings
      const hasReferenceImages = this.data.referenceImages.length > 0
      const modeState = buildReferenceModeState({
        hasReferenceImages,
        isAdvancedMode: this.data.isAdvancedMode,
        requestedMode: this.data.referenceImageMode,
        mainModelCanRead: mainModelReadsImages(this.data.registryReady ? getModelRegistryState().registry : null, settings),
      })
      this.setData({
        referenceModeCanSubmit: modeState.referenceModeCanSubmit,
        referenceModeNote: hasReferenceImages ? modeState.referenceModeNote : '',
        shouldShowReferenceModeSelector: hasReferenceImages && modeState.shouldShowReferenceModeSelector,
        canSelectMainModelDirect: modeState.canSelectMainModelDirect,
        referenceNeedsVisionModel: modeState.needsVisionModel,
      })
      const policy = this.activeReferencePolicy()
      this.setData({
        referenceSummary: referenceSummary(policy),
        referenceLimitHint: referencePolicyHint(policy),
        referenceProcessingHint: referenceProcessingHint(policy),
        referenceSelectionIssue: referenceUploadSelectionError(this.data.referenceImages, policy),
      })
    },

    async uploadReferencesForJob(): Promise<UploadedReferenceImage[]> {
      if (!this.data.referenceImages.length) return []
      const issue = referenceUploadSelectionError(this.data.referenceImages, this.activeReferencePolicy())
      if (issue) throw new Error(issue)
      const epoch = this.ownerEpoch
      const owner = getCurrentUser()?.id || ''
      const sameOwner = () => owner === (getCurrentUser()?.id || '') && epoch === this.ownerEpoch
      const check = () => { if (!sameOwner() || this.detached) throw new Error('账号已切换，已停止本次上传。') }
      const references = [...this.data.referenceImages]

      this.setData({
        isUploadingReferences: true,
        referenceUploadError: '',
      })
      this.refreshCanSubmit()

      let preparedUploads: ReferenceUpload[] = []
      try {
        const files = references.map((image) => ({ clientId: `${image.id}:original`, role: 'original', filename: image.filename, mimeType: image.mimeType, size: image.size }))
        const prepared = await requestJson<{ uploads?: ReferenceUpload[] }>({ action: 'prepareReferenceUpload', files })
        preparedUploads = prepared.uploads || []
        check()
        const uploadMap = new Map(preparedUploads.map((upload) => [upload.clientId, upload]))

        for (const image of references) {
          const upload = uploadMap.get(`${image.id}:original`)
          if (!upload || !upload.uploadUrl) throw new Error('参考图上传地址创建失败。')
          check()
          await uploadReferenceFile(image.path, upload.uploadUrl, image.mimeType, upload.expiresAt)
          check()
        }

        const uploaded = references.map((image) => {
          const upload = uploadMap.get(`${image.id}:original`)
          if (!upload) throw new Error('参考图上传结果缺少原图记录。')
          return { filename: image.filename, mimeType: image.mimeType, size: image.size, objectKey: upload.objectKey, uploadToken: upload.uploadToken }
        })
        await requestJson({ action: 'finalizeReferenceUpload', uploads: uploaded })
        check()
        return uploaded
      } catch (error) {
        if (preparedUploads.length && sameOwner()) {
          await requestJson({ action: 'abortReferenceUpload', uploads: preparedUploads.map(({ objectKey, uploadToken, filename, mimeType, size }) => ({ objectKey, uploadToken, filename, mimeType, size })) }).catch(() => undefined)
        }
        const message = formatError(error)
        if (sameOwner()) this.setData({ referenceUploadError: message })
        throw new Error(message)
      } finally {
        if (sameOwner()) { this.setData({ isUploadingReferences: false }); this.refreshCanSubmit() }
      }
    },

    async checkHealth() {
      try {
        // 公开只读探测不带登录 Cookie；仅连接被关闭时内部再探测一次。
        const data = await requestHealth<{ code?: number; ok?: boolean; runtime?: string; backend?: { ok?: boolean } }>()
        const backend = data.backend || {}
        const ok = Boolean(data.ok || backend.ok || data.code === 0)
        this.setData({
          healthOk: ok,
          healthChecked: true,
          healthText: ok ? '后端可用' : '后端异常，生成功能可能暂不可用',
        })
      } catch (error) {
        this.setData({
          healthOk: false,
          healthChecked: true,
          healthText: `后端异常：${formatError(error)}`,
        })
      }
    },

    async submitJob() {
      if (!this.data.canSubmit || this.data.isSubmitting || this.data.isInspectingReferences) return
      if (!getCurrentUser()) { this.openAuthPanel(); return }
      const epoch = this.ownerEpoch
      const current = () => epoch === this.ownerEpoch && !this.detached

      // 生产目录是每次付费任务的唯一真相。提交前强制重新读取，失败时在任何上传或任务写入前停止。
      this.setData({ isSubmitting: true, error: '' })
      const registryState = await loadModelRegistry(true)
      const registry = registryState.registry
      if (!current()) return
      if (!registry) {
        this.setData({ isSubmitting: false, error: '模型目录不可用，已禁止新建任务。' })
        this.refreshCanSubmit()
        return
      }

      // 先停掉上一个任务的轮询，避免旧任务在途响应污染"提交中"状态（见 loadJob 的 jobId 校验）
      this.stopPolling()

      const settings = this.data.settings as GenerationSettings
      if (!settings.modelRoutes) {
        this.setData({ isSubmitting: false, error: '模型设置不完整，请重新打开设置。' })
        this.refreshCanSubmit()
        return
      }
      const imageEntry = findRegistryModel(registry, settings.modelRoutes.image.accessProvider, settings.modelRoutes.image.modelId)
      if (imageEntry?.capabilities.requiresSourceImage && settings.outputFormat !== 'svg') {
        this.setData({ isSubmitting: false, error: '当前型号仅支持图像编辑，请在精修中使用或更换生图模型。' })
        return
      }
      this.setData({
        isSubmitting: true,
        error: '',
        job: null,
        resultImages: [],
        statusLabel: '',
      })

      wx.showLoading({ title: '提交中' })
      let loadingShown = true
      const finishLoading = () => { if (loadingShown) { loadingShown = false; wx.hideLoading() } }
      try {
        // Validate the complete selection before creating any upload. Replace descriptors with server-issued ones below.
        const payload = createJobPayload(registry, settings, getApiKeys(), this.data)
        payload.referenceImages = await this.uploadReferencesForJob()
        if (!current()) return
        const data = await requestJson<{ jobId?: string; id?: string; status?: string }>(payload)
        if (!current()) return

        const jobId = data.jobId || data.id || ''
        if (!jobId) throw new Error('后端没有返回任务 ID')

        this.setData({
          currentJobId: jobId,
          statusLabel: STATUS_LABELS[data.status || 'queued'] || String(data.status || '排队中'),
        })
        finishLoading()
        wx.showToast({ title: '任务已提交', icon: 'success' })
        // 提交等待期间用户可能已切到别的 tab：隐藏时不起 timer，回到本页由 pageLifetimes.show 恢复
        if (this.isPageVisible !== false) {
          this.startPolling(jobId)
        }
      } catch (error) {
        if (current()) { finishLoading(); this.setData({ error: formatError(error) }); wx.showToast({ title: '提交失败', icon: 'none' }) }
      } finally {
        finishLoading()
        if (current()) { this.setData({ isSubmitting: false }); this.refreshCanSubmit() }
      }
    },

    async refreshCurrentJob() {
      if (!this.data.currentJobId) return
      await this.loadJob(this.data.currentJobId)
    },

    async loadJob(jobId: string) {
      const epoch = this.ownerEpoch
      const key = `${epoch}:${jobId}`
      if (this.pollingRequest === key) return
      this.pollingRequest = key
      const stale = () => jobId !== this.data.currentJobId || epoch !== this.ownerEpoch || this.detached
      try {
        const data = await requestJson<{ job?: unknown }>({
          action: 'getJob',
          jobId,
        })
        // 在途响应可能晚于新任务提交落地：只接受当前任务的响应，避免旧任务覆盖状态/误停新轮询
        if (stale()) return
        const job = normalizeJob(data.job)
        this.setData({
          job: toCurrentJobSummary(job),
          statusLabel: STATUS_LABELS[job.status] || job.status || '未知',
          resultImages: job.result_images,
          error: job.status === 'failed' ? formatError(job.error || job.logs_tail || '生成失败') : '',
        })
        appendLocalJob(job)

        if (job.status === 'succeeded' || job.status === 'failed') {
          this.stopPolling()
        }
      } catch (error) {
        if (stale()) return
        this.setData({ error: formatError(error) })
      } finally { if (this.pollingRequest === key) this.pollingRequest = undefined }
    },

    startPolling(jobId: string) {
      this.stopPolling()
      this.loadJob(jobId)
      this.pollingTimer = setInterval(() => {
        this.loadJob(jobId)
      }, 3000)
    },

    stopPolling() {
      if (this.pollingTimer) clearInterval(this.pollingTimer)
      this.pollingTimer = undefined
    },

    previewImage(event: WechatMiniprogram.TouchEvent) {
      const url = String(event.currentTarget.dataset.url || '')
      const canPreview = readDatasetBoolean(event.currentTarget.dataset.canPreview, true)
      if (!url) return
      if (!canPreview) {
        downloadShareFile(url)
        return
      }
      const urls = this.data.resultImages.filter((image) => image.can_preview).map((image) => image.url).filter(Boolean)
      wx.previewImage({
        current: url,
        urls: urls.length ? urls : [url],
      })
    },

    handleImageAction(event: WechatMiniprogram.TouchEvent) {
      const url = String(event.currentTarget.dataset.url || '')
      const canPreview = readDatasetBoolean(event.currentTarget.dataset.canPreview, true)
      if (!url) return
      if (!canPreview) {
        downloadShareFile(url)
        return
      }
      saveImageToAlbum(url)
    },

    openJobDetail() {
      if (!this.data.currentJobId) return
      wx.navigateTo({ url: `/pages/job-detail/job-detail?jobId=${this.data.currentJobId}` })
    },

    onOptimizationBusy(event: WechatMiniprogram.CustomEvent<{ busy: boolean }>) {
      this.setData({ optimizationBusy: event.detail.busy }); this.refreshCanSubmit()
    },
    onOptimizationApply(event: WechatMiniprogram.CustomEvent<{ target: string; value: string }>) {
      if (!['methodContent', 'caption', 'negativePrompt'].includes(event.detail.target)) return
      this.setData({ [event.detail.target]: event.detail.value, inputDirty: true })
      this.refreshCanSubmit(); this.schedulePersistDraft()
    },
    openOptimizationSettings() {
      this.setData({ settingsPurpose: 'optimize', showGenerationSettings: true, apiKeysForSheet: getApiKeys(), settingsExecutionRoles: ['main'] })
    },
    refreshCanSubmit() {
      const data = this.data
      this.setData({ optimizationInputs: { methodContent: data.methodContent, caption: data.caption, negativePrompt: data.negativePrompt } })
      const settings = data.settings as GenerationSettings
      if (!data.registryReady || !settings.modelRoutes) {
        this.setData({ canSubmit: false, submitHint: '模型目录尚未就绪，请重试读取目录。', missingCredentialProvider: '' })
        return
      }
      const roles = executionRoles(getModelRegistryState().registry, settings, data)
      const apiKeys = selectRegionApiKeys(getApiKeys(), settings.providerRegions)
      const missingProviders = uniqueProvidersForRoles(settings.modelRoutes, roles).filter(provider => provider === 'tokendance' ? !hasTokenDanceConnection() : !apiKeys[provider]?.trim())
      this.setData(submitState(settings, missingProviders, {
        ...data,
        busy: data.isUploadingReferences || data.isInspectingReferences || data.isSubmitting || data.optimizationBusy,
      }))
    },

    onOptimizerVisibility(event: WechatMiniprogram.CustomEvent<{open:boolean}>) { this.setData({optimizationOpen:event.detail.open}) },
    onLibraryVisibility(event: WechatMiniprogram.CustomEvent<{open:boolean}>) { this.setData({libraryDetailOpen:event.detail.open}) },
    onInputFocus() { this.setData({ editingInput: true }) },
    onInputBlur() { this.setData({ editingInput: false }) },
    configureMissingCredential() { this.setData({ credentialFocusProvider: this.data.missingCredentialProvider }); this.openGenerationSettings() },
    openAuthPanel() {
      this.setData({ showAuthPanel: true })
    },

    closeAuthPanel() {
      this.setData({ showAuthPanel: false })
    },

    onAuthed() { void refreshTokenDanceConnection().then(() => this.refreshCanSubmit());
      this.setData({ showAuthPanel: false })
    },

    openFeedbackPanel() {
      this.setData({ showFeedbackPanel: true })
    },

    closeFeedbackPanel() {
      this.setData({ showFeedbackPanel: false })
    },

    onShareAppMessage() {
      return { title: '图研Tuyan · 开源学术图示工作台', path: '/pages/index/index' }
    },
  },
})
