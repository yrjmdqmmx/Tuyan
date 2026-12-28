// Standalone contract. Keep the catalog, tariff code and server validators out of UI entry points.
export const ENTITLEMENT_CONTRACT_VERSION = 1;
export const RECOMMENDED_SUBSCRIPTION_TIER = 'pro';
export const TIER_ENTITLEMENT_ERROR_CODE = 'TIER_ENTITLEMENT_REQUIRED';
const freeze = Object.freeze;
const extend = (base, additions) => freeze([...base, ...additions]);
export const ENTITLEMENT_TIER_ORDER = /* @__PURE__ */ freeze(['free','plus','pro','max','ultra']);

export const FREE_JOURNAL_IDS = /* @__PURE__ */ freeze([
  'preprint-arxiv','thesis-gbt7713','academic-poster','nsfc-proposal','plos-one','ieee-access',
]);
export const PLUS_JOURNAL_IDS = /* @__PURE__ */ extend(FREE_JOURNAL_IDS, [
  'springer-nature-general','elsevier-general','wiley-general','acs-general',
  'ieee-transactions','aps-general','rsc-general','mdpi-general','taylor-francis-general',
  'cvpr','neurips','icml','iclr','acl','aaai','acm-chi',
]);
export const FREE_PUBLICATION_PALETTE_IDS = /* @__PURE__ */ freeze(['tuyan','okabe_ito','tol_bright','viridis','grayscale']);
export const FREE_SEMANTIC_PALETTE_IDS = /* @__PURE__ */ freeze([
  'tuyan_academic','okabe_ito','tuyan_academic_soft','okabe_ito_soft','matplotlib_viridis',
  'colorbrewer_rdbu','matplotlib_twilight_shifted',
]);
export const PLUS_SEMANTIC_PALETTE_IDS = /* @__PURE__ */ extend(FREE_SEMANTIC_PALETTE_IDS, [
  'tol_bright','tol_bright_soft','colorbrewer_set2',
  'colorbrewer_set2_soft','matplotlib_cividis','colorbrewer_blues','tol_burd',
]);
export const FREE_INFOGRAPHIC_TEMPLATE_IDS = /* @__PURE__ */ freeze(['discovery','protocol']);
export const PLUS_INFOGRAPHIC_TEMPLATE_IDS = /* @__PURE__ */ extend(FREE_INFOGRAPHIC_TEMPLATE_IDS, [
  'control','milestones','scales','measurements',
]);
export const FREE_TEMPLATE_ICON_IDS = /* @__PURE__ */ freeze([
  'tumour','cell-nuclei','chart-scatter','petri','antibody','microscope','chart-bar','target',
]);
export const PLUS_TEMPLATE_ICON_IDS = /* @__PURE__ */ extend(FREE_TEMPLATE_ICON_IDS, [
  'pipette','droplet','books','clipboard-data','chart-line','article',
  'tissue','cell','protein','nanoparticle','chart-histogram','circuit-voltmeter',
]);

function capabilities(tier, maxProjects, maxSyncedTasks) {
  const free = tier === 'free', full = !free && tier !== 'plus';
  return freeze({
    tier, maxProjects, maxSyncedTasks,
    managedModes: freeze(free ? [] : full ? ['fast','balanced','extreme'] : ['fast','balanced']),
    maxCandidates: full ? 6 : free ? 1 : 2,
    maxReviewRounds: full ? 5 : free ? 1 : 2,
    allowedImageSizes: freeze(full ? ['1K','2K','4K'] : ['1K','2K']),
    exportFormats: freeze(['png','svg',...(free ? [] : ['pdf','eps','tiff']),...(full ? ['pptx'] : [])]),
    maxExportDpi: full ? 600 : 300,
    allJournals: full,
    allowedJournalIds: full ? null : free ? FREE_JOURNAL_IDS : PLUS_JOURNAL_IDS,
    journalStyleCards: full,
    allPublicationPalettes: !free,
    allowedPublicationPaletteIds: free ? FREE_PUBLICATION_PALETTE_IDS : null,
    allSemanticPalettes: full,
    allowedSemanticPaletteIds: full ? null : free ? FREE_SEMANTIC_PALETTE_IDS : PLUS_SEMANTIC_PALETTE_IDS,
    panelComposer: !free,
    projectEntityLock: full,
    bilingualCaptionCheck: full,
    allInfographicTemplates: full,
    allowedInfographicTemplateIds: full ? null : free ? FREE_INFOGRAPHIC_TEMPLATE_IDS : PLUS_INFOGRAPHIC_TEMPLATE_IDS,
    scientificIconMode: full ? 'all' : free ? 'starter' : 'half',
  });
}

export const ENTITLEMENT_TIERS = /* @__PURE__ */ freeze({
  free: /* @__PURE__ */ capabilities('free', 1, 20),
  plus: /* @__PURE__ */ capabilities('plus', 5, 100),
  pro: /* @__PURE__ */ capabilities('pro', 25, 300),
  max: /* @__PURE__ */ capabilities('max', 100, 1000),
  ultra: /* @__PURE__ */ capabilities('ultra', 100, 1000),
});

export function normalizeSubscriptionTier(tier) {
  return ENTITLEMENT_TIER_ORDER.includes(tier) ? tier : 'free';
}
export const resolveEntitlements = tier => ENTITLEMENT_TIERS[normalizeSubscriptionTier(tier)];
export function tierMeets(current, required) {
  const floor = ENTITLEMENT_TIER_ORDER.indexOf(required);
  return floor >= 0 && ENTITLEMENT_TIER_ORDER.indexOf(normalizeSubscriptionTier(current)) >= floor;
}
export function activeSubscriptionTier(member, nowMs = Date.now()) {
  return member?.status === 'active' && (member.expiresAt == null || member.expiresAt * 1000 > nowMs)
    ? normalizeSubscriptionTier(member.planId) : 'free';
}

const required = (id, free, plus) => free.includes(id) ? 'free' : plus.includes(id) ? 'plus' : 'pro';
export const requiredTierForJournal = id => id ? required(id, FREE_JOURNAL_IDS, PLUS_JOURNAL_IDS) : 'free';
export const isJournalUnlocked = (tier, id) => tierMeets(tier, requiredTierForJournal(id));
export const isPublicationPaletteUnlocked = (tier, id) => tierMeets(tier, 'plus') || FREE_PUBLICATION_PALETTE_IDS.includes(id);
export const isSemanticPaletteUnlocked = (tier, id) => tierMeets(tier, required(id, FREE_SEMANTIC_PALETTE_IDS, PLUS_SEMANTIC_PALETTE_IDS));
export const requiredTierForInfographicTemplate = id => required(id, FREE_INFOGRAPHIC_TEMPLATE_IDS, PLUS_INFOGRAPHIC_TEMPLATE_IDS);
export const isInfographicTemplateUnlocked = (tier, id) => tierMeets(tier, requiredTierForInfographicTemplate(id));
export function isScientificIconUnlocked(tier, id, index, total) {
  if (tierMeets(tier, 'pro')) return true;
  const plus = tierMeets(tier, 'plus');
  return (index >= 0 && index < (plus ? Math.ceil(total / 2) : 4)) ||
    (plus ? PLUS_TEMPLATE_ICON_IDS : FREE_TEMPLATE_ICON_IDS).includes(id);
}

export function createEntitlementError({ feature, currentTier, requiredTier, siteEdition }) {
  const name = requiredTier[0].toUpperCase() + requiredTier.slice(1);
  const messageZh = `此功能需开通 ${name} 及以上会员方案。`;
  const messageEn = `This feature requires ${name} or higher.`;
  return Object.assign(new Error(siteEdition === 'global' ? messageEn : messageZh), {
    code: TIER_ENTITLEMENT_ERROR_CODE, businessCode: TIER_ENTITLEMENT_ERROR_CODE, status: 403,
    feature, currentTier: normalizeSubscriptionTier(currentTier), requiredTier, requestState: 'not_sent',
    messageZh, messageEn,
  });
}

function admission(tier, { siteEdition } = {}) {
  const ent = resolveEntitlements(tier);
  const deny = (feature, requiredTier = 'pro') => {
    throw createEntitlementError({ feature, currentTier: ent.tier, requiredTier, siteEdition });
  };
  function journal(id) {
    if (!isJournalUnlocked(tier, id)) deny('journal_preset', requiredTierForJournal(id));
  }
  function palette(id) {
    if (typeof id === 'string' && id && id !== 'default' && !isPublicationPaletteUnlocked(tier, id))
      deny('publication_palette', 'plus');
  }
  function job(body, candidates, reviews, imageSize) {
    if (Number.isFinite(candidates) && candidates > ent.maxCandidates) deny('candidate_count', candidates <= 2 ? 'plus' : 'pro');
    if (Number.isFinite(reviews) && reviews > ent.maxReviewRounds) deny('review_rounds', reviews <= 2 ? 'plus' : 'pro');
    if (imageSize === '4K' && !ent.allowedImageSizes.includes('4K')) deny('image_size_4k');
    if (body?.projectVisualProfile != null && !ent.projectEntityLock) deny('project_entity_lock');
    journal(body?.journalSelection?.journalId ?? body?.journalId);
    palette(body?.figureStyle?.palette);
    palette(body?.figureData?.options?.palette);
  }
  return { ent, deny, job, journal, palette };
}

export function assertManagedTaskEntitlement(tier, spec, request, options) {
  const { ent, deny, job } = admission(tier, options);
  if (!ent.managedModes.includes(spec.mode ?? 'fast')) {
    if (spec.mode === 'extreme') deny('managed_mode_extreme');
    deny('managed_mode', 'plus');
  }
  job(request, spec.candidates, spec.reviews, spec.imageSize);
}

export function assertByokJobEntitlement(tier, body, options) {
  const { job } = admission(tier, options);
  if (body.action === 'createJob') job(body, Number(body.numCandidates ?? 1), Number(body.maxCriticRounds ?? 1), body.imageSize);
  if (body.action === 'refineImage') job(body, 1, 0, body.imageSize);
}

export function assertFigureActionEntitlement(tier, body, options) {
  const { ent, deny, journal } = admission(tier, options);
  if (body.action === 'composeFigurePanels' && !ent.panelComposer) deny('panel_composer', 'plus');
  if (body.action === 'exportFigure') {
    if (['pdf','eps','tiff','pptx'].includes(body.format) && !ent.exportFormats.includes(body.format))
      deny('export_format', body.format === 'pptx' ? 'pro' : 'plus');
    if (Number(body.dpi) > ent.maxExportDpi) deny('export_dpi_600');
  }
  if (body.action === 'preflightFigure' || body.action === 'exportFigure')
    journal(body.journalSelection?.journalId ?? body.journalId);
}

export function assertWorkspaceWriteEntitlement(tier, previous, next, options) {
  const { ent, deny, journal, palette } = admission(tier, options);
  // Compare IDs, not counts. Replacing a row or restoring a deleted task consumes a slot.
  function checkRows(field, rows, quota, feature) {
    const before = new Map(previous?.[field]?.map(row => [row.id, row]));
    if (rows.length > ent[quota] && rows.some(row => !before.has(row.id) || before.get(row.id).deleted)) {
      const requiredTier = ['plus','pro','max'].find(plan => ENTITLEMENT_TIERS[plan][quota] >= rows.length);
      deny(feature, requiredTier ?? 'max');
    }
    for (const row of rows) {
      const old = before.get(row.id);
      const id = row.journalSelection?.journalId;
      if (id !== old?.journalSelection?.journalId) journal(id);
      if (field === 'projects') {
        if (row.paletteId !== old?.paletteId) palette(row.paletteId);
        if (!ent.projectEntityLock && row.visualProfile !== undefined &&
            JSON.stringify(row.visualProfile) !== JSON.stringify(old?.visualProfile)) deny('project_entity_lock');
      }
    }
  }
  checkRows('projects', next.projects ?? [], 'maxProjects', 'project_quota');
  checkRows('tasks', (next.tasks ?? []).filter(task => !task.deleted), 'maxSyncedTasks', 'task_quota');
}

// Non-throwing checks for pickers and draft validation. Propagate programming errors.
function check(assertion, args) {
  try { assertion(...args); return null; }
  catch (error) {
    if (error.code !== TIER_ENTITLEMENT_ERROR_CODE) throw error;
    return { ...error };
  }
}
export const checkManagedTaskEntitlement = (...args) => check(assertManagedTaskEntitlement, args);
export const checkByokJobEntitlement = (...args) => check(assertByokJobEntitlement, args);
export const checkFigureActionEntitlement = (...args) => check(assertFigureActionEntitlement, args);
export const checkWorkspaceWriteEntitlement = (...args) => check(assertWorkspaceWriteEntitlement, args);
