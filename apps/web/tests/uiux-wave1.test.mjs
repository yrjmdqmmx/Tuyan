import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { recommendedVisualProfileForJournal } from '@paperbanana/api/semantic-palettes';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { globalMessages, globalUiLeaks } from '../scripts/global-ui-literals.mjs';

Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('https://tuyanlab.com/') });
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });
window.matchMedia = media => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });
await (await import('../src/components/benchmarkLocale.js')).loadLocaleMessages('en');
const { newWorkspace, currentDraft, versionLabel } = await import('../src/workspace/workspaceState.js');
const { default: TaskWorkspace } = await import('../src/workspace/TaskWorkspace.jsx');
const { default: Studio } = await import('../src/infographic/InfographicStudio.jsx');
const { templates } = await import('../src/infographic/templates.js');
const { prepareStudioReturn, studioReturn, readStudioDraft, draftKey, clearStudioReturn } = await import('../src/infographic/studioDrafts.js');
const nativeFetch = globalThis.fetch;
afterEach(() => { cleanup(); globalThis.fetch = nativeFetch; window.sessionStorage.clear(); });
const noop = () => {};
const version = { id:'v', format:'png', url:'data:image/png;base64,AA==' };
const target = { version };
const props = { templateId:'protocol', ownerTaskId:'task-a', userId:'account-a', projectId:'p', tier:'free', onBack:noop, onClose:noop };
const han = /\p{Script=Han}/u;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect id="box" width="50" height="50"/></svg>';

test('Global Free PPTX saves edited fields and a return intent, isolated by account, task, project and template', () => {
  let visits = 0;
  const view = render(h(Studio, { ...props, onUpgrade:() => visits++ }));
  const field = () => document.querySelector('.ig-form input');
  const title = 'Unpublished experiment';
  fireEvent.change(field(), {target:{value:title}});
  fireEvent.click(screen.getByRole('button', {name:/PPTX/}));
  assert.equal(visits, 1);
  const intent = studioReturn(props.userId);
  assert.equal(intent.studio, 'infographic');
  assert.equal(intent.taskId, props.ownerTaskId);
  assert.equal(JSON.parse(window.sessionStorage.getItem(draftKey(intent))).spec.title, title);
  assert.equal(studioReturn('account-b'), undefined);
  for (const key of ['accountId', 'taskId', 'projectId', 'templateId']) {
    assert.equal(readStudioDraft({...intent, [key]:'other'}), undefined);
  }
  view.unmount();
  const second = render(h(Studio, { ...props, ownerTaskId:'task-b' }));
  assert.notEqual(field().value, title);
  second.unmount();
  render(h(Studio, { ...props, tier:'pro', onUpgrade:() => visits++ }));
  assert.equal(field().value, title);
  assert.equal(visits, 1);
  clearStudioReturn(props.userId);
  assert.equal(studioReturn(props.userId), undefined);
});

test('reopening the workspace consumes the return intent once and refreshes access without starting an export', async () => {
  const user = {id:'return-account'};
  const state = newWorkspace('return-task');
  const template = templates.find(t => t.id === 'protocol');
  const intent = {accountId:user.id, taskId:state.selectedTaskId, projectId:null, templateId:template.id};
  assert.ok(prepareStudioReturn(intent, { spec:{...template.spec, title:'Edited before upgrade'} }));
  let refreshes = 0;
  const view = render(h(TaskWorkspace, { state, user, dispatch:assert.fail, onUpgrade:assert.fail, refreshEntitlements:() => refreshes++ }));
  await screen.findByDisplayValue('Edited before upgrade', {}, {timeout:5000});
  assert.equal(refreshes,1);
  assert.equal(studioReturn(user.id),undefined);
  fireEvent.keyDown(window,{key:'k',metaKey:true});
  assert.equal(screen.getAllByRole('dialog').length,1);
  assert.ok(screen.getByRole('dialog',{name:'Infographic studio'}));
  view.unmount();
});

test('storage failure blocks upgrade and offers recovery before discarding local edits', t => {
  t.mock.method(window.Storage.prototype,'setItem', () => { throw Error('quota'); });
  let upgrades = 0;
  render(h(Studio, {...props, ownerTaskId:'blocked', onUpgrade:() => upgrades++}));
  fireEvent.click(screen.getByRole('button', {name:/PPTX/}));
  const recovery = document.querySelector('.ig-recovery');
  assert.match(recovery.textContent, /SVG/);
  assert.match(recovery.textContent, /Discard/i);
  fireEvent.click(screen.getByRole('button', {name:/Stay/i}));
  assert.equal(upgrades, 0);
  assert.ok(document.querySelector('.ig-form'));
});

test('Global elapsed time and storage use contextual units and translated retention', async () => {
  const { elapsedLabel } = await import('../src/workspace/workspaceProgress.js');
  assert.equal(elapsedLabel(120000), '2 min 0 s');
  const { default: Page } = await import('../src/workspace/WorkspaceStoragePage.jsx');
  globalThis.fetch = async () => Response.json({images:[], maxBytes:100000000, usedBytes:0});
  render(h(Page, {userId:'user', apiBase:''}));
  await screen.findByText(/^0 MB used/);
  assert.doesNotMatch(document.querySelector('.tw-storage-meter').textContent, han);
});

test('unsent task with draft text shows project assignment without a Done button', async () => {
  const state = newWorkspace('draft');
  currentDraft(state).text = 'A cell diagram';
  render(h(TaskWorkspace, {state, dispatch:noop}));
  await waitFor(() => assert.ok(document.querySelector('.tw-task-project')));
  assert.equal(document.querySelector('.tw-task-done'), null);
});

test('a paper search 503 hides empty counts and has a retry isolated from Favorites', async () => {
  const { default: References } = await import('../src/workspace/WorkspaceReferences.jsx');
  const selectedIds = ['journal_saved'];
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body);
    if (body.referenceIds) return Response.json({code:0, references:[{id:selectedIds[0],title:'Saved figure'}]});
    return Response.json({code:503,error:'Offline search'}, {status:503});
  };
  render(h(References, {initialTab:'papers',selectedIds, onChange:assert.fail, onClose:noop}));
  await waitFor(() => assert.ok(document.querySelector('.reference-upload-error button')));
  assert.equal(document.querySelector('.reference-gallery-results strong'), null);
  assert.doesNotMatch(document.body.textContent, /0 cases|No matches|暂无匹配|0 个案例/i);
  fireEvent.click(screen.getAllByRole('tab').at(-1));
  assert.equal(document.querySelector('.reference-upload-error'), null);
  assert.doesNotMatch(document.body.textContent, /Offline search/);
  assert.deepEqual(selectedIds, ['journal_saved']);
});

test('Global build rejects raw React text, accessible labels, confirmations and escaped Han, while allowing translated keys', () => {
  const inspect = code => globalUiLeaks(code,'test.js',globalMessages());
  assert.deepEqual(inspect('jsx("p",{children:"中",title:"\\u56fe","aria-label":ok?"文":"OK"});confirm("扣款")'), ['中','图','文','扣款']);
  assert.deepEqual(inspect('jsx("p",{children:tx("已用 {size}")})'), []);
  assert.deepEqual(inspect('jsx("p",{children:"中文"})'), []);
  assert.deepEqual(inspect('jsx("p",{children:["第",n,"次生成","候选"]})'), ['第','次生成','候选']);
  assert.deepEqual(inspect('const a="漏翻译";jsx("p",{children:a});el.setAttribute("title","标签")'), ['漏翻译','标签']);
});

test('Global version metadata translates generation and candidate labels', () => {
  assert.equal(versionLabel({ ...version, groupNumber:1, candidateLabel:'A', number:2 }, true),
    'PNG · Generation 1 · Candidate A · v2');
});

test('Global close button separates the verb and the dialog title', async () => {
  const { default: Dialog } = await import('../src/workspace/WorkspaceDialog.jsx');
  render(h(Dialog, {title:'Compare versions', onClose:noop}));
  assert.ok(screen.getByRole('button', {name:'Close Compare versions'}));
});

test('all Global infographic seeds are English before any editing', () => {
  assert.equal(templates.length, 12);
  assert.doesNotMatch(JSON.stringify(templates), han);
});

for (const [path, options] of [
  ['components/PublicationExportDialog', {target}],
  ['components/FigurePreflightDialog', {target, request:async()=>{throw Error('Offline check');}}],
  ['components/CaptionConsistencyDialog', {title:'Sample',svg}],
  ['components/JournalStyleGallery', {}],
  ['infographic/InfographicGallery', {onOpen:noop}],
  ['infographic/InfographicStudio', props],
  ['components/ProjectVisualProfileEditor', {value:recommendedVisualProfileForJournal('nature'),onChange:noop}],
  ['components/ImageLayeringDialog', {version}],
  ['components/SvgAiPatchDialog', {svg,targetIds:['box']}],
  ['components/MultiPanelComposerDialog', {}],
]) test('Global scientific view and accessible labels are English — '+path, async () => {
  const { default: View } = await import('../src/'+path+'.jsx');
  render(h(View, {onClose:noop, ...options}));
  if (path.endsWith('FigurePreflightDialog')) await screen.findByText(/Offline check/);
  const labels = Array.from(document.querySelectorAll('*'), el =>
    [el.getAttribute('aria-label'),el.getAttribute('title'),el.placeholder,el.alt,el.value].join(' '));
  assert.doesNotMatch([document.body.textContent,...labels].join(' '), han);
  if (path.endsWith('CaptionConsistencyDialog')) {
    const [first, second] = document.querySelectorAll('textarea');
    assert.equal(first, screen.getByLabelText('English Caption'));
    assert.equal(second.value, '');
  }
});
