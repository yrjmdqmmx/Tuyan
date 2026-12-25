// Snapshot-backed data imports for the distributed Skill. The bundler pins the
// exact shipped bytes; journal, workflow and validation logic use these records.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const bytes = readFileSync(new URL('../references/offline-snapshot.v1.json', import.meta.url));
if (createHash('sha256').update(bytes).digest('hex') !== OFFLINE_SNAPSHOT_SHA256) {
  throw new Error('KNOWLEDGE_INVALID: offline snapshot and runtime differ; update the complete Skill');
}
const { manifest, ...content } = JSON.parse(bytes);
export const KNOWLEDGE_HASH = manifest.knowledgeHash;
// Public snapshot resources are independent of the exports used by the rules.
export const KNOWLEDGE_CONTENT = structuredClone(content);
export const SEMANTIC_PALETTE_REGISTRY = freezeContract(content.semanticPalettes);
export const JOURNAL_STYLE_REGISTRY = freezeContract(content.journalStyleCards);
const { journals, taxonomy, categories, schemas, legacySchemas } = content;

export const {
  version: JOURNAL_VERSION, verifiedOn: VERIFIED_ON,
} = journals;
export const JOURNAL_ARCHIVES = freezeContract(journals.archives);
export const { journals: JOURNALS, sources: JOURNAL_SOURCES } = JOURNAL_ARCHIVES[JOURNAL_VERSION];
export const {
  version: TAXONOMY_VERSION, groups: FIGURE_GROUPS, types: FIGURE_TYPES,
  analysisMethods: ANALYSIS_METHODS, legacyAliases: LEGACY_CATEGORIES,
} = taxonomy;

export const CATEGORY_ENGLISH = categories['en-US'];
export const FIGURE_SPEC_SCHEMA = Object.freeze(legacySchemas.figureSpec);
export const CRITIQUE_RECORD_SCHEMA = Object.freeze(legacySchemas.critiqueRecord);
export const OUTPUT_BUNDLE_SCHEMA = Object.freeze(legacySchemas.outputBundle);
export const FIGURE_SPEC_V2_SCHEMA = Object.freeze(schemas.figureSpec);
export const CRITIQUE_RECORD_V2_SCHEMA = Object.freeze(schemas.critiqueRecord);
export const OUTPUT_BUNDLE_V2_SCHEMA = Object.freeze(schemas.outputBundle);
export const WORKFLOW_INPUT_SCHEMA = Object.freeze(schemas.workflowInput);

// The workflow contract is recursively frozen in the canonical runtime.
function freezeContract(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeContract(child);
    Object.freeze(value);
  }
  return value;
}
export const WORKFLOW_CONTRACT = freezeContract(content.workflowContract);
export const WORKFLOW_TEXT = Object.freeze(content.workflowText);
export { FIGURE_TYPES as agentTypes };
