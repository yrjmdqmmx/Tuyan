// Read/reconcile original operations only. Never submits a model request or payment.
export function createPlusReconciler({
  service,
  store,
  orders,
  logger = console,
  intervalMs = 30000,
  now = () => Date.now(),
}) {
  let timer = null,
    running = null,
    stopped = false;
  const attempt = async (kind, row, action) => {
    let failed = false;
    try {
      const result = await action();
      failed =
        ['unknown', 'submitting'].includes(result?.operation?.status) ||
        (kind === 'order' && result?.status === 'created');
    } catch {
      failed = true;
    }
    const failures = failed ? (row.reconciliationFailures || 0) + 1 : 0;
    const escalated = failed && (failures >= 4 || now() - (row.createdAt ?? row.checkoutIssuedAt) > 1800000);
    if (escalated) logger.warn?.('plus reconciliation requires operator review');
    try {
      await store.recordReconciliationAttempt(row.userId, {
        kind,
        key: row.orderId ?? row.key,
        delayMs: failed ? Math.min(3600000, 300000 * 2 ** (failures - 1)) : 30000,
        failed,
        failures,
        escalated,
      });
    } catch {
      logger.warn?.('plus reconciliation metadata update deferred');
    }
  };
  async function run() {
    const batch = await store.reconciliationBatch();
    for (const row of batch.operations) {
      if (stopped) break;
      await attempt('operation', row, () =>
        row.status === 'reserved' && Number.isFinite(row.createdAt) && row.createdAt <= now() - 300000
          ? service.cancelUnsent(row.userId, row.key)
          : service.poll(row.userId, row.key),
      );
    }
    // Recover a delayed or interrupted notification by querying the same
    // merchant order. Never open a second checkout or resubmit a payment.
    for (const row of batch.orders ?? []) {
      if (stopped || !orders) break;
      await attempt('order', row, () => orders.sync(row.userId, row.orderId));
    }
    for (const row of batch.checkouts) {
      if (stopped) break;
      await attempt('checkout', row, () =>
        service.check(row.userId, {
          exposePurchase: false,
          ...(row.checkoutPlanId ? { planId: row.checkoutPlanId } : {}),
        }),
      );
    }
  }
  function tick() {
    if (stopped) return Promise.resolve();
    if (running) return running;
    running = run()
      .catch(() => logger.warn?.('plus reconciliation cycle deferred'))
      .finally(() => {
        running = null;
      });
    return running;
  }
  return {
    tick,
    start() {
      if (timer) return;
      stopped = false;
      timer = setInterval(tick, intervalMs);
      timer.unref?.();
      void tick();
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
      await running;
    },
  };
}
