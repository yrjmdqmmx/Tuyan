// Phase 3B: publication export, PNG layering, AI patch of canvas objects, the
// canvas slots that open them, and the result / evidence entry points.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PublicationExportDialog, { exportPayload } from '../src/components/PublicationExportDialog.jsx';
import ImageLayeringDialog from '../src/components/ImageLayeringDialog.jsx';
import SvgAiPatchDialog from '../src/components/SvgAiPatchDialog.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import ResultWorkspace from '../src/workspace/ResultWorkspace.jsx';
import WorkspaceRunEvidence from '../src/workspace/WorkspaceRunEvidence.jsx';
import { FAL_GUIDANCE, figureMainAccess, falAccess, patchTargets, rasterCanvas, replaceRasterLayer, versionReference } from '../src/workspace/workspaceFigureTools.js';
import { browserCredentialKey } from '../src/workspace/workspaceModels.js';
import { parseSvg } from '../src/lib/svgDocument.js';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';
import { chooseMenuOption } from './menu-helpers.mjs';

Object.defineProperty(globalThis, 'localStorage', { value: window.localStorage, configurable: true });
// Bitmap import reads files with the DOM FileReader, which only accepts DOM files.
globalThis.FileReader = window.FileReader;
globalThis.File = window.File;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
afterEach(() => { cleanup(); window.localStorage.clear(); });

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
const registry = { routeContractVersion: 1, providers: { openai: { models: [{ id: 'text', roles: ['main', 'vision'], capabilities: {}, selectable: true }] } } };
function modelsWith(connections) {
  return { registryStatus: 'ready', summary: {}, registry, library: { revision: 1, connections, models: [{ id: 'main', connectionId: 'c', modelId: 'text' }] } };
}
const browserMain = { id: 'c', provider: 'openai', scope: 'browser', hasCredential: true };
const browserFal = { id: 'f', provider: 'fal', scope: 'browser', hasCredential: true };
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
  render(React.createElement(PublicationExportDialog, { target: { layeredDocument: doc }, subject: '当前画布', base: BASE, userId: USER, onClose() {}, request, download: file => files.push(file) }));
  const exportAs = async (label, configure) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    configure?.();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: `导出 ${label}` })); });
    await screen.findByText(new RegExp(`已下载 figure\\.${label.toLowerCase()}`));
  };
  await exportAs('PDF');
  await exportAs('EPS');
  assert.ok(screen.getByText('EPS 不支持透明度，已按白底合成。'));
  await exportAs('PPTX', () => chooseMenuOption(screen.getByRole('combobox', { name: '幻灯片' }), '4:3'));
  await exportAs('TIFF', () => chooseMenuOption(screen.getByRole('combobox', { name: 'DPI' }), '600'));
  await exportAs('PNG', () => chooseMenuOption(screen.getByRole('combobox', { name: '背景' }), 'transparent'));
  await exportAs('SVG', () => chooseMenuOption(screen.getByRole('combobox', { name: '幅宽' }), '175'));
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
  render(React.createElement(PublicationExportDialog, { target: { version: { ...pngVersion, resultId: HEX }, run: null }, base: BASE, userId: USER, onClose() {}, request: async (base, payload) => { calls.push(payload); throw Object.assign(Error('busy'), { status: 429 }); }, download() {} }));
  chooseMenuOption(screen.getByRole('combobox', { name: '幅宽' }), 'custom');
  fireEvent.change(screen.getByRole('spinbutton', { name: '自定义幅宽（mm）' }), { target: { value: '5' } });
  assert.equal(screen.getByRole('button', { name: '导出 PDF' }).disabled, true);
  assert.ok(screen.getByText('幅宽需在 10–500 mm 之间。'));
  fireEvent.change(screen.getByRole('spinbutton', { name: '自定义幅宽（mm）' }), { target: { value: '120' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '导出 PDF' })); });
  await screen.findByText('导出服务繁忙，请稍后再试。');
  assert.deepEqual(calls, [{ resultId: HEX, format: 'pdf', widthMm: 120 }]);
});

// ---- BYOK access --------------------------------------------------------
test('figure tools read only browser-stored keys at call time and explain account-stored ones', () => {
  assert.throws(() => figureMainAccess({ models: modelsWith([browserMain]), settings: {}, base: BASE, userId: USER }), /选择主模型/);
  assert.throws(() => figureMainAccess({ models: modelsWith([browserMain]), settings, base: BASE, userId: USER }), /缺少主模型连接的密钥/);
  storeKey(browserMain, 'sk-browser');
  assert.deepEqual(figureMainAccess({ models: modelsWith([browserMain]), settings, base: BASE, userId: USER }), { mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-browser' } });
  assert.throws(() => figureMainAccess({ models: modelsWith([{ ...browserMain, scope: 'account' }]), settings, base: BASE, userId: USER }), /保存在账号中/);
  assert.equal(falAccess({ models: modelsWith([browserMain]), base: BASE, userId: USER }), null);
  storeKey(browserFal, 'fal-browser');
  assert.deepEqual(falAccess({ models: modelsWith([browserMain, browserFal]), base: BASE, userId: USER }), { apiKeys: { fal: 'fal-browser' } });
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
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '打开画布' })); });
  await screen.findByRole('region', { name: '原图画布' }, { timeout: 5000 });
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  assert.equal(requests, 0);
});

test('AI transparent layers need a browser fal key: guidance first, then the request with the chosen layer count', async () => {
  const calls = [];
  let opened = 0;
  const request = async (base, payload, options) => { calls.push({ payload, options }); return { code: 0, mode: payload.mode, layeredDocument: decomposed, degradations: ['背景修补为近似结果。'], warnings: [] }; };
  const props = { version: { ...pngVersion, resultId: HEX }, run: null, settings, base: BASE, userId: USER, onClose() {}, onOpenModels: () => opened++, request };
  const view = render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([browserMain]) }));
  fireEvent.click(screen.getByRole('button', { name: /AI 透明分层/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开始拆层' })); });
  assert.ok(screen.getByText(FAL_GUIDANCE));
  assert.equal(calls.length, 0, 'nothing is sent without a fal key');
  fireEvent.click(screen.getByRole('button', { name: '前往模型配置' }));
  assert.equal(opened, 1);
  view.unmount();
  storeKey(browserFal, 'fal-browser');
  render(React.createElement(ImageLayeringDialog, { ...props, models: modelsWith([browserMain, browserFal]) }));
  fireEvent.click(screen.getByRole('button', { name: /AI 透明分层/ }));
  chooseMenuOption(screen.getByRole('combobox', { name: '图层数' }), '6');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开始拆层' })); });
  await screen.findByRole('region', { name: 'AI 透明分层' }, { timeout: 5000 });
  assert.deepEqual(calls[0].payload, { resultId: HEX, apiKeys: { fal: 'fal-browser' }, mode: 'ai-rgba-layers', num_layers: 6 });
  assert.equal(calls[0].options.accountId, USER);
  assert.ok(screen.getByText('背景修补为近似结果。'));
  assert.ok(!JSON.stringify(Object.entries(window.localStorage)).includes('ai-rgba'), 'nothing about the call is persisted');
});

test('a FAL_CREDENTIAL_REQUIRED answer shows the same guidance; text extraction uses the browser main key', async () => {
  storeKey(browserFal, 'stale');
  const error = Object.assign(Error('BYOK fal credential required'), { status: 400, details: { businessCode: 'FAL_CREDENTIAL_REQUIRED' } });
  const view = render(React.createElement(ImageLayeringDialog, { version: { ...pngVersion, resultId: HEX }, models: modelsWith([browserMain, browserFal]), settings, base: BASE, userId: USER, onClose() {}, request: async () => { throw error; } }));
  fireEvent.click(screen.getByRole('button', { name: /AI 透明分层/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开始拆层' })); });
  assert.ok(screen.getByText(FAL_GUIDANCE));
  view.unmount();
  storeKey(browserMain, 'sk-main');
  const calls = [];
  render(React.createElement(ImageLayeringDialog, { version: { ...pngVersion, jobCandidateId: 1 }, run: { execution: { jobId: 'job' } }, models: modelsWith([browserMain]), settings, base: BASE, userId: USER, onClose() {}, request: async (base, payload) => { calls.push(payload); return { code: 0, mode: payload.mode, layeredDocument: decomposed, degradations: [], warnings: [] }; } }));
  fireEvent.click(screen.getByRole('button', { name: /抽离可编辑文字/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开始拆层' })); });
  await screen.findByRole('region', { name: '抽离可编辑文字' }, { timeout: 5000 });
  assert.deepEqual(calls[0], { jobId: 'job', candidateId: 1, mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-main' }, mode: 'text-extract' });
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
  assert.equal(screen.queryByRole('button', { name: /直接进画布/ }), null, 'a canvas layer is split, not reopened');
  storeKey(browserFal, 'fal-browser');
  fireEvent.click(screen.getByRole('button', { name: /AI 透明分层/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '拆分并替换图层' })); });
  await screen.findByText('fal down');
  assert.equal(applied, undefined, 'a failed split leaves the canvas as it was');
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
  assert.ok(screen.getByText('已选 1 个对象'));
  assert.equal(screen.getByRole('button', { name: '应用修改' }).disabled, true, 'an instruction is required');
  fireEvent.change(screen.getByRole('textbox', { name: '修改要求' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '应用修改' })); });
  await screen.findByText('修改结果为空，画布保持不变。');
  assert.equal(applied.length, 0);
  assert.deepEqual(calls[0], { svg, targetIds: [bar], instruction: '改成红色', mainRoute: { accessProvider: 'openai', modelId: 'text' }, apiKeys: { openai: 'sk-main' } });
  answer = async (base, payload) => ({ code: 0, svg: payload.svg.replace('#3366aa', '#cc0000'), patchedIds: payload.targetIds, summary: '柱子改为红色' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '应用修改' })); });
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
  let dialog = await screen.findByRole('dialog', { name: 'AI 修改所选对象' }, { timeout: 5000 });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '修改要求' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' })); });
  await within(dialog).findByText('Model returned invalid SVG');
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await waitFor(() => assert.equal(screen.queryByRole('dialog', { name: 'AI 修改所选对象' }), null));
  assert.equal(fill(), '#3366aa', 'failure and cancel keep the canvas');
  mode = 'ok';
  if (!screen.queryByRole('button', { name: 'AI 修改所选' })) select();
  fireEvent.click(screen.getByRole('button', { name: 'AI 修改所选' }));
  dialog = await screen.findByRole('dialog', { name: 'AI 修改所选对象' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '修改要求' }), { target: { value: '改成红色' } });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' })); });
  await waitFor(() => assert.equal(fill(), '#cc0000'));
  assert.ok(screen.getByText('柱子改为红色'));
  fireEvent.click(screen.getByRole('button', { name: '撤销' }));
  assert.equal(fill(), '#3366aa', 'the patch is one undo step');
});

test('the canvas export slot opens publication export with the layered canvas; AI tools need models', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { const body = JSON.parse(options.body); calls.push(body); return Response.json({ file: { filename: 'canvas.pdf', mimeType: 'application/pdf', base64: 'AA==' }, widthMm: 85, heightMm: 63.75, degradations: [] }); });
  t.mock.method(URL, 'createObjectURL', () => 'blob:test');
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', () => {});
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: layered, figureTools: { base: BASE, userId: USER } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: '图层 / 对象' }));
  fireEvent.click(screen.getByRole('button', { name: '图层：数据' }));
  fireEvent.click(screen.getByRole('button', { name: '选中整层：数据' }));
  assert.equal(screen.queryByRole('button', { name: 'AI 修改所选' }), null, 'no models, no AI patch');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '出版级导出' })); });
  const dialog = await screen.findByRole('dialog', { name: '出版级导出' }, { timeout: 5000 });
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '导出 PDF' })); });
  await within(dialog).findByText(/已下载 canvas\.pdf/);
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
  fireEvent.click(screen.getByRole('button', { name: '出版级导出' }));
  assert.deepEqual(opened, [{ kind: 'layers', version: 'p1', run: 'run' }, { kind: 'publication', version: 'p1', run: 'run' }]);
  view.unmount();
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied.push(text); } } });
  const svgVersion = { id: 's1', format: 'svg', url: 'data:image/svg+xml,<svg/>', vectorEngineUsed: 'mermaid', sourceCode: { language: 'mermaid', content: 'graph TD;A-->B' } };
  render(React.createElement(ResultWorkspace, { state: resultState('svg', svgVersion), dispatch() {}, renderFigureTool, renderSvgEditor: () => React.createElement('p', null, '画布') }));
  assert.equal(screen.queryByRole('button', { name: '出版级导出' }), null, 'the open SVG canvas has its own export');
  assert.equal(screen.queryByRole('button', { name: '图层编辑' }), null);
  assert.ok(await screen.findByText('Mermaid', {}, { timeout: 5000 }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制 Mermaid 源码' })); });
  assert.deepEqual(copied, ['graph TD;A-->B']);
  assert.ok(screen.getByText('已复制'));
  let downloaded;
  t.mock.method(URL, 'createObjectURL', () => 'blob:source');
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { downloaded = this.download; });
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
