export function webModelAudit(data, providers) {
  // Runtime needs card facts, lifecycle and exact removed identities. The input
  // archive and the generator's additions inventory remain server/build-side.
  const { verifiedAt, fields, facts, sources, rows, details, notices, removed, sourceChecks } = data
  const keys = Object.entries(providers).flatMap(([channel, provider]) => provider.models.map(model => channel + '/' + model.id))
  const keySet = new Set(keys)
  return { verifiedAt, fields, facts, sources, rows: keys.map(key=>rows[key] || null),
    extraRows: Object.fromEntries(Object.entries(rows).filter(([key])=>!keySet.has(key))), details, notices, removed, sourceChecks }
}
