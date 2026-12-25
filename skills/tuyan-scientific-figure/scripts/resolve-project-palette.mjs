#!/usr/bin/env node
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import {
  TUYAN_MANIFEST, formatVisualProfilePrompt, normalizeProjectVisualProfile, resolveProjectVisualProfile,
} from './knowledge-runtime.mjs';

const { values: args } = parseArgs({ options: {
  init: { type: 'boolean' }, journal: { type: 'string' }, out: { type: 'string' },
  show: { type: 'boolean' }, file: { type: 'string' }, bind: { type: 'string', multiple: true, default: [] },
} });
if ((!args.init && !args.show && !args.bind.length) || (args.init ? !args.journal || args.file : args.out || args.journal)) {
  throw Error('Use --init --journal ID [--out FILE] or --show [--file FILE]. Add --bind "Label=#RRGGBB:line:marker" to lock an entity.');
}

const file = args.out ?? args.file ?? './tuyan-project-profile.json';
const registryHash = TUYAN_MANIFEST.resourceHashes['tuyan://palettes/semantic/v1'];
const lock = args.init
  ? { journalId: args.journal, registryHash, visualProfile: resolveProjectVisualProfile(args.journal) }
  : JSON.parse(readFileSync(file, 'utf8'));
if (lock.registryHash !== registryHash) throw Error('Palette registry changed. Review the lock with the matching Skill before updating.');
const { journalId } = lock;
const profile = normalizeProjectVisualProfile(lock.visualProfile);
if (!args.init) {
  const defaults = resolveProjectVisualProfile(journalId);
  if (profile.lockMode !== 'strict' || Object.keys(defaults.palettes).some(role => !profile.palettes[role])) {
    throw Error('Incomplete project lock');
  }
}
const bindings = [...(profile.entityBindings ?? [])];
for (const rule of args.bind) {
  const parts = /^([^=]+)=(#[\da-f]{6})(?::([^:]+)(?::([^:]+))?)?$/i.exec(rule);
  if (!parts) throw Error('Invalid binding. Expected Label=#RRGGBB[:line[:marker]]');
  const [, label, color, lineStyle = 'solid', marker = 'none'] = parts;
  bindings.push({ id: 'entity-' + (bindings.length + 1), label, role: 'categorical', color, lineStyle, marker });
}
const visualProfile = normalizeProjectVisualProfile({ ...profile, entityBindings: bindings });
const summary = formatVisualProfilePrompt(visualProfile);
const result = { journalId, registryHash, visualProfile };
const json = JSON.stringify(result, null, 2) + '\n';
// Initialization never replaces an existing project. Validate every new
// binding before replacing the previous file in one rename.
if (args.init) writeFileSync(file, json, { flag: 'wx', mode: 0o600 });
else if (args.bind.length) {
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, json, { flag: 'wx', mode: 0o600 });
  try { renameSync(temp, file); } catch (error) { unlinkSync(temp); throw error; }
}
console.log(JSON.stringify({ ...result, summary }, null, 2));
