import { globalSite } from './siteEdition.js';

export const siteProvider = (provider, international = globalSite) =>
  international ? provider !== 'tokendance' : ['bailian', 'ark'].includes(provider);

export function siteRegistry(registry, international = globalSite) {
  if (!registry?.providers || international) return registry;
  const filter = items => Object.fromEntries(Object.entries(items || {}).filter(([id]) => siteProvider(id, false)));
  return {...registry, providers: filter(registry.providers), catalogHealth: filter(registry.catalogHealth)};
}

// Retain the full revision privately so editing an allowed connection never
// deletes keys, models or routes hidden by this edition.
export function siteLibrary(library, international = globalSite) {
  if (international) return library;
  const connections = library.connections.filter(c => siteProvider(c.provider, false) &&
    (!c.bailian || c.bailian.region === 'cn-beijing'));
  const ids = new Set(connections.map(c => c.id));
  return {...library, connections, models:library.models.filter(m => ids.has(m.connectionId))};
}

export function preserveHidden(library, visible, next) {
  return Object.fromEntries(['connections','models'].map(key => {
    const ids = new Set(visible[key].map(item => item.id));
    return [key,[...next[key], ...library[key].filter(item => !ids.has(item.id))]];
  }));
}
