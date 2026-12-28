import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOURNAL_NAMES } from './journal-constants.js';
import { PUBLICATION_PALETTE_IDS } from './publication-palettes.mjs';
import { SEMANTIC_PALETTES } from './semantic-palettes.mjs';
import {
  ENTITLEMENT_CONTRACT_VERSION, ENTITLEMENT_TIERS, ENTITLEMENT_TIER_ORDER, RECOMMENDED_SUBSCRIPTION_TIER,
  TIER_ENTITLEMENT_ERROR_CODE, activeSubscriptionTier, tierMeets, resolveEntitlements,
  isJournalUnlocked, isPublicationPaletteUnlocked, isSemanticPaletteUnlocked,
  isScientificIconUnlocked, isInfographicTemplateUnlocked, requiredTierForInfographicTemplate,
  checkManagedTaskEntitlement, checkByokJobEntitlement, checkFigureActionEntitlement, checkWorkspaceWriteEntitlement,
  assertManagedTaskEntitlement, assertWorkspaceWriteEntitlement,
} from '@paperbanana/api/entitlements';

test('standalone immutable contract reaches full functionality at Pro', () => {
  assert.doesNotMatch(readFileSync(new URL('./entitlements.mjs', import.meta.url), 'utf8'), /\bimport\b/);
  assert.equal(ENTITLEMENT_CONTRACT_VERSION, 1);
  assert.equal(RECOMMENDED_SUBSCRIPTION_TIER, 'pro');
  assert.deepEqual(ENTITLEMENT_TIER_ORDER, ['free','plus','pro','max','ultra']);
  assert.ok(Object.isFrozen(ENTITLEMENT_TIERS));
  const functionality = ({tier, maxProjects, maxSyncedTasks, ...features}) => features;
  for (const tier of ['max','ultra'])
    assert.deepEqual(functionality(resolveEntitlements(tier)), functionality(ENTITLEMENT_TIERS.pro));
  assert.deepEqual(ENTITLEMENT_TIER_ORDER.map(tier => {
    const ent = resolveEntitlements(tier);
    assert.ok(Object.isFrozen(ent));
    for (const value of Object.values(ent)) if (Array.isArray(value)) assert.ok(Object.isFrozen(value));
    return [ent.tier, ent.maxCandidates, ent.maxReviewRounds, ent.maxProjects, ent.maxSyncedTasks, ent.bilingualCaptionCheck];
  }), [
    ['free',1,1,1,20,false], ['plus',2,2,5,100,false], ['pro',6,5,25,300,true],
    ['max',6,5,100,1000,true], ['ultra',6,5,100,1000,true],
  ]);
});

test('credits are independent of active status, expiry in seconds is exclusive', () => {
  const member = {planId:'pro', status:'active', expiresAt:100, available:0};
  assert.equal(activeSubscriptionTier(member, 99999), 'pro');
  assert.equal(activeSubscriptionTier(member, 100000), 'free');
  assert.equal(activeSubscriptionTier({...member, expiresAt:null}), 'pro');
  for (const status of ['inactive','refund_requested','refunded','pilot_ended','suspended','expired','review_required'])
    assert.equal(activeSubscriptionTier({...member, status}, 1), 'free');
  for (const planId of [null, undefined, 'constructor', '__proto__', 'Pro', ['ultra']]) {
    assert.equal(activeSubscriptionTier({...member, planId}, 1), 'free');
    assert.equal(resolveEntitlements(planId).tier, 'free');
  }
  assert.equal(tierMeets('plus','pro'), false);
  assert.equal(tierMeets('max','pro'), true);
  assert.equal(tierMeets('max','unknown'), false);
});

test('registries agree with venue and palette IDs, template defaults remain usable', () => {
  for (const [tier,journals,palettes,semantic,templates] of [
    ['free',6,5,7,2], ['plus',22,10,14,6], ['pro',60,10,28,null],
  ]) {
    assert.equal(Object.keys(JOURNAL_NAMES).filter(id => isJournalUnlocked(tier,id)).length, journals);
    assert.equal(PUBLICATION_PALETTE_IDS.filter(id => isPublicationPaletteUnlocked(tier,id)).length, palettes);
    assert.equal(SEMANTIC_PALETTES.filter(({id}) => isSemanticPaletteUnlocked(tier,id)).length, semantic);
    assert.equal(resolveEntitlements(tier).allowedInfographicTemplateIds?.length ?? null, templates);
  }
  assert.ok(isJournalUnlocked('free', null));
  assert.ok(isInfographicTemplateUnlocked('free', 'protocol'));
  assert.equal(requiredTierForInfographicTemplate('control'), 'plus');
  assert.equal(requiredTierForInfographicTemplate('validation'), 'pro');
  for (const [tier,limit,exception] of [['free',4,'target'],['plus',6,'pipette']]) {
    assert.ok(isScientificIconUnlocked(tier, 'example', limit - 1, 11));
    assert.ok(!isScientificIconUnlocked(tier, 'example', limit, 11));
    assert.ok(isScientificIconUnlocked(tier, exception, 10, 11));
  }
  assert.ok(isScientificIconUnlocked('pro', 'example', 10, 11));
});

test('managed and BYOK admission agree on counts, 4K, visual locks, palettes and journals', () => {
  const create = {action:'createJob'};
  assert.equal(checkByokJobEntitlement('free', {...create, maxCriticRounds:0, imageSize:'2K'}), null);
  assert.equal(checkByokJobEntitlement('free', {action:'refineImage', maxCriticRounds:4}), null);
  for (const [spec,fields,feature,requiredTier] of [
    [{candidates:2},{},'candidate_count','plus'], [{reviews:3},{},'review_rounds','pro'],
    [{imageSize:'4K'},{},'image_size_4k','pro'], [{},{projectVisualProfile:{}},'project_entity_lock','pro'],
    [{},{journalSelection:{journalId:'neurips'}},'journal_preset','plus'],
    [{},{journalSelection:{journalId:'nature'}},'journal_preset','pro'],
    [{},{figureStyle:{palette:'default'},figureData:{options:{palette:'nature'}}},'publication_palette','plus'],
  ]) {
    const body = {...create, ...fields, numCandidates:spec.candidates, maxCriticRounds:spec.reviews, imageSize:spec.imageSize};
    const denial = checkByokJobEntitlement('free', body);
    assert.deepEqual([denial.feature, denial.requiredTier, denial.requestState], [feature, requiredTier, 'not_sent']);
    assert.equal(checkByokJobEntitlement(requiredTier, body), null);
    if (requiredTier === 'pro') assert.equal(checkManagedTaskEntitlement('plus', spec, fields).feature, feature);
    assertManagedTaskEntitlement(requiredTier, spec, fields);
  }
  assert.equal(checkByokJobEntitlement('free', {action:'refineImage',imageSize:'4K'}).requiredTier, 'pro');
  assert.throws(() => assertManagedTaskEntitlement('plus', {mode:'extreme'}, null, {siteEdition:'global'}),
    {status:403, code:TIER_ENTITLEMENT_ERROR_CODE, message:/^This feature requires Pro/});
});

test('only gated formats are intercepted and preflight uses the same journal policy', () => {
  const check = (tier,format,dpi=300) => checkFigureActionEntitlement(tier, {action:'exportFigure', format, dpi});
  for (const format of ['original','jpg','jpeg','png','svg','unknown']) assert.equal(check('free',format), null);
  for (const format of ['pdf','eps','tiff']) {
    assert.equal(check('free',format).requiredTier, 'plus');
    assert.equal(check('plus',format), null);
  }
  assert.equal(check('plus','pptx').requiredTier, 'pro');
  assert.equal(check('plus','png','600').feature, 'export_dpi_600');
  assert.equal(check('pro','pptx',600), null);
  assert.equal(checkFigureActionEntitlement('free', {action:'composeFigurePanels'}).feature, 'panel_composer');
  for (const action of ['preflightFigure','exportFigure'])
    assert.equal(checkFigureActionEntitlement('plus', {action,journalId:'nature'}).requiredTier, 'pro');
});

test('grandfathering counts live IDs, prevents swaps above quota, allows removals and unrelated edits', () => {
  const rows = count => Array.from({length:count}, (_,i) => ({id:String(i)}));
  for (const [tier,required] of [['free','plus'],['plus','pro'],['pro','max']]) {
    for (const [key,quota] of [['projects','maxProjects'],['tasks','maxSyncedTasks']]) {
      const prior = {[key]:rows(resolveEntitlements(tier)[quota] + 1)};
      const replaced = {[key]:[...prior[key].slice(1),{id:'new'}]};
      assert.equal(checkWorkspaceWriteEntitlement(tier, prior, replaced).requiredTier, required);
      assertWorkspaceWriteEntitlement(tier, prior, {[key]:prior[key].toReversed()});
      assertWorkspaceWriteEntitlement(tier, prior, {[key]:prior[key].slice(1)});
    }
  }
  const before = {projects:[{id:'p',visualProfile:{version:1},paletteId:'nature'}],tasks:rows(20)};
  before.tasks.push({id:'deleted',deleted:true});
  const deny = state => checkWorkspaceWriteEntitlement('free', before, state).feature;
  assertWorkspaceWriteEntitlement('free', null, {tasks:before.tasks});
  assertWorkspaceWriteEntitlement('free', before, {projects:[{id:'p'}]});
  assert.equal(deny({tasks:before.tasks.map(t => ({...t, deleted:false}))}), 'task_quota');
  assert.equal(deny({projects:[{id:'p',paletteId:'science'}]}), 'publication_palette');
  assert.equal(deny({tasks:[{id:'0',journalSelection:{journalId:'nature'}}]}), 'journal_preset');
});
