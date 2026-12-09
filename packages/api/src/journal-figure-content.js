import {FIGURE_TYPES} from '../../figure-taxonomy/src/catalog.js';

// This is a task classification, not proof that an image contains no research evidence.
// Composite figures may contain data panels, so retain the numeric-review notice.
export function journalFigureContent(figureTypeId) {
  const type=FIGURE_TYPES.find(item=>item.id===figureTypeId);
  return type ? (['data','composite'].includes(type.kind)?'data':'schematic') : null;
}
