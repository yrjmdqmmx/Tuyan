import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import DslRecompilePanel from '../src/components/DslRecompilePanel.jsx';
import AiPatchPreviewCard, { localPatchOperations } from '../src/components/AiPatchPreviewCard.jsx';
import { parseSvg, historyChange, historyStep, svgHistory } from '../src/lib/svgDocument.js';

afterEach(cleanup);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect data-tuyan-id="bar" x="8" width="20" height="40" fill="red"/><circle data-tuyan-id="point" cx="64" cy="30" r="5"/><text data-tuyan-id="label" x="8" y="80">A</text></svg>';
const next = svg.replace('red', 'blue');
const dot = 'digraph { A -> B }';
const button = name => screen.getByRole('button', { name });
const input = () => screen.getByRole('textbox');
const compile = () => fireEvent.click(button('编译预览'));
const edit = value => fireEvent.change(input(), { target: { value } });
const dsl = props => React.createElement(DslRecompilePanel, { engine: 'dot', content: dot, ...props });
const patchCard = props => React.createElement(AiPatchPreviewCard, { beforeSvg: svg, afterSvg: next, ...props });
const apply = () => button('应用到画布（可撤销）');
const choose = (name, option) => {
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(screen.getByRole('option', { name: option }));
};

for (const [language, draft] of [['elk-json', '{"children":[],"edges":[]}'], ['dot', 'graph { A -- B }'], ['smiles', 'C1CCCCC1']]) {
  test(`${language}: preview only on request, save parsed SVG and edited source as a separate version`, async () => {
    const calls = [], saves = [];
    const { container } = render(dsl({
      sourceCode: { language, content: 'initial' },
      onCompile: request => { calls.push(request); return { svg, hash: 'fixture', sourceCode: { language: 'python' } }; },
      onSaveVersion: version => saves.push(version),
    }));
    assert.equal(input().readOnly, false);
    assert.equal(screen.queryByRole('button', { name: '存为新版本' }), null);
    edit(draft);
    assert.deepEqual(calls, []);
    compile();
    const preview = await screen.findByRole('img', { name: '编译预览' });
    assert.deepEqual(calls, [{ engine: language, content: draft }]);
    assert.equal(decodeURIComponent(preview.src.split(',')[1]), parseSvg(svg).svg);
    assert.equal(container.querySelector('svg [data-tuyan-id]'), null, 'no untrusted markup in the document');
    assert.match(screen.getByRole('status').textContent, /独立新版本.*原手工画布稿.*不会覆盖/);
    assert.equal(saves.length, 0);
    fireEvent.click(button('存为新版本'));
    assert.ok((await screen.findByRole('button', { name: '已保存' })).disabled);
    assert.deepEqual(saves, [{ svg: parseSvg(svg).svg, hash: 'fixture', sourceCode: { language, content: draft } }]);
    edit(draft + ' ');
    assert.equal(screen.queryByRole('img', { name: '编译预览' }), null);
    assert.equal(screen.queryByRole('button', { name: '存为新版本' }), null);
  });
}

test('Python is read-only even with a conflicting engine, can be copied and downloaded, never sent to compile', async t => {
  let called = 0, copied = '', filename = '';
  const content = 'print("local source")';
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text; } } });
  t.after(() => { if (original) Object.defineProperty(navigator, 'clipboard', original); else delete navigator.clipboard; });
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { filename = this.download; });
  const { rerender } = render(dsl({ sourceCode: { language: 'python', content, filename: '../plot.py' }, onCompile: () => called++ }));
  assert.ok(input().readOnly);
  assert.ok(screen.getByText(/列映射或重新生成/));
  assert.equal(screen.queryByRole('button', { name: '编译预览' }), null);
  fireEvent.keyDown(input(), { key: 'Enter', ctrlKey: true });
  fireEvent.click(button('复制源码'));
  await screen.findByRole('button', { name: '已复制源码' });
  assert.equal(copied, content);
  fireEvent.click(button('下载源码'));
  assert.equal(filename, 'plot.py');
  for (const engine of ['python', 'mermaid', 'tikz', 'graphviz', 'javascript', 'unknown']) {
    rerender(dsl({ engine, onCompile: () => called++ }));
    assert.ok(input().readOnly);
    fireEvent.keyDown(input(), { key: 'Enter', metaKey: true });
    assert.equal(screen.queryByRole('button', { name: '编译预览' }), null);
  }
  assert.equal(called, 0);
});

test('draft revision rejects late success and late errors, even when editing back to the same text', async () => {
  const pending = [];
  const onCompile = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const { rerender } = render(dsl({ onCompile }));
  compile();
  assert.ok(button('正在编译…').disabled);
  edit('graph { A -- B }');
  compile();
  edit(dot);
  fireEvent.keyDown(input(), { key: 'Enter', metaKey: true });
  await act(async () => pending[2].resolve(next));
  await act(async () => pending[0].resolve(svg));
  await act(async () => pending[1].reject(Error('旧错误')));
  assert.match(decodeURIComponent(screen.getByRole('img').src), /blue/);
  assert.equal(screen.queryByRole('alert'), null);
  rerender(dsl({ engine: 'python', onCompile }));
  assert.ok(input().readOnly);
  assert.equal(screen.queryByRole('img'), null);
  assert.equal(screen.queryByRole('button', { name: '存为新版本' }), null);
});

test('reports compile lines, short-circuits invalid JSON, handles size limits and recovers from save errors', async () => {
  const attempts = [
    () => { throw Object.assign(Error('边定义不完整'), { lineNumber: 4 }); },
    () => ({ error: { line: 8, message: '缺少节点' } }),
    () => ({ svg }),
  ];
  render(dsl({ engine: 'elk-json', content: '{', onCompile: () => attempts.shift()(), onSaveVersion: () => { throw Error('空间不足'); } }));
  compile();
  await screen.findByRole('alert');
  assert.equal(attempts.length, 3);
  for (const content of ['中'.repeat(16001), '\n'.repeat(500) + '{}']) {
    edit(content);
    assert.ok(button('编译预览').disabled);
    assert.match(screen.getByRole('alert').textContent, /48,000.*500/);
  }
  edit('{}');
  for (const message of [/第 4 行.*边定义不完整/, /第 8 行.*缺少节点/]) {
    compile();
    assert.match((await screen.findByRole('alert')).textContent, message);
    assert.equal(screen.queryByRole('img'), null);
  }
  compile();
  fireEvent.click(await screen.findByRole('button', { name: '存为新版本' }));
  assert.match((await screen.findByRole('alert')).textContent, /空间不足/);
  assert.ok(!button('存为新版本').disabled);
});

test('both previews reject script, event, external image and malformed SVG before any write', async () => {
  const writes = [];
  for (const unsafe of [
    svg.replace('</svg>', '<script>alert(1)</script></svg>'),
    svg.replace('<rect', '<rect onload="alert(1)"'),
    svg.replace('</svg>', '<image href="https://example.invalid/tracker"/></svg>'),
    '<svg/>',
  ]) {
    const { unmount } = render(dsl({ onCompile: () => ({ svg: unsafe }), onSaveVersion: v => writes.push(v) }));
    compile();
    await screen.findByRole('alert');
    assert.equal(screen.queryByRole('img'), null);
    assert.equal(screen.queryByRole('button', { name: '存为新版本' }), null);
    unmount();
    const card = render(patchCard({ afterSvg: unsafe, onApply: v => writes.push(v) }));
    assert.ok(apply().disabled);
    assert.ok(screen.getByRole('alert'));
    assert.equal(screen.queryByRole('img'), null);
    card.unmount();
  }
  assert.deepEqual(writes, []);
});

test('local style, shared palette and alignment dispatch exact deterministic operations without AI', async () => {
  const calls = [];
  render(React.createElement(AiPatchPreviewCard, {
    svg, targetIds: ['bar', 'point', 'label'], bboxes: { label: { x: 8, y: 68, width: 10, height: 12, ignored: true } },
    onLocalOps: ops => calls.push(ops),
  }));
  assert.ok(screen.getByText('零模型费'));
  assert.equal(screen.queryByRole('region', { name: 'AI 修改预览' }), null);
  assert.equal(calls.length, 0);
  await act(async () => { fireEvent.click(button('统一样式')); });
  assert.deepEqual(calls[0], [
    { op: 'setStrokeWidth', targetId: 'bar', value: 1.5 },
    { op: 'setStrokeWidth', targetId: 'point', value: 1.5 },
    { op: 'setTypography', targetId: 'label', fontFamily: 'Arial' },
  ]);
  choose('期刊色板', /^Okabe-Ito/);
  await act(async () => { fireEvent.click(button('换期刊色板')); });
  assert.deepEqual(calls[1], [{ op: 'applyPalette', targetIds: ['bar', 'point', 'label'], palette: 'okabe_ito', property: 'fill' }]);
  choose('对齐方式', '底部对齐');
  await act(async () => { fireEvent.click(button('对齐')); });
  assert.deepEqual(calls[2], [{
    op: 'alignElements', targetIds: ['bar', 'point', 'label'], align: 'bottom',
    bboxes: { bar: { x: 8, y: 0, width: 20, height: 40 }, point: { x: 59, y: 25, width: 10, height: 10 }, label: { x: 8, y: 68, width: 10, height: 12 } },
  }]);
});

test('local operations preserve open strokes, reject invalid selections, unknown bounds, transformations and locks', () => {
  const source = svg.replace('</svg>', '<line data-tuyan-id="edge" x2="45" stroke="red"/></svg>');
  assert.deepEqual(localPatchOperations('palette', { svg: source, targetIds: ['bar', 'edge', 'edge'], palette: 'nature' }), [
    { op: 'applyPalette', property: 'fill', targetIds: ['bar'], palette: 'nature' },
    { op: 'applyPalette', property: 'stroke', targetIds: ['edge'], palette: 'nature' },
  ]);
  const align = { svg, targetIds: ['bar', 'point'], align: 'left' };
  assert.throws(() => localPatchOperations('align', { ...align, targetIds: ['bar', 'label'] }), /边界/);
  assert.throws(() => localPatchOperations('align', { ...align, svg: svg.replace('<circle', '<circle transform="rotate(30)"') }), /边界/);
  assert.throws(() => localPatchOperations('align', { ...align, bboxes: { bar: { x: NaN, y: 1, width: 2, height: 3 } } }), /边界/);
  assert.throws(() => localPatchOperations('style', { svg, targetIds: ['missing'] }), /已不在/);
  assert.throws(() => localPatchOperations('style', { ...align, svg: svg.replace('<rect', '<rect data-tuyan-locked="true"') }), /锁定/);
  assert.throws(() => localPatchOperations('palette', { ...align, palette: 'unavailable' }), /色板/);
});

test('patch response shows sanitized comparison and changed count, applies only on confirmation with a single undo step', async () => {
  const summary = '将柱形填充改为蓝色';
  let history = svgHistory(svg), applied = 0;
  render(React.createElement(AiPatchPreviewCard, {
    svg, patch: { svg: next, summary, patchedIds: ['bar'] },
    onApply: (source, description) => {
      assert.equal(description, summary);
      history = historyChange(history, source);
      applied++;
    },
  }));
  assert.ok(screen.getByText('1 个对象变更'));
  assert.ok(screen.getByText(summary));
  assert.match(decodeURIComponent(screen.getByRole('img', { name: '修改前' }).src), /red/);
  assert.match(decodeURIComponent(screen.getByRole('img', { name: '修改后' }).src), /blue/);
  assert.equal(applied, 0);
  await act(async () => { fireEvent.click(apply()); });
  assert.equal(applied, 1);
  assert.equal(history.present, parseSvg(next).svg);
  assert.equal(historyStep(history, 'undo').present, svg);
  assert.equal(screen.queryByRole('button', { name: /应用到画布/ }), null);
});

test('discard never applies; a failed apply keeps the preview for retry and suppresses duplicates while busy', async () => {
  let discard = 0, calls = 0, fail;
  render(patchCard({
    onDiscard: () => discard++,
    onApply: () => { calls++; return new Promise((_, reject) => { fail = reject; }); },
  }));
  assert.ok(screen.getByText('1 个对象变更'));
  fireEvent.click(apply());
  assert.ok(apply().disabled && button('放弃').disabled);
  fireEvent.click(apply());
  await act(async () => fail(Error('版本冲突')));
  assert.match(screen.getByRole('alert').textContent, /版本冲突/);
  assert.ok(!apply().disabled);
  await act(async () => { fireEvent.click(button('放弃')); });
  assert.equal(discard, 1);
  assert.equal(calls, 1);
  assert.equal(screen.queryByRole('img'), null);
});

test('read-only, stale revisions, hidden layers and data geometry protection cannot be bypassed by previews', () => {
  const props = { targetIds: ['bar', 'point'], onApply: assert.fail, onLocalOps: assert.fail };
  const { rerender } = render(patchCard({ ...props, readOnly: true }));
  assert.ok(apply().disabled && button('统一样式').disabled && button('对齐').disabled);
  rerender(patchCard({ ...props, revision: 2, baseRevision: 1 }));
  assert.ok(apply().disabled);
  assert.match(screen.getByRole('alert').textContent, /画布已变化/);
  const hidden = svg.replace('<rect', '<rect data-tuyan-hidden="true"');
  rerender(patchCard({ ...props, beforeSvg: hidden, afterSvg: hidden.replace('red', 'blue') }));
  assert.ok(apply().disabled);
  assert.match(screen.getByRole('alert').textContent, /锁定或隐藏/);
  rerender(patchCard({ ...props, dataProtected: true, afterSvg: svg.replace('width="20"', 'width="30"') }));
  assert.ok(apply().disabled && button('对齐').disabled);
  assert.match(screen.getByRole('alert').textContent, /几何受保护/);
  rerender(patchCard({ ...props, dataProtected: true }));
  assert.ok(!apply().disabled && !button('统一样式').disabled);
});

test('a version switch resets identical source drafts; explicit Python source wins over editable fallback props', async () => {
  const props = { onCompile: () => svg, onSaveVersion: assert.fail };
  const { rerender } = render(dsl({ ...props, versionId: 'v1' }));
  edit('graph { A -- B }');
  compile();
  await screen.findByRole('button', { name: '存为新版本' });
  rerender(dsl({ ...props, versionId: 'v2' }));
  assert.equal(input().value, dot);
  assert.equal(screen.queryByRole('img'), null);
  assert.equal(screen.queryByRole('button', { name: '存为新版本' }), null);
  const sourceCode = { language: 'python', content: 'print(1)' };
  rerender(dsl({ sourceCode, source: { language: 'dot', content: dot }, onCompile: assert.fail }));
  assert.ok(input().readOnly);
  assert.equal(input().value, sourceCode.content);
  assert.equal(screen.queryByRole('button', { name: '编译预览' }), null);
});

test('a proposal pins its original document and revision while the live canvas changes', async () => {
  const card = (current, revision, patch) => React.createElement(AiPatchPreviewCard, {
    svg: current, revision, patch, onApply: assert.fail,
  });
  const response = { svg: next, patchedIds: ['bar'] };
  const { rerender } = render(card(svg, 1, response));
  assert.ok(!apply().disabled);
  rerender(card(svg.replace('red', 'green'), 2, response));
  assert.match(decodeURIComponent(screen.getByRole('img', { name: '修改前' }).src), /red/);
  assert.match(screen.getByRole('alert').textContent, /画布已变化/);
  assert.ok(apply().disabled);
  rerender(card(svg, 3, response));
  assert.ok(apply().disabled, 'undoing to the same bytes does not restore a stale proposal');
  await act(async () => { fireEvent.click(button('放弃')); });
  rerender(card(svg, 3, null));
  rerender(card(svg, 3, response));
  assert.ok(!apply().disabled, 'an explicitly renewed proposal can be reviewed again');
});

test('the preview counts actual edits, independently of claimed targets, and rejects no-op patches', () => {
  const { rerender } = render(patchCard({ afterSvg: next.replace('>A</text>', '>B</text>'), patchedIds: ['bar'], onApply: assert.fail }));
  assert.ok(screen.getByText('2 个对象变更'));
  rerender(patchCard({ afterSvg: svg, patchedIds: ['bar'], onApply: assert.fail }));
  assert.match(screen.getByRole('alert').textContent, /没有修改/);
  assert.ok(apply().disabled);
});
