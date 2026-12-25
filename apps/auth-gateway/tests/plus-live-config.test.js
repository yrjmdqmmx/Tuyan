import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadPlusConfig} from '../src/plus-config.js';
import {createAdminPilotPayment} from '../src/plus-admin-pilot.js';
import {fixturePlusPricing} from '../../../test-support/plus-fixture.mjs';
test('live pilot fails closed for public users, sandbox fallback and unready commerce',()=>{
 const base={NODE_ENV:'production',PLUS_ENABLED:'true',PLUS_ADMIN_ONLY:'true',PLUS_PAYMENT_ENVIRONMENT:'live'};
 assert.equal(loadPlusConfig(base).paymentConfigured,false);
 assert.throws(()=>loadPlusConfig({...base,PLUS_ADMIN_ONLY:'false'}),/ADMIN_ONLY_REQUIRED/);
 assert.throws(()=>loadPlusConfig({...base,PLUS_PAYMENT_ENVIRONMENT:'sandbox'}),/PRODUCTION_REQUIRES_LIVE/);
 assert.throws(()=>loadPlusConfig({...base,PLUS_EXECUTION_MODE:'simulation'}),/SIMULATION/);
 assert.throws(()=>loadPlusConfig({...base,PLUS_PAYMENT_RETURN_URL:'http://localhost/'}),/RETURN_URL/);
 const sandbox={...base,PLUS_WATCHA_SANDBOX_API_KEY:'sandbox-fixture',PLUS_WATCHA_SANDBOX_ENTITLEMENT_ID:'sandbox-ent',PLUS_PAYMENT_RETURN_URL:'https://tuyansci.cn/?view=account&section=account'};
 assert.equal(loadPlusConfig(sandbox).apiKey,'');assert.equal(loadPlusConfig(sandbox).entitlementId,'');
 for(const key of ['PLUS_NEW_PURCHASES_ENABLED','PLUS_NEW_TASKS_ENABLED'])assert.throws(()=>loadPlusConfig({...sandbox,[key]:'true',PLUS_LIVE_COMMERCE_READY:'true'}),/LIVE_NOT_READY/);
});
test('opening administrator commerce requires separate live resources and validated managed execution',()=>{
 const dir=mkdtempSync(join(tmpdir(),'tuyan-plus-config-'));try{
  const file=join(dir,'pricing.json');writeFileSync(file,JSON.stringify({...fixturePlusPricing,version:'plus-cn-20261225-v7',creditCostMicros:10000}));
  const base={NODE_ENV:'production',PLUS_ENABLED:'true',PLUS_ADMIN_ONLY:'true',PLUS_PAYMENT_ENVIRONMENT:'live',PLUS_EXECUTION_MODE:'managed',PLUS_MODEL_EXECUTION_ENABLED:'true',PLUS_BAILIAN_API_KEY:'fixture-only',PLUS_ARK_API_KEY:'fixture-ark',PLUS_PRICING_FILE:file,PLUS_WATCHA_LIVE_API_KEY:'live-fixture',PLUS_WATCHA_LIVE_ENTITLEMENT_ID:'live-ent',PLUS_PAYMENT_RETURN_URL:'https://tuyansci.cn/?view=account&section=account',PLUS_NEW_PURCHASES_ENABLED:'true',PLUS_NEW_TASKS_ENABLED:'true'};
  for(const key of ['PLUS_ARK_API_KEY','PLUS_BAILIAN_API_KEY'])assert.throws(()=>loadPlusConfig({...base,[key]:' '}),/PLUS_MODEL_NOT_CONFIGURED/);
  assert.throws(()=>loadPlusConfig(base),/LIVE_NOT_READY/);
  const enabled=loadPlusConfig({...base,PLUS_LIVE_COMMERCE_READY:'true'});assert.equal(enabled.modelExecutionEnabled,true);assert.equal(enabled.apiKey,'live-fixture');assert.equal(enabled.adminOnly,true);
  assert.throws(()=>loadPlusConfig({...base,PLUS_LIVE_COMMERCE_READY:'true',PLUS_MODEL_EXECUTION_ENABLED:'false'}),/LIVE_NOT_READY/);
 }finally{rmSync(dir,{recursive:true,force:true})}
});

const pilot = {
  SITE_EDITION:'global',
  NODE_ENV:'production', PLUS_ENABLED:'true', PLUS_ADMIN_ONLY:'true', PLUS_ADMIN_PILOT_PLAN:' pro ',
  PLUS_PAYMENT_ENVIRONMENT:'live', PLUS_NEW_TASKS_ENABLED:'true', PLUS_EXECUTION_MODE:'managed',
  PLUS_MODEL_EXECUTION_ENABLED:'true',
  PLUS_PRICING_FILE:fileURLToPath(new URL('../billing/plus-20261211-v3.json', import.meta.url)),
};

test('pilot grants require enabled admin-only Plus, paused purchases and a valid paid tier', () => {
  for (const [change, code] of [
    [{PLUS_ENABLED:'false'}, 'PLUS_ADMIN_PILOT_REQUIRES_ADMIN_ONLY'],
    [{PLUS_ADMIN_ONLY:'false'}, 'PLUS_ADMIN_PILOT_REQUIRES_ADMIN_ONLY'],
    [{PLUS_ADMIN_PILOT_PLAN:'free'}, 'PLUS_INVALID_ADMIN_PILOT_PLAN'],
    [{PLUS_ADMIN_PILOT_PLAN:'constructor'}, 'PLUS_INVALID_ADMIN_PILOT_PLAN'],
    [{PLUS_NEW_PURCHASES_ENABLED:'true', PLUS_LIVE_COMMERCE_READY:'true'}, 'PLUS_ADMIN_PILOT_FORBIDS_PURCHASES'],
    [{PLUS_MODEL_EXECUTION_ENABLED:'false'}, 'PLUS_LIVE_NOT_READY'],
  ]) {
    assert.throws(() => loadPlusConfig({...pilot, SITE_EDITION:'cn', ...change}), {message:code});
  }
  for (const plan of ['plus', 'pro', 'max', 'ultra']) {
    const config = loadPlusConfig({...pilot, PLUS_ADMIN_PILOT_PLAN:plan, PLUS_BAILIAN_API_KEY:'fixture-only'});
    assert.equal(config.adminPilotPlan, plan);
    assert.equal(config.paymentConfigured, false);
    assert.equal(config.newPurchasesEnabled, false);
    assert.equal(config.newTasksEnabled, true);
  }
  assert.equal(loadPlusConfig({PLUS_ADMIN_PILOT_PLAN:'  '}).adminPilotPlan, '');
});

test('managed pilot requires keyed text and image models; ordinary commerce requires every enabled provider', () => {
  for (const keys of [{}, {PLUS_ZENMUX_API_KEY:'text-only', PLUS_RUNWARE_API_KEY:'  '},
    {PLUS_ARK_API_KEY:'image-only'}, {PLUS_RUNWARE_API_KEY:'image-only'}]) {
    assert.throws(() => loadPlusConfig({...pilot, ...keys}), {message:'PLUS_MODEL_NOT_CONFIGURED'});
  }
  const overseas = {PLUS_ZENMUX_API_KEY:'text-fixture', PLUS_RUNWARE_API_KEY:'image-fixture'};
  assert.equal(loadPlusConfig({...pilot, ...overseas}).adminPilotPlan, 'pro');
  const normal = {...pilot, ...overseas, PLUS_ADMIN_PILOT_PLAN:'', PLUS_NEW_TASKS_ENABLED:'false',
    PLUS_BAILIAN_API_KEY:'domestic-fixture', PLUS_ARK_API_KEY:'image-fixture'};
  assert.ok(loadPlusConfig(normal).modelExecutionEnabled);
  for (const key of ['PLUS_BAILIAN_API_KEY', 'PLUS_ARK_API_KEY', ...Object.keys(overseas)]) {
    assert.throws(() => loadPlusConfig({...normal, [key]:' '}), {message:'PLUS_MODEL_NOT_CONFIGURED'});
  }
  assert.throws(() => loadPlusConfig({...normal, PLUS_NEW_TASKS_ENABLED:'true'}), {message:'PLUS_LIVE_NOT_READY'});
});

test('pilot adapter rechecks authorization and grants exactly the current UTC calendar month', async () => {
  const config = {enabled:true, adminOnly:true, newPurchasesEnabled:false, adminPilotPlan:'pro'};
  for (const change of [{enabled:false}, {adminOnly:false}, {newPurchasesEnabled:true}, {adminPilotPlan:'free'}, {adminPilotPlan:''}]) {
    await assert.rejects(createAdminPilotPayment({config:{...config, ...change}}).access(), /PLUS_.*ADMIN_PILOT/);
  }
  for (const [instant, start, end] of [
    ['2027-02-28T23:59:59.999Z', '2027-02-01', '2027-03-01'],
    ['2028-02-29T12:00Z', '2028-02-01', '2028-03-01'],
    ['2026-11-30T23:59:59Z', '2026-11-01', '2026-12-01'],
    ['2026-12-01T00:00:00Z', '2026-12-01', '2027-01-01'],
  ]) {
    const adapter = createAdminPilotPayment({config, now:() => Date.parse(instant)});
    assert.deepEqual(await adapter.access('owner', {planId:'ultra'}), {
      access:'granted', planId:'pro', startsAt:Date.parse(start) / 1000, expiresAt:Date.parse(end) / 1000,
    });
  }
});
