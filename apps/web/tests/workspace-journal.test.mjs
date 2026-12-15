import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { defaultJournalSelection } from '@paperbanana/api/journal-rules';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { newWorkspace, currentDraft, currentTask, currentJournal, submitIssue, workspaceReducer, figureDefaults, canRestoreRun } from '../src/workspace/workspaceState.js';
import { journalIssue } from '../src/workspace/workspaceJournal.js';
import { mergeWorkspaces } from '../src/workspace/workspaceSync.js';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import { searchDestinations, indexSearchTasks, searchTasks } from '../src/workspace/workspaceSearch.js';
import { filterJournalBooks } from '../src/components/JournalBookshelf.jsx';
import books from '../src/data/journal-books.json' with { type:'json' };
import { prepareJournalArchive } from '../src/components/DownloadJobZipButton.jsx';

const matchMedia = window.matchMedia;
afterEach(() => { cleanup(); window.matchMedia = matchMedia; });
const apply = (state, ...events) => events.reduce(workspaceReducer, state);
const select = (selection, sourceId) => ({ type: 'SET_JOURNAL', selection, sourceId });
const edit = patch => ({ type: 'EDIT_DRAFT', patch });
const move = projectId => ({ type: 'ASSIGN_TASK_PROJECT', projectId });
const old = { ...defaultJournalSelection('plos-one'), version: '2026-10-13.v1', widthMm: 91 };
const nature = defaultJournalSelection('nature');
const paper = (id, selection, widthMm, paletteId) => ({ type: 'CREATE_PROJECT', id, patch: { title: id, journalSelection: selection, widthMm, paletteId } });
function checkMirrors(task, selection) {
  assert.deepEqual(task.journalSelection, selection);
  for (const b of Object.values(task.branches)) {
    for (const draft of [b.draft, ...Object.values(b.refinements)]) {
      for (const settings of Object.values(draft.settings)) assert.deepEqual(settings.journalSelection, selection);
    }
  }
}

test('every current book name and exact alias resolves to the same detail in the workspace and on the shelf', () => {
  assert.equal(Object.keys(books).length,60);
  for (const [id,{name,aliases}] of Object.entries(books)) {
    for (const query of [name,...aliases]) {
      assert.equal(searchDestinations(query)[0]?.target.journalId,id,query);
      assert.equal(filterJournalBooks(query)[0]?.id,id,query);
    }
  }
});

test('legacy selected mode wins before navigation, all new edits mirror the task and leave run history untouched', () => {
  let s = newWorkspace('legacy');
  currentDraft(s).settings.simple.journalSelection = old;
  currentDraft(s).settings.advanced.journalSelection = nature;
  s = apply(s, edit({ mode: 'advanced' }), { type: 'SET_PATH', path: 'svg' });
  assert.deepEqual(currentJournal(s).selection, old);
  s = apply(s, edit({ text: 'chart' }), { type: 'BEGIN', runId: 'r1' });
  const frozen = structuredClone(currentTask(s).runs[0].input);
  assert.deepEqual(frozen.settings.simple.journalSelection, old);
  s = apply(s, select(nature), { type: 'SET_PATH', path: 'png' });
  checkMirrors(currentTask(s), nature);
  assert.deepEqual(figureDefaults(s, currentTask(s), frozen.settings.simple).journalSelection, old);
  s = apply(s, select(null));
  checkMirrors(cleanWorkspace(s).tasks[0], null);
  assert.deepEqual(currentTask(s).runs[0].input, frozen);
  assert.equal(figureDefaults(s, currentTask(s), { journalSelection: null }).journalSelection, null);
});

test('moving into a project seeds palette and width, follows inherited settings, and honors explicit overrides and clearing', () => {
  let s = apply(newWorkspace('old'), paper('a', old, 115, 'viridis'), paper('b', nature, 183, 'tol_bright'), move('a'));
  checkMirrors(currentTask(s), { ...old, widthMm: 115 });
  assert.equal(currentJournal(s).inherited, true);
  assert.deepEqual(currentDraft(s).settings.simple.figureStyle, { widthMm: 115, palette: 'viridis' });
  s = apply(s, move('b'));
  assert.equal(currentJournal(s).selection.widthMm, 183);
  assert.equal(currentDraft(s).settings.advanced.figureStyle.palette, 'tol_bright');
  s = apply(s, select(nature), move('a'));
  checkMirrors(currentTask(s), nature);
  assert.equal(currentJournal(s).inherited, false);
  assert.equal(figureDefaults(s, currentTask(s), currentDraft(s).settings.simple).widthMm, 89);
  s = apply(s, select(null), move('b'));
  checkMirrors(currentTask(s), null);
  assert.equal(currentJournal(s).inherited, false);
});

test('a new original cannot reuse project content type, a replaced original cannot reuse the previous declaration', async () => {
  const file = id => ({ id, format: 'png', purpose: 'source', status: 'local' });
  let s = apply(newWorkspace('refine'), paper('p', nature, 89, 'okabe_ito'), move('p'), edit({ text: 'correct title', attachments: [file('first')] }));
  assert.equal(currentJournal(s).refineContext.contentType, undefined);
  assert.match(submitIssue(s), /确认.*原图/);
  assert.equal(apply(s, { type: 'BEGIN', runId: 'blocked' }), s);
  s = apply(s, select({ ...nature, contentType: 'data' }, 'first'), edit({ mode: 'advanced' }));
  assert.equal(currentJournal(s).refineContext.contentType, 'data');
  assert.equal(await journalIssue(currentJournal(s)), '');
  s = apply(s, edit({ attachments: [file('second')] }));
  assert.match(await journalIssue(currentJournal(s)), /确认.*原图/);
  assert.equal(apply(s, select(nature, 'first')), s);
  s = apply(s, select({ ...nature, contentType: 'primary' }, 'second'));
  assert.match(submitIssue(s), /原始科研图像/);
});

test('figure type re-evaluation and version conflicts are checked before dispatch', async () => {
  const auto = { ...old, contentSource: 'figure-type', figureTypeId: 'workflow' };
  let s = apply(newWorkspace('journal'), select(auto));
  const settings = currentDraft(s).settings;
  s = apply(s, edit({ settings: { ...settings, simple: { ...settings.simple, figureTypeId: 'bar' } } }));
  assert.equal(currentJournal(s).selection.contentType, 'data');
  assert.equal(currentJournal(s).selection.version, old.version);
  assert.match(await journalIssue(currentJournal(apply(s, select({ ...old, purpose: 'toc' })))), /图件用途/);
  assert.match(await journalIssue(currentJournal(apply(s, select({ ...nature, version: 'unavailable' })))), /版本不可用/);
  assert.equal(await journalIssue(currentJournal(apply(s, select(null)))), '');
});

test('sync of a task selection with an unrelated draft edit is atomic', () => {
  const base = apply(newWorkspace('sync'), select(old));
  const ours = apply(base, edit({ text: 'keep title' }));
  const theirs = cleanWorkspace(apply(base, select(nature)));
  const merged = mergeWorkspaces(base, ours, theirs);
  assert.equal(merged.conflicts, 0);
  checkMirrors(currentTask(merged.state), nature);
  assert.equal(currentDraft(merged.state).text, 'keep title');
});

test('composer chip opens the shelf directly, warns on archived blocks and refuses keyboard submission', async () => {
  const state = apply(newWorkspace('composer'), edit({ text: 'test' }), select({ ...old, purpose: 'toc' }));
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  let submits = 0;
  render(React.createElement(TaskWorkspace, { state, dispatch() {}, onFiles() {}, onSubmit() { submits++; } }));
  const chip = screen.getByRole('button', { name: /期刊 · PLOS ONE · 91 mm/ });
  await waitFor(() => assert.match(chip.title, /图件用途/));
  assert.equal(chip.dataset.warning, 'true');
  const send = screen.getByRole('button', { name: '生成图像' });
  assert.ok(send.disabled);
  fireEvent.submit(send.form);
  assert.equal(submits, 0);
  fireEvent.click(chip);
  assert.ok(await screen.findByRole('searchbox', { name: '搜索期刊' }));
  assert.equal(screen.queryByRole('dialog', { name: '绘图设置' }), null);
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => assert.equal(document.activeElement, chip));
});

test('global search and shelf agree on normalized aliases, including punctuation-free titles', () => {
  for (const [query, id] of [['Sci. Rep.', 'scientific-reports'], ['Adv. Mater.', 'advanced-materials-interfaces'], ['PLOSONE', 'plos-one']]) {
    assert.ok(filterJournalBooks(query).some(j => j.id === id), query);
    assert.ok(searchDestinations(query).some(j => j.id === 'journals'), query);
    const state = apply(newWorkspace('task-title'), select(defaultJournalSelection(id)));
    assert.equal(searchTasks(indexSearchTasks(state.tasks), query)[0]?.id, 'task-title');
  }
  for (const [query,id] of Object.entries({
    Science:'science', Cell:'cell', Lancet:'lancet', NEJM:'nejm', CVPR:'cvpr', NeurIPS:'neurips',
    国自然:'nsfc-proposal', 学位论文:'thesis-gbt7713', IEEE:'ieee-transactions', Elsevier:'elsevier-general',
    科学通报:'chinese-science-bulletin', 'Ａ.Ｐ.Ｓ.':'aps-general', PRL:'prl', 'Adv. Mater.':'advanced-materials',
  })) {
    assert.equal(filterJournalBooks(query)[0]?.id,id,query);
    assert.equal(searchDestinations(query)[0]?.target.journalId,id,query);
    assert.ok(!searchDestinations(query,{settings:false}).some(result=>result.target.journalId));
  }
});

test('checked ZIP reports progress and identifies the failed candidate without packaging unchecked files', async () => {
  const job = { id: 'job', result_images: [{ candidate_id: 0 }, { candidate_id: 3 }], journalProfile: { name: 'Nature' } };
  const progress = [];
  await assert.rejects(prepareJournalArchive(job, '', (...args) => progress.push(args), async (_, request) => {
    if (request.candidateId === 3) throw Error('private transport error');
    return { file: { filename: 'one.png', base64: 'YQ==' }, report: { checks: [] } };
  }), /候选图 4 .*未生成压缩包/);
  assert.deepEqual(progress, [[1, 2]]);
});


test('restoring a failed figure preserves the current task journal even if the run resolved a different figure type', () => {
  const selection = { ...old, contentSource: 'figure-type', figureTypeId: 'workflow' };
  const start = apply(newWorkspace('restore'), select(selection));
  const settings = currentDraft(start).settings;
  let state = apply(start, edit({ text: 'chart', settings: { ...settings, simple: { ...settings.simple, figureTypeId: 'bar' } } }),
    { type: 'BEGIN', runId: 'attempt' }, { type: 'ACCEPT', runId: 'attempt' });
  const input = currentTask(state).runs[0].input;
  assert.equal(input.settings.simple.journalSelection.contentType, 'data');
  assert.equal(currentDraft(state).text, '');
  assert.equal(canRestoreRun(currentTask(state), currentTask(state).runs[0]), true);
  state = apply(state, select(nature), { type: 'FINISH', runId: 'attempt', error: 'failed' }, { type: 'RESTORE_RUN', runId: 'attempt' });
  assert.equal(currentDraft(state).text, 'chart');
  assert.deepEqual(currentTask(state).runs[0].input, input);
  checkMirrors(currentTask(state), nature);
  const changed = apply(state, edit({ text: 'newer instruction' }));
  assert.equal(canRestoreRun(currentTask(changed), currentTask(changed).runs[0]), false);
});


test('an unscoped new version stays generic after the task joins a journal project', () => {
  const base = apply(newWorkspace('generic'), edit({ text: 'original drawing' }), { type: 'BEGIN', runId: 'earlier' },
    { type: 'ACCEPT', runId: 'earlier' }, { type: 'FINISH', runId: 'earlier' });
  const moved = apply(base, paper('paper', nature, 89, 'viridis'), move('paper'));
  const task = currentTask(moved), input = task.runs[0].input;
  assert.deepEqual(currentJournal(moved).selection, nature);
  assert.equal(input.settings[input.mode].journalSelection, null);
  assert.equal(figureDefaults(moved, task, input.settings[input.mode]).journalSelection, null);
});
