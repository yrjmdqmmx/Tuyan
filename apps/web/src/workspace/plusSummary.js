// Imports nothing: the task shell must not pull in the subscription catalog.
/**
 * Plan and credit status for the account menu, composer and account page,
 * read from plain catalog and membership fields so the shell never loads the
 * subscription catalog helpers. `total` is the tier's grant for an active cycle.
 */
export function plusSummaryOf(catalog, membership) {
  if (!catalog) return null;
  const m = membership || {}, tier = typeof m.planId === 'string' && catalog.plans?.[m.planId] ? m.planId : 'plus';
  const n = value => Math.max(0, Number(value) || 0), active = m.status === 'active';
  const available = n(m.available), held = n(m.held), plan = catalog.plans?.[tier];
  return { planName: plan?.name || 'Plus', tier, active, available, held, total: active ? Math.max(n(plan?.credits), available + held + n(m.spent)) : 0, status: m.status || 'inactive' };
}
