// Phase 4: paper projects — reducer actions, figure order, sync contract and
// three-way merge, guest import, the sidebar folders / task menu and the
// project dialog.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React, { useReducer } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { defaultJournalSelection, JOURNALS } from '../../../packages/api/src/journal-rules.js';
import { figureDefaults, newWorkspace, projectFigures, taskHasContent, workspaceReducer } from '../src/workspace/workspaceState.js';
import { equal, importBrowserDrafts, mergeWorkspaces, workspaceFingerprint } from '../src/workspace/workspaceSync.js';
import TaskSidebar from '../src/workspace/TaskSidebar.jsx';
import PaperProjectDialog from '../src/workspace/PaperProjectDialog.jsx';
import { chooseMenuOption } from './menu-helpers.mjs';

afterEach(cleanup);

const selection = defaultJournalSelection(JOURNALS[0].id);
const reduce = (state, ...actions) => actions.reduce(workspaceReducer, state);
const task = (s, id) => s.tasks.find(t => t.id === id);
const project = (s, id = 'p1') => s.projects?.find(p => p.id === id);
// An ungrouped draft plus a project with two figures (f1, f2).
function projectWorkspace(patch = {}) {
  return reduce(newWorkspace('d1'),
    { type: 'EDIT_DRAFT', patch: { text: '未分组草稿' } },
    { type: 'CREATE_PROJECT', id: 'p1', patch: { title: '  Nature 论文 ', kind: 'paper', journalSelection: selection, paletteId: 'okabe_ito', fontFamily: '', widthMm: 175, ...patch }, at: 10 },
    { type: 'CREATE_TASK', projectId: 'p1', id: 'f1' }, { type: 'EDIT_DRAFT', taskId: 'f1', patch: { text: '图 1' } },
    { type: 'CREATE_TASK', projectId: 'p1', id: 'f2' }, { type: 'EDIT_DRAFT', taskId: 'f2', patch: { text: '图 2' } });
}

// ---- reducer --------------------------------------------------------------
test('projects are created and updated with unset fields omitted, never null, and stay sync-valid', () => {
  let s = projectWorkspace();
  assert.deepEqual(project(s), { id: 'p1', createdAt: 10, updatedAt: 10, title: 'Nature 论文', kind: 'paper', journalSelection: selection, paletteId: 'okabe_ito', widthMm: 175, figureOrder: ['f1', 'f2'] });
  assert.deepEqual(cleanWorkspace(s).projects, s.projects);
  s = reduce(s, { type: 'UPDATE_PROJECT', id: 'p1', patch: { title: '基金申请书', paletteId: '', widthMm: null, journalSelection: null, fontFamily: 'Arial' }, at: 20 });
  assert.deepEqual(project(s), { id: 'p1', createdAt: 10, updatedAt: 20, title: '基金申请书', kind: 'paper', fontFamily: 'Arial', figureOrder: ['f1', 'f2'] });
  assert.ok(cleanWorkspace(s));
  for (const action of [
    { type: 'CREATE_PROJECT', id: 'p1', patch: { title: '重复' } },
    { type: 'CREATE_PROJECT', id: 'p2', patch: { title: '   ' } },
    { type: 'UPDATE_PROJECT', id: 'p1', patch: { title: '' } },
    { type: 'UPDATE_PROJECT', id: 'missing', patch: { title: 'x' } },
    { type: 'DELETE_PROJECT', id: 'missing' },
  ]) assert.equal(workspaceReducer(s, action), s, action.type);
  let full = newWorkspace('t');
  for (let i = 0; i < 101; i++) full = workspaceReducer(full, { type: 'CREATE_PROJECT', id: `p${i}`, patch: { title: `项目 ${i}` } });
  assert.equal(full.projects.length, 100, 'at most 100 projects');
});

test('a new figure joins its project and starts from the journal rule, palette and width', () => {
  const s = projectWorkspace();
  for (const id of ['f1', 'f2']) {
    const figure = task(s, id);
    assert.equal(figure.projectId, 'p1');
    for (const branch of Object.values(figure.branches)) for (const settings of Object.values(branch.draft.settings)) {
      assert.deepEqual(settings.journalSelection, { ...selection, widthMm: 175 });
      assert.deepEqual(figure.journalSelection, settings.journalSelection);
      assert.deepEqual(settings.figureStyle, { palette: 'okabe_ito', widthMm: 175 });
    }
  }
  assert.equal(task(s, 'd1').projectId, undefined, 'the ungrouped draft is not reused for a project');
  // A blank member is reused rather than piling up empty figures; it still persists.
  const blank = reduce(s, { type: 'CREATE_TASK', projectId: 'p1', id: 'f3' });
  assert.equal(taskHasContent(task(blank, 'f3')), true);
  assert.equal(reduce(blank, { type: 'CREATE_TASK', projectId: 'p1', id: 'f4' }).tasks.length, blank.tasks.length);
  assert.equal(workspaceReducer(s, { type: 'CREATE_TASK', projectId: 'missing' }), s);
  // All ten project palettes have a vector equivalent.
  const viridis = projectWorkspace({ paletteId: 'viridis' });
  assert.deepEqual(task(viridis, 'f1').branches.svg.draft.settings.simple.figureStyle, { palette: 'viridis', widthMm: 175 });
});

test('figure tools start from the task settings, then the project', () => {
  const s = projectWorkspace();
  const own = { journalSelection: { ...selection, widthMm: 85 }, figureStyle: { widthMm: 85, palette: 'nature' } };
  assert.deepEqual(figureDefaults(s, task(s, 'f1'), own), { journalSelection: own.journalSelection, widthMm: 85, paletteId: 'nature' });
  assert.deepEqual(figureDefaults(s, task(s, 'f1'), {}), { journalSelection: { ...selection, widthMm: 175 }, widthMm: 175, paletteId: 'okabe_ito' });
  assert.deepEqual(figureDefaults(s, task(s, 'd1'), {}), { journalSelection: null, widthMm: undefined, paletteId: undefined });
});

test('assigning, reordering, archiving and deleting keep figureOrder to the live members', () => {
  let s = reduce(projectWorkspace(), { type: 'ASSIGN_TASK_PROJECT', taskId: 'd1', projectId: 'p1', at: 30 });
  assert.deepEqual(project(s).figureOrder, ['f1', 'f2', 'd1']);
  assert.equal(project(s).updatedAt, 30);
  assert.equal(workspaceReducer(s, { type: 'ASSIGN_TASK_PROJECT', taskId: 'd1', projectId: 'p1' }), s, 'no-op');
  assert.equal(workspaceReducer(s, { type: 'ASSIGN_TASK_PROJECT', taskId: 'd1', projectId: 'missing' }), s);
  s = reduce(s, { type: 'REORDER_PROJECT_FIGURES', id: 'p1', taskId: 'd1', offset: -1 });
  assert.deepEqual(project(s).figureOrder, ['f1', 'd1', 'f2']);
  assert.equal(workspaceReducer(s, { type: 'REORDER_PROJECT_FIGURES', id: 'p1', taskId: 'f1', offset: -1 }), s, 'the first figure cannot move up');
  // Archived figures are hidden in the folder, so a move skips over them.
  s = reduce(s, { type: 'ARCHIVE', taskId: 'd1' });
  assert.equal(task(s, 'd1').archived, true);
  s = reduce(s, { type: 'REORDER_PROJECT_FIGURES', id: 'p1', taskId: 'f2', offset: -1 });
  assert.deepEqual(project(s).figureOrder, ['f2', 'f1', 'd1']);
  s = reduce(s, { type: 'ASSIGN_TASK_PROJECT', taskId: 'd1', projectId: null });
  assert.equal(task(s, 'd1').projectId, undefined);
  assert.deepEqual(project(s).figureOrder, ['f2', 'f1']);
  s = reduce(s, { type: 'DELETE', taskId: 'f2' });
  assert.deepEqual(project(s).figureOrder, ['f1'], 'a soft-deleted figure leaves the order');
  assert.ok(cleanWorkspace(s), 'figureOrder only names live tasks');
  s = reduce(s, { type: 'RESTORE_TASK', taskId: 'f2' });
  assert.deepEqual(project(s).figureOrder, ['f1', 'f2'], 'a restored figure comes back at the end');
  assert.deepEqual(projectFigures(s, project(s)).map(t => t.id), ['f1', 'f2']);
});

test('deleting a project keeps every member task, ungrouped', () => {
  let s = reduce(projectWorkspace(), { type: 'DELETE', taskId: 'f2' }, { type: 'DELETE_PROJECT', id: 'p1' });
  assert.equal(s.projects, undefined, 'an empty project list is omitted');
  assert.deepEqual(s.tasks.map(t => t.id).sort(), ['d1', 'f1', 'f2']);
  assert.ok(s.tasks.every(t => t.projectId === undefined), 'archived and deleted members are released too');
  assert.ok(cleanWorkspace(s));
  s = reduce(s, { type: 'RESTORE_TASK', taskId: 'f2' });
  assert.equal(task(s, 'f2').projectId, undefined);
});

// ---- sync ------------------------------------------------------------------
test('workspaces without projects keep their fingerprint; projects change it', async () => {
  const plain = reduce(newWorkspace('t'), { type: 'EDIT_DRAFT', patch: { text: '草稿' } });
  const withEmpty = { ...structuredClone(plain), projects: [] };
  withEmpty.tasks[0].projectId = undefined;
  assert.equal(await workspaceFingerprint(withEmpty), await workspaceFingerprint(plain));
  assert.ok(equal(withEmpty, plain));
  const s = projectWorkspace(), shuffled = { ...structuredClone(s), projects: [...s.projects, { ...s.projects[0], id: 'p0' }].reverse() };
  assert.notEqual(await workspaceFingerprint(s), await workspaceFingerprint(plain));
  assert.equal(await workspaceFingerprint(shuffled), await workspaceFingerprint({ ...shuffled, projects: [...shuffled.projects].reverse() }), 'project order is not content');
});

test('projects merge three ways by field; a deletion wins and concurrent order changes keep every member', () => {
  const base = projectWorkspace();
  const local = reduce(base, { type: 'UPDATE_PROJECT', id: 'p1', patch: { title: '本机标题' }, at: 50 },
    { type: 'CREATE_PROJECT', id: 'local', patch: { title: '本机新项目' }, at: 51 },
    { type: 'REORDER_PROJECT_FIGURES', id: 'p1', taskId: 'f2', offset: -1, at: 52 });
  const remote = reduce(base, { type: 'UPDATE_PROJECT', id: 'p1', patch: { paletteId: 'nature' }, at: 60 },
    { type: 'CREATE_PROJECT', id: 'remote', patch: { title: '远端新项目' }, at: 61 });
  const { state } = mergeWorkspaces(base, local, remote);
  assert.deepEqual(state.projects.map(p => p.id).sort(), ['local', 'p1', 'remote']);
  const merged = project(state);
  assert.equal(merged.title, '本机标题');
  assert.equal(merged.paletteId, 'nature');
  assert.equal(merged.updatedAt, 60);
  assert.deepEqual(merged.figureOrder, ['f2', 'f1']);
  assert.ok(cleanWorkspace(state));
  // Reordered here while another device added a figure: remote order first, nobody dropped.
  const joined = reduce(base, { type: 'ASSIGN_TASK_PROJECT', taskId: 'd1', projectId: 'p1', at: 70 });
  const both = mergeWorkspaces(base, local, joined).state;
  assert.deepEqual(project(both).figureOrder, ['f1', 'f2', 'd1']);
  assert.equal(task(both, 'd1').projectId, 'p1');
  assert.ok(cleanWorkspace(both));
  // Removed remotely while edited here: the deletion wins and members are released.
  const removed = reduce(base, { type: 'DELETE_PROJECT', id: 'p1' });
  const afterDelete = mergeWorkspaces(base, local, removed).state;
  assert.equal(project(afterDelete), undefined);
  assert.ok(afterDelete.tasks.every(t => t.projectId !== 'p1'));
  assert.ok(cleanWorkspace(afterDelete));
  // Created only on this device before the first sync.
  const fresh = reduce(newWorkspace('x'), { type: 'CREATE_PROJECT', id: 'solo', patch: { title: '新项目' } });
  assert.equal(project(mergeWorkspaces(null, fresh, newWorkspace('y')).state, 'solo').title, '新项目');
});

test('guest projects are imported under fresh ids with their figure order', () => {
  const account = reduce(newWorkspace('acct'), { type: 'EDIT_DRAFT', patch: { text: '账号草稿' } }, { type: 'CREATE_PROJECT', id: 'mine', patch: { title: '账号项目' } });
  const guest = reduce(projectWorkspace(), { type: 'REORDER_PROJECT_FIGURES', id: 'p1', taskId: 'f2', offset: -1 });
  const merged = importBrowserDrafts(account, guest);
  assert.equal(merged.projects.length, 2);
  const imported = merged.projects.find(p => p.title === 'Nature 论文');
  assert.notEqual(imported.id, 'p1');
  const titles = imported.figureOrder.map(id => task(merged, id).branches.png.draft.text);
  assert.deepEqual(titles, ['图 2', '图 1']);
  assert.ok(imported.figureOrder.every(id => !['f1', 'f2'].includes(id) && task(merged, id).projectId === imported.id));
  assert.equal(merged.projects.find(p => p.id === 'mine').title, '账号项目');
  assert.ok(cleanWorkspace(merged));

  const emptyGuest = reduce(newWorkspace('blank'), { type: 'CREATE_PROJECT', id: 'empty-p', patch: { title: '仅建项目' }, at: 5 });
  const mergedEmpty = importBrowserDrafts(account, emptyGuest);
  assert.equal(mergedEmpty.projects.length, 2);
  assert.ok(mergedEmpty.projects.some(p => p.title === '仅建项目' && p.id !== 'empty-p'));
  assert.equal(mergedEmpty.selectedTaskId, account.selectedTaskId);
  assert.ok(cleanWorkspace(mergedEmpty));
});

test('useWorkspaceSync offers import when a guest workspace contains only an empty paper project', async t => {
  const { renderHook } = await import('@testing-library/react');
  const { IDBFactory } = await import('fake-indexeddb');
  globalThis.indexedDB = window.indexedDB = new IDBFactory();
  Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
  const { createWorkspaceCache } = await import('../src/workspace/workspaceSync.js');
  const { default: useWorkspaceSync } = await import('../src/workspace/useWorkspaceSync.js');
  const base = 'https://empty-guest-project.example.test';
  const emptyGuest = reduce(newWorkspace('blank'), { type: 'CREATE_PROJECT', id: 'empty-p', patch: { title: '空项目导入' }, at: 5 });
  await createWorkspaceCache(globalThis.indexedDB).write(`workspace-v1:${base}:guest`, 0, { state: emptyGuest, base: null, revision: 0, fingerprint: '', dirty: false, importedGuest: '' });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ workspace: null, revision: 0, purgedTasks: [] }));
  const hook = renderHook(() => useWorkspaceSync('import-owner', base));
  try {
    await waitFor(() => assert.equal(hook.result.current.canImport, true));
    await act(async () => { hook.result.current.importGuest(); });
    await waitFor(() => assert.ok(hook.result.current.state.projects?.some(p => p.title === '空项目导入')));
  } finally {
    hook.unmount();
  }
});

// ---- sidebar and menu ------------------------------------------------------
function Sidebar({ initial, onState }) {
  const [state, dispatch] = useReducer(workspaceReducer, initial);
  onState?.(state);
  return React.createElement(TaskSidebar, { state, dispatch, onClose() {}, onSearch() {}, onNavigate() {}, onRename() {}, onDelete: async () => {} });
}
const badges = group => [...group.querySelectorAll('.tw-task-row')].map(row => row.querySelector('.tw-task-select').textContent);

test('project figures are listed only in their folder, numbered in figure order', async () => {
  let latest;
  render(React.createElement(Sidebar, { initial: projectWorkspace(), onState: s => { latest = s; } }));
  assert.ok(screen.getByRole('heading', { name: '论文项目' }));
  const toggle = await screen.findByRole('button', { name: 'Nature 论文，2 个图件' }, { timeout: 5000 });
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  const folder = screen.getByRole('group', { name: 'Nature 论文' });
  assert.deepEqual(badges(folder), ['Fig. 1图 1', 'Fig. 2图 2']);
  const drafts = screen.getByRole('navigation', { name: '草稿' });
  assert.deepEqual(badges(drafts), ['未分组草稿'], 'figures are not repeated among drafts');
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(screen.queryByRole('group', { name: 'Nature 论文' }), null);
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: '在 Nature 论文 中新建图件' }));
  const created = task(latest, latest.selectedTaskId);
  assert.equal(created.projectId, 'p1');
  assert.deepEqual(project(latest).figureOrder.at(-1), created.id);
  await waitFor(() => assert.ok(screen.getByRole('button', { name: 'Nature 论文，3 个图件' })));
});

test('the task menu moves figures within a project and between projects', async () => {
  let latest;
  const initial = reduce(projectWorkspace(), { type: 'CREATE_PROJECT', id: 'p2', patch: { title: '基金申请' }, at: 1 });
  render(React.createElement(Sidebar, { initial, onState: s => { latest = s; } }));
  await screen.findByRole('group', { name: 'Nature 论文' }, { timeout: 5000 });
  const openMenu = async title => { fireEvent.click(screen.getByRole('button', { name: `${title} 的操作` })); return screen.findByRole('menu', { name: `${title} 的操作` }); };
  let menu = await openMenu('图 1');
  assert.equal((await within(menu).findByRole('menuitem', { name: '图件上移' }, { timeout: 5000 })).disabled, true);
  assert.ok(within(menu).getByRole('group', { name: '移入论文项目' }));
  assert.equal(within(menu).queryByRole('menuitem', { name: '移入 Nature 论文' }), null, 'no move into its own project');
  fireEvent.click(within(menu).getByRole('menuitem', { name: '图件下移' }));
  await waitFor(() => assert.deepEqual(badges(screen.getByRole('group', { name: 'Nature 论文' })), ['Fig. 1图 2', 'Fig. 2图 1']));
  assert.deepEqual(project(latest).figureOrder, ['f2', 'f1']);
  menu = await openMenu('图 1');
  assert.equal((await within(menu).findByRole('menuitem', { name: '图件下移' })).disabled, true, 'the last figure cannot move down');
  fireEvent.click(within(menu).getByRole('menuitem', { name: '移入 基金申请' }));
  await waitFor(() => assert.equal(task(latest, 'f1').projectId, 'p2'));
  assert.deepEqual(badges(screen.getByRole('group', { name: '基金申请' })), ['Fig. 1图 1']);
  menu = await openMenu('图 1');
  fireEvent.click(await within(menu).findByRole('menuitem', { name: '移出项目' }));
  await waitFor(() => assert.equal(task(latest, 'f1').projectId, undefined));
  assert.ok(within(screen.getByRole('navigation', { name: '草稿' })).getByText('图 1'), 'an ungrouped figure returns to the drafts');
  menu = await openMenu('未分组草稿');
  fireEvent.click(await within(menu).findByRole('menuitem', { name: '移入 Nature 论文' }));
  await waitFor(() => assert.equal(task(latest, 'd1').projectId, 'p1'));
});

// ---- project dialog ----------------------------------------------------------
test('the project dialog creates a project with only the chosen defaults', async () => {
  const actions = [];
  let closed = 0;
  render(React.createElement(PaperProjectDialog, { dispatch: action => actions.push(action), onClose: () => { closed += 1; } }));
  const dialog = screen.getByRole('dialog', { name: '新建论文项目' });
  const submit = within(dialog).getByRole('button', { name: '创建项目' });
  assert.equal(submit.disabled, true, 'a title is required');
  fireEvent.change(within(dialog).getByRole('textbox', { name: '项目名称' }), { target: { value: ' 毕业论文 ' } });
  chooseMenuOption(within(dialog).getByRole('combobox', { name: '类型' }), 'thesis');
  chooseMenuOption(within(dialog).getByRole('combobox', { name: '出版色板' }), 'okabe_ito');
  chooseMenuOption(within(dialog).getByRole('combobox', { name: '版面宽度' }), 'custom');
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: '自定义版面宽度（mm）' }), { target: { value: '1001' } });
  assert.ok(within(dialog).getByText('版面宽度需在 10–1000 mm 之间。'));
  assert.equal(submit.disabled, true);
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: '自定义版面宽度（mm）' }), { target: { value: '120' } });
  fireEvent.click(submit);
  assert.equal(closed, 1);
  assert.equal(actions.length, 1);
  assert.equal(actions[0].type, 'CREATE_PROJECT');
  assert.deepEqual(actions[0].patch, { title: '毕业论文', kind: 'thesis', journalSelection: null, paletteId: 'okabe_ito', fontFamily: '', widthMm: 120 });
  const s = workspaceReducer(newWorkspace('t'), actions[0]);
  assert.deepEqual(Object.keys(s.projects[0]).sort(), ['createdAt', 'figureOrder', 'id', 'kind', 'paletteId', 'title', 'updatedAt', 'widthMm']);
  assert.ok(cleanWorkspace(s));
});

test('deleting a project asks first and says its figures stay as ungrouped tasks', async () => {
  const s = projectWorkspace(), actions = [];
  let closed = 0;
  render(React.createElement(PaperProjectDialog, { project: project(s), tasks: s.tasks, dispatch: action => actions.push(action), onClose: () => { closed += 1; } }));
  const dialog = screen.getByRole('dialog', { name: '编辑论文项目' });
  assert.equal(within(dialog).getByRole('textbox', { name: '项目名称' }).value, 'Nature 论文');
  assert.equal(within(dialog).getByRole('combobox', { name: '版面宽度' }).value, '175');
  fireEvent.click(within(dialog).getByRole('button', { name: '删除项目' }));
  const confirm = await screen.findByRole('dialog', { name: '删除论文项目' });
  assert.ok(within(confirm).getByText('确定删除项目“Nature 论文”吗？'));
  assert.ok(within(confirm).getByText('其中 2 个图件会保留为未分组任务，草稿、结果和版本都不受影响。'));
  fireEvent.click(within(confirm).getByRole('button', { name: '取消' }));
  assert.equal(actions.length, 0, 'cancel deletes nothing');
  fireEvent.click(within(await screen.findByRole('dialog', { name: '编辑论文项目' })).getByRole('button', { name: '删除项目' }));
  await act(async () => { fireEvent.click(within(await screen.findByRole('dialog', { name: '删除论文项目' })).getByRole('button', { name: '删除项目' })); });
  assert.deepEqual(actions, [{ type: 'DELETE_PROJECT', id: 'p1' }]);
  assert.equal(closed, 1);
});
