export interface PaletteSource {
  family: string;
  licenseId: import('../../api/src/semantic-palettes.mjs').SemanticPaletteEntry['licenseId'];
  sourceUrl: string;
  citation: string;
}

export interface JournalStyleCard {
  id: string;
  journalId: string;
  name: string;
  shortName: string;
  publisher: string;
  discipline: 'multidisciplinary' | 'life-science' | 'physics' | 'chemistry-materials' | 'clinical-medicine' | 'engineering-ai';
  summaryZh: string;
  summaryEn: string;
  officialGuidelineSourceIds: readonly string[];
  visualAnatomy: {
    columnWidthsMm: { single: number; oneHalf?: number; double: number };
    preferredFonts: readonly string[];
    fontRangePt: { min: number; max: number };
    minStrokePt: number;
    panelLabelStyle: 'bold-lower' | 'bold-upper' | 'lower-paren' | 'upper';
    panelLabelExample: string;
    axesStyle: 'despined' | 'closed-inward-ticks' | 'grid-framed' | 'clinical-table';
    axesNoteZh: string;
    colorNoteZh: string;
  };
  palette: {
    categoricalId: string;
    categoricalColors: readonly string[];
    softFillId: string;
    softFillColors: readonly string[];
    sequentialId: string;
    sequentialColors: readonly string[];
    divergingId: string;
    divergingColors: readonly string[];
    divergingMidpointHex: string;
    periodicId: string;
    periodicColors: readonly string[];
    licenses: readonly PaletteSource[];
    roleSources: Readonly<Record<'categorical' | 'softFill' | 'sequential' | 'diverging' | 'periodic', PaletteSource>>;
  };
  applyPreset: {
    journalId: string;
    widthMm: number;
    stylePreset: 'journal' | 'mechanism' | 'minimal' | 'grayscale';
    legacyPaletteId: string;
    fontFamily: string;
  };
  specimen: {
    archetype: 'multi-panel-assay' | 'dual-trend-dist' | 'pathway-heatmap' | 'physics-inset' | 'ieee-curves' | 'spectra-energy' | 'pnas-ribbon' | 'forest-clinical' | 'km-survival' | 'cvd-diverging-matrix' | 'device-cycle' | 'ml-pareto';
    captionZh: string;
    captionEn: string;
  };
  referenceDois: ReadonlyArray<{
    doi: string;
    url: string;
    citation: string;
    designTakeawayZh: string;
  }>;
}

export const JOURNAL_STYLE_DISCIPLINES: readonly { id: JournalStyleCard['discipline']; label: string }[];
export const JOURNAL_STYLE_CARDS: readonly JournalStyleCard[];
export function getJournalStyleCard(id: string): JournalStyleCard | undefined;
export function filterJournalStyleCards(options?: { discipline?: string; query?: string }): JournalStyleCard[];
