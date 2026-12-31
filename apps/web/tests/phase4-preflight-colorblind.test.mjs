// Phase 4: color vision simulation on previews and the canvas, submission
// preflight (report, auto-fix preview, explicit apply / download) and its
// hand-off to publication export.
import { EntitlementProvider } from '../src/plus/EntitlementContext.jsx';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import fs from 'node:fs';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ColorblindPreviewControl, { COLORBLIND_LABELS, ColorblindPill } from '../src/components/ColorblindPreviewControl.jsx';
import FigurePreflightDialog, { autoFixOptions, preflightPayload } from '../src/components/FigurePreflightDialog.jsx';
import FigureViewport from '../src/workspace/FigureViewport.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import WorkspaceFigureTool from '../src/workspace/WorkspaceFigureTool.jsx';
import ResultWorkspace from '../src/workspace/ResultWorkspace.jsx';
import { widthChoice } from '../src/components/PublicationExportDialog.jsx';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';
import { COLORBLIND_MATRICES, simulateHex } from '../../../packages/api/src/colorblind.mjs';
import { JOURNALS, defaultJournalSelection } from '../../../packages/api/src/journal-rules.js';
import { chooseMenuOption, menuOptions } from './menu-helpers.mjs';

globalThis.FileReader = window.FileReader;
afterEach(cleanup);

const BASE = 'https://example.test', USER = 'owner', HEX = 'b'.repeat(64);
const wrap = content => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${content}</svg>`;
const layered = wrap('<g data-tuyan-layer="data" data-tuyan-layer-name="数据"><rect id="bar" x="40" y="100" width="30" height="160" fill="#3366aa"/></g>');
// CSS serialisation may quote the url; the id is what has to resolve.
const filterRef = value => value.match(/^url\("?#([\w-]+)"?\)$/)?.[1];
const fix = (kind, label, autoApplicable = true) => ({ id: `fix-${kind}`, kind, label, description: `${label}说明`, autoApplicable });
const summary = (extra = {}) => ({
  widthMm: 85, heightMm: 63.75,
  typography: { textCount: 4, minFontPt: 4.2, maxFontPt: 9, fontFamilies: ['Arial'], smallTextCount: 2, minRequiredPt: 5 },
  strokes: { strokedCount: 3, minStrokePt: 0.2, thinStrokeCount: 1, minRequiredPt: 0.25 },
  embeddedRasterMinDpi: null, panelLabels: { labels: ['a', 'B'], consistent: false }, hasWhiteBackground: false,
  colorblind: { status: 'fail', sampledColors: ['#d62728', '#2ca02c', '#1f77b4'], recommendedPalette: 'okabe_ito',
    confusablePairs: [{ a: '#d62728', b: '#2ca02c', cvd: 'deuteranopia', normalDeltaE: 61.34, simulatedDeltaE: 4.04 }] },
  checks: [
    { id: 'font', field: 'minFontPt', status: 'checked', text: '最小字号 ≥ 5 pt', requirement: '', sourceIds: [] },
    { id: 'stroke', field: 'minStrokePt', status: 'unmet', text: '线宽不足 0.25 pt', requirement: '', sourceIds: [] },
    { id: 'format', field: 'fileFormat', status: 'pending', text: '文件格式待确认', requirement: '', sourceIds: [] },
    { id: 'embed', field: 'fontEmbedding', status: 'uncheckable', text: '字体嵌入需人工核对', requirement: '', sourceIds: [] },
  ],
  ...extra,
});
const report = (extra = {}) => ({
  code: 0, journalSelection: null, ...summary(), notice: '预检结果仅供投稿前自查。',
  policy: [{ code: 'ai-disclosure', blocking: false, kind: 'note', text: '如使用 AI 生成图像，请按期刊要求声明。' }],
  fixes: [fix('scale-min-font', '放大过小文字'), fix('widen-thin-strokes', '加粗细线'), fix('flatten-white-background', '添加白色背景'),
    fix('export-tiff-300dpi', '导出 TIFF', false), fix('export-pdf-vector', '导出矢量 PDF', false), fix('switch-palette', '调整易混淆的颜色', false)],
  ...extra,
});

// ---- color vision simulation ---------------------------------------------
test('the color vision control renders a linearRGB feColorMatrix filter with a unique id per instance', () => {
  const changes = [];
  const view = render(React.createElement('div', null,
    React.createElement(ColorblindPreviewControl, { vision: null, onChange: value => changes.push(value) }),
    React.createElement(ColorblindPreviewControl, { vision: null, onChange() {} })));
  const filters = [...view.container.querySelectorAll('filter')];
  assert.equal(filters.length, 2);
  assert.notEqual(filters[0].id, filters[1].id);
  for (const filter of filters) {
    assert.match(filter.id, /^tuyan-cvd-[\w-]+$/, 'useId output is sanitised for url(#id)');
    assert.equal(filter.getAttribute('color-interpolation-filters'), 'linearRGB');
    const matrix = filter.querySelector('feColorMatrix');
    assert.equal(matrix.getAttribute('type'), 'matrix');
    assert.equal(matrix.getAttribute('values'), COLORBLIND_MATRICES.normal.join(' '));
  }
  const [control] = screen.getAllByRole('combobox', { name: '色觉模拟' });
  assert.deepEqual(menuOptions(control).map(option => option.textContent), ['正常色觉', '红色盲', '绿色盲', '蓝黄色盲', '全色盲']);
  chooseMenuOption(control, 'protanopia');
  assert.deepEqual(changes, [{ mode: 'protanopia', label: '红色盲', filter: `url(#${filters[0].id})` }]);
  view.rerender(React.createElement(ColorblindPreviewControl, { vision: changes[0], onChange: value => changes.push(value) }));
  assert.equal(view.container.querySelector('feColorMatrix').getAttribute('values'), COLORBLIND_MATRICES.protanopia.join(' '));
  chooseMenuOption(screen.getByRole('combobox', { name: '色觉模拟' }), 'normal');
  assert.equal(changes.at(-1), null, 'normal vision clears the simulation');
});

test('the simulation pill names the mode and returns to normal vision without starting a canvas drag', () => {
  let reset = 0, dragged = 0;
  const view = render(React.createElement('div', { onPointerDown: () => { dragged += 1; } },
    React.createElement(ColorblindPill, { vision: { mode: 'tritanopia', label: COLORBLIND_LABELS.tritanopia, filter: 'url(#x)' }, onReset: () => { reset += 1; } })));
  const pill = screen.getByRole('button', { name: '退出蓝黄色盲模拟' });
  assert.equal(pill.textContent, '蓝黄色盲模拟');
  fireEvent.pointerDown(pill); fireEvent.click(pill);
  assert.deepEqual({ reset, dragged }, { reset: 1, dragged: 0 });
  view.rerender(React.createElement(ColorblindPill, { vision: null, onReset() {} }));
  assert.equal(screen.queryByRole('button', { name: /模拟/ }), null);
});

test('a result preview simulates color vision on the image only and the pill restores it', async () => {
  const version = { id: 'figure', format: 'png', url: '/fixture.png', candidateLabel: 'A', groupNumber: 1, number: 1, origin: '生成', review: '未复审' };
  const view = render(React.createElement(FigureViewport, { version }));
  const image = screen.getByAltText('PNG · 第 1 次生成 · 候选 A · v1');
  Object.defineProperties(image, { naturalWidth: { configurable: true, value: 800 }, naturalHeight: { configurable: true, value: 600 } });
  fireEvent.load(image);
  const control = await screen.findByRole('combobox', { name: '色觉模拟' }, { timeout: 5000 });
  await waitFor(() => assert.equal(control.disabled, false));
  chooseMenuOption(control, 'deuteranopia');
  const id = view.container.querySelector('filter').id;
  await waitFor(() => assert.equal(filterRef(image.style.filter), id));
  assert.equal(view.container.querySelector('.tw-figure-scroll').style.filter, '', 'only the image is filtered');
  fireEvent.click(await screen.findByRole('button', { name: '退出绿色盲模拟' }));
  await waitFor(() => assert.equal(image.style.filter, ''));
  assert.equal(screen.queryByRole('button', { name: '退出绿色盲模拟' }), null);
});

test('the canvas simulates color vision on the document host only; the SVG itself is unchanged', async () => {
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: layered }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  const host = screen.getByTestId('svg-document-host');
  chooseMenuOption(screen.getByRole('combobox', { name: '色觉模拟' }), 'achromatopsia');
  await waitFor(() => assert.match(filterRef(host.style.filter) || '', /^tuyan-cvd-[\w-]+$/));
  assert.equal(document.getElementById(filterRef(host.style.filter)).tagName.toLowerCase(), 'filter', 'the filter id resolves');
  assert.equal(host.shadowRoot.querySelector('svg').getAttribute('filter'), null);
  assert.equal(host.shadowRoot.querySelector('#bar').getAttribute('fill'), '#3366aa');
  fireEvent.click(screen.getByRole('button', { name: '退出全色盲模拟' }));
  await waitFor(() => assert.equal(host.style.filter, ''));
});

// ---- request contract ----------------------------------------------------
test('preflight requests send either a journal selection carrying the width or a bare width, never journalId', () => {
  const journal = JOURNALS[0].id, other = JOURNALS[1].id;
  const selection = { ...defaultJournalSelection(journal), contentType: 'schematic' };
  assert.deepEqual(preflightPayload({ journalId: '', widthMm: 85, selection }), { widthMm: 85 });
  assert.deepEqual(preflightPayload({ journalId: journal, widthMm: 175, selection }), { journalSelection: { ...selection, widthMm: 175 } });
  const switched = preflightPayload({ journalId: other, widthMm: 85, selection });
  assert.deepEqual(switched, { journalSelection: { ...defaultJournalSelection(other), contentType: 'schematic', widthMm: 85 } });
  for (const payload of [switched, preflightPayload({ journalId: journal, widthMm: 85, selection: null })]) assert.equal(Object.hasOwn(payload, 'journalId'), false);
  const measured = report();
  assert.deepEqual(autoFixOptions(measured, ['scale-min-font', 'widen-thin-strokes', 'flatten-white-background']), { scaleMinFontPt: 5, minStrokePt: 0.25, whiteBackground: true });
  assert.deepEqual(autoFixOptions(measured, ['widen-thin-strokes']), { minStrokePt: 0.25 });
  assert.deepEqual(widthChoice(175), ['175', '120']);
  assert.deepEqual(widthChoice(120), ['custom', '120']);
  assert.deepEqual(widthChoice(900), ['custom', '900'], 'a 900 mm layout is valid');
});

test('the report shows metrics, simulated confusable pairs, check states, policy and notice', async () => {
  const journal = JOURNALS[0].id, selection = defaultJournalSelection(journal), doc = { schemaVersion: 1, width: 400, height: 300, layers: [] };
  const calls = [];
  const request = async (base, payload, options) => { calls.push({ base, payload, options }); return report(); };
  render(React.createElement(FigurePreflightDialog, { target: { layeredDocument: doc }, subject: '当前画布', defaults: { journalSelection: selection, widthMm: 175 }, base: BASE, userId: USER, request, onClose() {} }));
  const pairs = await screen.findByRole('list', { name: '易混淆颜色' }, { timeout: 5000 });
  assert.equal(calls.length, 1, 'the first check runs on open');
  assert.deepEqual(calls[0].payload, { source: { kind: 'layered', layeredDocument: doc }, journalSelection: { ...selection, widthMm: 175 }, checkMode: 'stage' });
  assert.equal(calls[0].base, BASE); assert.equal(calls[0].options.accountId, USER); assert.ok(calls[0].options.signal);
  assert.ok(document.querySelector('dl[aria-label="关键指标"]'));
  assert.ok(screen.getByText('85 × 63.8 mm'));
  assert.ok(screen.getByText('2 处 < 5 pt'));
  assert.ok(screen.getByText('1 处 < 0.25 pt'));
  assert.ok(screen.getByText('大小写不一'));
  assert.ok(within(screen.getByRole('region', { name: '色觉审计' })).getByText('未满足'));
  const simulated = [simulateHex('#d62728', 'deuteranopia'), simulateHex('#2ca02c', 'deuteranopia')];
  assert.ok(within(pairs).getByRole('img', { name: `绿色盲：${simulated.join('、')}` }));
  assert.ok(within(pairs).getByRole('img', { name: '原色：#d62728、#2ca02c' }));
  assert.ok(within(pairs).getByText('ΔE 61.3 → 4'));
  assert.ok(screen.getByRole('img', { name: /^Okabe–Ito 色板/ }));
  const checks = screen.getByRole('region', { name: '规范检查' });
  assert.deepEqual([...checks.querySelectorAll('li')].map(item => item.textContent),
    ['未满足线宽不足 0.25 pt', '待确认文件格式待确认', '提示如使用 AI 生成图像，请按期刊要求声明。', '人工核对字体嵌入需人工核对', '达标最小字号 ≥ 5 pt']);
  assert.ok(within(checks).getByLabelText('检查范围'));
  assert.equal(checks.querySelectorAll('details:not([open])').length, 2);
  // Back to the general rules: only the width is sent.
  fireEvent.click(screen.getByRole('button', { name: '换期刊试检' }));
  chooseMenuOption(screen.getByRole('combobox', { name: '期刊规则' }), '');
  assert.ok(screen.getByText('条件已变更，报告已过期'));
  assert.equal(screen.queryByRole('region', { name: '规范检查' }), null);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重新检查' })); });
  assert.deepEqual(calls[1].payload, { source: { kind: 'layered', layeredDocument: doc }, widthMm: 175 });
  chooseMenuOption(screen.getByRole('combobox', { name: '版面宽度' }), 'custom');
  fireEvent.change(screen.getByRole('spinbutton', { name: '自定义版面宽度（mm）' }), { target: { value: '5' } });
  assert.ok(screen.getByText('版面宽度需在 10–1000 mm 之间。'));
  assert.equal(screen.getByRole('button', { name: '重新检查' }).disabled, true);
});

test('preflight errors are mapped to readable messages and nothing is applied', async () => {
  const doc = { schemaVersion: 1, width: 1, height: 1, layers: [] };
  let applied = 0;
  render(React.createElement(FigurePreflightDialog, { target: { layeredDocument: doc }, base: BASE, userId: USER, onApply: () => { applied += 1; }, onClose() {},
    request: async () => { throw Object.assign(Error('Unauthorized'), { status: 401 }); } }));
  assert.ok(await screen.findByText('请先登录后再检查。', {}, { timeout: 5000 }));
  cleanup();
  render(React.createElement(FigurePreflightDialog, { target: { layeredDocument: doc }, base: BASE, userId: USER, onClose() {},
    request: async () => { throw Object.assign(Error('Too many'), { status: 429 }); } }));
  assert.ok(await screen.findByText('预检服务繁忙，请稍后再试。', {}, { timeout: 5000 }));
  assert.equal(applied, 0);
});

test('a saved SVG result previews the chosen fixes and downloads the fixed copy only on confirmation', async () => {
  const calls = [], files = [], applied = [];
  const fixedSvg = wrap('<rect width="400" height="300" fill="#ffffff"/>');
  const request = async (base, payload) => {
    calls.push(payload);
    return payload.autoFix ? { ...report(), appliedFixes: ['scale-min-font', 'widen-thin-strokes'], fixedSvg,
      afterSummary: summary({ typography: { ...summary().typography, minFontPt: 5, smallTextCount: 0 }, strokes: { ...summary().strokes, minStrokePt: 0.25, thinStrokeCount: 0 } }) } : report();
  };
  const version = { id: 's1', format: 'svg', resultId: HEX, candidateLabel: 'A', number: 2 };
  render(React.createElement(FigurePreflightDialog, { target: { version, run: null }, base: BASE, userId: USER, request, download: file => files.push(file), onApplySvg: svg => applied.push(svg), onClose() {} }));
  const fixes = await screen.findByRole('group', { name: '自动修复项目' }, { timeout: 5000 });
  assert.deepEqual(calls[0], { resultId: HEX, widthMm: 85 }, 'an account result is referenced, not uploaded');
  assert.deepEqual(within(fixes).getAllByRole('checkbox').map(box => box.checked), [true, true, true]);
  fireEvent.click(within(fixes).getByRole('checkbox', { name: /添加白色背景/ }));
  assert.equal(files.length, 0);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '预览修复' })); });
  const preview = await screen.findByRole('region', { name: '修复预览' });
  assert.deepEqual(calls[1], { resultId: HEX, widthMm: 85, autoFix: { scaleMinFontPt: 5, minStrokePt: 0.25 } });
  assert.ok(within(preview).getByText('修复副本：放大过小文字、加粗细线'));
  const rows = [...preview.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
  assert.deepEqual(rows.slice(0, 4), [['最小字号', '4.2 pt', '5 pt'], ['偏小文字', '2', '0'], ['最细线宽', '0.2 pt', '0.3 pt'], ['过细线条', '1', '0']]);
  assert.equal(files.length, 0, 'a preview never downloads by itself');
  assert.equal(within(preview).queryByRole('button', { name: '应用到画布' }), null, 'a saved result is never edited in place');
  await act(async () => { fireEvent.click(within(preview).getByRole('button', { name: '下载修复后 SVG' })); });
  await waitFor(() => assert.equal(files.length, 1));
  assert.equal(files[0].filename, 'Tuyan-A-v2-preflight.svg');
  assert.equal(files[0].mimeType, 'image/svg+xml');
  assert.equal(Buffer.from(files[0].base64, 'base64').toString(), fixedSvg);
  assert.deepEqual(applied, []);
  fireEvent.click(within(preview).getByRole('button', { name: '在画布中应用' }));
  assert.deepEqual(applied, [fixedSvg]);
});

test('PNG results list export fixes only; an export fix hands its format and width to publication export', async () => {
  const exports = [];
  const png = { id: 'p1', format: 'png', resultId: HEX, candidateLabel: 'A', number: 1 };
  render(React.createElement(FigurePreflightDialog, { target: { version: png, run: null }, base: BASE, userId: USER, onExport: (...args) => exports.push(args), onClose() {},
    request: async () => report({ widthMm: 175 }) }));
  const tiff = await screen.findByRole('button', { name: '导出 TIFF' }, { timeout: 5000 });
  assert.equal(screen.queryByRole('group', { name: '自动修复项目' }), null, 'PNG sources cannot be auto-fixed');
  assert.equal(screen.queryByRole('button', { name: '预览修复' }), null);
  fireEvent.click(tiff);
  fireEvent.click(screen.getByRole('button', { name: '导出矢量 PDF' }));
  const context = { journalSelection: null, checkMode: 'stage', dpi: 300, preserveNativePixels: true };
  assert.deepEqual(exports, [['tiff', 175, context], ['pdf', 175, context]]);
});

test('publication export opens with the handed-over TIFF format at 300 DPI and the width', async () => {
  const version = { id: 'p1', format: 'png', resultId: HEX, candidateLabel: 'A', number: 1 };
  render(React.createElement(EntitlementProvider,{tier:'plus'},React.createElement(WorkspaceFigureTool, { kind: 'publication', version, run: null, base: BASE, userId: USER, exportPreset: { format: 'tiff', widthMm: 175 }, onClose() {} })));
  assert.equal((await screen.findByRole('button', { name: /^TIFF/ })).getAttribute('aria-pressed'), 'true');
  assert.ok(screen.getByRole('button', { name: '导出 TIFF' }));
  assert.equal(screen.getByRole('combobox', { name: 'DPI' }).value, '300');
  assert.equal(screen.getByRole('combobox', { name: '版面宽度' }).value, '175');
  cleanup();
  render(React.createElement(EntitlementProvider,{tier:'plus'},React.createElement(WorkspaceFigureTool, { kind: 'publication', version, run: null, base: BASE, userId: USER, defaults: { widthMm: 120 }, onClose() {} })));
  assert.equal(screen.getByRole('button', { name: /^PDF/ }).getAttribute('aria-pressed'), 'true');
  assert.equal(screen.getByRole('combobox', { name: '版面宽度' }).value, 'custom', 'a project width preselects the custom width');
  assert.equal(screen.getByRole('spinbutton', { name: '自定义版面宽度（mm）' }).value, '120');
});

// ---- canvas and result entry points -------------------------------------
test('the canvas preflight previews a fix and applies it only on confirmation, as one undo step', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    assert.equal(body.action, 'preflightFigure');
    assert.equal(options.headers['X-Tuyan-Figure-Export'], '1');
    assert.equal(options.headers['X-Workspace-Account'], USER);
    if (!body.autoFix) return Response.json(report({ ...(bodies.length > 1 && { checks: [] }), fixes: [fix('scale-min-font', '放大过小文字'), fix('export-pdf-vector', '导出矢量 PDF', false)] }));
    const fixedLayeredDocument = JSON.parse(JSON.stringify(body.source.layeredDocument).replaceAll('#3366aa', '#cc0000'));
    return Response.json({ ...report(), appliedFixes: ['scale-min-font'], fixedLayeredDocument, afterSummary: summary() });
  });
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: layered, figureTools: { base: BASE, userId: USER, defaults: { widthMm: 85 } } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  const fill = () => screen.getByTestId('svg-document-host').shadowRoot.querySelector('#bar').getAttribute('fill');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '投稿预检' })); });
  const dialog = await screen.findByRole('dialog', { name: '投稿预检' }, { timeout: 5000 });
  await within(dialog).findByRole('button', { name: '预览修复' }, { timeout: 5000 });
  assert.equal(bodies[0].source.kind, 'layered');
  assert.equal(bodies[0].widthMm, 85);
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '预览修复' })); });
  const apply = await within(dialog).findByRole('button', { name: '应用到画布' });
  assert.deepEqual(bodies[1].autoFix, { scaleMinFontPt: 5 });
  assert.equal(fill(), '#3366aa', 'the preview leaves the canvas unchanged');
  await act(async () => { fireEvent.click(apply); });
  assert.ok(await within(dialog).findByText(/未满足 1 → 0/));
  assert.equal(document.activeElement.className, 'tw-preflight-summary');
  assert.equal(bodies.length, 3);
  assert.ok(JSON.stringify(bodies[2].source).includes('#cc0000'));
  await waitFor(() => assert.equal(fill(), '#cc0000'));
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭投稿预检' }));
  await waitFor(() => assert.ok(!screen.queryByRole('dialog', { name: '投稿预检' })));
  assert.ok(screen.getByText('已应用投稿预检修复，可撤销'));
  await act(async()=>{fireEvent.click(screen.getByRole('button', { name: '撤销' }));});
  assert.equal(fill(), '#3366aa', 'the applied fix is one undo step');
});

test('a canvas export fix opens publication export with the vector PDF preselected', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(report({ widthMm: 175, fixes: [fix('export-pdf-vector', '导出矢量 PDF', false)] })));
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: layered, figureTools: { base: BASE, userId: USER } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '投稿预检' })); });
  const handOff = await screen.findByRole('button', { name: '导出矢量 PDF' }, { timeout: 5000 });
  await act(async () => { fireEvent.click(handOff); });
  const dialog = await screen.findByRole('dialog', { name: '出版级导出' }, { timeout: 5000 });
  assert.equal(within(dialog).getByRole('button', { name: /^PDF/ }).getAttribute('aria-pressed'), 'true');
  assert.equal(within(dialog).getByRole('combobox', { name: '版面宽度' }).value, '175');
  assert.equal(screen.queryByRole('dialog', { name: '投稿预检' }), null);
  fireEvent.click(within(dialog).getByRole('button', { name: '返回预检' }));
  assert.ok(await screen.findByRole('dialog', { name: '投稿预检' }));
  assert.equal(screen.getByRole('combobox', { name: '版面宽度' }).value, '175');
});

function resultState(path, version) {
  let state = newWorkspace('task');
  for (const action of [{ type: 'SET_PATH', path }, { type: 'EDIT_DRAFT', patch: { text: 'Figure' } }, { type: 'BEGIN', runId: 'run', execution: { jobId: 'job' } }, { type: 'ACCEPT', runId: 'run' },
    { type: 'RESULT', runId: 'run', candidateId: 'a', version }, { type: 'FINISH', runId: 'run' }]) state = workspaceReducer(state, action);
  return state;
}

test('results open preflight beside publication export and hand an export fix over to it', async () => {
  const opened = [];
  let handOff;
  const renderFigureTool = (kind, version, run, onClose, options) => {
    handOff = options.onExport;
    const entry = { kind, preset: options.exportPreset };
    if (JSON.stringify(opened.at(-1)) !== JSON.stringify(entry)) opened.push(entry);
    return React.createElement('p', { role: 'note' }, kind);
  };
  const view = render(React.createElement(ResultWorkspace, { state: resultState('png', { id: 'p1', format: 'png', url: 'data:image/png;base64,AA==', jobCandidateId: 0 }), dispatch() {}, renderFigureTool }));
  const buttons = [...view.container.querySelectorAll('button')].map(button => button.getAttribute('aria-label'));
  assert.equal(buttons.indexOf('投稿预检') + 1, buttons.indexOf('导出 / 下载'), 'preflight sits right before the export menu');
  fireEvent.click(screen.getByRole('button', { name: '投稿预检' }));
  act(() => handOff('tiff', 175));
  assert.deepEqual(opened, [{ kind: 'preflight', preset: null }, { kind: 'publication', preset: { format: 'tiff', widthMm: 175 } }]);
  const another = resultState('png', { id: 'p2', format: 'png', url: 'data:image/png;base64,AA==', jobCandidateId: 1 });
  view.rerender(React.createElement(ResultWorkspace, { state: another, dispatch() {}, renderFigureTool }));
  assert.equal(screen.queryByRole('note'), null, 'switching versions dismisses the old report and export');
  fireEvent.click(screen.getByRole('button', { name: '导出 / 下载' }));
  fireEvent.click(screen.getByRole('button', { name: '出版级导出' }));
  assert.deepEqual(opened.at(-1), { kind: 'publication', preset: null }, 'the new version does not inherit a trial export');
  view.unmount();
  const svgVersion = { id: 's1', format: 'svg', url: 'data:image/svg+xml,<svg/>' };
  render(React.createElement(ResultWorkspace, { state: resultState('svg', svgVersion), dispatch() {}, renderFigureTool, renderSvgEditor: () => React.createElement('p', null, '画布') }));
  assert.equal(screen.queryByRole('button', { name: '投稿预检' }), null, 'the open SVG canvas has its own preflight');
});

test('first-screen modules import @paperbanana/api sources directly, keeping preflight and color models lazy', () => {
  // The package barrel re-exports colorblind.mjs, whose top-level code would
  // otherwise be bundled into the first screen with every barrel importer.
  for (const file of ['src/lib/sharedBackendHealth.js', 'src/hooks/useBackendRegistry.js', 'src/hooks/useTokenDance.js',
    'src/workspace/workspaceOptimization.js', 'src/workspace/HomeTemplateCarousel.jsx', 'src/workspace/WorkspacePages.jsx']) {
    assert.doesNotMatch(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /from ['"]@paperbanana\/api['"]/, file);
  }
  for (const file of ['src/workspace/WorkspaceFigureTool.jsx', 'src/workspace/WorkspaceSvgEditor.jsx']) {
    assert.match(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), /lazyWithRetry\(\s*\(\)\s*=>\s*import\('\.\.\/components\/FigurePreflightDialog\.jsx'\)\)/, file);
  }
  const viewport = fs.readFileSync(new URL('../src/workspace/FigureViewport.jsx', import.meta.url), 'utf8');
  assert.match(viewport, /import\('\.\.\/components\/ColorblindPreviewControl\.jsx'\)/);
  assert.doesNotMatch(viewport, /^import .*ColorblindPreviewControl/m);
});

test('publication and preflight both inherit canvas millimetres, which take precedence over the task width',async t=>{
  const bodies=[];
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const b=JSON.parse(options.body);bodies.push(b);
    return Response.json(report({widthMm:b.widthMm}));
  });
  for(const widthMm of [undefined,120]){
    const initialSvg=layered.replace('<svg ','<svg width="183mm" height="137.25mm" ');
    const view=render(React.createElement(WorkspaceSvgEditor,{standalone:true,initialSvg,figureTools:{base:BASE,userId:USER,defaults:{widthMm}}}));
    await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:5000});
    for(const name of ['出版级导出','投稿预检']){
      await act(async()=>{fireEvent.click(screen.getByRole('button',{name}));});
      const dialog=await screen.findByRole('dialog',{name},{timeout:5000});
      const input=within(dialog).getByRole('spinbutton',{name:/自定义版面宽度/});
      assert.equal(input.value,'183');
      if(name==='投稿预检'){
        await waitFor(()=>assert.equal(bodies.at(-1)?.widthMm,183));
        assert.equal(bodies.at(-1).source.layeredDocument.width,183);
      }
      fireEvent.click(within(dialog).getByRole('button',{name:'关闭'+name}));
    }
    view.unmount();
  }
});

test('a preflight fix cannot silently change protected data geometry or locked content',async t=>{
  let lock=false;
  const confirm=t.mock.method(window,'confirm',()=>false);
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const body=JSON.parse(options.body);
    if(!body.autoFix)return Response.json(report({fixes:[fix('scale-min-font','放大过小文字')]}));
    const fixedLayeredDocument=structuredClone(body.source.layeredDocument);
    const l=fixedLayeredDocument.layers[0];
    l.svgContent=l.svgContent.replace('<rect ','<rect transform="translate(9 0)" ');
    return Response.json({...report(),appliedFixes:['scale-min-font'],fixedLayeredDocument,afterSummary:summary()});
  });
  for(lock of [false,true]){
    const view=render(React.createElement(WorkspaceSvgEditor,{standalone:true,initialSvg:lock?layered.replace('<g ','<g data-tuyan-locked="true" '):layered,dataProtected:true,figureTools:{base:BASE,userId:USER}}));
    await screen.findByLabelText('SVG 直接编辑画布');
    fireEvent.click(screen.getByRole('button',{name:'投稿预检'}));
    const dialog=await screen.findByRole('dialog',{name:'投稿预检'});
    const preview=await within(dialog).findByRole('button',{name:'预览修复'});
    await act(async()=>{fireEvent.click(preview);});
    const apply=await within(dialog).findByRole('button',{name:'应用到画布'});
    await act(async()=>{fireEvent.click(apply);});
    await within(dialog).findByText(lock?/锁定/:/数据编码几何/);
    assert.equal(screen.getByTestId('svg-document-host').shadowRoot.querySelector('rect').hasAttribute('transform'),false);
    assert.equal(confirm.mock.callCount(),1,'the locked target is blocked before geometry confirmation');
    view.unmount();
  }
});

test('publication overlap checks and newly colliding labels are visible before applying enlarged text',async()=>{
 const collision='“H₂O”和“Ca²⁺”可能重叠';
 const check={id:'publication-text-overlap',status:'pending',text:'请核对新增的文字重叠',field:'text',requirement:'',sourceIds:[]};
 const request=async(_,payload)=>payload.autoFix?report({
   fixedSvg:layered,appliedFixes:['scale-min-font'],
   afterSummary:summary({checks:[check],textOverlapWarnings:[collision,collision]}),
 }):report({checks:[{...check,text:'当前文字间距偏小'}]});
 const files=[];
 render(React.createElement(FigurePreflightDialog,{target:{version:{id:'v',format:'svg',resultId:HEX},run:null},request,
   base:BASE,userId:USER,download:file=>files.push(file),onClose(){}}));
 await screen.findByText('当前文字间距偏小');
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'预览修复'})));
 const preview=await screen.findByRole('region',{name:'修复预览'});
 const warning=within(preview).getByRole('alert');
 assert.ok(within(warning).getByText('放大字号后可能出现文字重叠'));
 assert.ok(within(warning).getByText(check.text));
 assert.equal(within(warning).getAllByText(collision).length,1);
 assert.equal(files.length,0);
});

test('switching stage and purpose invalidates the report; export carries the trial scope and preserves frozen input', async () => {
  const frozen = { ...defaultJournalSelection('nature'), stage: 'initial', purpose: 'main' };
  const requests = [], exports = [], palettes = [], modes = [];
  const request = async (_, payload) => {
    requests.push(payload);
    return report({ journalSelection: payload.journalSelection, widthMm: payload.journalSelection.widthMm,
      resolvedSpecs: { sourceStages: { font: 'production' }, font: { minPt: 5, families: ['Arial'] } } });
  };
  render(React.createElement(FigurePreflightDialog, {
    target: { layeredDocument: { schemaVersion: 1, width: 800, height: 600, layers: [] } }, request, base: BASE,
    defaults: { journalSelection: frozen }, userId: USER, onClose() {}, onPalette: id => palettes.push(id),
    onVision: mode => modes.push(mode), onExport: (...args) => exports.push(args),
  }));
  fireEvent.click(await screen.findByRole('button', { name: /模拟绿色盲/ }));
  fireEvent.click(screen.getByRole('button', { name: /一键换色板/ }));
  assert.deepEqual(modes, ['deuteranopia']);
  assert.deepEqual(palettes, ['okabe_ito']);
  assert.ok(screen.getByText('终稿参考'));
  fireEvent.click(screen.getByRole('button', { name: '按终稿制作标准' }));
  assert.equal(screen.queryByRole('button', { name: '出版级导出' }), null);
  chooseMenuOption(screen.getByRole('combobox', { name: '投稿阶段' }), 'revision');
  chooseMenuOption(screen.getByRole('combobox', { name: '图件用途' }), 'supplementary');
  assert.equal(requests.length, 1);
  assert.ok(screen.getByText('条件已变更，报告已过期'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重新检查' })); });
  fireEvent.click(screen.getByRole('button', { name: '出版级导出' }));
  const next = { ...frozen, stage: 'revision', purpose: 'supplementary' };
  assert.deepEqual(requests[1].journalSelection, next);
  assert.equal(requests[1].checkMode, 'production-target');
  assert.equal(exports[0][1], 89);
  assert.deepEqual(exports[0][2], { journalSelection: next, checkMode: 'production-target', dpi: 300, preserveNativePixels: false });
  assert.deepEqual(frozen, defaultJournalSelection('nature'));
});

test('the canvas passes its millimeter width to preflight and export, preserving it on return', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const payload = JSON.parse(options.body);
    sent.push(payload);
    return Response.json(report({ widthMm: payload.journalSelection.widthMm, journalSelection: payload.journalSelection }));
  });
  const defaults = { widthMm: 89, journalSelection: defaultJournalSelection('nature') };
  const svg = layered.replace('<svg ', '<svg width="123mm" height="92.25mm" ');
  render(React.createElement(WorkspaceSvgEditor, { standalone: true, initialSvg: svg, figureTools: { base: BASE, userId: USER, defaults } }));
  await screen.findByLabelText('SVG 直接编辑画布', {}, { timeout: 5000 });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '投稿预检' })); });
  const dialog = await screen.findByRole('dialog', { name: '投稿预检' }, { timeout: 5000 });
  const forward = await within(dialog).findByRole('button', { name: '导出矢量 PDF' });
  assert.equal(sent[0].journalSelection.widthMm, 123);
  fireEvent.click(forward);
  const pub = await screen.findByRole('dialog', { name: '出版级导出' });
  const width = within(pub).getByRole('spinbutton', { name: '自定义版面宽度（mm）' });
  assert.equal(width.value, '123');
  fireEvent.change(width, { target: { value: '111' } });
  fireEvent.click(within(pub).getByRole('button', { name: '返回预检' }));
  await waitFor(() => assert.equal(sent.length, 2));
  assert.deepEqual(sent[1].journalSelection, { ...defaults.journalSelection, widthMm: 111 });
  assert.equal(defaults.journalSelection.widthMm, 89);
});
