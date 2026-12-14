// The same light entry as the sync serializer, without taxonomy or chart code.
import { PUBLICATION_PALETTES as palettes } from '../../../../packages/figure-taxonomy/src/publication-style.js';
export { normalizePublicationPaletteId } from '../../../../packages/figure-taxonomy/src/publication-style.js';
export const PUBLICATION_PALETTES = Object.freeze(palettes.map(({ id, name }) => [id, name]));
