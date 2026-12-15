// Snapshot-only helpers: no catalogue import, even through a barrel or a cycle.
import {legacyRuleMetadata} from './journal-legacy-metadata.js';
const visual = new Set(['width','height','font','stroke','dpi','panels','color','background']);
export function activeJournalRules(snapshot, format) {
  if (!snapshot) return [];
  const s = snapshot.selection;
  return snapshot.rules.filter(rule => {
    const {formats, rasterKinds, contentTypes, stages, purposes} = rule.applicability;
    const excluded = rule.excludeStages ?? (!snapshot.specSchemaVersion ? legacyRuleMetadata[rule.id]?.excludeStages : undefined);
    return (!format || !formats || formats.includes(format)) &&
      (!rasterKinds || rasterKinds.includes(s.rasterKind)) &&
      (!contentTypes || contentTypes.includes(s.contentType)) &&
      (!stages || stages.includes(s.stage)) &&
      (!purposes || purposes.includes(s.purpose)) &&
      !excluded?.includes(s.stage);
  });
}

function resolvedDpi(value, kind) {
  if (!value) return;
  const min = value.byKind ? value.byKind[kind] : value.min;
  if (min == null && value.max == null) return;
  return { ...(min != null && {min}), ...(value.max != null && {max:value.max}),
    ...(value.exclusiveMin && {exclusiveMin:true}) };
}
function combine(rules, field) {
  const values = rules.filter(r => r.field === field && r.value).map(r => r.value);
  if (!values.length) return;
  const result = Object.assign({}, ...values);
  // For example, separate requirements govern numerals and Chinese text.
  if (result.families) result.families = [...new Set(values.flatMap(v => v.families ?? []))];
  return result;
}
function specifications(rules, selection) {
  const value = field => rules.find(r => r.field === field && r.value)?.value;
  const widthRule = value('width');
  const color = value('color');
  const strokeRule = rules.find(r => r.field === 'stroke' && r.value);
  const bonds = selection?.figureTypeId === 'chemical_reaction' && strokeRule?.chemicalBonds;
  return {
    widthPresets: widthRule?.presets ?? [],
    widthRule,
    heightMaxMm: value('height')?.max,
    font: combine(rules, 'font'),
    stroke: bonds ? {minPt:bonds.minPt} : strokeRule?.value,
    dpi: resolvedDpi(value('dpi'), selection?.rasterKind),
    panels: combine(rules, 'panels'),
    colorSpaces: color?.spacesByKind?.[selection?.rasterKind] ?? color?.spaces,
    whiteBackground: value('background')?.whiteRequired,
    acceptedFormats: value('format') ?? [],
  };
}

export function resolveJournalSpecs(snapshot, format, options = {}) {
  const selection = snapshot?.selection;
  const stageRules = activeJournalRules(snapshot, format);
  const early = selection?.stage === 'initial' || selection?.stage === 'revision';
  const productionRules = early
    ? activeJournalRules({...snapshot, selection:{...selection, stage:'production'}}, format)
    : stageRules;
  const available = new Set(stageRules.filter(r => r.value).map(r => r.field));
  const productionTarget = early ? productionRules
    .filter(r => visual.has(r.field) && r.value && !available.has(r.field))
    .map(r => ({...r, sourceStage:'production', advisoryInCurrentStage:true})) : [];
  // Formats and AI policies are never inherited. An explicit production check
  // selects the production rules without changing the original task/selection.
  const targetMode = early && options.checkMode === 'production-target';
  const rules = targetMode ? productionRules : [...stageRules, ...productionTarget];
  const sourceStage = targetMode || productionTarget.length ? 'production' : selection?.stage;
  const sourceStages = Object.fromEntries(rules.filter(r => visual.has(r.field) && r.value)
    .map(r => [r.field, targetMode || r.advisoryInCurrentStage ? 'production' : selection.stage]));
  return {stageRules, productionTarget, rules, effective:specifications(rules, selection),
    sourceStage, sourceStages, advisoryInCurrentStage:!!(targetMode || productionTarget.length)};
}

// Only the missing dimensions are sent as guidance. In particular a working
// width is not a mandate, nor does a source disagreement become a hard limit.
export function journalTargetPrompt(snapshot, format) {
  if (!snapshot?.specSchemaVersion || snapshot.selection.stage === 'production') return {};
  const {productionTarget} = resolveJournalSpecs(snapshot, format);
  if (!productionTarget.length) return {};
  const {widthRule, acceptedFormats, widthPresets, ...values} = specifications(productionTarget, snapshot.selection);
  const presets = widthPresets.map(p => p.widthMm);
  const targetSpecs = {
    sourceStage:'production', advisoryInCurrentStage:true,
    instruction:'终稿排版参考，按选定宽度绘制，不作为初投或修改稿的硬性门槛。',
    ...(presets.length && {widthPresets:presets}),
    ...(widthRule?.max && {widthMaxMm:widthRule.max}),
    ...(widthRule?.min && {widthMinMm:widthRule.min}),
    ...Object.fromEntries(Object.entries(values).filter(([, v]) => v != null)),
  };
  return {targetSpecs};
}
