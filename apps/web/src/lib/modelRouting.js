import { bailianWorkspaceModel, bailianRouteFields } from './bailianWorkspace.js'
import { workflowRequiredRoles, workflowModelVisionStatus } from './workflow.js'
import { normalizeProviderRegions } from './providerRegions.js'
export const MODEL_ROUTE_ROLES = Object.freeze(['main', 'image', 'vision'])
export const DEFAULT_WEB_PROVIDER = 'tokendance'
const DEFAULT_TOKENDANCE_IMAGE_MODEL = 'seedream-5.0-pro'

export function providerDefaultRoutes(provider, registry, fallbackProviders) {
  const serverDefaults = registry?.providers?.[provider]?.defaults
  const fallback = fallbackProviders?.[provider]
  const defaults = serverDefaults || (fallback ? {
    main: fallback.mainModel,
    image: fallback.imageModel,
    vision: fallback.visionModel,
  } : null)
  if (!defaults?.main || !defaults?.image || !defaults?.vision) return null
  // Web's initial route differs from the shared catalog recommendation. Only
  // resolve defaults here; explicit user-selected routes never pass through it.
  const models = registry?.providers?.[provider]?.models ?? fallback?.registryModels
  // Ordinary presets prefer one capable main model within the chosen channel.
  // The live, region-filtered registry is authoritative; never infer vision from a name.
  const visualMain = (models || []).filter(model => model.roles?.includes('main') && workflowModelVisionStatus(model) === 'supported')
  const mainModel = visualMain.find(model => model.id === defaults.main)?.id
    || visualMain.find(model => model.id === defaults.vision)?.id
    || visualMain[0]?.id || defaults.main
  const imageModel = provider === DEFAULT_WEB_PROVIDER && models?.some(model =>
    model.id === DEFAULT_TOKENDANCE_IMAGE_MODEL && model.selectable !== false && model.roles?.includes('image'))
    ? DEFAULT_TOKENDANCE_IMAGE_MODEL : defaults.image
  return Object.fromEntries(MODEL_ROUTE_ROLES.map((role) => [role, {
    accessProvider: provider,
    modelId: role === 'main' ? mainModel : role === 'image' ? imageModel : defaults[role],
  }]))
}

export function registryReadinessMessage(status) {
  if (status === 'loading') return '正在读取模型与渠道能力，请稍候…'
  if (status === 'error') return '模型与渠道能力读取失败，请重试；当前配置已保留。'
  if (status === 'stale') return '模型目录暂未更新，已保留上次目录和当前配置；请重新读取后再提交。'
  return ''
}

export function buildModelSubmission({ configurationMode, modelRoutes, registry, registryStatus = registry ? 'ready' : 'loading', providerRegions, requiredRoles = MODEL_ROUTE_ROLES }) {
  assertCompleteRoutes(modelRoutes, requiredRoles)
  const executionRoutes = requiredRoles.map(role => modelRoutes[role])
  for (const route of executionRoutes) if (route.accessProvider === 'bailian' && bailianWorkspaceModel(route.modelId)) {
    if (!(registry?.bailianWorkspaceContractVersion >= 2) || !(registry?.routeContractVersion >= 1)) throw new Error('当前后端尚未支持百炼业务空间接入，配置已保留。')
    bailianRouteFields('bailian',route.modelId,route.bailian)
  }
  if (registryStatus === 'stale' || configurationMode === 'advanced' || executionRoutes.some(route => route.accessProvider === 'custom')) {
    const readinessMessage = registryReadinessMessage(registryStatus)
    if (readinessMessage) throw new Error(readinessMessage)
  }
  if (executionRoutes.some(route=>route.accessProvider === 'custom') && !(registry?.universalApiContractVersion >= 1)) throw new Error('当前后端尚未支持通用 API 接入；配置已保留。')
  if(executionRoutes.some(r=>r.accessProvider==='custom'&&(r.custom?.imageTool||r.custom?.azure||r.custom?.protocol?.startsWith('bedrock-')||r.custom?.auth==='bearer-expiring'))&&!(registry?.universalExtensionsVersion>=1))throw new Error('当前后端尚未支持此图像工具或云接口扩展；草稿已保留，请升级后端。')
  const explicitRoutesSupported = Number(registry?.routeContractVersion || 0) >= 1
  if (configurationMode === 'advanced' && !explicitRoutesSupported) {
    throw new Error('当前后端不支持专业模式的多渠道模型路由，请切回普通模式。')
  }
  /** @type {{ configurationMode: string, provider: string, mainModelName: string, imageGenModelName?: string, referenceVisionModelName?: string, providerRegions?: Record<string, string>, modelRoutes?: Record<string, { accessProvider: string, modelId: string }> }} */
  const submission = {
    configurationMode,
    provider: modelRoutes.main.accessProvider,
    mainModelName: modelRoutes.main.modelId,
    ...(requiredRoles.includes('image')?{imageGenModelName:modelRoutes.image.modelId}:{}),
    ...(requiredRoles.includes('vision')?{referenceVisionModelName:modelRoutes.vision.modelId}:{}),
  }
  if (providerRegions && executionRoutes.some(route => route.accessProvider === 'minimax')) {
    submission.providerRegions = normalizeProviderRegions(providerRegions)
    if (submission.providerRegions.minimax === 'cn' && !registry?.providerRegionContractVersion) throw new Error('当前服务端尚未支持 稀宇科技国内区域。')
  }
  if (explicitRoutesSupported) submission.modelRoutes = Object.fromEntries(requiredRoles.map(role=>[role,modelRoutes[role]]))
  return submission
}

export function requiredCreateRouteRoles(body, maxCriticRounds) {
  return workflowRequiredRoles({...body, action: 'createJob'}, maxCriticRounds)
}

export function requiredRefineRouteRoles(body) {
  return workflowRequiredRoles({...body, action: 'refineImage'})
}

export function uniqueProvidersForRoles(modelRoutes, roles) {
  const providers = []
  for (const role of orderedUniqueRoles(roles)) {
    const provider = modelRoutes?.[role]?.accessProvider
    if (provider && !providers.includes(provider)) providers.push(provider)
  }
  return providers
}

export function scopedApiKeysForRoles(modelRoutes, roles, apiKeys) {
  return Object.fromEntries(uniqueProvidersForRoles(modelRoutes, roles).filter(provider => provider !== 'tokendance').map(provider => {
    if (provider !== 'custom') return [provider, apiKeys?.[provider] || '']
    let envelope = {}
    try { envelope = JSON.parse(apiKeys?.custom || '{}') } catch { /* Admission reports missing credentials. */ }
    const ids = orderedUniqueRoles(roles).map(role => modelRoutes?.[role]).filter(route => route?.accessProvider === 'custom').map(route => route.custom?.connectionId)
    return [provider, JSON.stringify(Object.fromEntries(ids.filter(id => id && envelope?.[id]).map(id => [id, envelope[id]])))]
  }))
}

export function arkProbesForRoles(modelRoutes, roles) {
  return orderedUniqueRoles(roles)
    .filter((role) => modelRoutes?.[role]?.accessProvider === 'ark')
    .map((role) => ({ role, modelId: modelRoutes[role].modelId }))
}

export function arkVerificationKey(probe) {
  return `${probe.role}:${probe.modelId}`
}

export function missingArkVerifications(probes, verification) {
  return (probes || []).filter((probe) => verification?.[arkVerificationKey(probe)] !== 'verified')
}

export function nextArkVerificationBatch(probes, verification, confirmPaidImageProbe) {
  const unverified = missingArkVerifications(probes, verification)
  const freeProbes = unverified.filter((probe) => probe.role !== 'image')
  if (freeProbes.length) return { probes: freeProbes, confirmPaidImageProbe: false }
  const imageProbes = confirmPaidImageProbe ? unverified.filter((probe) => probe.role === 'image') : []
  return { probes: imageProbes, confirmPaidImageProbe: imageProbes.length > 0 }
}

export function clearArkVerificationForRole(verification, role) {
  return Object.fromEntries(Object.entries(verification || {}).filter(([key]) => !key.startsWith(`${role}:`)))
}

export function firstInvalidRequiredRoute({ roles, entries, outputFormat }) {
  const messages = {
    main: '请选择可用的主模型。',
    image: '请选择可用的图像生成模型。',
    vision: '请选择可用的视觉模型。',
  }
  for (const role of orderedUniqueRoles(roles)) {
    const entry = entries?.[role]
    if (!entry || entry.selectable === false || !entry.roles?.includes(role)) {
      return {
        setting: `${role}-model`,
        message: entry?.selectionDisabledReason || entry?.disabledReason || messages[role],
      }
    }
    if (role === 'image' && roles?.includes(role) && entry.capabilities?.outputFormats?.length && !entry.capabilities.outputFormats.includes(outputFormat)) {
      return { setting: 'image-model', message: `当前图像模型不支持 ${String(outputFormat).toUpperCase()} 输出。` }
    }
  }
  return null
}

function orderedUniqueRoles(roles) {
  const requested = new Set(roles || [])
  return MODEL_ROUTE_ROLES.filter((role) => requested.has(role))
}

function assertCompleteRoutes(modelRoutes, roles = MODEL_ROUTE_ROLES) {
  for (const role of roles) {
    const route = modelRoutes?.[role]
    if (!route?.accessProvider || !route?.modelId) throw new Error(`模型路线 ${role} 尚未完整选择。`)
  }
}

// The selection contains only role/provider/model identifiers. Connection drafts
// keep their original v1 storage key; credentials and validation are never saved.
const routingStorageKey = 'tuyan.model-routing.v1'
export function loadRoutingSelection(defaultRoutes, legacyDrafts, storage = globalThis.localStorage ?? globalThis.window?.localStorage) {
  const routes = {...defaultRoutes}
  let saved
  try { saved = JSON.parse(storage?.getItem(routingStorageKey) || 'null') } catch {}
  if (saved?.version === 1) {
    for (const role of MODEL_ROUTE_ROLES) {
      const route = saved.roles?.[role]
      if (route && typeof route.accessProvider === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(route.accessProvider) && typeof route.modelId === 'string' && route.modelId.length <= 256) {
        routes[role] = {accessProvider:route.accessProvider, modelId:route.modelId}
      }
    }
    return {mode:saved.mode === 'advanced' ? 'advanced' : 'simple', routes, hasProfessionalSelection:true}
  }
  // Earlier releases saved custom drafts without a mode. Restore every populated
  // role into professional mode, leaving untouched roles on their preset.
  for (const role of MODEL_ROUTE_ROLES) if (legacyDrafts?.[role]?.modelId?.trim()) routes[role] = {accessProvider:'custom',modelId:legacyDrafts[role].modelId}
  const migrated = Object.values(routes).some(route => route.accessProvider === 'custom')
  return {mode:migrated ? 'advanced' : 'simple', routes, hasProfessionalSelection:migrated}
}
export function saveRoutingSelection(mode, routes, storage = globalThis.localStorage ?? globalThis.window?.localStorage) {
  const roles = Object.fromEntries(MODEL_ROUTE_ROLES.map(role => [role,{accessProvider:routes[role].accessProvider, modelId:routes[role].modelId}]))
  try { storage?.setItem(routingStorageKey, JSON.stringify({version:1,mode:mode === 'advanced' ? 'advanced' : 'simple',roles})); return true } catch { return false }
}
export function mergeProfessionalRoutes(selection, customRoutes) {
  return Object.fromEntries(MODEL_ROUTE_ROLES.map(role => [role, selection[role].accessProvider === 'custom' ? customRoutes[role] : selection[role]]))
}
