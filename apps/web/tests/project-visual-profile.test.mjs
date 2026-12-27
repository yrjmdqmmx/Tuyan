import { resolveEntitlements } from '@paperbanana/api/entitlements';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createJobRequest, refineImageRequest } from '../../../packages/api/src/jobs.js';
import { defaultJournalSelection } from '../../../packages/api/src/journal-rules.js';
import { recommendedVisualProfileForJournal, semanticPalette } from '@paperbanana/api/semantic-palettes';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { currentDraft, currentTask, figureDefaults, newTask, newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';
import { buildWorkspaceRequest } from '../src/workspace/workspaceExecution.js';
import PaperProjectDialog from '../src/workspace/PaperProjectDialog.jsx';
import { ProjectLockBadge } from '../src/workspace/TaskProjectFolders.jsx';
import { chooseMenuOption } from './menu-helpers.mjs';

afterEach(cleanup);
const nature = recommendedVisualProfileForJournal('nature');
const project = { id: 'paper', title: 'Methods', kind: 'paper', fontFamily: 'Arial', visualProfile: nature };
const reduce = (s, ...actions) => actions.reduce(workspaceReducer, s);

test('project defaults seed all modes, synchronize live figures only and preserve frozen runs', () => {
  let state = reduce(newWorkspace('f1'),
    { type: 'CREATE_PROJECT', id: project.id, patch: { ...project, journalSelection: defaultJournalSelection('nature') } },
    { type: 'ASSIGN_TASK_PROJECT', taskId: 'f1', projectId: project.id },
    { type: 'EDIT_DRAFT', patch: { text: 'Research workflow' } },
    { type: 'BEGIN', runId: 'job' });
  const original = structuredClone(currentTask(state).runs[0].input);
  assert.deepEqual(original.settings.simple.projectVisualProfile, nature);
  assert.equal(original.settings.simple.projectFontFamily, 'Arial');
  const custom = { ...newTask('f2'), projectId: 'paper', customVisualProfile: true };
  const removed = { ...newTask('f3'), projectId: 'paper', deleted: true };
  state.tasks.push(custom, removed);
  const next = { ...recommendedVisualProfileForJournal('science'), minFontPt: 11, minStrokePt: 1.25 };
  const journalSelection = { ...defaultJournalSelection('science'), widthMm: 120 };
  state = workspaceReducer(state, { type: 'SYNC_PROJECT_STYLE', id: 'paper',
    patch: { journalSelection, widthMm: 120, fontFamily: 'Helvetica', visualProfile: next } });
  const [member, other, deleted] = state.tasks;
  assert.deepEqual(other, custom);
  assert.deepEqual(deleted, removed);
  assert.deepEqual(member.runs[0].input, original);
  assert.deepEqual(figureDefaults(state, member, original.settings.simple).visualProfile, nature);
  assert.equal(figureDefaults(state, member).projectFontFamily, 'Helvetica');
  assert.deepEqual(figureDefaults(state, member).visualProfile, next);
  assert.equal(figureDefaults(state, other).visualProfile, null);
  for (const branch of Object.values(member.branches)) for (const settings of Object.values(branch.draft.settings)) {
    assert.deepEqual(settings.journalSelection, journalSelection);
    assert.equal(settings.figureStyle.widthMm, 120);
    assert.equal(settings.figureStyle.stylePreset, next.stylePreset);
    assert.equal(settings.figureStyle.minFontPt, 11);
    assert.equal(settings.figureStyle.minStrokePt, 1.25);
  }
  assert.deepEqual(cleanWorkspace(state).tasks[0].runs[0].input.settings.simple.projectVisualProfile, nature);
});

test('vector settings opt out per task and can resume inheritance without copying bindings into drafts', () => {
  let state = reduce(newWorkspace('f1'),
    { type: 'CREATE_PROJECT', id: project.id, patch: project },
    { type: 'ASSIGN_TASK_PROJECT', taskId: 'f1', projectId: project.id },
    { type: 'SET_PATH', path: 'svg' });
  for (const customVisualProfile of [true, false]) {
    const { settings } = currentDraft(state);
    assert.deepEqual(settings.simple.visualProfile, nature);
    state = workspaceReducer(state, { type: 'EDIT_DRAFT', patch: {
      settings: { ...settings, simple: { ...settings.simple, customVisualProfile } },
    } });
    const saved = cleanWorkspace(state).tasks[0];
    assert.equal(!!saved.customVisualProfile, customVisualProfile);
    assert.ok(!('visualProfile' in saved.branches.svg.draft.settings.simple));
  }
});

test('both JSON transports carry the normalized project lock for image and vector runs, unless opted out', async t => {
  let wire;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    wire = JSON.parse(init.body);
    return Response.json({ jobId: 'job', status: 'running' });
  });
  for (const path of ['png', 'svg']) for (const edit of [false, true]) {
    const task = newTask('fig', path), input = task.branches[path].draft;
    task.projectId = 'paper';
    input.text = 'Draw the workflow';
    Object.assign(input.settings.simple, { figureTypeId: 'method_framework', plusMode: 'fast' });
    if (edit) input.attachments.push({ id: 'image', purpose: 'source', format: path });
    const run = { id: 'run', kind: 'generate', path, input };
    const downgraded = buildWorkspaceRequest({ task, run, project, plus: true });
    assert.ok(!('projectVisualProfile' in downgraded));
    const entitlements = resolveEntitlements('pro');
    const request = buildWorkspaceRequest({ task, run, project, plus: true, entitlements });
    const refine = edit && path === 'png';
    assert.equal(request.action, refine ? 'refineImage' : 'createJob');
    assert.equal(request.generationPath, !edit && path === 'svg' ? 'smart-v2' : 'model-v1');
    await (refine ? refineImageRequest : createJobRequest)('http://localhost', { runtime: 'gateway', backendMode: 'gateway' }, request);
    assert.equal(wire.action, request.action);
    assert.deepEqual(wire.projectVisualProfile, nature);
    assert.equal(wire.projectFontFamily, 'Arial');
    task.customVisualProfile = true;
    const optedOut = buildWorkspaceRequest({ task, run, project, plus: true, entitlements });
    assert.ok(!('projectVisualProfile' in optedOut));
    assert.ok(!('projectFontFamily' in optedOut));
  }
});

test('journal fill, role previews, entity edits, deduplication, sync and accessible badge', async () => {
  let action;
  render(React.createElement(PaperProjectDialog, { tier:'pro',
    project: { ...project, visualProfile: undefined, journalSelection: defaultJournalSelection('nature') },
    tasks: [{ id: 'f1', projectId: 'paper' }], dispatch: a => { action = a; }, onClose() {},
  }));
  const button = name => screen.getByRole('button', { name });
  const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fireEvent.click(button('按期刊填充视觉样式'));
  await screen.findByRole('combobox', { name: '分类对比' }, { timeout: 5000 });
  assert.equal(document.querySelectorAll('.pv-strip').length, 5);
  assert.ok(document.querySelector('.pv-strip[data-role=diverging] b'));
  fireEvent.click(button('严格锁定'));
  fireEvent.click(button('添加对象'));
  change('对象 1 名称', 'Proposed');
  fireEvent.click(button('添加对象'));
  const colors = semanticPalette(nature.palettes.categorical).colors;
  assert.equal(screen.getByLabelText('对象 2 颜色').value.toUpperCase(), colors[1]);
  change('对象 2 名称', 'proposed');
  assert.equal(button('保存').disabled, true);
  change('对象 2 名称', 'Baseline');
  change('对象 2 颜色', '#6e7781');
  chooseMenuOption(screen.getByRole('combobox', { name: '对象 2 线型' }), 'dashed');
  chooseMenuOption(screen.getByRole('combobox', { name: '对象 2 标记' }), 'square');
  fireEvent.click(button('按期刊填充视觉样式'));
  fireEvent.click(screen.getByRole('checkbox', { name: '同步更新项目内未自定义图件' }));
  fireEvent.click(button('保存'));
  assert.equal(action.type, 'SYNC_PROJECT_STYLE');
  assert.equal(action.patch.widthMm, nature.widthMm);
  assert.equal(action.patch.fontFamily, nature.fontFamily);
  const profile = action.patch.visualProfile;
  assert.deepEqual(profile.palettes, nature.palettes);
  assert.equal(profile.lockMode, 'strict');
  assert.deepEqual(profile.entityBindings.map(b => [b.label,b.color,b.lineStyle,b.marker]),
    [['Proposed',colors[0],'solid','circle'],['Baseline','#6E7781','dashed','square']]);
  cleanup();
  render(React.createElement(ProjectLockBadge, { profile }));
  assert.ok(button(/项目配色.*2 个绑定对象/));
});
