import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanWorkspace } from './workspace-sync.mjs';
import { permanentlyRemoveTask } from './workspace-deletion.mjs';
import { newWorkspace, newTask } from './workspace-defaults.mjs';
import { defaultJournalSelection } from './journal-rules.js';

const project = {
  id: 'ms',
  title: 'Manuscript',
  kind: 'paper',
  journalSelection: defaultJournalSelection('nature'),
  paletteId: 'okabe_ito',
  fontFamily: 'Arial',
  widthMm: 85,
  figureOrder: ['f1', 'f2'],
  createdAt: 0,
  updatedAt: 1
};
function workspace() {
  const state = newWorkspace('f1');
  state.tasks.push(newTask('f2'));
  state.tasks[0].projectId = 'ms';
  return { ...state, projects: [structuredClone(project)] };
}
test('projects and task assignment survive cleaning and remote purge prunes order', () => {
  const clean = cleanWorkspace(workspace());
  assert.deepEqual(clean.projects, [project]);
  assert.equal(clean.tasks[0].projectId, 'ms');
  assert.deepEqual(cleanWorkspace(clean), clean);
  assert.deepEqual(cleanWorkspace(permanentlyRemoveTask(clean, 'f1')).projects[0].figureOrder, ['f2']);
});
test('legacy snapshots retain exactly the same JSON', () => {
  const state = newWorkspace('f1'),
    json = JSON.stringify(cleanWorkspace(state));
  state.tasks[0].projectId = null;
  assert.equal(JSON.stringify(cleanWorkspace({ ...state, projects: [] })), json);
});
test('task completion preserves explicit booleans and absence in legacy snapshots', () => {
  const state = workspace();
  assert.equal(Object.hasOwn(cleanWorkspace(state).tasks[0], 'done'), false);
  for (const done of [true, false]) {
    state.tasks[0].done = done;
    assert.equal(cleanWorkspace(state).tasks[0].done, done);
  }
  for (const invalid of [1, 'true', null]) {
    state.tasks[0].done = invalid;
    assert.throws(() => cleanWorkspace(state), {status: 400});
  }
});
test('invalid metadata and dangling or duplicate references reject the snapshot', () => {
  const bad = [
    (s) => (s.tasks[0].deleted = true),
    (s) => s.projects.push(s.projects[0]),
    (s) => (s.tasks[0].projectId = 'other'),
    (s) => s.projects[0].figureOrder.push('missing'),
    (s) => s.projects[0].figureOrder.push('f1')
  ];
  for (const [field, value] of Object.entries({
    paletteId: 'unknown',
    fontFamily: 'unlisted',
    widthMm: 501,
    kind: 'undefined',
    title: '',
    updatedAt: 1.5
  }))
    bad.push((s) => (s.projects[0][field] = value));
  for (const mutate of bad) {
    const state = workspace();
    mutate(state);
    assert.throws(() => cleanWorkspace(state));
  }
});
