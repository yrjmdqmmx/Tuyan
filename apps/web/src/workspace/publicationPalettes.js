// Kept apart from workspaceVector.js so the workspace reducer can validate a
// palette without loading the vector-drawing helpers on first screen.
export const PUBLICATION_PALETTES = Object.freeze([
  ['nature', 'Nature'], ['science', 'Science'], ['cell', 'Cell'], ['lancet', 'Lancet'],
  ['nejm', 'NEJM'], ['okabe_ito', 'Okabe-Ito 色盲友好'], ['tol_bright', 'Tol Bright'], ['grayscale', '灰度'],
]);
