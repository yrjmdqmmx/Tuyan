import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { changelogAnchors, resolveChangelogAnchor } from '../src/changelog.js';
import { renderChangelogAnchors } from '../scripts/sync-changelog-anchors.mjs';
import { resolveWorkspaceLocation } from '../src/workspace/workspaceRoutes.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const changelog = JSON.parse(read('../src/data/changelog.json'));
const committed = read('../src/data/changelogAnchors.json');

test('the committed anchor index matches the full changelog exactly', () => {
  assert.equal(committed, renderChangelogAnchors(changelog), 'run `node apps/web/scripts/sync-changelog-anchors.mjs`');
  const anchors = JSON.parse(committed);
  assert.deepEqual(anchors, [...new Set(anchors)].sort());
  // Every indexed anchor resolves in the full data and every resolvable one is indexed.
  for (const anchor of anchors) assert.ok(resolveChangelogAnchor(changelog, anchor), anchor);
  for (const entry of [...changelog.entries, ...changelog.events]) {
    for (const anchor of [entry.id, ...(entry.legacyAnchors || [])]) {
      assert.equal(anchors.includes(anchor), Boolean(resolveChangelogAnchor(changelog, anchor)), anchor);
    }
  }
});

test('the sync script check mode passes for the committed index', () => {
  const script = fileURLToPath(new URL('../scripts/sync-changelog-anchors.mjs', import.meta.url));
  assert.match(execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' }), /changelog anchors OK/);
});

test('unpublished entries and their aliases never become anchors', () => {
  const copy = structuredClone(changelog);
  const [entry] = copy.entries;
  entry.release.status = 'draft';
  const anchors = changelogAnchors(copy);
  for (const anchor of [entry.id, ...(entry.legacyAnchors || [])]) assert.equal(anchors.includes(anchor), false, anchor);
});

test('workspace routing reads the light index, never the full changelog', () => {
  const routes = read('../src/workspace/workspaceRoutes.js');
  assert.doesNotMatch(routes, /changelog\.json/);
  assert.match(routes, /changelogAnchors\.json/);
  assert.equal(resolveWorkspaceLocation(new URL('https://paperbanana.asia/#not-a-release')).page, 'workspace');
  assert.equal(resolveWorkspaceLocation(new URL(`https://paperbanana.asia/#${JSON.parse(committed)[0]}`)).page, 'changelog');
});

test('the retired milestone fragment deep-links to 5.0 without hijacking the October release', () => {
  for (const [hash, id] of [['v5-0','v5-0'], ['v4-0','v5-0'], ['v4-0-0','v4-0-0']]) {
    assert.ok(JSON.parse(committed).includes(hash));
    assert.equal(resolveChangelogAnchor(changelog, hash), id);
  }
});
