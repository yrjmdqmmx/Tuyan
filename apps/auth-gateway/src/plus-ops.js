import { createHash, randomUUID } from 'node:crypto';
import { inspectPlusLedger } from './plus-inspection.js';
import { createPlusStore } from './plus-store.js';
import { planPlusReconciliation, applyPlusReconciliation } from './plus-reconciliation.js';
import { assertWorkspaceAccountActive, withWorkspaceAccountWrite } from './workspace-lifecycle.js';
import { requirePayment as ensure } from './payments/common.js';

const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_:.@-]{1,100}$/.test(value);
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function createPlusOps({ db, mongoClient, environment, logger = console }) {
  const matches = (ns) =>
    typeof ns === 'string' &&
    ['live', 'sandbox'].includes(environment) &&
    [environment + ':', 'direct:' + environment + ':', 'admin-pilot:' + environment + ':'].some((prefix) =>
      ns.startsWith(prefix),
    ) &&
    /^[a-zA-Z0-9_.:-]{3,256}$/.test(ns);
  const audit = (entry) => logger.info(JSON.stringify({ at: new Date(), event: 'plus_ops', ...entry }));
  function store(scoped, namespace) {
    return createPlusStore({
      db: scoped,
      namespace,
      assertActive: (user) => assertWorkspaceAccountActive(scoped, user),
    });
  }
  async function inspect(actor, selected, { details = false } = {}) {
    ensure(id(actor) && (!selected || matches(selected)), 'PLUS_OPS_SCOPE_REQUIRED');
    audit({ actor, action: 'inspect', namespace: selected || environment });
    const names = new Set();
    for (const collection of [
      'plusCycles',
      'plusOperations',
      'plusLedger',
      'plusAccounts',
      'plusOrders',
      'plusPaymentEvents',
      'plusRefunds',
    ]) {
      for (const name of await db.collection(collection).distinct('namespace')) if (matches(name)) names.add(name);
    }
    const reports = [];
    const session = mongoClient.startSession({ snapshot: true });
    try {
      for (const namespace of selected ? [selected] : names) {
        const summary = await inspectPlusLedger(db, namespace, { session });
        const events = await db
          .collection('plusPaymentEvents')
          .countDocuments({ namespace, status: { $ne: 'processed' } }, { session });
        const queue = details ? await store(db, namespace).reviewQueue() : undefined;
        reports.push({ namespace, ...summary, unprocessedEvents: events, queue });
      }
    } finally {
      await session.endSession();
    }
    return { reports };
  }
  async function reconcile(actor, input) {
    const { namespace, confirmNamespace, userId, evidenceId, key, action, apply, approval } = input || {};
    ensure(
      id(actor) &&
        id(userId) &&
        id(evidenceId) &&
        matches(namespace) &&
        namespace === confirmNamespace &&
        action === 'settle' &&
        typeof key === 'string' &&
        /^[a-zA-Z0-9._:-]{3,160}$/.test(key),
      'PLUS_OPS_SCOPE_REQUIRED',
    );
    audit({ actor, namespace, evidenceId, action, apply: apply === true });
    const check = async (scoped) => {
      const instance = store(scoped, namespace);
      const op = await instance.execution(userId, key);
      ensure(
        ['unknown', 'submitting'].includes(op.status) && !op.canResume && op.createdAt <= Date.now() - 300000,
        'PLUS_RECONCILIATION_NOT_STALE',
        409,
      );
      const plan = await planPlusReconciliation(instance, { ...input, actor });
      const token = hash([namespace, op._id, op.status, op.credits, plan]);
      const verify = async () => {
        const report = await inspectPlusLedger(scoped, namespace);
        ensure(
          !report.balanceMismatches && !report.holdMismatches && !report.grantMismatches,
          'PLUS_LEDGER_INCONSISTENT',
          409,
        );
        return report;
      };
      const before = await verify();
      if (apply !== true) return { dryRun: true, approval: token, plan, before };
      ensure(approval === token, 'PLUS_DRY_RUN_REQUIRED', 409);
      await applyPlusReconciliation(instance, plan);
      const after = await verify();
      await scoped
        .collection('plusOpsAudit')
        .insertOne({
          _id: randomUUID(),
          namespace,
          actor,
          evidenceId,
          action,
          operationId: op._id,
          approval,
          createdAt: Date.now(),
        });
      return { applied: true, before, after };
    };
    if (apply !== true) return check(db);
    return withWorkspaceAccountWrite({ db, mongoClient, userId }, check);
  }
  return { inspect, reconcile };
}
