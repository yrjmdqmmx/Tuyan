import { cleanWorkspace, MAX_VERSION_SOURCE_BYTES, MAX_WORKSPACE_BYTES } from '../../../../packages/api/src/workspace-sync.mjs';

const encoder = new TextEncoder();
const bytes = text => encoder.encode(text).length;
function sourceForWire(source) {
  const { language, content, filename } = source;
  if (!['python', 'dot', 'mermaid', 'smiles', 'elk-json'].includes(language) ||
      typeof content !== 'string' || content.length > MAX_VERSION_SOURCE_BYTES || !content.trim() ||
      /[\0\ud800-\udfff]/u.test(content) || bytes(content) > MAX_VERSION_SOURCE_BYTES) return;
  if (filename !== undefined && (typeof filename !== 'string' || !filename.trim() || filename.length > 160 ||
      /[\\/:\x00-\x1f\x7f]/.test(filename) || /^\.{1,2}$/.test(filename))) return;
  return { language, content, ...(filename && { filename }) };
}

// The caller owns a disposable clone. Price each JSON property (including
// escaping) against the sanitized schema, not the browser's inline images.
// Prefer recent versions, but still try smaller sources if a large one won't fit.
export function wireWithSources(out, versionsOf) {
  const sources = new Map();
  for (const task of out.tasks) for (const version of versionsOf({ tasks: [task] })) {
    if (version.sourceCode) sources.set(task.id + ':' + version.id, sourceForWire(version.sourceCode));
    delete version.sourceCode;
  }
  const wire = cleanWorkspace(out);
  let remaining = MAX_WORKSPACE_BYTES - bytes(JSON.stringify(wire));
  const candidates = wire.tasks.flatMap(task => versionsOf({ tasks: [task] }).map(version =>
    ({ version, source: sources.get(task.id + ':' + version.id) })));
  candidates.sort((a, b) => b.version.createdAt - a.version.createdAt);
  for (const { version, source } of candidates) {
    if (!source) continue;
    const cost = bytes(',"sourceCode":' + JSON.stringify(source));
    if (cost > remaining) continue;
    version.sourceCode = source;
    remaining -= cost;
  }
  return wire;
}

// Mark only an acknowledged omission and only if the source hasn't changed
// while the PUT was in flight. A later workspace edit reconsiders every source.
export function reconcileSources(state, snapshot, wire, versionsOf) {
  const index = value => new Map(value.tasks.flatMap(task => versionsOf({ tasks: [task] }).map(v => [task.id + ':' + v.id, v.sourceCode])));
  const before = index(snapshot), sent = index(wire);
  // In the usual case all sources fit. Avoid cloning large SVGs or updating
  // memoized editors when no local omission marker needs to change.
  let changed = false;
  const tasks = state.tasks.map(task => {
    const updates = new Map();
    for (const v of versionsOf({ tasks: [task] })) {
      const key = task.id + ':' + v.id, prior = before.get(key), source = v.sourceCode;
      if (!source || !prior || source.language !== prior.language || source.content !== prior.content || source.filename !== prior.filename) continue;
      const reason = sent.get(key) ? undefined : sourceForWire(source) ? 'workspace' :
        (typeof source.content === 'string' && bytes(source.content) > MAX_VERSION_SOURCE_BYTES ? 'size' : 'format');
      if (reason !== v.sourceSyncOmitted) updates.set(v.id, reason);
    }
    if (!updates.size) return task;
    changed = true;
    const copy = structuredClone(task);
    for (const v of versionsOf({ tasks: [copy] })) {
      if (!updates.has(v.id)) continue;
      if (updates.get(v.id)) v.sourceSyncOmitted = updates.get(v.id);
      else delete v.sourceSyncOmitted;
    }
    return copy;
  });
  return changed ? { ...state, tasks } : state;
}
