import { PUBLICATION_PALETTES as palettes } from '@paperbanana/api/publication-palettes';
export const PUBLICATION_PALETTES = Object.freeze(palettes.map(({ id, label }) => [id, label]));
