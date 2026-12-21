// Generated from config/bailian-workspace.json and packages/api/src/bailian-workspace.ts
export const BAILIAN_WORKSPACE_CONTRACT = { "version": 2, "checkedAt": "2026-10-26", "regions": { "cn-beijing": "华北2（北京）", "ap-southeast-1": "新加坡", "us-east-1": "美国（弗吉尼亚）", "eu-central-1": "德国（法兰克福）", "ap-northeast-1": "日本（东京）" }, "models": { "deepseek-v4.1-flash-1017": { "regions": ["cn-beijing", "ap-southeast-1", "us-east-1", "eu-central-1", "ap-northeast-1"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/deepseek-api", "https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions"], "productInputModalities": ["text", "image"], "notes": "文本与图片输入、文本输出；图片经本地读取后使用 Base64 Data URL，图研最多3张、4MiB/张、12MiB合计；音视频和工具未接入。真实调用未验证。" }, "MiniMax/MiniMax-M3.1-Flash": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/minimax-api-by-minimax", "https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions"], "productInputModalities": ["text", "image"], "notes": "文本与图片输入、文本输出；图片经本地读取后使用 Base64 Data URL，图研最多3张、4MiB/张、12MiB合计；音视频和工具未接入。真实调用未验证。" }, "xiaomi/mimo-v2.6-pro-ultraspeed": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/mimo", "https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions"], "productInputModalities": ["text", "image"], "notes": "文本与图片输入、文本输出；图片经本地读取后使用 Base64 Data URL，图研最多3张、4MiB/张、12MiB合计；音视频和工具未接入。真实调用未验证。" }, "kimi-k3.1-pro-prime": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/newly-released-models", "https://help.aliyun.com/zh/model-studio/prime-mode.md", "https://help.aliyun.com/zh/model-studio/kimi-api", "https://help.aliyun.com/zh/model-studio/kimi-k3-1-pro"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，使用渠道默认思考参数。" }, "Xing/Xing4.1-Preview": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/xing-4-1-preview-by-xing", "https://help.aliyun.com/zh/model-studio/xing"], "productInputModalities": ["text"], "notes": "北京业务空间，使用渠道默认思考参数。" }, "vidu/viduq3.1-fast_reference2image": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/viduq3-1-fast-reference2image", "https://help.aliyun.com/zh/model-studio/vidu-image-generation-api-reference.md"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，异步任务生成单张图片。" }, "glm-5.4": { "regions": ["cn-beijing", "ap-southeast-1", "us-east-1", "eu-central-1", "ap-northeast-1"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/glm-5-4"], "productInputModalities": ["text", "image"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "ZHIPU/GLM-5.4": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/glm-5-4-by-zhipu"], "productInputModalities": ["text", "image"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "MiniMax/MiniMax-M4": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/minimax-m4"], "productInputModalities": ["text", "image"], "notes": "始终开启思考，默认 max；支持 low、medium、high、xhigh、max。" }, "stepfun/step-5": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/step-5"], "productInputModalities": ["text", "image"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "kimi-k3.1-pro": { "regions": ["cn-beijing", "ap-southeast-1", "us-east-1", "eu-central-1", "ap-northeast-1"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/kimi-k3-1-pro"], "productInputModalities": ["text", "image"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "antdigital/Ling-3.1-flash": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/ling-3-1-flash-by-antdigital"], "productInputModalities": ["text"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "vidu/vidu-i2.5-fos_reference2image": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/vidu-i2-5-fos-reference2image", "https://help.aliyun.com/zh/model-studio/vidu-image-generation-api-reference"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，图研每次生成一张图片，精修可传一张原图。" }, "vidu/vidu-i2.5-solis_reference2image": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/vidu-i2-5-solis-reference2image", "https://help.aliyun.com/zh/model-studio/vidu-image-generation-api-reference"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，图研每次生成一张图片，精修可传一张原图。" }, "kling/kling-v4-image-generation": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/kling-image-generation-api-reference"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，图研每次生成一张图片，精修可传一张原图。" }, "kling/kling-v4-long-image-generation": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/kling-long-image-generation-api-reference"], "productInputModalities": ["text", "image"], "notes": "北京业务空间，图研每次生成一张图片，精修可传一张原图。使用网页设计场景，原图作为主体参考。" }, "antdigital/ling-3.2-air": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/ling-3-2-air-by-antdigital"], "productInputModalities": ["text", "image"], "notes": "使用业务空间的 OpenAI 兼容接口。" }, "deepseek-v4.1-flash-1214": { "regions": ["cn-beijing", "ap-southeast-1", "us-east-1", "eu-central-1", "ap-northeast-1"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/deepseek-v4-1-flash"], "productInputModalities": ["text", "image"], "notes": "图研开放文本和图片输入，未验证账户权限。" }, "vanchin/deepseek-v4.1-flash-1214": { "regions": ["cn-beijing"], "sourceUrls": ["https://help.aliyun.com/zh/model-studio/deepseek-v4-1-flash-by-vanchin"], "productInputModalities": ["text", "image"], "notes": "图研开放文本和图片输入，未验证账户权限。" } } };
export const BAILIAN_WORKSPACE_REGIONS = BAILIAN_WORKSPACE_CONTRACT.regions;
export function bailianWorkspaceModel(modelId) {
    return Object.hasOwn(BAILIAN_WORKSPACE_CONTRACT.models, modelId);
}
function bailianConfigurationError(message) {
    return Object.assign(new Error(message), { status: 400, statusCode: 400, businessCode: 'BAILIAN_WORKSPACE_INVALID', publicMessage: true });
}
export function normalizeBailianWorkspace(value) {
    if (value == null)
        return undefined;
    const v = value;
    if (typeof value !== 'object' || Array.isArray(value) || typeof v.workspaceId !== 'string'
        || !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(v.workspaceId.trim())) {
        throw bailianConfigurationError('请填写有效的百炼业务空间 ID（1～63 位字母、数字或内部连字符，不填写网址）。');
    }
    if (typeof v.region !== 'string' || !Object.hasOwn(BAILIAN_WORKSPACE_REGIONS, v.region)) {
        throw bailianConfigurationError('请选择已支持的百炼服务地区。');
    }
    return { workspaceId: v.workspaceId.trim(), region: v.region };
}
// Only audited new identities opt in. Existing IDs keep their original route,
// even when the same connection also supplies a workspace for new models.
export function bailianRouteFields(provider, modelId, value) {
    if (provider !== 'bailian' || !bailianWorkspaceModel(modelId))
        return {};
    const workspace = normalizeBailianWorkspace(value);
    if (!workspace)
        throw bailianConfigurationError('此型号需要百炼业务空间 ID 和服务地区，请在模型管理中配置连接。');
    const allowed = BAILIAN_WORKSPACE_CONTRACT.models[modelId].regions;
    if (!allowed.includes(workspace.region))
        throw bailianConfigurationError('此百炼型号仅支持：' + allowed.map(region => BAILIAN_WORKSPACE_REGIONS[region]).join('、'));
    return { bailian: workspace };
}
export function bailianWorkspaceIssue(provider, modelId, value) {
    try {
        bailianRouteFields(provider, modelId, value);
        return '';
    }
    catch (error) {
        return error.message;
    }
}
export function bailianTextBaseUrl(modelId, value) {
    const { bailian } = bailianRouteFields('bailian', modelId, value);
    return bailian ? `https://${bailian.workspaceId}.${bailian.region}.maas.aliyuncs.com/compatible-mode/v1`
        : 'https://dashscope.aliyuncs.com/compatible-mode/v1';
}
