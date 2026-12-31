import { ui } from '../lib/siteText.js';
import { hasAdminTier } from './plusGate.js';
import { globalSite } from '../lib/siteEdition.js';
import {CN_PLANS,CN_TIER_ORDER,CN_PRICING_VERSION,isCnPricingVersion,plusPlansForPricing,domesticKeysForPricing,PLUS_MODEL_POOL,SUBSCRIPTION_PLANS,SUBSCRIPTION_TIER_ORDER} from '../../../../packages/api/src/plus.mjs';

// Managed subscription view model. Every figure is read from the gateway
// catalog; the shared contract only fills fields an older response lacks.
// Loaded with the Plus page, drawing settings and the managed executor,
// never by the task shell.
export const MANAGED_MODES = Object.freeze(['fast', 'balanced', 'extreme']);
export const MODE_LABELS = Object.freeze({fast: ui('快速'), balanced: ui('均衡'), extreme: ui('极致')});
// Runware's verified size tables cover these ratios; the executor maps auto to 1:1.
export const STANDARD_ASPECT_RATIOS = Object.freeze(['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);
// Managed PNG requests default to 2K (buildWorkspaceRequest).
export const MANAGED_DEFAULT_SIZE = '2K';
const RATIO_ALIASES = {square: '1:1', landscape: '16:9', portrait: '9:16'};

export const formatCredits = value => (Number(value) || 0).toLocaleString('en-US');
export const formatYuan = fen => {
  const yuan = (Number(fen) || 0) / 100;
  return Number.isInteger(yuan) ? String(yuan) : yuan.toFixed(2);
};

export function catalogTierOrder(catalog) {
  if (!globalSite) return [...CN_TIER_ORDER];
  const order = Array.isArray(catalog?.tierOrder)
    ? catalog.tierOrder.filter(tier => typeof tier === 'string' && (catalog.plans?.[tier] || SUBSCRIPTION_PLANS[tier]))
    : [];
  return order.length ? order : [...SUBSCRIPTION_TIER_ORDER];
}

export function catalogPlan(catalog, tier) {
  if (!globalSite && Object.hasOwn(CN_PLANS,tier)) return plusPlansForPricing(catalogPricingVersion(catalog))[tier];
  const fallback = Object.hasOwn(SUBSCRIPTION_PLANS, tier) ? plusPlansForPricing(catalogPricingVersion(catalog))[tier] : null;
  const live = catalog?.plans && Object.hasOwn(catalog.plans, tier) ? catalog.plans[tier] : null;
  return fallback || live ? {...fallback, ...live, tier} : null;
}

/** Use the authenticated staff tier while the monthly grant is pending on either site. */
export function memberTier(membership, catalog) {
  if (hasAdminTier(catalog,globalSite)) return 'ultra';
  const tier = membership?.planId;
  return typeof tier === 'string' && catalogPlan(catalog, tier)?.managedExecution ? tier : 'plus';
}

export function tierAllows(catalog, tier, minTier = 'plus') {
  // A domestic Ultra grant is executable but is never a storefront SKU.
  const order = catalogTierOrder(catalog), have = order.indexOf(!globalSite && tier === 'ultra' ? 'max' : tier), need = order.indexOf(minTier);
  return have >= 0 && need >= 0 && need <= have;
}

export function tierPreset(catalog, tier, mode) {
  if (!globalSite) return plusPlansForPricing(catalogPricingVersion(catalog))[tier]?.presets?.[mode] ?? null;
  return catalog?.presets?.[tier]?.[mode] ?? catalogPlan(catalog, tier)?.presets?.[mode] ?? null;
}

export function catalogPricingVersion(catalog) {
  if (globalSite) return isCnPricingVersion(catalog?.pricingVersion) ? undefined : catalog?.pricingVersion;
  if (isCnPricingVersion(catalog?.pricingVersion)) return catalog.pricingVersion;
  // Older gateways predate catalog.pricingVersion. Only their live image
  // pool distinguishes v7 from the new default when the field is absent.
  const images = catalog?.modelPool?.image;
  return images?.['bailian:qwen-image-3.0-pro'] && !images['bailian:qwen-image-3.5']
    ? 'plus-cn-20261225-v7' : CN_PRICING_VERSION;
}

/**
 * Pool entries for one role, merged over the shared contract so model limits are always present.
 * A live pool is taken as sent: the gateway keeps a retired model only while its pricing still
 * enables it. The offline fallback never offers a retired model.
 */
export function poolEntries(catalog, role) {
  const base = PLUS_MODEL_POOL[role] || {}, live = catalog?.modelPool?.[role];
  if (!globalSite) {
    const version = catalogPricingVersion(catalog);
    return domesticKeysForPricing(version).filter(key => base[key] && (!live || live[key]))
      .map(key => ({...live?.[key], ...base[key], key}));
  }
  if (live && typeof live === 'object') return Object.entries(live).map(([key, entry]) => ({...base[key], ...entry, key}));
  return Object.entries(base).filter(([, entry]) => entry.retired !== true).map(([key, entry]) => ({...entry, key}));
}

// Presets name a key ("zenmux:…") or, for the Plus preset, a provider and bare model ID.
export function findPoolModel(entries, ref, provider) {
  if (typeof ref !== 'string' || !ref) return null;
  const exact = entries.find(entry => entry.key === ref) || (provider && entries.find(entry => entry.key === provider + ':' + ref));
  if (exact) return exact;
  const matches = entries.filter(entry => entry.modelId === ref);
  return matches.length === 1 ? matches[0] : null;
}

/** Preset models for the mode unless the member picked one; a stale pick resolves to null. */
export function resolveManagedModels({catalog, tier = 'plus', mode = 'fast', mainModel = '', imageModel = ''}) {
  const preset = tierPreset(catalog, tier, mode) || {};
  const text = poolEntries(catalog, 'text'), image = poolEntries(catalog, 'image');
  const presetText = findPoolModel(text, preset.mainModel, preset.mainProvider);
  const presetImage = findPoolModel(image, preset.imageModel, preset.imageProvider);
  return {
    presetText, presetImage,
    text: mainModel ? findPoolModel(text, mainModel) : presetText,
    image: imageModel ? findPoolModel(image, imageModel) : presetImage,
    textOverride: Boolean(mainModel), imageOverride: Boolean(imageModel),
  };
}

export function modelAccess(catalog, tier, entry) {
  if (!entry) return {ok: false, reason: 'missing'};
  if (!tierAllows(catalog, tier, entry.minTier || 'plus')) return {ok: false, reason: 'tier', need: entry.minTier};
  if (entry.available === false) return {ok: false, reason: 'unavailable'};
  return {ok: true};
}

/** Sizes the selected image model accepts for this operation; empty when it cannot run it. */
export function imageSizesFor(entry, editing = false) {
  if (!entry || editing && entry.generateOnly) return [];
  const sizes = editing ? entry.editSizes : entry.generateSizes;
  return Array.isArray(sizes) ? [...sizes] : [];
}

const VENDORS = {
  bailian: ui('阿里云百炼'), ark: ui('火山方舟'), anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google',
  'x-ai': 'xAI', xai: 'xAI', klingai: 'Kling AI', bfl: 'Black Forest Labs', recraft: 'Recraft', ideogram: 'Ideogram',
};
export function modelVendor(entry) {
  if (entry.provider === 'zenmux' || entry.provider === 'runware') {
    const prefix = String(entry.modelId).split(/[/:]/)[0];
    return VENDORS[prefix] || prefix;
  }
  return VENDORS[entry.provider] || entry.provider;
}

const planName = (catalog, tier) => catalogPlan(catalog, tier)?.name || tier;

/** Selectable pool grouped by vendor, each entry marked when the tier, service or operation rules it out. */
export function managedModelGroups(catalog, tier, role, {editing = false} = {}) {
  const groups = new Map();
  for (const entry of poolEntries(catalog, role)) {
    const access = modelAccess(catalog, tier, entry);
    const note = access.reason === 'tier' ? `${ui('需')} ${planName(catalog, access.need)}`
      : access.reason === 'unavailable' ? ui('暂不可用')
        : role === 'image' && editing && entry.generateOnly ? ui('仅生成') : '';
    const vendor = modelVendor(entry);
    if (!groups.has(vendor)) groups.set(vendor, []);
    groups.get(vendor).push({key: entry.key, label: entry.label, disabled: Boolean(note), note});
  }
  return [...groups].map(([vendor, models]) => ({vendor, models}));
}

function accessIssue(catalog, entry, access, role) {
  const name = role === 'text' ? ui('文本模型') : ui('绘图模型');
  if (access.reason === 'tier') return `${entry.label} ${ui('需')} ${planName(catalog, access.need)} ${ui('及以上方案，请在绘图设置改选')}${name}。`;
  return `${entry.label} ${ui('暂不可用，请在绘图设置改选')}${name}。`;
}

/**
 * The first reason this managed task cannot be quoted, or ''. Locked and
 * unavailable models are never submitted; size limits come from the model.
 */
export function managedTaskIssue({catalog, tier, mode, candidates, reviews, path, editing = false, imageSize, aspectRatio, mask = false, resolved}) {
  // Use the gateway's per-plan table. Older catalogs lack it and only expose
  // the original Plus presets. Never assume access to the Pro workflow on Plus.
  const entitlements = catalog?.entitlements?.[tier] ?? (tier === 'plus' ? {
    managedModes:['fast','balanced'], maxCandidates:2, maxReviewRounds:2, allowedImageSizes:['1K','2K'],
  } : null);
  if (entitlements && mode && !entitlements.managedModes.includes(mode)) return ui('请选择快速或均衡，或升级 Pro 使用极致推理。');
  if (entitlements && (candidates > entitlements.maxCandidates || reviews > entitlements.maxReviewRounds)) return ui('候选数或评审轮数超出套餐上限，请在绘图设置调整。');
  if (entitlements && imageSize === '4K' && !entitlements.allowedImageSizes.includes(imageSize)) return ui('请选择 1K 或 2K，或升级 Pro 使用 4K。');
  const {text, image, textOverride, imageOverride} = resolved;
  if (!text) return textOverride ? ui('所选文本模型已不在模型池，请在绘图设置改选。') : ui('当前方案暂无可用的文本模型。');
  const textAccess = modelAccess(catalog, tier, text);
  if (!textAccess.ok) return accessIssue(catalog, text, textAccess, 'text');
  if (path !== 'png') return '';
  if (!image) return imageOverride ? ui('所选绘图模型已不在模型池，请在绘图设置改选。') : ui('当前方案暂无可用的绘图模型。');
  const imageAccess = modelAccess(catalog, tier, image);
  if (!imageAccess.ok) return accessIssue(catalog, image, imageAccess, 'image');
  if (editing && image.generateOnly) return `${image.label} ${ui('仅支持生成，修改原图请在绘图设置改选绘图模型。')}`;
  const sizes = imageSizesFor(image, editing);
  if (imageSize && !sizes.includes(imageSize)) return `${image.label} ${editing ? ui('修改') : ui('生成')}${ui('支持')} ${sizes.join('、')}${ui('，请在绘图设置调整清晰度。')}`;
  if (image.provider === 'runware' && aspectRatio && !STANDARD_ASPECT_RATIOS.includes(RATIO_ALIASES[aspectRatio] || aspectRatio)) {
    return `${image.label} ${ui('支持')} ${STANDARD_ASPECT_RATIOS.slice(1).join('、')} ${ui('比例，请在绘图设置调整比例。')}`;
  }
  if (mask && !image.supportsMask) return `${image.label} ${ui('不支持遮罩编辑，请清除遮罩或改选绘图模型。')}`;
  return '';
}

/** Labels for a normalized spec (`plusTaskSpec` output) shown before credits are reserved. */
export function managedSpecSummary(catalog, spec) {
  const plan = catalogPlan(catalog, spec?.tier || 'plus');
  const text = findPoolModel(poolEntries(catalog, 'text'), spec?.mainModel);
  const image = spec?.imageModel ? findPoolModel(poolEntries(catalog, 'image'), spec.imageModel) : null;
  return {
    plan: plan?.name || spec?.tier || 'Plus', mode: MODE_LABELS[spec?.mode] || spec?.mode,
    text: text?.label || spec?.mainModel || '', image: image?.label || spec?.imageModel || '',
    overseas: [text, image].some(entry => entry?.billingKind === 'usd_receipt'),
  };
}

/** Preset text / image labels and the size of the pool a tier can pick from. */
export function tierModelHighlights(catalog, tier) {
  const text = new Set(), image = new Set();
  for (const mode of MANAGED_MODES) {
    const resolved = resolveManagedModels({catalog, tier, mode});
    if (resolved.presetText) text.add(resolved.presetText.label);
    if (resolved.presetImage) image.add(resolved.presetImage.label);
  }
  const selectable = ['text', 'image'].reduce((sum, role) => sum + poolEntries(catalog, role).filter(entry => tierAllows(catalog, tier, entry.minTier || 'plus')).length, 0);
  return {text: [...text], image: [...image], selectable};
}
