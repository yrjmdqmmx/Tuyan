import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOfflineSnapshot, formatVisualProfilePrompt, getWorkflowBundle, JOURNAL_INDEX, listResources,
  readResource, resolveProjectVisualProfile, sha256Canonical, TUYAN_MANIFEST, WORKFLOW_INPUT_SCHEMA,
} from '../src/index.js';
import { JOURNAL_VISUAL_PRESETS, SEMANTIC_PALETTES, semanticPalette } from '../../api/src/semantic-palettes.mjs';
import { JOURNAL_STYLE_CARDS } from '../../figure-taxonomy/src/journal-style-cards.js';
import { JOURNAL_SOURCES } from '../../api/src/journal-catalog.js';

test('1.3.0 adds two immutable, hash-bound visual resources with no project inputs or illustrations', () => {
  const snapshot = createOfflineSnapshot();
  assert.equal(TUYAN_MANIFEST.knowledgeMajor, 1);
  assert.equal(TUYAN_MANIFEST.knowledgeVersion, '1.3.0');
  for (const [uri, field] of [
    ['tuyan://palettes/semantic/v1', 'semanticPalettes'], ['tuyan://journals/style-cards/v1', 'journalStyleCards'],
  ]) {
    const resource = readResource(uri);
    assert.equal(listResources().filter(row => row.uri === uri).length, 1);
    assert.deepEqual(resource, snapshot[field]);
    assert.equal(sha256Canonical(resource), TUYAN_MANIFEST.resourceHashes[uri]);
    assert.doesNotMatch(JSON.stringify(resource), /<svg|data:image|"(?:entityBindings|captionZh|captionEn|manuscript|prompt|credential)"\s*:/i);
    assert.throws(() => readResource(uri + '?journalId=prl'), /RESOURCE_NOT_FOUND/);
  }
  const registry = readResource('tuyan://palettes/semantic/v1');
  assert.deepEqual(registry.roles, ['categorical','softFill','sequential','diverging','periodic']);
  assert.deepEqual(registry.palettes, SEMANTIC_PALETTES);
  assert.deepEqual(registry.journalVisualPresets, JOURNAL_VISUAL_PRESETS);
  assert.throws(() => registry.palettes[0].colors.reverse(), TypeError);
  assert.deepEqual(new Set(registry.palettes.map(p => p.licenseId)),
    new Set(['MIT','BSD-3-Clause','CC0-1.0','Apache-2.0','LicenseRef-Matplotlib']));
  for (const palette of registry.palettes) {
    if (palette.role === 'diverging') {
      assert.equal(palette.zeroAnchor, true);
      assert.equal(palette.midpointHex, palette.colors[(palette.colors.length - 1) / 2]);
    }
    if (palette.role === 'periodic') {
      assert.equal(palette.cyclic, true);
      assert.equal(palette.wrapEndpointHex, palette.colors.at(-1));
    }
  }
});

test('style cards point into the same palette registry and archived guidelines as the project lock', () => {
  const { journalVersion, cards } = readResource('tuyan://journals/style-cards/v1');
  assert.equal(journalVersion, JOURNAL_INDEX.version);
  assert.equal(cards.length, 12);
  assert.throws(() => cards[0].officialGuidelines.pop(), TypeError);
  for (const card of cards) {
    const source = JOURNAL_STYLE_CARDS.find(entry => entry.journalId === card.journalId);
    assert.deepEqual(card.visualAnatomy, source.visualAnatomy);
    assert.deepEqual(card.referenceDois, source.referenceDois);
    assert.deepEqual(card.specimen, { archetype: source.specimen.archetype });
    assert.deepEqual(card.officialGuidelines, source.officialGuidelineSourceIds.map(id => ({ id, url:JOURNAL_SOURCES[id].url })));
    const lock = resolveProjectVisualProfile(card.journalId);
    assert.deepEqual(lock.palettes, card.palettes);
    assert.equal(lock.widthMm, card.visualAnatomy.columnWidthsMm.single);
    assert.equal(lock.panelLabelStyle, card.visualAnatomy.panelLabelStyle);
    for (const [role, id] of Object.entries(card.palettes)) {
      const entry = semanticPalette(id);
      assert.equal(entry.role, role);
      assert.equal(entry.licenseId, source.palette.roleSources[role].licenseId);
      assert.deepEqual(entry.colors, source.palette[role + 'Colors']);
    }
  }
  for (const { id } of JOURNAL_INDEX.journals) {
    const summary = formatVisualProfilePrompt(resolveProjectVisualProfile(id));
    assert.equal(summary.lockMode, 'strict');
    assert.equal(Object.keys(summary.palettes).length, 5);
  }
  assert.throws(() => resolveProjectVisualProfile('constructor'), /UNKNOWN_JOURNAL/);
});

test('five workflow fields stay closed to every additional input', () => {
  const valid = { operation:'evaluate', visualCategory:'workflow', outputFormat:'svg', locale:'en-US', knowledgeMajor:1 };
  assert.equal(WORKFLOW_INPUT_SCHEMA.additionalProperties, false);
  assert.deepEqual(Object.keys(WORKFLOW_INPUT_SCHEMA.properties), Object.keys(valid));
  assert.deepEqual(WORKFLOW_INPUT_SCHEMA.required, Object.keys(valid));
  for (const key of ['paper','image','prompt','caption','manuscript','journalId','projectVisualProfile','entityBindings','__proto__','extra']) {
    assert.throws(() => getWorkflowBundle({ ...valid, [key]: 'sentinel' }), /exact fields required/);
  }
});
