import { FIGURE_TYPES } from '../../../../packages/figure-taxonomy/src/catalog.js';

/** @type {Map<string, { kind?: string }> | null} */
let byId = null;

// Same answer as journalFigureContent in packages/api/src/journal-rules.js
// (exact figure type ID, first match wins), without loading the journal
// catalogs and their history onto the workspace first screen.
/** @param {string | null | undefined} figureTypeId @returns {'data' | 'schematic' | null} */
export function journalFigureContent(figureTypeId) {
  if (!byId) {
    byId = new Map();
    for (const type of FIGURE_TYPES) if (!byId.has(type.id)) byId.set(type.id, type);
  }
  const type = byId.get(/** @type {string} */ (figureTypeId));
  return type ? (['data', 'composite'].includes(type.kind) ? 'data' : 'schematic') : null;
}
