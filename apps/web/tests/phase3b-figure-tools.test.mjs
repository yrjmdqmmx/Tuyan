import './global-origin.mjs';
// Phase 3B: publication export, PNG layering, AI patch of canvas objects, the
// canvas slots that open them, and the result / evidence entry points.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PublicationExportDialog, { exportPayload } from '../src/components/PublicationExportDialog.jsx';
import ImageLayeringDialog from '../src/components/ImageLayeringDialog.jsx';
import SvgAiPatchDialog from '../src/components/SvgAiPatchDialog.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import ResultWorkspace from '../src/workspace/ResultWorkspace.jsx';
import WorkspaceRunEvidence from '../src/workspace/WorkspaceRunEvidence.jsx';
import { figureMainAccess, falAccess, patchTargets, rasterCanvas, replaceRasterLayer, versionReference } from '../src/workspace/workspaceFigureTools.js';
import { browserCredentialKey } from '../src/workspace/workspaceModels.js';
import { parseSvg } from '../src/lib/svgDocument.js';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';
import { chooseMenuOption } from './menu-helpers.mjs';

Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
// Bitmap import reads files with the DOM FileReader, which only accepts DOM files.
globalThis.FileReader = window.FileReader;
globalThis.File = window.File;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.indexedDB=new IDBFactory();
afterEach(() => { cleanup(); window.localStorage.clear(); window.indexedDB=new IDBFactory(); });

const BASE = 'https://example.test', USER = 'owner', HEX = 'a'.repeat(64);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const wrap = content => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${content}</svg>`;
const layered = wrap('<g data-tuyan-layer="data" data-tuyan-layer-name="数据"><rect id="bar" x="40" y="100" width="30" height="160" fill="#3366aa"/></g>');
const layer = (id, kind, extra) => ({ id, name: id, kind, visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, zIndex: 0, opacity: 1, ...extra });
const decomposed = { schemaVersion: 1, width: 100, height: 100, unit: 'px', background: 'transparent', layers: [
  layer('底图', 'raster', { semanticRole: 'background', imageMimeType: 'image/png', imageBase64: PNG }),
  layer('标题', 'svg', { semanticRole: 'labels', zIndex: 1, svgContent: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text id="t" x="10" y="20">Title</text></svg>' }),
] };
const ref = { libraryModelId: 'main', connectionId: 'c', accessProvider: 'openai', modelId: 'text' };
const textModel = { models: [{ id: 'text', roles: ['main', 'vision'], capabilities: {}, selectable: true }] };
const registry = { routeContractVersion: 1, providers: { openai: textModel, minimax: textModel, tokendance: textModel } };
function modelsWith(connections, extra) {
  return { registryStatus: 'ready', summary: {}, registry, library: { revision: 1, connections, models: [{ id: 'main', connectionId: 'c', modelId: 'text' }] }, ...extra };
}
const browserMain = { id: 'c', provider: 'openai', scope: 'browser', hasCredential: true };
const browserFal = { id: 'f', provider: 'fal', scope: 'browser', hasCredential: true };
const accountMain = { ...browserMain, scope: 'account' }, accountFal = { ...browserFal, id: 'af', scope: 'account' };
const settings = { models: { main: ref } };
const storeKey = (connection, key) => window.localStorage.setItem(browserCredentialKey(BASE, USER, connection), key);
const pngVersion = { id: 'v1', format: 'png', url: `data:image/png;base64,${PNG}`, candidateLabel: 'A', number: 1, runId: 'run' };

// ---- publication export -------------------------------------------------
test('export payloads carry only the options each format uses', () => {
  const base = { width: '85', customWidth: '120', dpi: '600', background: 'transparent', slideLayout: '16:9' };
  assert.deepEqual(exportPayload({ ...base, format: 'pdf' }), { format: 'pdf', widthMm: 85 });
  assert.deepEqual(exportPayload({ ...base, format: 'eps' }), { format: 'eps', widthMm: 85 });
  assert.deepEqual(exportPayload({ ...base, format: 'svg' }), { format: 'svg', widthMm: 85 });
  assert.deepEqual(exportPayload({ ...base, format: 'tiff' }), { format: 'tiff', widthMm: 85, dpi: 600 });
  assert.deepEqual(exportPayload({ ...base, format: 'png' }), { format: 'png', widthMm: 85, dpi: 600, background: 'transparent' });
  assert.deepEqual(exportPayload({ ...base, format: 'pptx', width: 'custom' }), { format: 'pptx', widthMm: 120, slideLayout: '16:9' });
});

test('the export dialog sends each of the six formats, downloads the file and lists degradations', async () => {
  const calls = [], files = [];
  const request = async (base, payload, options) => { calls.push({ base, payload, options }); return { file: { filename: `figure.${payload.format}`, mimeType: 'application/octet-stream', base64: 'AA==' }, widthMm: 85, heightMm: 63.75, degradations: payload.format === 'eps' ? ['EPS 不支持透明度，已按白底合成。'] : [] }; };
  const doc = { schemaVersion: 1, width: 400, height: 300, layers: [] };
  render(React.createElement(PublicationExportDialog, { tier:'pro', target: { layeredDocument: doc }, subject: '当前画布', base: BASE, userId: USER, onClose() {}, request, download: file => files.push(file) }));
  const exportAs = async (label, configure) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    configure?.();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `Export ${label}` })); });
    await screen.findByText(new RegExp(`Downloaded figure\\.${label.toLowerCase()}`));
  };
  await exportAs('PDF');
  await exportAs('EPS');
  assert.ok(screen.getByText('EPS does not support transparency. Composited on white.'));
  await exportAs('PPTX', () => chooseMenuOption(screen.getByRole('combobox', { name: 'Slide size' }), '4:3'));
  await exportAs('TIFF', () => chooseMenuOption(screen.getByRole('combobox', { name: 'DPI' }), '600'));
  await exportAs('PNG', () => chooseMenuOption(screen.getByRole('combobox', { name: 'Background' }), 'transparent'));
  await exportAs('SVG', () => chooseMenuOption(screen.getByRole('combobox', { name: '版面宽度' }), '175'));
  assert.deepEqual(calls.map(call => call.payload.format), ['pdf', 'eps', 'pptx', 'tiff', 'png', 'svg']);
  for (const call of calls) { assert.deepEqual(call.payload.source, { kind: 'layered', layeredDocument: doc }); assert.equal(call.options.accountId, USER); assert.ok(call.options.signal); }
  assert.equal(calls[2].payload.slideLayout, '4:3');
  assert.equal(calls[3].payload.dpi, 600);
  assert.equal(calls[4].payload.background, 'transparent');
  assert.equal(calls[5].payload.widthMm, 175);
  assert.equal(files.length, 6);
  assert.ok(screen.getByText(/85\.0 × 63\.8 mm/));
});

test('saved versions export by account result or job candidate, and a bad custom width blocks the request', async () => {
  assert.deepEqual(await versionReference({ ...pngVersion, resultId: HEX }, { run: null, base: BASE, userId: USER }), { resultId: HEX });
  assert.deepEqual(await versionReference({ ...pngVersion, jobCandidateId: 2 }, { run: { execution: { jobId: 'job' } }, base: BASE, userId: USER }), { jobId: 'job', candidateId: 2 });
  const inline = await versionReference({ ...pngVersion, jobCandidateId: 2 }, { run: { execution: { jobId: 'job', simulation: true } }, base: BASE, userId: USER });
  assert.deepEqual(inline, { pngBase64: PNG }, 'simulated runs send the bytes themselves');
  const calls = [];
  render(React.createElement(PublicationExportDialog, { tier:'pro', target: { version: { ...pngVersion, resultId: HEX }, run: null }, base: BASE, userId: USER, onClose() {}, request: async (base, payload) => { calls.push(payload); throw Object.assign(Error('busy'), { status: 429 }); }, download() {} }));
  chooseMenuOption(screen.getByRole('combobox', { name: '版面宽度' }), 'custom');
  fireEvent.change(screen.getByRole('spinbutton', { name: '自定义版面宽度（mm）' }), { target: { value: '5' } });
  assert.equal(screen.getByRole('button', { name: 'Export PDF' }).disabled, true);
  assert.ok(screen.getByText('版面宽度需在 10–1000 mm 之间。'));
  fireEvent.change(screen.getByRole('spinbutton', { name: '自定义版面宽度（mm）' }), { target: { value: '120' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Export PDF' })); });
  await screen.findByText('The export service is busy. Try again later.');
  assert.deepEqual(calls, [{ resultId: HEX, format: 'pdf', widthMm: 120 }]);
});

// ---- BYOK access --------------------------------------------------------
test('figure tools read browser keys at call time and reference account keys by library revision', () => {
  const access = (models, chosen = settings) => figureMainAccess({ models, settings: chosen, base: BASE, userId: USER });
  assert.throws(() => access(modelsWith([browserMain]), {}), /选择主模型/);
  assert.throws(() => access(modelsWith([browserMain])), /缺少主模型连接的密钥/);
  storeKey(browserMain, 'sk-browser');
  assert.deepEqual(access(modelsWith([browserMain])), { mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-browser' } });
  // Account keys never pass through the browser: only the revision and connection reference.
  const account = modelsWith([accountMain]);
  account.library.revision = 7;
  assert.deepEqual(access(account), { mainRoute: { accessProvider: 'openai', modelId: 'text' }, credentialSource: { libraryRevision: 7, main: ref } });
  assert.throws(() => access(modelsWith([{ ...accountMain, hasCredential: false }])), /连接尚未保存密钥/);
  const minimax = { ...accountMain, provider: 'minimax', region: 'cn' };
  assert.deepEqual(access(modelsWith([minimax]), { models: { main: { ...ref, accessProvider: 'minimax' } } }), {
    mainRoute: { accessProvider: 'minimax', modelId: 'text' },
    credentialSource: { libraryRevision: 1, main: { ...ref, accessProvider: 'minimax' } },
    providerRegions: { minimax: 'cn' },
  });
  // TokenDance keeps the route-only request; Core resolves it for the signed-in account.
  const tokenDance = { id: 'c', provider: 'tokendance', scope: 'account', hasCredential: false };
  const tdSettings = { models: { main: { ...ref, accessProvider: 'tokendance' } } };
  assert.throws(() => access(modelsWith([tokenDance]), tdSettings), /TokenDance/);
  assert.deepEqual(access(modelsWith([tokenDance], { summary: { tokenDance: { connected: true } } }), tdSettings), { mainRoute: { accessProvider: 'tokendance', modelId: 'text' } });
});

test('fal access takes the first enabled fal connection: a browser key or an account reference', () => {
  const fal = (connections, revision = 3) => { const models = modelsWith(connections); models.library.revision = revision; return falAccess({ models, base: BASE, userId: USER }); };
  assert.equal(fal([browserMain]), null);
  assert.equal(fal([browserFal]), null, 'a browser connection without a key in this browser is skipped');
  assert.equal(fal([{ ...accountFal, disabled: true }, { ...accountFal, hasCredential: false }]), null, 'disabled or keyless account connections are skipped');
  assert.deepEqual(fal([browserMain, accountFal]), { credentialSource: { libraryRevision: 3, falConnectionId: 'af' } });
  storeKey(browserFal, 'fal-browser');
  assert.deepEqual(fal([browserMain, browserFal, accountFal]), { apiKeys: { fal: 'fal-browser' } });
  assert.deepEqual(fal([accountFal, browserFal], 9), { credentialSource: { libraryRevision: 9, falConnectionId: 'af' } });
});

// ---- PNG layering -------------------------------------------------------
test('a PNG opens directly as the background layer of a canvas without any request', async () => {
  const svg = await rasterCanvas(new Blob([Uint8Array.from(atob(PNG), c => c.charCodeAt(0))], { type: 'image/png' }));
  const { root } = parseSvg(svg), group = root.querySelector('[data-tuyan-layer-kind="raster"]');
  assert.equal(group.getAttribute('data-tuyan-layer'), 'background');
  assert.equal(group.getAttribute('data-tuyan-layer-name'), '原图');
  assert.match(group.querySelector('image').getAttribute('href'), /^data:image\/png;base64,/);
  let requests = 0;
  render(React.createElement(ImageLayeringDialog, { version: pngVersion, run: null, models: modelsWith([]), settings: {}, base: BASE, userId: USER, onClose() {}, request: async () => { requests++; } }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open canvas' })); });
  await screen.findByRole('region', { name: 'Original image' }, { timeout: 5000 });
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  assert.equal(requests, 0);
});

test('AI transparent layers need a fal key: guidance first, then the request with the chosen layer count', async () => {
  const calls = [];
  let opened = 0;
  const request = async (base, payload, options) => { calls.push({ payload, options }); return { code: 0, mode: payload.mode, layeredDocument: decomposed, degradations: ['背景修补为近似结果。'], warnings: [] }; };
  const props = { version: { ...pngVersion, resultId: HEX }, run: null, settings, base: BASE, userId: USER, onClose() {}, onOpenModels: () => opened++, request };
  const view = render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([browserMain]) }));
  fireEvent.click(screen.getByRole('button', { name: /AI layer separation/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  assert.ok(screen.getByText(/AI layer separation uses your own fal key/));
  assert.equal(calls.length, 0, 'nothing is sent without a fal key');
  fireEvent.click(screen.getByRole('button', { name: 'Model settings' }));
  assert.equal(opened, 1);
  view.unmount();
  storeKey(browserFal, 'fal-browser');
  render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([browserMain, browserFal]) }));
  fireEvent.click(screen.getByRole('button', { name: /AI layer separation/ }));
  chooseMenuOption(screen.getByRole('combobox', { name: 'Layer count' }), '6');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  await screen.findByRole('region', { name: 'AI layer separation' }, { timeout: 5000 });
  assert.deepEqual(calls[0].payload, { resultId: HEX, apiKeys: { fal: 'fal-browser' }, mode: 'ai-rgba-layers', num_layers: 6 });
  assert.equal(calls[0].options.accountId, USER);
  assert.ok(screen.getByText('Background reconstruction is approximate.'));
  assert.ok(!JSON.stringify(Object.entries(window.localStorage)).includes('ai-rgba'), 'nothing about the call is persisted');
});

test('a FAL_CREDENTIAL_REQUIRED answer shows the same guidance; text extraction uses the browser main key', async () => {
  storeKey(browserFal, 'stale');
  const error = Object.assign(Error('BYOK fal credential required'), { status: 400, details: { businessCode: 'FAL_CREDENTIAL_REQUIRED' } });
  const view = render(React.createElement(ImageLayeringDialog, { version: { ...pngVersion, resultId: HEX }, models: modelsWith([browserMain, browserFal]), settings, base: BASE, userId: USER, onClose() {}, request: async () => { throw error; } }));
  fireEvent.click(screen.getByRole('button', { name: /AI layer separation/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  assert.ok(screen.getByText(/AI layer separation uses your own fal key/));
  view.unmount();
  storeKey(browserMain, 'sk-main');
  const calls = [];
  render(React.createElement(ImageLayeringDialog, { version: { ...pngVersion, jobCandidateId: 1 }, run: { execution: { jobId: 'job' } }, models: modelsWith([browserMain]), settings, base: BASE, userId: USER, onClose() {}, request: async (base, payload) => { calls.push(payload); return { code: 0, mode: payload.mode, layeredDocument: decomposed, degradations: [], warnings: [] }; } }));
  fireEvent.click(screen.getByRole('button', { name: /Extract editable text/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  await screen.findByRole('region', { name: 'Extract editable text' }, { timeout: 5000 });
  assert.deepEqual(calls[0], { jobId: 'job', candidateId: 1, mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-main' }, mode: 'text-extract' });
});

test('account-stored keys are sent as credentialSource references, never as plaintext apiKeys', async () => {
  const calls = [];
  const request = async (base, payload) => { calls.push(payload); return { code: 0, mode: payload.mode, layeredDocument: decomposed, degradations: [], warnings: [] }; };
  const props = { version: { ...pngVersion, resultId: HEX }, run: null, settings, base: BASE, userId: USER, onClose() {}, request };
  let view = render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([accountMain, accountFal]) }));
  fireEvent.click(screen.getByRole('button', { name: /AI layer separation/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  await screen.findByRole('region', { name: 'AI layer separation' }, { timeout: 5000 });
  assert.deepEqual(calls[0], { resultId: HEX, credentialSource: { libraryRevision: 1, falConnectionId: 'af' }, mode: 'ai-rgba-layers', num_layers: 4 });
  view.unmount();
  view = render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([accountMain]) }));
  fireEvent.click(screen.getByRole('button', { name: /Vectorize flowchart/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  await screen.findByRole('region', { name: 'Vectorize flowchart' }, { timeout: 5000 });
  assert.deepEqual(calls[1], { resultId: HEX, mainRoute: { accessProvider: 'openai', modelId: 'text' }, credentialSource: { libraryRevision: 1, main: ref }, mode: 'diagram-vectorize' });
  for (const payload of calls) assert.equal(payload.apiKeys, undefined);
  // Only canvas recovery journals can be present while IndexedDB is committing.
  for (const key of Object.keys(window.localStorage)) {
    assert.match(key, /^tuyan\.svg-recovery\.v1:/);
    assert.doesNotMatch(window.localStorage.getItem(key), /credentialSource|apiKeys|connectionId|mainRoute/);
  }
  await waitFor(()=>assert.equal(window.localStorage.length,0,'no credentials or journals remain in localStorage after the draft is persisted'));
});

test('a 409 shows the server reason, offers a refresh and never resends the paid request by itself', async () => {
  const calls = [];
  let refreshed = 0, opened = 0, answer = async () => { throw Object.assign(Error('模型库已更新或不可用，请刷新配置后再提交。'), { status: 409 }); };
  const models = { ...modelsWith([accountMain, accountFal]), refresh: async () => { refreshed++; } };
  render(React.createElement(ImageLayeringDialog, { version: { ...pngVersion, resultId: HEX }, run: null, models, settings, base: BASE, userId: USER, onClose() {}, onOpenModels: () => opened++, request: async (base, payload) => { calls.push(payload); return answer(); } }));
  fireEvent.click(screen.getByRole('button', { name: /Extract editable text/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  const alert = await screen.findByRole('alert');
  assert.ok(within(alert).getByText('The model library changed or is unavailable. Refresh your settings before submitting again.'));
  assert.ok(within(alert).getByText(/No automatic retry/));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  assert.equal(calls.length, 1, 'no automatic retry');
  await act(async () => { fireEvent.click(within(alert).getByRole('button', { name: 'Refresh model settings' })); });
  assert.equal(refreshed, 1);
  assert.equal(within(alert).getByRole('button', { name: 'Model settings refreshed' }).disabled, true);
  assert.equal(calls.length, 1, 'refreshing does not resubmit');
  answer = async () => { throw Object.assign(Error('ACCOUNT_CHANGED'), { status: 409 }); };
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate layers' })); });
  await screen.findByText('The signed-in account changed. Refresh your session before submitting again.');
  assert.equal(calls.length, 2, 'only the user resubmits');
  assert.equal(screen.getByRole('button', { name: 'Refresh model settings' }).disabled, false, 'a new conflict can be refreshed again');
  fireEvent.click(screen.getByRole('button', { name: 'Model settings' }));
  assert.equal(opened, 1);
});

test('AI patch with an account main key: the SDK body carries credentialSource.main, a 409 is not retried', async t => {
  const bodies = [];
  let status = 409;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    if (status === 409) return Response.json({ error: '模型能力或连接已改变，请重新确认配置。' }, { status: 409 });
    return Response.json({ code: 0, svg: body.svg.replace('#3366aa', '#cc0000'), patchedIds: body.targetIds, summary: '柱子改为红色' });
  });
  const svg = parseSvg(layered).svg, bar = parseSvg(svg).root.querySelector('#bar').getAttribute('data-tuyan-id'), applied = [];
  let refreshed = 0;
  const models = { ...modelsWith([accountMain]), refresh: async () => { refreshed++; } };
  render(React.createElement(SvgAiPatchDialog, { svg, targetIds: [bar], models, settings, base: BASE, userId: USER, onApply: next => applied.push(next), onClose() {} }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Edit instructions' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview AI edit' })); });
  await screen.findByText('Model capabilities or connections changed. Check your settings.');
  assert.ok(screen.getByText(/No automatic retry/));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  assert.equal(bodies.length, 1, 'no automatic retry');
  assert.equal(applied.length, 0, 'the canvas is unchanged');
  assert.deepEqual(bodies[0], { action: 'patchSvgElements', svg, targetIds: [bar], instruction: '改成红色', mainRoute: { accessProvider: 'openai', modelId: 'text' }, credentialSource: { libraryRevision: 1, main: ref } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh model settings' })); });
  assert.equal(refreshed, 1);
  assert.equal(bodies.length, 1);
  status = 200;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview AI edit' })); });
  const apply = await screen.findByRole('button', { name: /Apply to canvas/ });
  assert.equal(applied.length, 0, 'the response is only a preview');
  await act(async () => { fireEvent.click(apply); });
  await waitFor(() => assert.equal(applied.length, 1));
  assert.equal(bodies.length, 2, 'the second request is the user resubmitting');
  assert.match(applied[0], /#cc0000/);
});

test('splitting a canvas bitmap layer replaces it in place with the decomposed layers', async () => {
  const canvas = parseSvg(wrap(`<g data-tuyan-layer="background" data-tuyan-layer-kind="raster" data-tuyan-layer-name="照片" transform="translate(10 20)"><image x="0" y="0" width="200" height="100" href="data:image/png;base64,${PNG}"/></g><g data-tuyan-layer="data"><rect id="bar" width="10" height="10"/></g>`)).svg;
  const id = parseSvg(canvas).root.querySelector('[data-tuyan-layer-kind="raster"]').getAttribute('data-tuyan-id');
  const next = await replaceRasterLayer(canvas, id, decomposed);
  const { root } = parseSvg(next);
  assert.equal(root.querySelector('[data-tuyan-layer-name="照片"]'), null, 'the source bitmap layer is gone');
  assert.ok(root.querySelector('#split1-t'), 'imported ids are prefixed');
  const label = root.querySelector('[data-tuyan-layer="labels"]');
  assert.match(label.getAttribute('transform'), /^matrix\(2 0 0 1 10 20\)/, 'placed into the bitmap rectangle');
  assert.ok(root.querySelector('#bar'), 'other layers are untouched');
  await assert.rejects(replaceRasterLayer(canvas, 'missing', decomposed), /已不是位图层/);
  let applied;
  render(React.createElement(ImageLayeringDialog, { svg: canvas, layerId: id, models: modelsWith([browserMain, browserFal]), settings, base: BASE, userId: USER, onClose() {}, onApply: (svg, notes) => { applied = { svg, notes }; }, request: async () => { throw Error('fal down'); } }));
  assert.equal(screen.queryByRole('button', { name: /Open in canvas/ }), null, 'a canvas layer is split, not reopened');
  storeKey(browserFal, 'fal-browser');
  fireEvent.click(screen.getByRole('button', { name: /AI layer separation/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Separate and replace layer' })); });
  await screen.findByText('fal down');
  assert.equal(applied, undefined, 'a failed split leaves the canvas as it was');
});

test('splitting a semi-transparent bitmap layer preserves group and image opacity on replacement layers', async () => {
  const canvas = parseSvg(wrap(`<g data-tuyan-layer="background" data-tuyan-layer-kind="raster" data-tuyan-layer-name="半透明照片" opacity="0.5"><image x="0" y="0" width="200" height="100" opacity="0.8" href="data:image/png;base64,${PNG}"/></g>`)).svg;
  const id = parseSvg(canvas).root.querySelector('[data-tuyan-layer-kind="raster"]').getAttribute('data-tuyan-id');
  const translucentDecomposed = {
    ...decomposed,
    layers: [
      { ...decomposed.layers[0], opacity: 1 },
      { ...decomposed.layers[1], opacity: 0.5 },
    ],
  };
  const next = await replaceRasterLayer(canvas, id, translucentDecomposed);
  const { root } = parseSvg(next);
  assert.equal(root.querySelector('[data-tuyan-layer="background"]').getAttribute('opacity'), '0.4');
  assert.equal(root.querySelector('[data-tuyan-layer="labels"]').getAttribute('opacity'), '0.2');
});

// ---- AI patch -----------------------------------------------------------
test('AI patch targets 1–32 top-level objects and applies only a result that parses', async () => {
  const svg = parseSvg(layered).svg, bar = parseSvg(svg).root.querySelector('#bar').getAttribute('data-tuyan-id');
  assert.deepEqual(patchTargets(svg, [bar, bar]), [bar]);
  assert.throws(() => patchTargets(svg, []), /先在画布中选择/);
  const many = parseSvg(wrap(Array.from({ length: 33 }, (_, i) => `<rect x="${i}" width="1" height="1"/>`).join(''))).svg;
  assert.throws(() => patchTargets(many, [...parseSvg(many).root.querySelectorAll('rect')].map(n => n.getAttribute('data-tuyan-id'))), /最多修改 32 个/);
  storeKey(browserMain, 'sk-main');
  const calls = [], applied = [];
  let closed = 0, answer = async (base, payload) => { calls.push(payload); return { code: 0, svg: '', patchedIds: payload.targetIds, summary: '' }; };
  const props = { svg, targetIds: [bar], models: modelsWith([browserMain]), settings, base: BASE, userId: USER, onApply: (next, summary) => applied.push({ next, summary }), onClose: () => closed++, request: (...args) => answer(...args) };
  render(React.createElement(SvgAiPatchDialog, props));
  assert.ok(screen.getByText('Selected objects: 1'));
  assert.equal(screen.getByRole('button', { name: 'Preview AI edit' }).disabled, true, 'an instruction is required');
  fireEvent.change(screen.getByRole('textbox', { name: 'Edit instructions' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview AI edit' })); });
  await screen.findByText('The edit returned no result. The canvas is unchanged.');
  assert.equal(applied.length, 0);
  assert.deepEqual(calls[0], { svg, targetIds: [bar], instruction: '改成红色', mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-main' } });
  answer = async (base, payload) => ({ code: 0, svg: payload.svg.replace('#3366aa', '#cc0000'), patchedIds: payload.targetIds, summary: '柱子改为红色' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview AI edit' })); });
  const apply = await screen.findByRole('button', { name: /Apply to canvas/ });
  assert.equal(applied.length, 0, 'the response is only a preview');
  await act(async () => { fireEvent.click(apply); });
  await waitFor(() => assert.equal(applied.length, 1));
  assert.match(applied[0].next, /#cc0000/);
  assert.equal(applied[0].summary, '柱子改为红色');
  assert.equal(closed, 1);
});

test('the canvas AI patch slot edits in place through undo history; failures and cancel leave the canvas unchanged', async t => {
  storeKey(browserMain, 'sk-main');
  let mode = 'fail';
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.action, 'patchSvgElements');
    assert.equal(options.headers['X-Tuyan-Figure-Export'], '1');
    if (mode === 'fail') return Response.json({ code: 500, error: 'Model returned invalid SVG' }, { status: 502 });
    return Response.json({ code: 0, svg: body.svg.replace('#3366aa', '#cc0000'), patchedIds: body.targetIds, summary: '柱子改为红色' });
  });
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: layered, dataProtected: false, figureTools: { models: modelsWith([browserMain]), settings, base: BASE, userId: USER } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  const fill = () => screen.getByTestId('svg-document-host').shadowRoot.querySelector('#bar').getAttribute('fill');
  const select = () => { fireEvent.click(screen.getByRole('button', { name: '图层 / 对象' })); fireEvent.click(screen.getByRole('button', { name: '图层：数据' })); fireEvent.click(screen.getByRole('button', { name: '选中整层：数据' })); };
  select();
  fireEvent.click(screen.getByRole('button', { name: 'AI 修改所选' }));
  let dialog = await screen.findByRole('dialog', { name: 'Edit selection with AI' }, { timeout: 5000 });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Edit instructions' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Preview AI edit' })); });
  await within(dialog).findByText('Model returned invalid SVG');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => assert.equal(screen.queryByRole('dialog', { name: 'Edit selection with AI' }), null));
  assert.equal(fill(), '#3366aa', 'failure and cancel keep the canvas');
  mode = 'ok';
  if (!screen.queryByRole('button', { name: 'AI 修改所选' })) select();
  fireEvent.click(screen.getByRole('button', { name: 'AI 修改所选' }));
  dialog = await screen.findByRole('dialog', { name: 'Edit selection with AI' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Edit instructions' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Preview AI edit' })); });
  const apply = await within(dialog).findByRole('button', { name: /Apply to canvas/ });
  assert.equal(fill(), '#3366aa');
  await act(async () => { fireEvent.click(apply); });
  await waitFor(() => assert.equal(fill(), '#cc0000'));
  assert.ok(screen.getByText('柱子改为红色'));
  await act(async()=>{fireEvent.click(screen.getByRole('button', { name: '撤销' }));});
  assert.equal(fill(), '#3366aa', 'the patch is one undo step');
});

test('the canvas export slot opens publication export with the layered canvas; AI tools need models', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { const body = JSON.parse(options.body); calls.push(body); return Response.json({ file: { filename: 'canvas.pdf', mimeType: 'application/pdf', base64: 'AA==' }, widthMm: 85, heightMm: 63.75, degradations: [] }); });
  t.mock.method(URL, 'createObjectURL', () => 'blob:test');
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => {});
  render(React.createElement(WorkspaceSvgEditor, { tier:'plus', standalone: true, initialSvg: layered, figureTools: { base: BASE, userId: USER } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: '图层 / 对象' }));
  fireEvent.click(screen.getByRole('button', { name: '图层：数据' }));
  fireEvent.click(screen.getByRole('button', { name: '选中整层：数据' }));
  assert.equal(screen.queryByRole('button', { name: 'AI 修改所选' }), null, 'no models, no AI patch');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '出版级导出' })); });
  const dialog = await screen.findByRole('dialog', { name: 'Publication export' }, { timeout: 5000 });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Export PDF' })); });
  await within(dialog).findByText(/Downloaded canvas\.pdf/);
  assert.equal(calls[0].action, 'exportFigure');
  assert.equal(calls[0].source.kind, 'layered');
  assert.equal(calls[0].source.layeredDocument.schemaVersion, 1);
});

// ---- result and evidence entry points ------------------------------------
function resultState(path, version) {
  let state = newWorkspace('task');
  for (const action of [{ type: 'SET_PATH', path }, { type: 'EDIT_DRAFT', patch: { text: 'Figure' } }, { type: 'BEGIN', runId: 'run', execution: { jobId: 'job' } }, { type: 'ACCEPT', runId: 'run' },
    { type: 'RESULT', runId: 'run', candidateId: 'a', version }, { type: 'FINISH', runId: 'run' }]) state = workspaceReducer(state, action);
  return state;
}

test('PNG results offer layering and publication export; vector results show engine and source actions', async t => {
  const opened = [];
  // A render prop runs on every render; record each distinct opening once.
  const renderFigureTool = (kind, version, run) => { const entry = { kind, version: version.id, run: run?.id }; if (JSON.stringify(opened.at(-1)) !== JSON.stringify(entry)) opened.push(entry); return React.createElement('p', { role: 'note' }, kind); };
  const view = render(React.createElement(ResultWorkspace, { state: resultState('png', { id: 'p1', format: 'png', url: pngVersion.url, jobCandidateId: 0 }), dispatch() {}, renderFigureTool }));
  fireEvent.click(screen.getByRole('button', { name: '图层编辑' }));
  fireEvent.click(screen.getByRole('button', { name: '导出 / 下载' }));
  fireEvent.click(screen.getByRole('button', { name: '出版级导出' }));
  assert.deepEqual(opened, [{ kind: 'layers', version: 'p1', run: 'run' }, { kind: 'publication', version: 'p1', run: 'run' }]);
  view.unmount();
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied.push(text); } } });
  const svgVersion = { id: 's1', format: 'svg', url: 'data:image/svg+xml,<svg/>', vectorEngineUsed: 'elk', vectorInputSyntax:'mermaid', sourceCode: { language: 'mermaid', content: 'graph TD;A-->B' } };
  render(React.createElement(ResultWorkspace, { state: resultState('svg', svgVersion), dispatch() {}, renderFigureTool, renderSvgEditor: () => React.createElement('p', null, '画布') }));
  assert.equal(screen.queryByRole('button', { name: '出版级导出' }), null, 'the open SVG canvas has its own export');
  assert.equal(screen.queryByRole('button', { name: '图层编辑' }), null);
  assert.equal((await screen.findByTitle('执行引擎', {}, { timeout: 5000 })).textContent,'ELK 拓扑');
  assert.equal(screen.getByTitle('输入源码语法').textContent,'Mermaid 语法');
  fireEvent.click(screen.getByRole('button', { name: '导出 / 下载' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制 Mermaid 源码' })); });
  assert.deepEqual(copied, ['graph TD;A-->B']);
  assert.ok(screen.getByText('已复制'));
  let downloaded;
  t.mock.method(URL, 'createObjectURL', () => 'blob:source');
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { downloaded = this.download; });
  fireEvent.click(screen.getByRole('button', { name: '导出 / 下载' }));
  fireEvent.click(screen.getByRole('button', { name: '下载 Mermaid 源码' }));
  assert.equal(downloaded, 'Tuyan-A-v1.mmd');
});

test('run evidence lets PNG results convert to white TIFF outside production history and lists result source', async () => {
  const job = { id: 'job', status: 'succeeded', stages: [], journalProfile: { name: 'Nature', version: '2026', selection: { stage: 'submission', purpose: 'main' } },
    result_images: [{ filename: 'a.png', mime_type: 'image/png', candidate_id: 0 }, { filename: 'b.svg', mime_type: 'image/svg+xml', candidate_id: 1, vectorEngineUsed: 'tikz', sourceCode: { language: 'tikz', content: '\\draw (0,0)--(1,1);' } }] };
  const run = { id: 'run', execution: { jobId: 'job' } };
  // The journal check itself is not under test; its request fails fast so the dialog opens.
  const original = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/history/') ? Response.json({ job }) : Response.json({ error: 'offline' }, { status: 503 });
  const tiffButtons = () => [...document.querySelectorAll('button')].filter(button => button.textContent === '转换并检查白底 TIFF');
  async function inspect(candidate) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `检查并导出候选图 ${candidate}` })); });
    const count = tiffButtons().length;
    await act(async () => { fireEvent.click([...document.querySelectorAll('.journal-header button')].find(button => !button.disabled)); });
    return count;
  }
  try {
    const view = render(React.createElement(WorkspaceRunEvidence, { taskId: 'task', run, userId: USER, base: BASE, read: async () => job }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '查看渠道与评审记录' })); });
    assert.ok(await screen.findByText('TikZ'));
    assert.ok(screen.getByRole('button', { name: '复制 TikZ 源码' }));
    assert.equal(await inspect(1), 1, 'a PNG candidate offers white TIFF conversion');
    assert.equal(await inspect(2), 0, 'an SVG candidate does not');
    view.unmount();
    render(React.createElement(WorkspaceRunEvidence, { taskId: 'task', run: { id: 'run', history: { jobId: 'job', source: 'production' } }, userId: USER, base: BASE, read: async () => job }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '查看渠道与评审记录' })); });
    await screen.findByText('TikZ');
    assert.equal(await inspect(1), 0, 'production history keeps the original-format check');
  } finally { globalThis.fetch = original; }
});

test('export uses physical width, preserves every reported degradation and gives actionable business errors',async()=>{
  const messages=['横向拉伸','箭头近似','上下标基线改变','EPS 文本已轮廓化','分组转换','透明度合成','箭头近似'];
  const errors=[['PLOT_WORKER_BUSY',/service is busy/],['TIKZ_UNAVAILABLE',/TikZ.*no longer available/],['VECTOR_ENGINE_CONFLICT',/incompatible/]];
  let businessCode='';
  const request=async(_,body)=>{
    assert.equal(body.widthMm,183.25);
    if(businessCode)throw Object.assign(Error('service failed'),{status:429,details:{businessCode}});
    return {file:{filename:'a.eps'},degradations:messages};
  };
  render(React.createElement(PublicationExportDialog, { tier:'pro',target:{layeredDocument:{...decomposed,unit:'mm',width:183.25}},initialFormat:'eps',request,download(){},onClose(){}}));
  assert.equal(screen.getByRole('spinbutton',{name:'自定义版面宽度（mm）'}).value,'183.25');
  const submit=()=>act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Export EPS'}));});
  await submit();
  assert.deepEqual(within(screen.getByRole('list',{name:'Export changes'})).getAllByRole('listitem').map(l=>l.textContent),
    ['Horizontal stretching', 'Approximate arrowheads', 'Subscript or superscript baseline changed', 'EPS text converted to outlines', 'Groups converted', 'Transparency flattened', 'Approximate arrowheads']);
  for(const [code,pattern] of errors){
    businessCode=code;await submit();
    assert.match(screen.getByRole('alert').textContent,pattern);
  }
});

test('unedited paid PNG layering is recovered without a second request and retires only after saving as a new vector candidate',async t=>{
  const {latestCanvasDraft}=await import('../src/lib/standaloneSvgDraft.js');
  const scope={base:BASE,userId:USER,taskId:'task',candidateId:'layering:v1'};
  let allow=false,calls=0,closed=0,save;
  const warning=t.mock.method(window,'confirm',()=>allow);
  const open=()=>render(React.createElement(ImageLayeringDialog,{
    version:{...pngVersion,resultId:HEX},taskId:'task',models:modelsWith([accountMain]),base:BASE,userId:USER,settings,
    request:async()=>{calls++;return {layeredDocument:decomposed};},onSave:async(svg,meta)=>{save={svg,meta};},onClose:()=>{closed++;}}));
  const first=open();
  fireEvent.click(screen.getByRole('button',{name:/Extract editable text/}));
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Separate layers'}));});
  const saveButton=()=>screen.findByRole('button',{name:'Save as a vector version in this task'},{timeout:5000});
  await saveButton();
  await waitFor(async()=>assert.match((await latestCanvasDraft(scope))?.svg||'',/Title/));
  assert.equal(await latestCanvasDraft({...scope,userId:'other'}),undefined);
  const close=()=>fireEvent.click(screen.getByRole('button',{name:'Close Layer canvas'}));
  close();assert.equal(closed,0);assert.match(warning.mock.calls[0].arguments[0],/another charge/);
  allow=true;close();assert.equal(closed,1);first.unmount();
  open();
  const recover=await screen.findByRole('button',{name:'Restore local layer draft'});
  await act(async()=>{fireEvent.click(recover);});
  const button=await saveButton();
  await act(async()=>{fireEvent.click(button);});
  await waitFor(()=>assert.equal(closed,2));
  assert.equal(calls,1);assert.match(save.svg,/Title/);assert.equal(save.meta.parentId,null);
  assert.equal(save.meta.derivedFromVersionId,'v1');assert.equal(save.meta.origin,'Image layers');
  assert.equal(await latestCanvasDraft(scope),undefined);
});

test('a protected AI geometry patch requires confirmation, an explicit retry uses the already returned edit',async t=>{
  let allow=false,calls=0;
  const warning=t.mock.method(window,'confirm',()=>allow);
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const b=JSON.parse(options.body);calls++;assert.equal(b.action,'patchSvgElements');
    return Response.json({code:0,svg:b.svg.replace('x="40"','x="60"'),patchedIds:b.targetIds,summary:'已平移'});
  });
  render(React.createElement(WorkspaceSvgEditor,{standalone:true,initialSvg:layered,dataProtected:true,figureTools:{models:modelsWith([accountMain]),settings,base:BASE,userId:USER}}));
  await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:5000});
  const x=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('#bar').getAttribute('x');
  for(const name of ['图层 / 对象','图层：数据','选中整层：数据','AI 修改所选'])fireEvent.click(screen.getByRole('button',{name}));
  const dialog=await screen.findByRole('dialog',{name:'Edit selection with AI'});
  fireEvent.change(within(dialog).getByRole('textbox'),{target:{value:'平移'}});
  await act(async()=>{fireEvent.click(within(dialog).getByRole('button',{name:'Preview AI edit'}));});
  const apply = await within(dialog).findByRole('button',{name:/Apply to canvas/});
  assert.equal(warning.mock.callCount(),0,'preview alone cannot request permission or mutate geometry');
  await act(async()=>{fireEvent.click(apply);});
  await within(dialog).findByText(/Data geometry is protected/);
  assert.equal(x(),'40');assert.equal(warning.mock.callCount(),1);
  allow=true;
  await act(async()=>{fireEvent.click(within(dialog).getByRole('button',{name:/Apply to canvas/}));});
  await waitFor(()=>assert.equal(x(),'60'));
  assert.equal(calls,1);assert.equal(warning.mock.callCount(),2);
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'撤销'}));});
  assert.equal(x(),'40');
});

test('dirty source cannot replace another revision, even after undo, and geometry changes use the canvas guard',async t=>{
  let allow=false;
  const warning=t.mock.method(window,'confirm',()=>allow);
  render(React.createElement(WorkspaceSvgEditor,{standalone:true,initialSvg:layered,dataProtected:true}));
  await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:5000});
  const click=name=>fireEvent.click(screen.getByRole('button',{name}));
  const x=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('#bar').getAttribute('x');
  click('SVG 源码');
  const field=screen.getByRole('textbox',{name:'SVG 源码内容'});
  fireEvent.change(field,{target:{value:field.value.replace('x="40"','x="60"')}});
  click('应用源码');
  assert.equal(x(),'40');assert.match(screen.getByRole('alert').textContent,/数据编码几何/);
  allow=true;fireEvent.keyDown(field,{key:'Enter',ctrlKey:true});
  assert.equal(x(),'60');assert.equal(warning.mock.callCount(),2);
  fireEvent.change(field,{target:{value:field.value.replace('x="60"','x="70"')}});
  click('撤销');
  assert.equal(x(),'40');assert.match(field.value,/x="70"/);
  assert.ok(screen.getByText(/源码与当前版本冲突/));
  fireEvent.keyDown(field,{key:'Enter',metaKey:true});
  assert.equal(x(),'40');
  await act(async()=>{click('重做');});
  assert.equal(x(),'60');assert.equal(screen.getByRole('button',{name:'应用源码'}).disabled,true);
  click('放弃源码修改');assert.match(field.value,/x="60"/);
  assert.equal(screen.queryByText(/源码与当前版本冲突/),null);
});

test('locked and data-protected bitmap layers cannot launch a paid split without authorization',async t=>{
  const warning=t.mock.method(window,'confirm',()=>false);
  const request=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected paid request');});
  for(const locked of [true,false]){
    const initialSvg=wrap('<g data-tuyan-layer="background" data-tuyan-layer-name="照片" data-tuyan-layer-kind="raster" '+(locked?'data-tuyan-locked="true"':'')+'><image href="data:image/png;base64,'+PNG+'" width="100" height="100"/></g>');
    const view=render(React.createElement(WorkspaceSvgEditor,{standalone:true,initialSvg,dataProtected:true,figureTools:{models:modelsWith([accountMain]),settings,base:BASE,userId:USER}}));
    await screen.findByLabelText('SVG 直接编辑画布');
    for(const name of ['图层 / 对象','图层：照片'])fireEvent.click(screen.getByRole('button',{name}));
    const split=screen.getByRole('button',{name:'拆分位图层：照片'});
    assert.equal(split.disabled,locked);
    fireEvent.click(split);
    if(locked)assert.equal(screen.queryByRole('dialog',{name:'Separate image layers'}),null);
    else{
      const dialog=await screen.findByRole('dialog',{name:'Separate image layers'});
      fireEvent.click(within(dialog).getByRole('button',{name:/Extract editable text/}));
      await act(async()=>{fireEvent.click(within(dialog).getByRole('button',{name:'Separate and replace layer'}));});
      await within(dialog).findByText(/Data geometry/);
      assert.equal(warning.mock.callCount(),1);
    }
    assert.equal(request.mock.callCount(),0);view.unmount();
  }
});

test('every delayed writer checks current permissions and the original revision including same-bytes undo',async()=>{
  const {renderHook}=await import('@testing-library/react');
  const {useSvgTransaction}=await import('../src/lib/svgTransaction.js');
  const svg=parseSvg(layered).svg,other=svg.replace('x="40"','x="60"'),calls=[];
  const {result,rerender}=renderHook(p=>useSvgTransaction({...p,onChange:next=>calls.push(next)}),{initialProps:{svg,version:'a'}});
  const transaction=result.current;
  rerender({svg,version:'a',readOnly:true});
  assert.throws(()=>transaction.commit(other,{external:true}),/只读/);
  rerender({svg:other,version:'a'});
  rerender({svg,version:'a'});
  assert.throws(()=>transaction.commit(other,{external:true}),/已变化/);
  const old=result.current;
  rerender({svg,version:'b'});
  assert.throws(()=>old.check(),/已变化/);
  const current=result.current;
  current.commit(other,{external:true});
  assert.throws(()=>current.commit(svg.replace('x="40"','x="30"'),{external:true}),/已变化/);
  assert.deepEqual(calls,[other]);
});

test('a returned split blocked at write time can be downloaded or explicitly applied without a second charge',async()=>{
  const canvas=parseSvg(wrap('<g data-tuyan-layer="background" data-tuyan-layer-kind="raster"><image href="data:image/png;base64,'+PNG+'" width="100" height="100"/></g>'));
  let changed=true,requests=0,applied;
  render(React.createElement(ImageLayeringDialog,{svg:canvas.svg,layerId:canvas.root.firstElementChild.getAttribute('data-tuyan-id'),
    models:modelsWith([accountMain]),settings,base:BASE,userId:USER,onClose(){},onApply:next=>{if(changed)throw Error('当前画布只读');applied=next;},
    request:async()=>{requests++;return {layeredDocument:decomposed};}}));
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Separate and replace layer'}));});
  await screen.findByText('This canvas is read-only');
  assert.ok(screen.getByRole('button',{name:'Download original layers'}));assert.equal(applied,undefined);
  assert.equal(screen.queryByRole('button',{name:'Separate and replace layer'}),null);
  changed=false;await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Apply existing layers'}));});
  assert.match(applied,/Title/);assert.equal(requests,1);
});

test('a response failing SVG conversion still has a local journal and downloadable original, even without IndexedDB',async t=>{
  const {latestCanvasDraft}=await import('../src/lib/standaloneSvgDraft.js');
  const confirm=t.mock.method(window,'confirm',()=>false);
  window.indexedDB=undefined;
  let closed=0;
  const raw=structuredClone(decomposed);
  raw.layers[1].svgContent=raw.layers[1].svgContent.replace('<text ','<use href="#missing"/><text ');
  render(React.createElement(ImageLayeringDialog,{version:{...pngVersion,resultId:HEX},taskId:'t1',models:modelsWith([accountMain]),settings,base:BASE,userId:USER,
    onClose:()=>{closed++;},request:async()=>({layeredDocument:raw})}));
  fireEvent.click(screen.getByRole('button',{name:/Extract editable text/}));
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Separate layers'}));});
  assert.ok(screen.getByRole('button',{name:'Download original layers'}));
  assert.match(screen.getByRole('alert').textContent,/reference/i);
  const draft=await latestCanvasDraft({base:BASE,userId:USER,taskId:'t1',candidateId:'layering:v1'});
  assert.deepEqual(draft.layeredDocument,raw);
  fireEvent.click(screen.getByRole('button',{name:'Close Edit layers'}));
  assert.equal(closed,0);assert.equal(confirm.mock.callCount(),1);
});
test('restoring an unedited recovery does not create duplicates or retire another paid run',async()=>{
  const {canvasBackup,latestCanvasDraft}=await import('../src/lib/standaloneSvgDraft.js');
  const {listSvgDrafts}=await import('../src/lib/svgDrafts.js');
  const scope={base:BASE,userId:USER,taskId:'task',candidateId:'layering:v1'};
  window.indexedDB=undefined;
  const first=canvasBackup(scope,assert.fail);
  first.write({svg:layered});
  const original=await latestCanvasDraft(scope);
  const restored=canvasBackup(scope,assert.fail,original);
  restored.write({svg:layered});
  assert.equal((await listSvgDrafts(BASE,USER)).length,1);
  const another=canvasBackup(scope,assert.fail);
  another.write({svg:wrap('<circle/>')});
  assert.equal((await listSvgDrafts(BASE,USER)).length,2);
  await restored.retire(layered);
  assert.equal((await listSvgDrafts(BASE,USER)).length,1);
  assert.match((await latestCanvasDraft(scope)).svg,/circle/);
});

test('provider records show actual input syntax separately from engine or generated source language',async()=>{
  const run={id:'run',execution:{jobId:'job'}};
  const job={id:'job',status:'succeeded',stages:[],result_images:[
    {candidate_id:0,filename:'a.svg',vectorEngineUsed:'elk',vectorInputSyntax:'mermaid',sourceCode:{language:'mermaid',content:'graph TD;A-->B'}},
    {candidate_id:1,filename:'b.svg',vectorEngineUsed:'plot',sourceCode:{language:'python',content:'print(42)'}},
  ]};
  render(React.createElement(WorkspaceRunEvidence,{taskId:"t",run,base:BASE,userId:USER,read:async()=>job}));
  await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'查看渠道与评审记录'}));});
  await screen.findByText('ELK 拓扑');
  assert.deepEqual(screen.getAllByTitle('输入源码语法').map(n=>n.textContent),['Mermaid 语法']);
  assert.deepEqual(screen.getAllByTitle('执行引擎').map(n=>n.textContent),['ELK 拓扑','代码统计图']);
  assert.ok(screen.getByRole('button',{name:'复制 Python 源码'}));
});

test('PDF and PPTX exports show the original font and arrow degradation messages for each download',async()=>{
 for(const [format,degradations] of [['pdf',['中文斜体使用常规字形','数学字重回退']],['pptx',['双路径箭头保留为两条线','上下标基线可能变化']]]){
   const request=async(_,body)=>{assert.equal(body.format,format);return {file:{filename:'export.'+format},degradations};};
   const view=render(React.createElement(PublicationExportDialog, { tier:'pro',target:{layeredDocument:decomposed},initialFormat:format,request,download(){},onClose(){}}));
   await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Export '+format.toUpperCase()})));
   const panel=screen.getByRole('list',{name:'Export changes'});
   assert.deepEqual(within(panel).getAllByRole('listitem').map(li=>li.textContent),format === 'pdf'
     ? ['Regular glyphs used for Chinese italics','Fallback math font weight']
     : ['Two-path arrows preserved as two lines','Subscript or superscript baseline may change']);
   view.unmount();
 }
});

test('native TIFF export exposes pixel facts and a downloadable journal report, then clears stale results on change', async t => {
  const { defaultJournalSelection } = await import('@paperbanana/api/journal-rules');
  const selection = defaultJournalSelection('nature'), downloads = [], calls = [], filenames = [];
  const file = { filename: 'native.tiff', base64: 'YQ==', mimeType: 'image/tiff' };
  const request = async (_, payload) => {
    calls.push(payload);
    return { file, widthMm: 89, heightMm: 60, degradations: ['固定白底'],
      pixelFacts: { nativeWidth: 1400, nativeHeight: 900, exportedWidth: 1400, exportedHeight: 900, effectiveDpi: 399.55, resampled: false },
      journalReport: { journal: 'Nature', ruleVersion: selection.version, checks: [{ id: 'font', status: 'unmet', text: '字号偏小' }] } };
  };
  render(React.createElement(PublicationExportDialog, { tier:'pro',
    target: { version: { ...pngVersion, resultId: HEX } }, defaults: { journalSelection: selection },
    initialFormat: 'tiff', download: f => downloads.push(f), request, base: BASE, userId: USER, onClose() {},
  }));
  const keep = screen.getByRole('checkbox', { name: /Keep native pixels/ });
  assert.ok(keep.checked);
  assert.doesNotMatch(document.body.textContent, /带 AI 标识下载|无显式水印原图|第九条/);
  const submit = screen.getByRole('button', { name: 'Export TIFF' });
  await waitFor(() => assert.equal(submit.disabled, false));
  await act(async () => { fireEvent.click(submit); });
  assert.deepEqual(calls[0], { resultId: HEX, format: 'tiff', widthMm: 89, journalSelection: selection, preserveNativePixels: true });
  assert.deepEqual(downloads, [file]);
  assert.ok(screen.getByText('White background required'));
  assert.ok(screen.getByText('Original dimensions preserved'));
  assert.ok(screen.getByText(/Original 1400 × 900 px → Export 1400 × 900 px/));
  const report = screen.getByRole('region', { name: 'Journal check report' });
  assert.ok(within(report).getByText('Unmet 1'));
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { filenames.push(this.download); });
  fireEvent.click(within(report).getByRole('button', { name: 'Download report JSON' }));
  assert.deepEqual(filenames, ['journal-check.json']);
  fireEvent.click(keep);
  assert.equal(screen.queryByRole('region', { name: 'Journal check report' }), null);
  assert.equal(screen.getByRole('combobox', { name: 'DPI' }).value, '300');
});
