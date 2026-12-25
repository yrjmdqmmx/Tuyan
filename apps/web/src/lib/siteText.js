import { globalSite } from './siteEdition.js';

// Global entries load the English catalog before evaluating workspace modules.
// Translate authored UI labels only, never task input, model IDs or file contents.
let translate = value => value;
export function setSiteTranslator(lookup) {
  translate = lookup;
}
export function ui(source) {
  if (!globalSite || typeof source !== 'string') return source;
  const key = source.trim();
  return source.replace(key, () => translate(key));
}
