"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.categoryState = categoryState;
exports.restoredDraft = restoredDraft;
exports.mainModelReadsImages = mainModelReadsImages;
exports.executionRoles = executionRoles;
exports.submitState = submitState;
exports.referenceSummary = referenceSummary;
exports.createJobPayload = createJobPayload;
exports.defaultGenerationSettings = defaultGenerationSettings;
exports.settingsSummary = settingsSummary;
// Pure view-state derivation for the generation workbench (no wx, no I/O).
const aspect_ratios_1 = require("../../utils/aspect-ratios");
const constants_1 = require("../../utils/constants");
const model_presentation_1 = require("../../utils/model-presentation");
const model_registry_1 = require("../../utils/model-registry");
const model_routing_1 = require("../../utils/model-routing");
const payload_1 = require("../../utils/payload");
const reference_mode_1 = require("../../utils/reference-mode");
const reference_upload_policy_1 = require("../../utils/reference-upload-policy");
function categoryState(index) {
    const category = constants_1.INFOGRAPHIC_CATEGORIES[index] || constants_1.INFOGRAPHIC_CATEGORIES[0];
    const isPlotCategory = category.id === constants_1.PLOT_CATEGORY_ID;
    return { categoryIndex: constants_1.INFOGRAPHIC_CATEGORIES.indexOf(category), categoryLabel: category.label, categoryDescription: category.description, isPlotCategory, libraryTaskName: isPlotCategory ? 'plot' : 'diagram' };
}
function restoredDraft(draft, fallback) {
    const index = Number(draft.categoryIndex);
    const text = (value, max, otherwise) => typeof value === 'string' ? value.slice(0, max) : otherwise;
    return {
        ...categoryState(Number.isInteger(index) ? index : 0),
        methodContent: text(draft.methodContent, 12000, fallback.methodContent),
        caption: text(draft.caption, 1000, fallback.caption),
        negativePrompt: text(draft.negativePrompt, 1000, ''),
        inputDirty: draft.inputDirty === true,
    };
}
function mainModelReadsImages(registry, settings) {
    var _a;
    const route = (_a = settings.modelRoutes) === null || _a === void 0 ? void 0 : _a.main;
    const entry = route ? (0, model_registry_1.findRegistryModel)(registry, route.accessProvider, route.modelId) : null;
    return Boolean(entry && (entry.inputModalities.includes('image') || entry.capabilities.referenceImages === true));
}
function executionRoles(registry, settings, view) {
    var _a;
    const image = settings.modelRoutes.image;
    return (0, model_routing_1.requiredCreateRouteRoles)({
        modelRoutes: settings.modelRoutes,
        imageRefineMode: (_a = (0, model_registry_1.findRegistryModel)(registry, image.accessProvider, image.modelId)) === null || _a === void 0 ? void 0 : _a.capabilities.imageEditMode,
        outputFormat: settings.outputFormat,
        taskName: categoryState(view.categoryIndex).libraryTaskName,
        pipelineMode: settings.pipelineMode,
        retrievalSetting: settings.retrievalSetting,
        imageSize: settings.imageSize,
        referenceImages: view.referenceImages,
        referenceImageMode: view.referenceImageMode,
    }, settings.maxCriticRounds);
}
function submitState(settings, missingProviders, view) {
    const hasManualReferences = settings.configurationMode !== 'advanced' || view.referenceImages.length > 0 || settings.retrievalSetting !== 'manual' || view.manualReferenceIds.length > 0;
    const methodReady = view.methodContent.trim().length >= 20;
    const captionReady = view.caption.trim().length >= 3;
    const canSubmit = Boolean(!missingProviders.length && methodReady && captionReady && view.negativePrompt.length <= 1000 &&
        (settings.outputFormat === 'svg' || settings.imageSize) && hasManualReferences && view.referenceModeCanSubmit && !view.referenceSelectionIssue && !view.busy);
    const submitHint = missingProviders.length
        ? missingProviders.map(provider => (model_presentation_1.MODEL_CHANNEL_LABELS[provider] || provider) + (provider === 'tokendance' ? ' 未连接账户授权' : ' 缺少 API Key')).join('；')
        : !hasManualReferences ? '请至少选择一个手动参考案例。'
            : !methodReady ? '请填写至少 20 字研究方法。'
                : !captionReady ? '请填写至少 3 字目标图注。'
                    : view.referenceSelectionIssue || (!view.referenceModeCanSubmit ? '请检查参考图处理方式。' : '请等待当前操作完成，并检查输出参数。');
    return { canSubmit, submitHint, missingCredentialProvider: missingProviders[0] || '' };
}
function referenceSummary(policy) {
    const { platform } = policy;
    return `PNG / JPG / WebP / SVG · 最多 ${policy.maxCount} 张 · 单张 ${(0, reference_upload_policy_1.referenceBytesLabel)(platform.maxBytes)}（SVG ${(0, reference_upload_policy_1.referenceBytesLabel)(platform.maxSvgBytes)}）· 合计 ${(0, reference_upload_policy_1.referenceBytesLabel)(platform.maxTotalBytes)}`;
}
// Descriptors are validated before any upload; the caller swaps in server-issued ones.
function createJobPayload(registry, settings, apiKeys, draft) {
    const category = constants_1.INFOGRAPHIC_CATEGORIES[draft.categoryIndex] || constants_1.INFOGRAPHIC_CATEGORIES[0];
    const uploadedReferenceImages = draft.referenceImages.map(image => ({ filename: image.filename, mimeType: image.mimeType, size: image.size, objectKey: '', uploadToken: '' }));
    return (0, payload_1.buildCreateJobPayload)({
        configurationMode: settings.configurationMode,
        providerRegions: settings.providerRegions,
        provider: settings.modelRoutes.main.accessProvider,
        registry,
        modelRoutes: settings.modelRoutes,
        apiKeys,
        categoryId: category.id,
        categoryLabel: category.label,
        methodContent: draft.methodContent,
        caption: draft.caption,
        negativePrompt: draft.negativePrompt,
        outputFormat: settings.outputFormat,
        imageSize: settings.imageSize,
        referenceImageMode: settings.configurationMode === 'advanced' ? draft.referenceImageMode : (0, reference_mode_1.defaultReferenceImageMode)(mainModelReadsImages(registry, settings)),
        uploadedReferenceImages,
        pipelineMode: settings.pipelineMode,
        retrievalSetting: settings.retrievalSetting,
        manualReferenceIds: draft.manualReferenceIds,
        aspectRatio: settings.aspectRatio,
        numCandidates: settings.numCandidates,
        maxCriticRounds: settings.maxCriticRounds,
    });
}
function defaultGenerationSettings(registry) {
    var _a;
    const simpleProvider = registry.providers.tokendance ? 'tokendance' : 'bailian';
    const routes = (0, model_routing_1.providerDefaultRoutes)(simpleProvider, registry);
    const resolutions = (_a = (0, model_registry_1.findRegistryModel)(registry, routes.image.accessProvider, routes.image.modelId)) === null || _a === void 0 ? void 0 : _a.capabilities.resolutions;
    return {
        configurationMode: 'simple',
        simpleProvider,
        modelRoutes: routes,
        outputFormat: 'png',
        imageSize: (resolutions === null || resolutions === void 0 ? void 0 : resolutions.includes('1K')) ? '1K' : (resolutions === null || resolutions === void 0 ? void 0 : resolutions[0]) || '',
        aspectRatio: 'auto',
        pipelineMode: 'planner_critic',
        retrievalSetting: 'none',
        numCandidates: 1,
        maxCriticRounds: 1,
    };
}
const PIPELINE_LABELS = { planner_critic: '规划器 + 评审器', full: '完整流程', vanilla: '基础生成' };
const RETRIEVAL_LABELS = { none: '不检索', auto: '自动检索', random: '随机参考', manual: '手动参考' };
function settingsSummary(settings, registry) {
    const routes = settings.modelRoutes;
    const label = (role) => { var _a; return ((_a = (0, model_registry_1.findRegistryModel)(registry, routes[role].accessProvider, routes[role].modelId)) === null || _a === void 0 ? void 0 : _a.label) || routes[role].modelId; };
    const textRoute = routes.main.accessProvider === routes.vision.accessProvider && routes.main.modelId === routes.vision.modelId ? `主 / 识图 ${label('main')}` : `主 ${label('main')} · 识图 ${label('vision')}`;
    return {
        settingsSummary: `图像 ${label('image')} · ${textRoute}`,
        settingsSummaryDetails: [
            `${settings.aspectRatio === 'auto' ? '自动比例' : settings.aspectRatio} · ${settings.outputFormat.toUpperCase()}${settings.outputFormat === 'png' ? ` · ${(0, aspect_ratios_1.resolutionLabel)(settings.imageSize)}` : ''}`,
            `${PIPELINE_LABELS[settings.pipelineMode] || settings.pipelineMode} · ${RETRIEVAL_LABELS[settings.retrievalSetting] || settings.retrievalSetting}`,
            `${settings.numCandidates} 张候选 · ${settings.maxCriticRounds} 轮评审`,
        ],
    };
}
