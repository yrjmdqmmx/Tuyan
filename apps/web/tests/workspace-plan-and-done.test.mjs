// Credit source switcher, account plan status, task project filing and the
// reversible 已搞定 state: reducer, sync merge, search, sidebar and menus.
import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React, { useReducer } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs';
import { newWorkspace, newTask, workspaceReducer, currentDraft } from '../src/workspace/workspaceState.js';
import { mergeWorkspaces, workspaceFingerprint } from '../src/workspace/workspaceSync.js';
import { indexSearchTasks } from '../src/workspace/workspaceSearch.js';
import { plusSummaryOf } from '../src/workspace/plusSummary.js';
import TaskComposer from '../src/workspace/TaskComposer.jsx';
import SidebarAccount from '../src/workspace/SidebarAccount.jsx';
import TaskSidebar from '../src/workspace/TaskSidebar.jsx';
import TaskActionMenu from '../src/workspace/TaskActionMenu.jsx';
import TaskHeaderMeta from '../src/workspace/TaskHeaderMeta.jsx';

afterEach(cleanup);
const h = React.createElement;
const reduce = (state, ...actions) => actions.reduce(workspaceReducer, state);
const task = (s, id) => s.tasks.find(t => t.id === id);
const catalog = { plans: { plus: { name: 'Plus', credits: 2000 }, ultra: { name: 'Ultra', credits: 40000 } } };
const activeUltra = { status: 'active', planId: 'ultra', available: 31681, held: 1200, spent: 7119 };
// A submitted task: listed under 最近任务 instead of the drafts.
const withTasks = (s, ...ids) => ({ ...s, tasks: [...s.tasks, ...ids.map(id => newTask(id))] });
const formal = (s, id, title) => { const t = task(s, id); t.title = title; t.automaticTitle = false; t.runs.push({ id: `${id}-run`, accepted: true, status: 'succeeded', createdAt: 1, input: { text: title } }); return s; };

// ---- plan summary -----------------------------------------------------------
test('plan summary reads the active tier grant and never shows a balance for an inactive cycle', () => {
  assert.equal(plusSummaryOf(null, activeUltra), null, 'no catalog, no summary');
  assert.deepEqual(plusSummaryOf(catalog, activeUltra), { planName: 'Ultra', tier: 'ultra', active: true, available: 31681, held: 1200, total: 40000, status: 'active' });
  // A balance above the grant (carried credits) still fits the meter.
  assert.equal(plusSummaryOf(catalog, { ...activeUltra, available: 45000 }).total, 53319);
  assert.deepEqual(plusSummaryOf(catalog, { status: 'expired', planId: 'ultra', available: 12 }), { planName: 'Ultra', tier: 'ultra', active: false, available: 12, held: 0, total: 0, status: 'expired' });
  const none = plusSummaryOf(catalog, null);
  assert.equal(none.planName, 'Plus'); assert.equal(none.active, false); assert.equal(none.status, 'inactive');
  assert.equal(plusSummaryOf(catalog, { status: 'active', planId: 'missing', available: -5 }).tier, 'plus', 'unknown tiers fall back to the entry tier');
});

// ---- composer credit switcher ------------------------------------------------
function Composer({ initial = newWorkspace('t'), onState, ...props }) {
  const [state, dispatch] = useReducer(workspaceReducer, initial);
  onState?.(state);
  return h(TaskComposer, { state, dispatch, onSubmit() {}, onFiles() {}, ...props });
}

test('the composer switches between managed credits and own models with a segmented control', () => {
  let latest, opened = 0;
  render(h(Composer, { plusEnabled: true, plusPlanName: 'Ultra', plusSummary: plusSummaryOf(catalog, activeUltra), onOpenPlus: () => { opened += 1; }, onState: s => { latest = s; } }));
  assert.equal(document.querySelector('.tw-plus-source'), null, 'the old standalone selector is gone');
  const source = screen.getByRole('group', { name: '模型使用方式' });
  const credits = within(source).getByRole('button', { name: 'Ultra 积分' }), own = within(source).getByRole('button', { name: '我的模型' });
  assert.equal(own.getAttribute('aria-pressed'), 'true');
  assert.equal(credits.getAttribute('aria-pressed'), 'false');
  assert.equal(screen.queryByRole('button', { name: /查看套餐/ }), null, 'own models show no balance');
  fireEvent.click(credits);
  assert.equal(currentDraft(latest).settings[currentDraft(latest).mode].plusMode, 'fast');
  assert.equal(credits.getAttribute('aria-pressed'), 'true');
  const balance = screen.getByRole('button', { name: '可用 31,681 积分，预留 1,200，查看套餐' });
  assert.equal(balance.textContent, '31,681 积分');
  assert.equal(balance.title, '预留 1,200 积分');
  fireEvent.click(balance);
  assert.equal(opened, 1, 'the balance opens the plan page');
  fireEvent.click(own);
  assert.equal(currentDraft(latest).settings[currentDraft(latest).mode].plusMode, undefined);
  assert.equal(screen.queryByRole('button', { name: /查看套餐/ }), null);
});

test('the balance chip needs an active cycle, and members without access see no switcher', () => {
  const plusMode = reduce(newWorkspace('t'), { type: 'EDIT_DRAFT', patch: { settings: { ...currentDraft(newWorkspace('t')).settings, simple: { ...currentDraft(newWorkspace('t')).settings.simple, plusMode: 'fast' } } } });
  const view = render(h(Composer, { initial: plusMode, plusEnabled: true, plusSummary: plusSummaryOf(catalog, { status: 'inactive' }), onOpenPlus() {} }));
  assert.ok(screen.getByRole('group', { name: '模型使用方式' }));
  assert.equal(screen.queryByRole('button', { name: /查看套餐/ }), null, 'no balance without an active cycle');
  view.unmount();
  render(h(Composer, { initial: plusMode, plusEnabled: false, plusSummary: plusSummaryOf(catalog, activeUltra) }));
  assert.equal(screen.queryByRole('group', { name: '模型使用方式' }), null);
  assert.equal(screen.queryByText(/积分/), null);
});

// ---- account popover ---------------------------------------------------------
async function openAccount(props) {
  render(h(SidebarAccount, { user: { id: 'u', name: '研究者' }, onSignOut() {}, ...props }));
  fireEvent.click(screen.getByRole('button', { name: '账户与设置' }));
  return screen.findByRole('menu');
}

test('the account menu shows the active plan, balance, reserved credits and a meter', async () => {
  let opened = 0;
  const menu = await openAccount({ onPlus: () => { opened += 1; }, plusSummary: plusSummaryOf(catalog, activeUltra) });
  const items = within(menu).getAllByRole('menuitem');
  const item = within(menu).getByRole('menuitem', { name: 'Ultra 套餐，可用 31,681 / 40,000 积分，预留 1,200' });
  const settings = within(menu).getByRole('menuitem', { name: '账户设置' });
  assert.equal(items.indexOf(item), 0);
  assert.equal(items.indexOf(settings), 1);
  assert.ok(within(item).getByText('Ultra 套餐'));
  assert.ok(within(item).getByText('31,681 / 40,000 积分'));
  assert.ok(within(item).getByText('预留 1,200'));
  const meter = item.querySelector('.tw-account-plan-meter>span');
  assert.equal(meter.style.width, `${31681 / 40000 * 100}%`);
  fireEvent.click(item);
  assert.equal(opened, 1);
});

test('an inactive plan is a plain entry without a balance or empty meter; no access shows nothing', async () => {
  let menu = await openAccount({ onPlus() {}, plusSummary: plusSummaryOf(catalog, { status: 'inactive' }) });
  const item = within(menu).getByRole('menuitem', { name: '订阅套餐' });
  assert.equal(item.querySelector('.tw-account-plan-meter'), null);
  assert.equal(within(item).queryByText(/积分/), null);
  cleanup();
  menu = await openAccount({ plusSummary: plusSummaryOf(catalog, activeUltra) });
  assert.equal(within(menu).queryByRole('menuitem', { name: /套餐/ }), null, 'without the plan entry the summary is never shown');
});

// ---- reducer, sync and search ------------------------------------------------
test('已搞定 toggles reversibly, bumps updatedAt and omits the field when cleared', async () => {
  let s = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '图' } });
  const before = task(s, 'a').updatedAt || 0;
  s = workspaceReducer(s, { type: 'TOGGLE_DONE', taskId: 'a', at: before + 10 });
  assert.equal(task(s, 'a').done, true);
  assert.equal(task(s, 'a').updatedAt, before + 10);
  assert.ok(cleanWorkspace(s), 'the sync contract accepts done');
  assert.equal(workspaceReducer(s, { type: 'DONE', taskId: 'a', done: true }), s, 'setting the same value is a no-op');
  s = workspaceReducer(s, { type: 'TOGGLE_DONE', taskId: 'a', at: before + 20 });
  assert.equal('done' in task(s, 'a'), false, 'an unfinished task looks like a legacy one');
  s = workspaceReducer(s, { type: 'DONE', taskId: 'a', done: true, at: before + 30 });
  assert.equal(task(s, 'a').done, true);
  const legacy = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '图' } });
  const explicit = structuredClone(legacy); task(explicit, 'a').done = false;
  assert.equal(await workspaceFingerprint(explicit), await workspaceFingerprint(legacy), 'done: false matches a snapshot without the field');
  assert.notEqual(await workspaceFingerprint(workspaceReducer(legacy, { type: 'TOGGLE_DONE', taskId: 'a', at: 1 })), await workspaceFingerprint(legacy));
});

test('已搞定 merges across devices without conflict copies', () => {
  const base = reduce(withTasks(newWorkspace('a'), 'b'), { type: 'EDIT_DRAFT', patch: { text: '图 A' } }, { type: 'EDIT_DRAFT', taskId: 'b', patch: { text: '图 B' } });
  const local = workspaceReducer(base, { type: 'TOGGLE_DONE', taskId: 'a', at: 50 });
  const remote = workspaceReducer(base, { type: 'EDIT_DRAFT', taskId: 'b', patch: { text: '图 B 改' } });
  let merged = mergeWorkspaces(base, local, remote);
  assert.equal(merged.conflicts, 0);
  assert.equal(task(merged.state, 'a').done, true);
  assert.equal(currentDraft({ ...merged.state, selectedTaskId: 'b' }).text, '图 B 改');
  // Another device reopens the task this device finished earlier.
  const reopened = workspaceReducer(local, { type: 'TOGGLE_DONE', taskId: 'a', at: 60 });
  merged = mergeWorkspaces(local, local, reopened);
  assert.equal(merged.conflicts, 0);
  assert.equal(task(merged.state, 'a').done, undefined);
  // A legacy device that never saw the field keeps it.
  merged = mergeWorkspaces(base, base, local);
  assert.equal(task(merged.state, 'a').done, true);
});

test('search marks finished tasks', () => {
  const s = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '图 A' } }, { type: 'TOGGLE_DONE', taskId: 'a' });
  assert.match(indexSearchTasks(s.tasks)[0].description, /^已搞定 · /);
  const open = workspaceReducer(s, { type: 'TOGGLE_DONE', taskId: 'a' });
  assert.doesNotMatch(indexSearchTasks(open.tasks)[0].description, /已搞定/);
});

test('CREATE_TASK does not reuse a completed draft', () => {
  let s = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '旧草稿' } }, { type: 'TOGGLE_DONE', taskId: 'a' });
  s = workspaceReducer(s, { type: 'CREATE_TASK', id: 'fresh' });
  assert.equal(s.selectedTaskId, 'fresh');
  assert.equal(task(s, 'fresh').done, undefined);
  assert.equal(task(s, 'a').done, true);
});

// ---- sidebar -----------------------------------------------------------------
function Sidebar({ initial, onState }) {
  const [state, dispatch] = useReducer(workspaceReducer, initial);
  onState?.(state);
  return h(TaskSidebar, { state, dispatch, onClose() {}, onSearch() {}, onNavigate() {}, onRename() {}, onDelete: async () => {} });
}
const titles = root => [...root.querySelectorAll('.tw-task-row .tw-task-title')].map(node => node.textContent);

test('finished ungrouped tasks leave pinned, recent and drafts for a collapsed 已搞定 list', async () => {
  let latest;
  let s = reduce(withTasks(newWorkspace('a'), 'b', 'c', 'd'), { type: 'EDIT_DRAFT', taskId: 'd', patch: { text: '草稿 D' } });
  s = formal(formal(formal(s, 'a', '任务 A'), 'b', '任务 B'), 'c', '任务 C');
  s = reduce(s, { type: 'PIN', taskId: 'c' }, { type: 'TOGGLE_DONE', taskId: 'b' }, { type: 'TOGGLE_DONE', taskId: 'c' }, { type: 'TOGGLE_DONE', taskId: 'd' });
  render(h(Sidebar, { initial: s, onState: state => { latest = state; } }));
  const nav = screen.getByRole('navigation', { name: '创作任务' });
  assert.equal(within(nav).queryByRole('heading', { name: '置顶' }), null, 'a finished pinned task leaves 置顶');
  assert.deepEqual(titles(within(nav).getByRole('heading', { name: '最近任务' }).parentElement), ['任务 A']);
  assert.equal(screen.queryByRole('navigation', { name: '草稿' }), null, 'a finished draft leaves 草稿');
  const toggle = within(nav).getByRole('button', { name: '已搞定，3 个任务' });
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  const section = toggle.closest('section');
  assert.deepEqual(titles(section), [], 'collapsed by default');
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(titles(section).sort(), ['任务 B', '任务 C', '草稿 D']);
  // Reopening from the menu returns the task to its list at once.
  fireEvent.click(within(section).getByRole('button', { name: '任务 B 的操作' }));
  fireEvent.click(within(await screen.findByRole('menu', { name: '任务 B 的操作' })).getByRole('menuitem', { name: '取消已搞定' }));
  assert.equal(task(latest, 'b').done, undefined);
  await waitFor(() => assert.deepEqual(titles(within(nav).getByRole('heading', { name: '最近任务' }).parentElement).sort(), ['任务 A', '任务 B']));
  assert.ok(within(nav).getByRole('button', { name: '已搞定，2 个任务' }));
});

test('a finished project figure stays in its folder with its number and a check mark', async () => {
  const s = reduce(newWorkspace('d1'), { type: 'EDIT_DRAFT', patch: { text: '未分组草稿' } },
    { type: 'CREATE_PROJECT', id: 'p1', patch: { title: 'Nature 论文', kind: 'paper' }, at: 1 },
    { type: 'CREATE_TASK', projectId: 'p1', id: 'f1' }, { type: 'EDIT_DRAFT', taskId: 'f1', patch: { text: '图 1' } },
    { type: 'CREATE_TASK', projectId: 'p1', id: 'f2' }, { type: 'EDIT_DRAFT', taskId: 'f2', patch: { text: '图 2' } },
    { type: 'TOGGLE_DONE', taskId: 'f2' });
  render(h(Sidebar, { initial: s }));
  const folder = await screen.findByRole('group', { name: 'Nature 论文' }, { timeout: 5000 });
  const rows = [...folder.querySelectorAll('.tw-task-row')];
  assert.deepEqual(rows.map(row => row.querySelector('.tw-fig-badge').textContent), ['Fig. 1', 'Fig. 2']);
  assert.equal(within(rows[0]).queryByRole('img', { name: '已搞定' }), null);
  assert.ok(within(rows[1]).getByRole('img', { name: '已搞定' }));
  assert.equal(screen.queryByRole('button', { name: /^已搞定，/ }), null, 'figures are not repeated in the 已搞定 list');
});

test('the task menu files a task into a new paper project even before any project exists', async () => {
  let latest;
  const s = reduce(newWorkspace('d1'), { type: 'EDIT_DRAFT', patch: { text: '未分组草稿' } });
  render(h(Sidebar, { initial: s, onState: state => { latest = state; } }));
  fireEvent.click(screen.getByRole('button', { name: '未分组草稿 的操作' }));
  const menu = await screen.findByRole('menu', { name: '未分组草稿 的操作' });
  assert.ok(within(menu).getByRole('menuitem', { name: '标记已搞定' }));
  fireEvent.click(await within(menu).findByRole('menuitem', { name: '新建论文项目…' }, { timeout: 5000 }));
  const dialog = await screen.findByRole('dialog', { name: '新建论文项目' }, { timeout: 5000 });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '项目名称' }), { target: { value: '毕业论文' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '创建并移入' }));
  const created = latest.projects?.[0];
  assert.equal(created?.title, '毕业论文');
  assert.equal(task(latest, 'd1').projectId, created.id);
  assert.deepEqual(created.figureOrder, ['d1']);
  assert.ok(await screen.findByRole('group', { name: '毕业论文' }, { timeout: 5000 }));
});

test('without a new-project handler and with no projects the task menu keeps its core items', () => {
  render(h(TaskActionMenu, { task: { id: 't', title: '任务' }, dispatch() {}, onRename() {} }));
  fireEvent.click(screen.getByRole('button', { name: '任务 的操作' }));
  const menu = screen.getByRole('menu', { name: '任务 的操作' });
  assert.deepEqual(within(menu).getAllByRole('menuitem').map(item => item.textContent), ['重命名', '置顶', '标记已搞定', '删除']);
});

// ---- task header ---------------------------------------------------------------
function Header({ initial, onState }) {
  const [state, dispatch] = useReducer(workspaceReducer, initial);
  onState?.(state);
  const t = task(state, state.selectedTaskId);
  return h(TaskHeaderMeta, { taskId: t.id, projectId: t.projectId || null, done: !!t.done, projects: state.projects, dispatch });
}

test('the title bar files the task in a project in one step and toggles 已搞定', async () => {
  let latest;
  const s = reduce(newWorkspace('a'), { type: 'EDIT_DRAFT', patch: { text: '图' } },
    { type: 'CREATE_PROJECT', id: 'p1', patch: { title: 'Nature 论文' }, at: 1 }, { type: 'CREATE_PROJECT', id: 'p2', patch: { title: '基金申请' }, at: 1 });
  render(h(EntitlementProvider,{tier:'plus'},h(Header, { initial: s, onState: state => { latest = state; } })));
  const done = screen.getByRole('button', { name: '已搞定' });
  assert.equal(done.getAttribute('aria-pressed'), 'false');
  fireEvent.click(done);
  assert.equal(done.getAttribute('aria-pressed'), 'true');
  assert.equal(task(latest, 'a').done, true);
  fireEvent.click(done);
  assert.equal(done.getAttribute('aria-pressed'), 'false');

  const picker = screen.getByRole('button', { name: '归类项目' });
  assert.equal(picker.getAttribute('aria-haspopup'), 'menu');
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  let menu = screen.getByRole('menu', { name: '论文项目' });
  assert.equal(document.activeElement, within(menu).getByRole('menuitem', { name: 'Nature 论文' }), 'ArrowDown focuses the first project');
  assert.equal(within(menu).queryByRole('menuitem', { name: '移出项目' }), null);
  fireEvent.click(within(menu).getByRole('menuitem', { name: '基金申请' }));
  assert.equal(task(latest, 'a').projectId, 'p2');
  assert.equal(screen.queryByRole('menu'), null);
  assert.equal(document.activeElement, screen.getByRole('button', { name: '论文项目：基金申请' }), 'focus returns to the picker');

  fireEvent.click(screen.getByRole('button', { name: '论文项目：基金申请' }));
  menu = screen.getByRole('menu', { name: '论文项目' });
  assert.equal(within(menu).getByRole('menuitem', { name: '基金申请' }).getAttribute('aria-current'), 'true');
  fireEvent.keyDown(menu, { key: 'Escape' });
  assert.equal(screen.queryByRole('menu'), null);
  fireEvent.click(screen.getByRole('button', { name: '论文项目：基金申请' }));
  fireEvent.click(within(screen.getByRole('menu', { name: '论文项目' })).getByRole('menuitem', { name: '移出项目' }));
  assert.equal(task(latest, 'a').projectId, undefined);

  fireEvent.click(screen.getByRole('button', { name: '归类项目' }));
  fireEvent.click(within(screen.getByRole('menu', { name: '论文项目' })).getByRole('menuitem', { name: '新建论文项目…' }));
  const dialog = await screen.findByRole('dialog', { name: '新建论文项目' }, { timeout: 5000 });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '项目名称' }), { target: { value: '综述' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '创建并移入' }));
  const created = latest.projects.find(p => p.title === '综述');
  assert.equal(task(latest, 'a').projectId, created.id);
  await waitFor(() => assert.ok(screen.getByRole('button', { name: '论文项目：综述' })));
});
