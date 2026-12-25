import assert from 'node:assert/strict';
import test from 'node:test';
import * as canonical from '../../../packages/tuyan-knowledge/src/agent-runtime-entry.js';
import * as standalone from '../scripts/knowledge-runtime.mjs';

test('standalone exports, journal archives and workflow hashes match the public runtime', () => {
  assert.deepEqual(Object.keys(standalone), Object.keys(canonical));
  for (const [name, value] of Object.entries(canonical)) {
    if (typeof value !== 'function') assert.deepEqual(standalone[name], value, name);
  }
  assert.deepEqual(standalone.listResources(), canonical.listResources());
  for (const { uri } of canonical.listResources()) {
    assert.deepEqual(standalone.readResource(uri), canonical.readResource(uri), uri);
  }
  for (const [version, archive] of Object.entries(canonical.JOURNAL_KNOWLEDGE.archives)) {
    for (const journal of archive.journals) {
      const selection = {
        journalId: journal.id, version, stage: 'initial', purpose: 'main',
        contentType: 'schematic', rasterKind: 'color', widthMm: journal.defaults.widthMm,
      };
      assert.deepEqual(standalone.getJournalProfile(selection), canonical.getJournalProfile(selection));
    }
  }
  for (const visualCategory of canonical.VISUAL_CATEGORIES) for (const operation of canonical.OPERATIONS) {
    for (const outputFormat of canonical.OUTPUT_FORMATS) for (const locale of canonical.LOCALES) {
      const input = { visualCategory, operation, outputFormat, locale, knowledgeMajor: 1 };
      assert.equal(standalone.getWorkflowBundle(input).contentHash, canonical.getWorkflowBundle(input).contentHash);
    }
  }
});

test('standalone registry, profile and caption helpers follow the same canonical engines', () => {
  for (const { id } of canonical.JOURNAL_INDEX.journals) {
    const profile = canonical.resolveProjectVisualProfile(id);
    assert.deepEqual(standalone.resolveProjectVisualProfile(id), profile);
    assert.deepEqual(standalone.formatVisualProfilePrompt(profile), canonical.formatVisualProfilePrompt(profile));
  }
  const text = '(a) β 20 μm';
  const figureEvidence = { text, ...standalone.extractTokensFromText(text) };
  assert.deepEqual(figureEvidence, { text, ...canonical.extractTokensFromText(text) });
  const input = { journalId:'prl', figureEvidence, captionEn:'(a) β 20 nm' };
  assert.deepEqual(standalone.buildBilingualCaptionDraft(input), canonical.buildBilingualCaptionDraft(input));
  assert.deepEqual(standalone.checkFigureCaptionConsistency(input), canonical.checkFigureCaptionConsistency(input));
});
