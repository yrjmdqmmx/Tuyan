import { siteProvider } from '../lib/siteModels.js';

// Persist references only. The old role-only key predates account model libraries.
const key = (base, user) => 'tuyan.workspace-simple.v1:' + base + ':' + (user || 'guest');
const roles = ['main','image','vision'];

export function rememberSimpleModels(base, user, models, storage) {
  const refs = {};
  for (const role of roles) {
    if (!Object.hasOwn(models,role)) continue;
    const ref = models[role];
    if (!ref) { refs[role] = null; continue; }
    const {libraryModelId,connectionId,accessProvider,modelId} = ref;
    refs[role] = {libraryModelId,connectionId,accessProvider,modelId};
  }
  try { (storage ?? globalThis.localStorage).setItem(key(base,user),JSON.stringify(refs)); } catch {}
}

export function simpleModelDefaults(base, models, storage) {
  const {library,registry,registryStatus,ready,userId} = models;
  if (!ready || registryStatus !== 'ready') return;
  let refs, legacy;
  try {
    storage ??= globalThis.localStorage;
    refs = JSON.parse(storage.getItem(key(base,userId)) || 'null');
    if (!refs) legacy = JSON.parse(storage.getItem('tuyan.model-routing.v1') || 'null');
  } catch { return; }
  if (!refs && legacy?.version !== 1) return;
  const resolved = {};
  for (const role of roles) {
    // Never opt into a separate vision call from a legacy preset.
    if (!refs && role === 'vision') continue;
    const saved = (refs || legacy.roles)?.[role];
    if (!saved?.modelId || !saved.accessProvider || !siteProvider(saved.accessProvider)) continue;
    const matches = library.models.filter(entry => {
      if (entry.modelId !== saved.modelId) return false;
      if ((refs || saved.libraryModelId) && entry.id !== saved.libraryModelId) return false;
      if ((refs || saved.connectionId) && entry.connectionId !== saved.connectionId) return false;
      return library.connections.some(c => c.id === entry.connectionId && c.provider === saved.accessProvider);
    });
    if (matches.length !== 1) continue;
    const entry = matches[0], provider = saved.accessProvider;
    // Explicit workspace references retain their identity even if now disabled.
    // modelOption still checks credentials, authorization and capabilities on use.
    if (!refs) {
      const model = registry?.providers?.[provider]?.models?.find(m => m.id === entry.modelId);
      if (!model?.roles?.includes(role) || model.selectable === false || entry.disabled || entry.custom ||
          library.connections.find(c => c.id === entry.connectionId)?.disabled) continue;
    }
    resolved[role] = {libraryModelId:entry.id, connectionId:entry.connectionId, accessProvider:provider, modelId:entry.modelId};
  }
  return Object.keys(resolved).length ? resolved : undefined;
}

// A derived view keeps a newly opened blank task blank for sync and quota.
// BEGIN freezes exactly the references that the composer displayed.
export function withSimpleModels(state, defaults) {
  if (!state || !defaults) return state;
  const task = state.tasks.find(t => t.id === state.selectedTaskId);
  if (!task || task.deleted || task.activeRunId) return state;
  const branch = task.branches[task.path], draft = branch.draft, simple = draft.settings.simple;
  if (branch.versionId || simple.presetConnectionId) return state;
  const selected = simple.models ?? {};
  // Fill missing roles only. A cleared selector is an explicit null. An
  // existing partial draft must not acquire an extra vision call.
  const missing = Object.entries(defaults).filter(([role]) =>
    !Object.hasOwn(selected,role) && (role !== 'vision' || !simple.models));
  if (!missing.length) return state;
  const settings = {...draft.settings, simple:{...simple,models:{...selected,...Object.fromEntries(missing)}}};
  const branches = {...task.branches,[task.path]:{...branch,draft:{...draft,settings}}};
  return {...state,tasks:state.tasks.map(t => t === task ? {...task,branches} : t)};
}
