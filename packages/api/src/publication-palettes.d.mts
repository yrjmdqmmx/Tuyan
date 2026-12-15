export type PublicationPaletteId = 'tuyan'|'nature'|'science'|'cell'|'nejm'|'lancet'|'okabe_ito'|'tol_bright'|'viridis'|'grayscale';
export type PublicationPalette = Readonly<{id:PublicationPaletteId; label:string; name:string; colors:readonly string[]}>;
export const PUBLICATION_PALETTE_IDS:readonly PublicationPaletteId[];
export const PUBLICATION_PALETTES:readonly PublicationPalette[];
export function normalizePublicationPaletteId(value:unknown):PublicationPaletteId|undefined;
export function publicationPalette(value:unknown):PublicationPalette|undefined;
