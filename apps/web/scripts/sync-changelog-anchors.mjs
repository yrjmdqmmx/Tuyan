#!/usr/bin/env node
// Regenerates the lightweight changelog anchor index the workspace router
// loads on every first screen. `--check` exits non-zero when it has drifted
// from `src/data/changelog.json` instead of rewriting it.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { changelogAnchors } from '../src/changelog.js';

export const CHANGELOG_FILE = fileURLToPath(new URL('../src/data/changelog.json', import.meta.url));
export const ANCHORS_FILE = fileURLToPath(new URL('../src/data/changelogAnchors.json', import.meta.url));

export const renderChangelogAnchors = data => `${JSON.stringify(changelogAnchors(data), null, 2)}\n`;

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const expected = renderChangelogAnchors(JSON.parse(fs.readFileSync(CHANGELOG_FILE, 'utf8')));
  const current = fs.existsSync(ANCHORS_FILE) ? fs.readFileSync(ANCHORS_FILE, 'utf8') : '';
  if (process.argv.includes('--check')) {
    if (current !== expected) {
      console.error('changelogAnchors.json is out of date; run `node apps/web/scripts/sync-changelog-anchors.mjs`.');
      process.exit(1);
    }
    console.log('changelog anchors OK');
  } else if (current !== expected) {
    fs.writeFileSync(ANCHORS_FILE, expected);
    console.log(`wrote ${ANCHORS_FILE}`);
  } else console.log('changelog anchors already up to date');
}
