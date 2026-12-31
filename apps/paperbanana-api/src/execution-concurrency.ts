export function referenceConcurrency() {
  const limit = Number(process.env.PAPERBANANA_REFERENCE_CONCURRENCY)
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(16, limit) : 4
}

export function candidateConcurrency(count: number, routes: Record<string, unknown>) {
  const requested = Number(process.env.PAPERBANANA_CANDIDATE_CONCURRENCY)
  const limit = Number.isSafeInteger(requested) && requested > 0 ? requested
    : routes.tokendance || routes.custom ? 2 : 3
  return Math.min(count, limit)
}
