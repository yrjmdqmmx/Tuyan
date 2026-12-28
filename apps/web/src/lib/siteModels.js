import { CN_BYOK_PROVIDERS } from '../../../../packages/api/src/site.mjs';
import { registryForRegions } from './providerRegions.js';
import { globalSite } from './siteEdition.js';

export const siteProvider = (provider, international = globalSite) =>
  international ? provider !== 'tokendance' : CN_BYOK_PROVIDERS.includes(provider);

export function siteRegistry(registry, international = globalSite) {
  if (!registry?.providers || international) return registry;
  const filter = items => Object.fromEntries(Object.entries(items || {}).filter(([id]) => siteProvider(id, false)));
  const scoped = { ...registry };
  for (const key of ['providers', 'catalogHealth', 'catalogProviders', 'catalogWarnings', 'unavailableProviders']) {
    if (registry[key]) scoped[key] = filter(registry[key]);
  }
  return registryForRegions(scoped, { minimax: 'cn' });
}

// Retain the full revision privately so editing an allowed connection never
// deletes keys, models or routes hidden by this edition.
export function siteLibrary(library, international = globalSite) {
  if (international) return library;
  const connections = library.connections.filter(c => siteProvider(c.provider, false) &&
    (c.provider !== 'minimax' || c.region === 'cn') &&
    (!c.bailian || c.bailian.region === 'cn-beijing'));
  const ids = new Set(connections.map(c => c.id));
  return {...library, connections, models:library.models.filter(m => ids.has(m.connectionId))};
}

export function preserveHidden(library, visible, next) {
  return Object.fromEntries(['connections','models'].map(key => {
    const ids = new Set(visible[key].map(item => item.id));
    const hidden = library[key].filter(item => !ids.has(item.id));
    if (!hidden.length) return [key, next[key]];
    const hiddenIds = new Set(hidden.map(item => item.id));
    return [key, [...next[key].filter(item => !hiddenIds.has(item.id)), ...hidden]];
  }));
}
