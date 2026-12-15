// The same light entry as the sync serializer, without taxonomy or chart code.
import { PUBLICATION_PALETTES as palettes } from '@paperbanana/api/publication-palettes';
export { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
export const PUBLICATION_PALETTES = Object.freeze(palettes.map(({ id, label }) => [id, label]));
