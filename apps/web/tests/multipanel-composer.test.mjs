import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MultiPanelComposerDialog from '../src/components/MultiPanelComposerDialog.jsx';

afterEach(cleanup);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="2"/></svg>';
const items = [
  { id: 'one', format: 'SVG', title: '组织图', width: 400, height: 300, svg },
  { id: 'two', format: 'png', title: '显微图', widthPx: 900, heightPx: 700, thumbnailUrl: '/thumb.png' },
  ...Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: `图件 ${i}`, format: 'svg' })),
];
const defaultProps = {
  project: { id: 'p1', title: '细胞研究', widthMm: 120 },
  items, onCompose: async () => ({ svg }), onClose() {},
};
const component = props => React.createElement(MultiPanelComposerDialog, { ...defaultProps, ...props });
const button = name => screen.getByRole('button', { name });
const check = name => screen.getByRole('checkbox', { name });
const select = (name, option) => {
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(screen.getByRole('option', { name: option }));
};
function pickTwo() {
  fireEvent.click(check('组织图'));
  fireEvent.click(check('显微图'));
}

test('mix SVG and PNG, reorder labels and send original references, confirm a validated result once', async () => {
  const calls = [], saves = [], result = { svg, source: 'composition' };
  render(component({ onCompose: payload => { calls.push(payload); return result; }, onSaveToWorkspace: value => saves.push(value) }));
  assert.ok(screen.getByRole('dialog', { name: '多面板拼版' }));
  assert.ok(screen.getByText('细胞研究'));
  assert.ok(screen.getByText(/900 × 700 px/));
  assert.ok(screen.getByText('PNG'));
  assert.equal(screen.getByRole('combobox', { name: '期刊栏宽' }).value, '120');
  assert.ok(button('拼版预览').disabled);
  pickTwo();
  assert.equal(screen.queryByRole('alert'), null);
  assert.ok(button('上移组织图').disabled && button('下移显微图').disabled);
  fireEvent.click(button('上移显微图'));
  select('面板标号', 'A / B / C');
  const draft = within(screen.getByRole('group', { name: '面板排布' }));
  assert.deepEqual(draft.getAllByRole('img').map(n => n.alt), ['显微图', '组织图']);
  assert.equal(draft.getByText('A').parentNode.querySelector('img').getAttribute('src'), '/thumb.png');
  fireEvent.click(check('独立坐标'));
  fireEvent.click(check('共享图例'));
  fireEvent.click(button('拼版预览'));
  const preview = await screen.findByRole('img', { name: '拼版结果' });
  assert.match(preview.src, /^data:image\/svg\+xml/);
  assert.deepEqual(calls, [{
    projectId: 'p1', layout: '1x2', widthMm: 120, labelStyle: 'upper', independentScales: false, sharedLegend: true,
    panels: [{ id: 'two', format: 'png', label: 'A' }, { id: 'one', format: 'svg', label: 'B' }],
  }]);
  assert.equal(saves.length, 0);
  fireEvent.click(button('保存并进入画布'));
  assert.ok((await screen.findByRole('button', { name: '已保存至工作区' })).disabled);
  assert.equal(saves.length, 1);
  assert.equal(saves[0], result);
});

test('2–6 constraint, grid capacity, all six diagrams and removal at the limit', () => {
  render(component());
  assert.equal(within(screen.getByRole('group', { name: '版式' })).getAllByRole('button').length, 6);
  fireEvent.click(check('组织图'));
  assert.ok(button('拼版预览').disabled);
  for (const item of items.slice(1, 6)) fireEvent.click(check(item.title));
  assert.equal(button('2×3').getAttribute('aria-pressed'), 'true');
  for (const name of ['1×2', '2×1', '2×2', '1+2 左主右两小', '2+1 上主下两小']) assert.ok(button(name).disabled);
  assert.ok(check('图件 4').disabled);
  assert.ok(!button('拼版预览').disabled);
  fireEvent.click(check('图件 3'));
  assert.equal(check('图件 4').disabled, false);
  assert.ok(!button('拼版预览').disabled);
  assert.equal(screen.getByRole('group', { name: '面板排布' }).children.length, 6);
});

test('DPI follows occupied columns and order, including both asymmetric layouts and width limits', () => {
  render(component({ project: { journalSelection: { widthMm: 127 } } }));
  pickTwo();
  assert.equal(screen.getByLabelText('自定义栏宽（mm）').value, '127');
  assert.equal(screen.queryByRole('alert'), null);
  fireEvent.click(button('2×1'));
  assert.match(screen.getByRole('alert').textContent, /显微图 约 180 DPI，低于 300 DPI/);
  fireEvent.click(check('图件 0'));
  fireEvent.click(button('1+2 左主右两小'));
  assert.equal(screen.queryByRole('alert'), null);
  fireEvent.click(button('下移组织图'));
  assert.match(screen.getByRole('alert').textContent, /a · 显微图 约 270 DPI/);
  fireEvent.click(button('2+1 上主下两小'));
  assert.match(screen.getByRole('alert').textContent, /180 DPI/);
  const field = screen.getByLabelText('自定义栏宽（mm）');
  for (const value of ['', '9.9', '500.1']) {
    fireEvent.change(field, { target: { value } });
    assert.match(screen.getByRole('alert').textContent, /10–500/);
    assert.ok(button('拼版预览').disabled);
  }
  for (const value of ['10', '500', '76.2']) {
    fireEvent.change(field, { target: { value } });
    assert.ok(!button('拼版预览').disabled);
  }
  assert.equal(screen.queryByRole('alert'), null, 'exactly 300 DPI is allowed');
  select('期刊栏宽', '双栏 175 mm');
  assert.match(screen.getByRole('alert').textContent, /130 DPI/);
  select('期刊栏宽', '单栏 85 mm');
  assert.match(screen.getByRole('alert').textContent, /268 DPI/);
});

test('unknown pixels stay unknown and the project switch clears selection, including in-flight responses', async () => {
  let finish;
  const props = { items: [items[0], { ...items[1], widthPx: undefined }], onCompose: () => new Promise(resolve => { finish = resolve; }) };
  const { rerender } = render(component(props));
  pickTwo();
  assert.match(screen.getByRole('alert').textContent, /无法估算 DPI/);
  fireEvent.click(button('拼版预览'));
  assert.ok(button('正在拼版…').disabled);
  rerender(component({ ...props, project: { id: 'p2' } }));
  await act(async () => finish({ svg }));
  assert.equal(screen.queryByRole('img', { name: '拼版结果' }), null);
  assert.ok(button('拼版预览').disabled);
  assert.equal(check('显微图').checked, false);
});

test('unsafe or missing results are blocked, errors are recoverable, edits invalidate successful previews', async () => {
  const results = [{ svg: svg.replace('<circle', '<circle onload="bad()"') }, {}, { previewUrl: 'javascript:bad()' }, { svg }];
  let saveCount = 0;
  render(component({ onCompose: () => results.shift(), onSaveToWorkspace: () => { saveCount++; throw Error('保存空间不足'); } }));
  pickTwo();
  for (const message of [/已阻止/, /未收到/, /未收到/]) {
    fireEvent.click(button('拼版预览'));
    assert.match((await screen.findByRole('alert')).textContent, message);
    assert.equal(screen.queryByRole('button', { name: '保存并进入画布' }), null);
  }
  fireEvent.click(button('拼版预览'));
  fireEvent.click(await screen.findByRole('button', { name: '保存并进入画布' }));
  assert.match((await screen.findByRole('alert')).textContent, /保存空间不足/);
  assert.ok(!button('保存并进入画布').disabled);
  assert.equal(saveCount, 1);
  fireEvent.click(check('共享图例'));
  assert.equal(screen.queryByRole('img', { name: '拼版结果' }), null);
  assert.ok(!button('拼版预览').disabled);
});

test('insufficient and duplicate inputs stay non-submittable, close delegates to the host', async () => {
  let closed = 0;
  render(component({ items: [items[0], items[0], { id: 'bad', format: 'pdf' }], onClose: () => closed++ }));
  assert.equal(screen.getAllByRole('checkbox', { name: '组织图' }).length, 1);
  assert.match(screen.getByRole('status').textContent, /至少需要两张/);
  assert.ok(button('拼版预览').disabled);
  await act(async () => { fireEvent.click(button('关闭多面板拼版')); });
  assert.equal(closed, 1);
});

test('inline SVG previews use the same safety checks for percent-encoded and base64 URLs', async () => {
  const active = svg.replace('<circle', '<circle onload="bad()"');
  const original = svg.replace('<circle', '<title>实验结果</title><circle');
  const urls = ['data:image/svg+xml,' + encodeURIComponent(active),
    ...[active, original].map(xml => 'data:image/svg+xml;base64,' + Buffer.from(xml).toString('base64'))];
  render(component({ onCompose: () => ({ previewUrl: urls.shift() }), onSaveToWorkspace: assert.fail }));
  pickTwo();
  for (let i = 0; i < 2; i++) {
    fireEvent.click(button('拼版预览'));
    assert.match((await screen.findByRole('alert')).textContent, /已阻止/);
    assert.equal(screen.queryByRole('button', { name: '保存并进入画布' }), null);
  }
  fireEvent.click(button('拼版预览'));
  const preview = await screen.findByRole('img', { name: '拼版结果' });
  assert.match(decodeURIComponent(preview.src), /实验结果/);
});

test('workspace deliveries prefer the thumbnail over the full URL and support inline composition', async () => {
  const result = { delivery: 'inline', format: 'svg', base64: Buffer.from(svg).toString('base64') };
  render(component({
    items: [{ ...result, versionId: 'sv', title: '组织图' },
      { resultId: 'pn', format: 'png', title: '显微图', thumbUrl: '/small.png', url: '/original.png', widthPx: 2200 }],
    onCompose: () => result,
  }));
  pickTwo();
  assert.equal(screen.getByRole('img', { name: '显微图' }).getAttribute('src'), '/small.png');
  assert.match(screen.getByRole('img', { name: '组织图' }).src, /^data:image\/svg\+xml/);
  fireEvent.click(button('拼版预览'));
  assert.match((await screen.findByRole('img', { name: '拼版结果' })).src, /^data:image\/svg\+xml/);
});
