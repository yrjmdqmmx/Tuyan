import { CATEGORY_CATALOG, KNOWLEDGE_VERSION, OPERATIONS, VISUAL_CATEGORIES, OUTPUT_FORMATS, LOCALES, PAPERBANANA_BENCH_MANIFEST } from './catalog.js';
import { FIGURE_SPEC_SCHEMA, CRITIQUE_RECORD_SCHEMA, OUTPUT_BUNDLE_SCHEMA, FIGURE_SPEC_V2_SCHEMA, CRITIQUE_RECORD_V2_SCHEMA, OUTPUT_BUNDLE_V2_SCHEMA, WORKFLOW_INPUT_SCHEMA } from './schemas.js';
import { WORKFLOW_CONTRACT, WORKFLOW_TEXT } from './workflow-contract.js';
import { FIGURE_TAXONOMY } from './taxonomy.js';
import { JOURNAL_KNOWLEDGE } from './journals.js';
import { sha256Canonical } from './hash.js';
import { ENGINE_FINGERPRINT } from './engine-fingerprint.js';
import { JOURNAL_VISUAL_PRESETS, SEMANTIC_PALETTES, SEMANTIC_PALETTE_ROLES } from '../../api/src/semantic-palettes.mjs';
import { JOURNAL_STYLE_CARDS } from '../../figure-taxonomy/src/journal-style-cards.js';

const { version, archives } = JOURNAL_KNOWLEDGE;
const semanticPalettes = { roles: SEMANTIC_PALETTE_ROLES, palettes: SEMANTIC_PALETTES, journalVisualPresets: JOURNAL_VISUAL_PRESETS };
// Swatches and notices live once in the registry. Cards bind roles by ID and
// carry only the specimen archetype, never an illustration or a study caption.
const journalStyleCards = {
  journalVersion: version,
  cards: JOURNAL_STYLE_CARDS.map(({ palette, specimen, ...card }) => ({
    ...card,
    officialGuidelines: card.officialGuidelineSourceIds.map(id => ({ id, url: archives[version].sources[id].url })),
    palettes: Object.fromEntries(SEMANTIC_PALETTE_ROLES.map(role => [role, palette[role + 'Id']])),
    specimen: { archetype: specimen.archetype },
  })),
};

// The same complete document is hashed, served and shipped offline. Normalize to
// JSON here so undefined source fields cannot make an unverifiable wire hash.
export const KNOWLEDGE_CONTENT = JSON.parse(JSON.stringify({
  version: KNOWLEDGE_VERSION,
  engines: ENGINE_FINGERPRINT,
  dimensions: { operations: OPERATIONS, visualCategories: VISUAL_CATEGORIES, outputFormats: OUTPUT_FORMATS, locales: LOCALES },
  categories: CATEGORY_CATALOG, taxonomy: FIGURE_TAXONOMY, journals: JOURNAL_KNOWLEDGE,
  semanticPalettes, journalStyleCards,
  workflowContract: WORKFLOW_CONTRACT, workflowText: WORKFLOW_TEXT,
  schemas: { figureSpec: FIGURE_SPEC_V2_SCHEMA, critiqueRecord: CRITIQUE_RECORD_V2_SCHEMA, outputBundle: OUTPUT_BUNDLE_V2_SCHEMA, workflowInput: WORKFLOW_INPUT_SCHEMA },
  legacySchemas: { figureSpec: FIGURE_SPEC_SCHEMA, critiqueRecord: CRITIQUE_RECORD_SCHEMA, outputBundle: OUTPUT_BUNDLE_SCHEMA },
  dataset: PAPERBANANA_BENCH_MANIFEST,
}));
export const SEMANTIC_PALETTE_REGISTRY = Object.freeze(semanticPalettes);
export const JOURNAL_STYLE_REGISTRY = JSON.parse(JSON.stringify(journalStyleCards), (_, value) =>
  value && typeof value === 'object' ? Object.freeze(value) : value);
export const KNOWLEDGE_HASH = sha256Canonical(KNOWLEDGE_CONTENT);
