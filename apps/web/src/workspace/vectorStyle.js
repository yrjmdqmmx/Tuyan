import { ui } from '../lib/siteText.js';
// Imported by drawing settings and the lazy executor, never the task shell.
import { FIGURE_STYLE_PRESETS } from '../../../../packages/figure-taxonomy/src/figure-style.js';
import { normalizePublicationPaletteId } from './publicationPalettes.js';

export const STYLE_LABELS = Object.freeze({
  journal: ui('简洁期刊'), mechanism: ui('机制图'), architecture: ui('工程架构'), grayscale: ui('灰阶印刷'),
});

export function vectorStyle(settings) {
  const { stylePreset, palette, widthMm } = settings.figureStyle || {};
  const valid = n => Number.isFinite(n) && n >= 10 && n <= 1000;
  const journalWidth = settings.journalSelection?.widthMm;
  return {
    stylePreset: FIGURE_STYLE_PRESETS.includes(stylePreset) ? stylePreset : 'journal',
    palette: normalizePublicationPaletteId(palette) || 'tuyan',
    // The journal width is the task's layout decision; the style keeps it otherwise.
    widthMm: valid(journalWidth) ? journalWidth : valid(widthMm) ? widthMm : 85,
  };
}
