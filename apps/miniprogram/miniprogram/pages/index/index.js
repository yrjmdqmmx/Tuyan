"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const ui_settings_1 = require("../../utils/ui-settings");
const tokendance_1 = require("../../utils/tokendance");
const reference_upload_policy_1 = require("../../utils/reference-upload-policy");
const provider_regions_1 = require("../../utils/provider-regions");
const api_1 = require("../../utils/api");
const constants_1 = require("../../utils/constants");
const jobs_1 = require("../../utils/jobs");
const media_1 = require("../../utils/media");
const api_keys_1 = require("../../utils/api-keys");
const featured_templates_1 = require("../../utils/featured-templates");
const model_registry_1 = require("../../utils/model-registry");
const model_registry_store_1 = require("../../utils/model-registry-store");
const model_routing_1 = require("../../utils/model-routing");
const reference_mode_1 = require("../../utils/reference-mode");
const session_1 = require("../../utils/session");
const index_helpers_1 = require("./index-helpers");
const index_references_1 = require("./index-references");
const DRAFT_STORAGE_KEY = 'paperbanana_mini_draft';
const DEFAULT_MAIN_READS_IMAGES = (0, constants_1.mainModelCanReadImages)(constants_1.PROVIDERS[0].id, constants_1.PROVIDERS[0].mainModel);
Component({
    data: {
        emptyObject: {},
        settingsPurpose: 'create',
        optimizationBusy: false, optimizationInputs: {},
        logoSrc: '/images/logo.png',
        isAdvancedMode: false,
        retrievalSetting: 'none',
        manualReferenceIds: [],
        showReferenceLibrary: false,
        libraryTaskName: 'diagram',
        referenceImageModeOptions: constants_1.REFERENCE_IMAGE_MODES,
        referenceImageMode: (0, reference_mode_1.defaultReferenceImageMode)(DEFAULT_MAIN_READS_IMAGES),
        referenceImages: [],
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
        categories: constants_1.INFOGRAPHIC_CATEGORIES,
        categoryIndex: 0,
        categoryLabel: constants_1.INFOGRAPHIC_CATEGORIES[0].label,
        categoryDescription: constants_1.INFOGRAPHIC_CATEGORIES[0].description,
        isPlotCategory: false,
        plotNote: constants_1.PLOT_NOTE,
        methodContent: constants_1.QUICK_START_EXAMPLES[0].methodContent,
        caption: constants_1.QUICK_START_EXAMPLES[0].caption,
        featuredTemplates: (0, featured_templates_1.attachFeaturedTemplateImages)([]),
        featuredTemplatesLoading: true,
        registryReady: false,
        registryVersion: '等待服务端目录',
        registryError: '',
        settings: {},
        settingsSummary: '正在读取服务端默认路线…',
        settingsSummaryDetails: [],
        showGenerationSettings: false,
        apiKeysForSheet: {},
        settingsExecutionRoles: [],
        negativePrompt: '',
        inputDirty: false,
        healthText: '检测中',
        healthOk: false,
        healthChecked: false,
        canSubmit: false, submitHint: '', missingCredentialProvider: '', credentialFocusProvider: '', editingInput: false, templateConfirmOpen: false, optimizationOpen: false, libraryDetailOpen: false,
        isSubmitting: false,
        currentJobId: '',
        job: null,
        error: '',
        statusLabel: '',
        resultImages: [],
        currentUserEmail: '',
        isLoggedIn: false,
        isAuthChecking: true,
        showAuthPanel: false,
        showFeedbackPanel: false,
    },
    lifetimes: {
        attached() {
            var _a;
            this.ownerId = ((_a = (0, session_1.getCurrentUser)()) === null || _a === void 0 ? void 0 : _a.id) || '';
            this.ownerEpoch = 0;
            this.isPageVisible = true;
            this.restoreDraft();
            this.unsubscribeSession = (0, session_1.subscribeSession)((user) => {
                if (this.ownerId !== ((user === null || user === void 0 ? void 0 : user.id) || '')) {
                    this.ownerId = (user === null || user === void 0 ? void 0 : user.id) || '';
                    this.ownerEpoch++;
                    this.stopPolling();
                    this.setData({ currentJobId: '', job: null, resultImages: [], statusLabel: '', error: '', referenceImages: [], referenceUploadError: '', isSubmitting: false, isUploadingReferences: false, isInspectingReferences: false, apiKeysForSheet: {}, showGenerationSettings: false });
                }
                this.setData({
                    isLoggedIn: Boolean(user),
                    currentUserEmail: user ? user.email : '',
                    isAuthChecking: false,
                });
                this.refreshCanSubmit();
                if (user && this.isPageVisible)
                    void (0, tokendance_1.refreshTokenDanceConnection)().then(() => this.refreshCanSubmit());
            });
            const user = (0, session_1.getCurrentUser)();
            this.setData({
                isLoggedIn: Boolean(user),
                currentUserEmail: user ? user.email : '',
                isAuthChecking: !(0, session_1.isSessionChecked)(),
            });
            this.refreshCanSubmit();
            this.checkHealth();
            this.unsubscribeRegistry = (0, model_registry_store_1.subscribeModelRegistry)((state) => this.applyRegistryState(state));
            void (0, model_registry_store_1.loadModelRegistry)();
            void this.loadFeaturedTemplates();
        },
        detached() {
            var _a, _b;
            this.ownerEpoch++;
            this.detached = true;
            this.stopPolling();
            if (this.draftTimer)
                clearTimeout(this.draftTimer);
            this.persistDraft();
            (_a = this.unsubscribeSession) === null || _a === void 0 ? void 0 : _a.call(this);
            (_b = this.unsubscribeRegistry) === null || _b === void 0 ? void 0 : _b.call(this);
        },
    },
    pageLifetimes: {
        show() {
            (0, tokendance_1.rememberWorkPage)('/pages/index/index');
            void (0, tokendance_1.refreshTokenDanceConnection)().then(() => this.refreshCanSubmit());
            this.isPageVisible = true;
            // tabBar 页不销毁：回到本页时若任务未到终态则恢复轮询
            if (this.pollingTimer)
                return;
            const status = this.data.job ? this.data.job.status : '';
            if (this.data.currentJobId && status !== 'succeeded' && status !== 'failed') {
                this.startPolling(this.data.currentJobId);
            }
        },
        hide() {
            this.isPageVisible = false;
            this.stopPolling();
        },
    },
    methods: {
        openTokenDance: tokendance_1.openTokenDance,
        restoreDraft() {
            try {
                const draft = wx.getStorageSync(DRAFT_STORAGE_KEY);
                if (!draft || typeof draft !== 'object')
                    return;
                this.setData((0, index_helpers_1.restoredDraft)(draft, this.data));
            }
            catch { /* 损坏草稿忽略 */ }
        },
        schedulePersistDraft() {
            if (this.draftTimer)
                clearTimeout(this.draftTimer);
            this.draftTimer = setTimeout(() => this.persistDraft(), 300);
        },
        persistDraft() {
            wx.setStorageSync(DRAFT_STORAGE_KEY, { categoryIndex: this.data.categoryIndex, methodContent: this.data.methodContent, caption: this.data.caption, negativePrompt: this.data.negativePrompt, inputDirty: this.data.inputDirty });
        },
        applyRegistryState(state) {
            if (!state.registry) {
                this.setData({ registryReady: false, registryVersion: '目录不可用', registryError: state.error });
                this.refreshCanSubmit();
                return;
            }
            const current = this.data.settings;
            const settings = current.modelRoutes ? current : (0, ui_settings_1.readUiSettings)('create', (0, index_helpers_1.defaultGenerationSettings)(state.registry));
            this.setData({
                registryReady: true,
                registryVersion: state.registry.registryVersion,
                registryError: state.error,
                settings,
                ...(0, index_helpers_1.settingsSummary)(settings, state.registry),
            });
            this.syncSettingsView(settings);
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        async retryRegistry() { await (0, model_registry_store_1.loadModelRegistry)(true); },
        async loadFeaturedTemplates() {
            this.setData({ featuredTemplatesLoading: true });
            try {
                const response = await (0, api_1.requestJson)({ action: 'referenceLibrary', ...(0, featured_templates_1.featuredTemplateRequest)() }, { auth: false });
                this.setData({ featuredTemplates: (0, featured_templates_1.attachFeaturedTemplateImages)(response.references || []), featuredTemplatesLoading: false });
            }
            catch {
                this.setData({ featuredTemplates: (0, featured_templates_1.attachFeaturedTemplateImages)([]), featuredTemplatesLoading: false });
            }
        },
        openGenerationSettings() {
            if (!this.data.registryReady) {
                wx.showToast({ title: '模型目录不可用', icon: 'none' });
                return;
            }
            const settings = this.data.settings;
            this.setData({ settingsPurpose: 'create', showGenerationSettings: true, apiKeysForSheet: (0, api_keys_1.getApiKeys)(), settingsExecutionRoles: (0, index_helpers_1.executionRoles)((0, model_registry_store_1.getModelRegistryState)().registry, settings, this.data) });
        },
        closeGenerationSettings() { this.setData({ showGenerationSettings: false, credentialFocusProvider: '', apiKeysForSheet: {} }); },
        saveGenerationSettings(event) {
            const settings = event.detail.settings;
            (0, api_keys_1.replaceApiKeys)(event.detail.apiKeys);
            const manualReferenceIds = settings.retrievalSetting === 'manual' ? event.detail.manualReferenceIds || [] : [];
            if (this.data.referenceImages.length && settings.retrievalSetting !== 'none')
                settings.retrievalSetting = 'none';
            this.setData({
                settings,
                ...(0, index_helpers_1.settingsSummary)(settings, (0, model_registry_store_1.getModelRegistryState)().registry),
                manualReferenceIds: settings.retrievalSetting === 'manual' ? manualReferenceIds : [],
                showGenerationSettings: false, credentialFocusProvider: '',
                apiKeysForSheet: {},
            });
            (0, ui_settings_1.saveUiSettings)('create', settings);
            this.syncSettingsView(settings);
            this.refreshCanSubmit();
        },
        toggleReferenceDetails() { this.setData({ referenceDetailsOpen: !this.data.referenceDetailsOpen }); },
        syncSettingsView(settings) {
            this.setData({
                isAdvancedMode: settings.configurationMode === 'advanced',
                retrievalSetting: settings.retrievalSetting,
                showReferenceLibrary: settings.retrievalSetting === 'manual' && this.data.referenceImages.length === 0,
            });
            this.refreshReferenceModeState();
        },
        onFeaturedTemplateApply(event) {
            const template = featured_templates_1.FEATURED_TEMPLATES.find((item) => item.id === event.detail.id);
            if (!template)
                return;
            if (!this.data.inputDirty) {
                this.applyFeaturedTemplate(template);
                return;
            }
            this.setData({ templateConfirmOpen: true });
            wx.showModal({
                title: '替换当前内容？',
                content: '你已经修改了类别、方法、图注或负向提示词。套用模板会替换这些内容。',
                confirmText: '继续套用',
                success: (result) => { if (result.confirm)
                    this.applyFeaturedTemplate(template); },
                complete: () => this.setData({ templateConfirmOpen: false }),
            });
        },
        applyFeaturedTemplate(template) {
            this.setData({
                ...(0, index_helpers_1.categoryState)(constants_1.INFOGRAPHIC_CATEGORIES.findIndex((item) => item.id === template.category)),
                methodContent: template.methodContent, caption: template.caption, negativePrompt: template.negativePrompt,
                inputDirty: false, manualReferenceIds: [],
            });
            this.refreshCanSubmit();
            this.persistDraft();
            wx.showToast({ title: '模板已套用', icon: 'success' });
        },
        refreshRetrievalState() {
            this.setData({
                showReferenceLibrary: this.data.isAdvancedMode &&
                    this.data.retrievalSetting === 'manual' &&
                    this.data.referenceImages.length === 0,
            });
        },
        onManualReferenceToggle(event) {
            const id = String(event.detail.id || '');
            if (!id)
                return;
            const current = this.data.manualReferenceIds;
            let next;
            if (current.indexOf(id) >= 0) {
                next = current.filter((item) => item !== id);
            }
            else if (current.length >= constants_1.MANUAL_REFERENCE_LIMIT) {
                wx.showToast({ title: `最多选择 ${constants_1.MANUAL_REFERENCE_LIMIT} 个案例`, icon: 'none' });
                return;
            }
            else {
                next = [...current, id];
            }
            this.setData({ manualReferenceIds: next });
            this.refreshCanSubmit();
        },
        onCategoryChange(event) {
            const category = (0, index_helpers_1.categoryState)(Number(event.detail.value || 0));
            this.setData({
                ...category,
                // diagram/plot 是两个不同参考库，类别切换后清空已选，避免把错库的 id 发给后端
                manualReferenceIds: category.libraryTaskName === this.data.libraryTaskName ? this.data.manualReferenceIds : [],
                inputDirty: true,
            });
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        onMethodInput(event) {
            this.setData({ methodContent: event.detail.value, inputDirty: true });
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        onCaptionInput(event) {
            this.setData({ caption: event.detail.value, inputDirty: true });
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        onNegativePromptInput(event) {
            this.setData({ negativePrompt: event.detail.value, inputDirty: true });
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        chooseReferenceFile() {
            if (!this.data.referenceCanAddImage || this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences)
                return;
            wx.showActionSheet({
                itemList: ['图片 / 相册 / 拍照', 'SVG 文件'],
                success: (res) => {
                    if (res.tapIndex === 0) {
                        this.chooseReferenceImages();
                        return;
                    }
                    if (res.tapIndex === 1) {
                        this.chooseReferenceSvgFile();
                    }
                },
            });
        },
        // Remaining slots, or 0 after surfacing the limit.
        remainingReferenceSlots() {
            const maxCount = this.activeReferencePolicy().platform.maxCount;
            const remaining = maxCount - this.data.referenceImages.length;
            if (remaining <= 0)
                this.setData({ referenceUploadError: `最多只能上传 ${maxCount} 张参考图。` });
            return Math.max(0, remaining);
        },
        chooseReferenceImages() {
            const epoch = this.ownerEpoch;
            const current = () => epoch === this.ownerEpoch && !this.detached;
            if (this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences)
                return;
            const remaining = this.remainingReferenceSlots();
            if (!remaining)
                return;
            wx.chooseMedia({
                count: remaining,
                mediaType: ['image'],
                sourceType: ['album', 'camera'],
                sizeType: ['original'],
                success: async (res) => {
                    if (!current())
                        return;
                    this.setData({ isInspectingReferences: true });
                    this.refreshCanSubmit();
                    try {
                        const accepted = [];
                        let error = '';
                        for (const [index, file] of res.tempFiles.entries()) {
                            const path = file.tempFilePath;
                            const size = Number(file.size || 0);
                            const checked = (0, index_references_1.precheckImage)(path, size, this.activeReferencePolicy().platform.maxBytes);
                            if (checked.error !== undefined) {
                                error = checked.error;
                                continue;
                            }
                            let info;
                            try {
                                info = await new Promise((resolve, reject) => wx.getImageInfo({ src: path, success: resolve, fail: reject }));
                            }
                            catch {
                                error = '无法读取图片尺寸，请重新导出静态图片。';
                                continue;
                            }
                            const picked = (0, index_references_1.acceptImage)(path, size, checked.mimeType, info, index, accepted.length + this.data.referenceImages.length + 1);
                            if (picked.image)
                                accepted.push(picked.image);
                            else
                                error = picked.error;
                        }
                        if (current())
                            this.appendReferenceImages(accepted, error);
                    }
                    finally {
                        if (current()) {
                            this.setData({ isInspectingReferences: false });
                            this.refreshCanSubmit();
                        }
                    }
                },
            });
        },
        chooseReferenceSvgFile() {
            const epoch = this.ownerEpoch;
            if (this.data.isSubmitting || this.data.isUploadingReferences || this.data.isInspectingReferences)
                return;
            const remaining = this.remainingReferenceSlots();
            if (!remaining)
                return;
            wx.chooseMessageFile({
                count: remaining,
                type: 'file',
                extension: ['svg'],
                success: (res) => {
                    if (epoch !== this.ownerEpoch || this.detached)
                        return;
                    const accepted = [];
                    let error = '';
                    res.tempFiles.forEach((file, index) => {
                        const picked = (0, index_references_1.acceptSvg)(file, index, accepted.length + this.data.referenceImages.length + 1, this.activeReferencePolicy().platform.maxSvgBytes);
                        if (picked.image)
                            accepted.push(picked.image);
                        else
                            error = picked.error;
                    });
                    this.appendReferenceImages(accepted, error);
                },
            });
        },
        setReferenceImages(referenceImages, referenceUploadError) {
            this.setData({
                referenceImages,
                referenceCanAddImage: referenceImages.length < this.activeReferencePolicy().platform.maxCount,
                referenceUploadError,
            });
            this.refreshReferenceModeState();
            this.refreshRetrievalState();
            this.refreshCanSubmit();
        },
        appendReferenceImages(accepted, error) {
            if (accepted.length)
                this.setReferenceImages([...this.data.referenceImages, ...accepted].slice(0, this.activeReferencePolicy().platform.maxCount), error);
            else if (error)
                this.setData({ referenceUploadError: error });
        },
        removeReferenceImage(event) {
            const id = String(event.currentTarget.dataset.id || '');
            this.setReferenceImages(this.data.referenceImages.filter((image) => image.id !== id), '');
        },
        previewReferenceImage(event) {
            const path = String(event.currentTarget.dataset.path || '');
            if (!path)
                return;
            const current = this.data.referenceImages.find((image) => image.path === path);
            if (!current || !current.canPreview) {
                wx.showToast({ title: 'SVG 参考图会在服务端解析', icon: 'none' });
                return;
            }
            const urls = this.data.referenceImages.filter((image) => image.canPreview).map((image) => image.path);
            wx.previewImage({ current: path, urls: urls.length ? urls : [path] });
        },
        onReferenceModeTap(event) {
            const mode = (0, reference_mode_1.normalizeReferenceImageMode)(String(event.currentTarget.dataset.mode || ''), this.data.referenceImageMode);
            if (mode === 'main_model' && !this.data.canSelectMainModelDirect) {
                wx.showToast({ title: '当前主模型不支持直读', icon: 'none' });
                return;
            }
            this.setData({ referenceImageMode: mode });
            this.refreshReferenceModeState();
            this.refreshCanSubmit();
        },
        activeReferencePolicy() {
            var _a, _b;
            const settings = this.data.settings;
            const mode = this.data.referenceNeedsVisionModel ? 'vision' : 'main';
            return (0, reference_upload_policy_1.activeReferenceUploadPolicy)((_a = (0, model_registry_store_1.getModelRegistryState)().registry) === null || _a === void 0 ? void 0 : _a.referenceUpload, (_b = settings.modelRoutes) === null || _b === void 0 ? void 0 : _b[mode]);
        },
        refreshReferenceModeState() {
            const settings = this.data.settings;
            const hasReferenceImages = this.data.referenceImages.length > 0;
            const modeState = (0, reference_mode_1.buildReferenceModeState)({
                hasReferenceImages,
                isAdvancedMode: this.data.isAdvancedMode,
                requestedMode: this.data.referenceImageMode,
                mainModelCanRead: (0, index_helpers_1.mainModelReadsImages)(this.data.registryReady ? (0, model_registry_store_1.getModelRegistryState)().registry : null, settings),
            });
            this.setData({
                referenceModeCanSubmit: modeState.referenceModeCanSubmit,
                referenceModeNote: hasReferenceImages ? modeState.referenceModeNote : '',
                shouldShowReferenceModeSelector: hasReferenceImages && modeState.shouldShowReferenceModeSelector,
                canSelectMainModelDirect: modeState.canSelectMainModelDirect,
                referenceNeedsVisionModel: modeState.needsVisionModel,
            });
            const policy = this.activeReferencePolicy();
            this.setData({
                referenceSummary: (0, index_helpers_1.referenceSummary)(policy),
                referenceLimitHint: (0, reference_upload_policy_1.referencePolicyHint)(policy),
                referenceProcessingHint: (0, reference_upload_policy_1.referenceProcessingHint)(policy),
                referenceSelectionIssue: (0, reference_upload_policy_1.referenceUploadSelectionError)(this.data.referenceImages, policy),
            });
        },
        async uploadReferencesForJob() {
            var _a;
            if (!this.data.referenceImages.length)
                return [];
            const issue = (0, reference_upload_policy_1.referenceUploadSelectionError)(this.data.referenceImages, this.activeReferencePolicy());
            if (issue)
                throw new Error(issue);
            const epoch = this.ownerEpoch;
            const owner = ((_a = (0, session_1.getCurrentUser)()) === null || _a === void 0 ? void 0 : _a.id) || '';
            const sameOwner = () => { var _a; return owner === (((_a = (0, session_1.getCurrentUser)()) === null || _a === void 0 ? void 0 : _a.id) || '') && epoch === this.ownerEpoch; };
            const check = () => { if (!sameOwner() || this.detached)
                throw new Error('账号已切换，已停止本次上传。'); };
            const references = [...this.data.referenceImages];
            this.setData({
                isUploadingReferences: true,
                referenceUploadError: '',
            });
            this.refreshCanSubmit();
            let preparedUploads = [];
            try {
                const files = references.map((image) => ({ clientId: `${image.id}:original`, role: 'original', filename: image.filename, mimeType: image.mimeType, size: image.size }));
                const prepared = await (0, api_1.requestJson)({ action: 'prepareReferenceUpload', files });
                preparedUploads = prepared.uploads || [];
                check();
                const uploadMap = new Map(preparedUploads.map((upload) => [upload.clientId, upload]));
                for (const image of references) {
                    const upload = uploadMap.get(`${image.id}:original`);
                    if (!upload || !upload.uploadUrl)
                        throw new Error('参考图上传地址创建失败。');
                    check();
                    await (0, api_1.uploadReferenceFile)(image.path, upload.uploadUrl, image.mimeType, upload.expiresAt);
                    check();
                }
                const uploaded = references.map((image) => {
                    const upload = uploadMap.get(`${image.id}:original`);
                    if (!upload)
                        throw new Error('参考图上传结果缺少原图记录。');
                    return { filename: image.filename, mimeType: image.mimeType, size: image.size, objectKey: upload.objectKey, uploadToken: upload.uploadToken };
                });
                await (0, api_1.requestJson)({ action: 'finalizeReferenceUpload', uploads: uploaded });
                check();
                return uploaded;
            }
            catch (error) {
                if (preparedUploads.length && sameOwner()) {
                    await (0, api_1.requestJson)({ action: 'abortReferenceUpload', uploads: preparedUploads.map(({ objectKey, uploadToken, filename, mimeType, size }) => ({ objectKey, uploadToken, filename, mimeType, size })) }).catch(() => undefined);
                }
                const message = (0, api_1.formatError)(error);
                if (sameOwner())
                    this.setData({ referenceUploadError: message });
                throw new Error(message);
            }
            finally {
                if (sameOwner()) {
                    this.setData({ isUploadingReferences: false });
                    this.refreshCanSubmit();
                }
            }
        },
        async checkHealth() {
            try {
                // 公开只读探测不带登录 Cookie；仅连接被关闭时内部再探测一次。
                const data = await (0, api_1.requestHealth)();
                const backend = data.backend || {};
                const ok = Boolean(data.ok || backend.ok || data.code === 0);
                this.setData({
                    healthOk: ok,
                    healthChecked: true,
                    healthText: ok ? '后端可用' : '后端异常，生成功能可能暂不可用',
                });
            }
            catch (error) {
                this.setData({
                    healthOk: false,
                    healthChecked: true,
                    healthText: `后端异常：${(0, api_1.formatError)(error)}`,
                });
            }
        },
        async submitJob() {
            if (!this.data.canSubmit || this.data.isSubmitting || this.data.isInspectingReferences)
                return;
            if (!(0, session_1.getCurrentUser)()) {
                this.openAuthPanel();
                return;
            }
            const epoch = this.ownerEpoch;
            const current = () => epoch === this.ownerEpoch && !this.detached;
            // 生产目录是每次付费任务的唯一真相。提交前强制重新读取，失败时在任何上传或任务写入前停止。
            this.setData({ isSubmitting: true, error: '' });
            const registryState = await (0, model_registry_store_1.loadModelRegistry)(true);
            const registry = registryState.registry;
            if (!current())
                return;
            if (!registry) {
                this.setData({ isSubmitting: false, error: '模型目录不可用，已禁止新建任务。' });
                this.refreshCanSubmit();
                return;
            }
            // 先停掉上一个任务的轮询，避免旧任务在途响应污染"提交中"状态（见 loadJob 的 jobId 校验）
            this.stopPolling();
            const settings = this.data.settings;
            if (!settings.modelRoutes) {
                this.setData({ isSubmitting: false, error: '模型设置不完整，请重新打开设置。' });
                this.refreshCanSubmit();
                return;
            }
            const imageEntry = (0, model_registry_1.findRegistryModel)(registry, settings.modelRoutes.image.accessProvider, settings.modelRoutes.image.modelId);
            if ((imageEntry === null || imageEntry === void 0 ? void 0 : imageEntry.capabilities.requiresSourceImage) && settings.outputFormat !== 'svg') {
                this.setData({ isSubmitting: false, error: '当前型号仅支持图像编辑，请在精修中使用或更换生图模型。' });
                return;
            }
            this.setData({
                isSubmitting: true,
                error: '',
                job: null,
                resultImages: [],
                statusLabel: '',
            });
            wx.showLoading({ title: '提交中' });
            let loadingShown = true;
            const finishLoading = () => { if (loadingShown) {
                loadingShown = false;
                wx.hideLoading();
            } };
            try {
                // Validate the complete selection before creating any upload. Replace descriptors with server-issued ones below.
                const payload = (0, index_helpers_1.createJobPayload)(registry, settings, (0, api_keys_1.getApiKeys)(), this.data);
                payload.referenceImages = await this.uploadReferencesForJob();
                if (!current())
                    return;
                const data = await (0, api_1.requestJson)(payload);
                if (!current())
                    return;
                const jobId = data.jobId || data.id || '';
                if (!jobId)
                    throw new Error('后端没有返回任务 ID');
                this.setData({
                    currentJobId: jobId,
                    statusLabel: constants_1.STATUS_LABELS[data.status || 'queued'] || String(data.status || '排队中'),
                });
                finishLoading();
                wx.showToast({ title: '任务已提交', icon: 'success' });
                // 提交等待期间用户可能已切到别的 tab：隐藏时不起 timer，回到本页由 pageLifetimes.show 恢复
                if (this.isPageVisible !== false) {
                    this.startPolling(jobId);
                }
            }
            catch (error) {
                if (current()) {
                    finishLoading();
                    this.setData({ error: (0, api_1.formatError)(error) });
                    wx.showToast({ title: '提交失败', icon: 'none' });
                }
            }
            finally {
                finishLoading();
                if (current()) {
                    this.setData({ isSubmitting: false });
                    this.refreshCanSubmit();
                }
            }
        },
        async refreshCurrentJob() {
            if (!this.data.currentJobId)
                return;
            await this.loadJob(this.data.currentJobId);
        },
        async loadJob(jobId) {
            const epoch = this.ownerEpoch;
            const key = `${epoch}:${jobId}`;
            if (this.pollingRequest === key)
                return;
            this.pollingRequest = key;
            const stale = () => jobId !== this.data.currentJobId || epoch !== this.ownerEpoch || this.detached;
            try {
                const data = await (0, api_1.requestJson)({
                    action: 'getJob',
                    jobId,
                });
                // 在途响应可能晚于新任务提交落地：只接受当前任务的响应，避免旧任务覆盖状态/误停新轮询
                if (stale())
                    return;
                const job = (0, jobs_1.normalizeJob)(data.job);
                this.setData({
                    job: (0, jobs_1.toCurrentJobSummary)(job),
                    statusLabel: constants_1.STATUS_LABELS[job.status] || job.status || '未知',
                    resultImages: job.result_images,
                    error: job.status === 'failed' ? (0, api_1.formatError)(job.error || job.logs_tail || '生成失败') : '',
                });
                (0, jobs_1.appendLocalJob)(job);
                if (job.status === 'succeeded' || job.status === 'failed') {
                    this.stopPolling();
                }
            }
            catch (error) {
                if (stale())
                    return;
                this.setData({ error: (0, api_1.formatError)(error) });
            }
            finally {
                if (this.pollingRequest === key)
                    this.pollingRequest = undefined;
            }
        },
        startPolling(jobId) {
            this.stopPolling();
            this.loadJob(jobId);
            this.pollingTimer = setInterval(() => {
                this.loadJob(jobId);
            }, 3000);
        },
        stopPolling() {
            if (this.pollingTimer)
                clearInterval(this.pollingTimer);
            this.pollingTimer = undefined;
        },
        previewImage(event) {
            const url = String(event.currentTarget.dataset.url || '');
            const canPreview = (0, constants_1.readDatasetBoolean)(event.currentTarget.dataset.canPreview, true);
            if (!url)
                return;
            if (!canPreview) {
                (0, media_1.downloadShareFile)(url);
                return;
            }
            const urls = this.data.resultImages.filter((image) => image.can_preview).map((image) => image.url).filter(Boolean);
            wx.previewImage({
                current: url,
                urls: urls.length ? urls : [url],
            });
        },
        handleImageAction(event) {
            const url = String(event.currentTarget.dataset.url || '');
            const canPreview = (0, constants_1.readDatasetBoolean)(event.currentTarget.dataset.canPreview, true);
            if (!url)
                return;
            if (!canPreview) {
                (0, media_1.downloadShareFile)(url);
                return;
            }
            (0, media_1.saveImageToAlbum)(url);
        },
        openJobDetail() {
            if (!this.data.currentJobId)
                return;
            wx.navigateTo({ url: `/pages/job-detail/job-detail?jobId=${this.data.currentJobId}` });
        },
        onOptimizationBusy(event) {
            this.setData({ optimizationBusy: event.detail.busy });
            this.refreshCanSubmit();
        },
        onOptimizationApply(event) {
            if (!['methodContent', 'caption', 'negativePrompt'].includes(event.detail.target))
                return;
            this.setData({ [event.detail.target]: event.detail.value, inputDirty: true });
            this.refreshCanSubmit();
            this.schedulePersistDraft();
        },
        openOptimizationSettings() {
            this.setData({ settingsPurpose: 'optimize', showGenerationSettings: true, apiKeysForSheet: (0, api_keys_1.getApiKeys)(), settingsExecutionRoles: ['main'] });
        },
        refreshCanSubmit() {
            const data = this.data;
            this.setData({ optimizationInputs: { methodContent: data.methodContent, caption: data.caption, negativePrompt: data.negativePrompt } });
            const settings = data.settings;
            if (!data.registryReady || !settings.modelRoutes) {
                this.setData({ canSubmit: false, submitHint: '模型目录尚未就绪，请重试读取目录。', missingCredentialProvider: '' });
                return;
            }
            const roles = (0, index_helpers_1.executionRoles)((0, model_registry_store_1.getModelRegistryState)().registry, settings, data);
            const apiKeys = (0, provider_regions_1.selectRegionApiKeys)((0, api_keys_1.getApiKeys)(), settings.providerRegions);
            const missingProviders = (0, model_routing_1.uniqueProvidersForRoles)(settings.modelRoutes, roles).filter(provider => { var _a; return provider === 'tokendance' ? !(0, tokendance_1.hasTokenDanceConnection)() : !((_a = apiKeys[provider]) === null || _a === void 0 ? void 0 : _a.trim()); });
            this.setData((0, index_helpers_1.submitState)(settings, missingProviders, {
                ...data,
                busy: data.isUploadingReferences || data.isInspectingReferences || data.isSubmitting || data.optimizationBusy,
            }));
        },
        onOptimizerVisibility(event) { this.setData({ optimizationOpen: event.detail.open }); },
        onLibraryVisibility(event) { this.setData({ libraryDetailOpen: event.detail.open }); },
        onInputFocus() { this.setData({ editingInput: true }); },
        onInputBlur() { this.setData({ editingInput: false }); },
        configureMissingCredential() { this.setData({ credentialFocusProvider: this.data.missingCredentialProvider }); this.openGenerationSettings(); },
        openAuthPanel() {
            this.setData({ showAuthPanel: true });
        },
        closeAuthPanel() {
            this.setData({ showAuthPanel: false });
        },
        onAuthed() {
            void (0, tokendance_1.refreshTokenDanceConnection)().then(() => this.refreshCanSubmit());
            this.setData({ showAuthPanel: false });
        },
        openFeedbackPanel() {
            this.setData({ showFeedbackPanel: true });
        },
        closeFeedbackPanel() {
            this.setData({ showFeedbackPanel: false });
        },
        onShareAppMessage() {
            return { title: '图研Tuyan · 开源学术图示工作台', path: '/pages/index/index' };
        },
    },
});
