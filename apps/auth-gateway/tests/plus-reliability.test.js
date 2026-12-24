import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { fixturePlusPricing as pricing, fixturePlusWorkspace } from '../../../test-support/plus-fixture.mjs';
import { createPlusStore, PLUS_MUTATIONS } from '../src/plus-store.js';
import { createPlusCoreExecutor } from '../src/plus-executor.js';
import { createPlusService } from '../src/plus-service.js';
import { accountWorkspaceStore } from '../src/workspace-lifecycle.js';
const now = () => 2000_000,
  user = 'buyer',
  access = { access: 'granted', startsAt: 1000, expiresAt: 2600000 };
const create = (db = memoryDb(), namespace = 'sandbox:test') =>
  createPlusStore({ db, namespace, now, assertActive: async () => {} });
for (const [label, result, code] of [
  ['busy', { code: 429, requestState: 'not_sent' }, 'PLUS_ADMISSION_BUSY'],
  ['reference license', { code: 422, requestState: 'not_sent' }, 'PLUS_REFERENCE_REJECTED'],
  ['materials', { code: 422, requestState: 'not_sent', businessCode: 'MATERIAL_READ_ERROR' }, 'MATERIAL_READ_ERROR'],
  ['ordinary rejection', { code: 400 }],
  ['ambiguous', { code: 503 }],
  ['timeout', null],
  ['unrelated', { code: 422, operationKey: 'other', requestState: 'not_sent' }],
  ['accepted', { code: 429, jobId: 'already-admitted', requestState: 'not_sent' }],
]) {
  test('Core ' + label + ' preserves the admission/hold boundary', async () => {
    const workspace = fixturePlusWorkspace('svg'),
      key = workspace.runId,
      store = create();
    const config = {
      enabled: true,
      environment: 'sandbox',
      executionMode: 'managed',
      newTasksEnabled: true,
      modelExecutionEnabled: true,
      pricing,
      providerApiKeys: { ark: 'fixture', bailian: 'fixture' },
    };
    const executor = createPlusCoreExecutor({
      config,
      backend: {
        call: async (body) => {
          if (body.action === 'health') return { status: 200, data: { plusManagedContractVersion: 3 } };
          if (!result) throw Error('transport timeout');
          return { status: result.code, data: { operationKey: body.plusBilling.operationKey, ...result } };
        },
      },
      workspaceStore: {
        get: async () => ({
          state: { tasks: [{ id: workspace.taskId, activeRunId: key, runs: [{ id: key, status: 'submitting' }] }] },
        }),
      },
    });
    const service = createPlusService({
      config,
      store,
      executor,
      secret: 'fixture',
      now,
      payment: { access: async () => access },
    });
    const quote = await service.quote(user, { workspace, path: 'svg', kind: 'generate', mode: 'fast' });
    await assert.rejects(service.submit(user, { key, quote: quote.token, workspace, spec: quote.spec }), {
      code: code || 'PLUS_SUBMISSION_UNKNOWN',
    });
    assert.equal((await store.summary(user)).held, code ? 0 : quote.credits);
    assert.equal((await store.operation(user, key)).status, code ? 'released' : 'unknown');
  });
}

test('zero-paid Ultra pilot cannot receive cash and ending it never regrants the month', async () => {
  const store = create(memoryDb(), 'admin-pilot:live:ultra');
  const grant = { ...access, planId: 'ultra' };
  const membership = await store.reconcile(user, grant);
  assert.equal(membership.available, 32000);
  assert.equal(membership.paidFen, 0);
  await assert.rejects(store.requestRefund(user), { code: 'PLUS_REFUND_NOT_ELIGIBLE_NON_PAID', status: 403 });
  assert.equal((await store.summary(user)).status, 'active');
  await store.endPilot(user);
  assert.equal((await store.reconcile(user, grant)).status, 'pilot_ended');
});

test('positive confirmations resolve suspensions without replacing the original cash basis or duplicating credits', async () => {
  const store = create(),
    grant = { ...access, paidFen: 3010, eventAt: 1 };
  const cycle = await store.reconcile(user, grant);
  await store.reconcile(user, { access: 'purchase_required', eventAt: 2 });
  assert.equal((await store.reconcile(user, grant)).status, 'suspended');
  const restored = await store.reconcile(user, { ...grant, eventAt: 3, paidFen: 59900 });
  assert.equal(restored.status, 'active');
  assert.equal(restored.paidFen, 3010);
  assert.equal((await store.reconcile(user, { access: 'purchase_required', eventAt: 2 })).status, 'active');
  await store.reserve(user, {
    key: 'run',
    expectedCycleId: cycle.cycleId,
    credits: 1200,
    fingerprint: 'x'.repeat(64),
    pricingVersion: 'fixture',
  });
  await store.claimDispatch(user, 'run');
  await store.acceptJob(user, 'run', 'original');
  await store.settle(user, 'run', { kind: 'success', actualCredits: 1000, evidenceId: 'bill' });
  assert.equal((await store.requestRefund(user)).refundFen, 1505);
});

test('rate limit writes one window without an account transaction, checkout retains tier and issuance time', async () => {
  const db = memoryDb({ user: [{ _id: user, workspaceWriteVersion: 5 }] });
  const store = accountWorkspaceStore({
    db,
    mongoClient: {
      startSession() {
        assert.fail('unexpected write transaction');
      },
    },
    factory: createPlusStore,
    mutations: PLUS_MUTATIONS,
  });
  for (let i = 0; i < 90; i++) await store.consumeRequest(user, 'read');
  await assert.rejects(store.consumeRequest(user, 'read'), { status: 429 });
  assert.equal((await db.collection('user').findOne({ _id: user })).workspaceWriteVersion, 5);
  const ledger = create(db);
  await ledger.noteCheckout(user, 'ultra');
  assert.equal((await ledger.reconciliationBatch()).checkouts[0].checkoutPlanId, 'ultra');
});

for (const finalize of [false, true])
  test('paused Plus task ' + (finalize ? 'finishes without dispatch' : 'resumes the bound job'), async () => {
    const store = create(),
      cycle = await store.reconcile(user, access);
    const key = 'paused',
      jobId = 'original';
    await store.reserve(user, {
      key,
      expectedCycleId: cycle.cycleId,
      credits: 120,
      fingerprint: 'a'.repeat(64),
      pricingVersion: 'fixture',
    });
    await store.claimDispatch(user, key);
    await store.acceptJob(user, key, jobId);
    let resumed = false;
    const executor = {
      get: async () =>
        resumed
          ? { status: finalize ? 'failed' : 'completed', billing: 'confirmed_usage', actualCredits: 50 }
          : { status: 'failed', billing: 'unknown', recovery: { canResume: true } },
      recover: async (params) => {
        assert.deepEqual(params, { userId: user, operationKey: key, jobId, finalize });
        resumed = true;
      },
    };
    const service = createPlusService({ config: { newTasksEnabled: true }, store, executor, now });
    assert.equal((await service.poll(user, key)).operation.canResume, true);
    assert.equal((await service.recover(user, key, finalize)).operation.status, 'settled');
    assert.equal((await store.summary(user)).held, 0);
    assert.equal((await store.summary(user)).spent, 50);
    await assert.rejects(service.recover(user, key, finalize), /UNAVAILABLE/);
  });
