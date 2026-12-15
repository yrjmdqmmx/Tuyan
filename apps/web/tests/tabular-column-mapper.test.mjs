import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import JSZip from 'jszip';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PUBLICATION_PALETTES, publicationStyle } from '../../../packages/figure-taxonomy/src/publication-style.js';
import TabularColumnMapper, { parseTabularData, summarizeTabularData } from '../src/components/TabularColumnMapper.jsx';

afterEach(cleanup);
const text = '样本,浓度,批次,时间\nA,1.2,甲,1\nB,2.5,乙,2\nA,1.4,甲,3\nB,2.9,乙,4';
const mapper = props => React.createElement(TabularColumnMapper, { text, onRenderDeterministic() {}, onSwitchToAi() {}, ...props });
const field = name => screen.getByRole('combobox', { name });
const action = () => screen.getByRole('button', { name: '零模型费直出矢量图' });
const ai = () => screen.getByRole('button', { name: '切到 AI 深度定制' });
function choose(name, value) {
  fireEvent.click(field(name));
  fireEvent.click(screen.getByRole('option', { name: value }));
}

test('CSV / TSV preserve quoted separators, escaped quotes, BOM, multiline records and numeric notation', () => {
  const csv = summarizeTabularData('\uFEFF"组,别","测""量",缺失\r\n"A,\r\nB","-1.5e2",\r\n\r\n"""C""",+.23,\r\n');
  assert.deepEqual(csv.columns.map(({ name, type }) => [name, type]), [['组,别', 'categorical'], ['测"量', 'numeric'], ['缺失', 'empty']]);
  assert.deepEqual(csv.previewRows, [['A,\r\nB', '-1.5e2', ''], ['"C"', '+.23', '']]);
  const tsv = summarizeTabularData('"组,别"\t"测量"\n"甲\t乙"\t0\n丙\t-4');
  assert.deepEqual(tsv.previewRows, [['甲\t乙', '0'], ['丙', '-4']]);
  assert.equal(summarizeTabularData('A,B\tC\nD,E\tF', 'tsv').columns[0].name, 'A,B');
  for (const invalid of ['=1+2', '0x10', 'Infinity', 'NaN', '1e500', '12 kg']) {
    assert.equal(summarizeTabularData('x,y\nA,' + invalid).columns[1].type, 'categorical');
  }
});

test('preview is capped at 5 × 20, later values influence inference and later columns remain selectable', () => {
  const headers = Array.from({ length: 22 }, (_, i) => `C${i}`);
  const rows = Array.from({ length: 7 }, (_, i) => headers.map((_, j) => i === 6 && j === 1 ? 'text' : String(j)));
  const table = { headers, rows };
  const summary = summarizeTabularData(table);
  assert.equal(summary.rowCount, 7);
  assert.equal(summary.columns[1].type, 'categorical');
  assert.equal(summary.previewRows.length, 5);
  assert.ok(summary.previewRows.every(row => row.length === 20));
  render(mapper({ table }));
  fireEvent.click(screen.getByText('数据预览'));
  const preview = within(screen.getByRole('table'));
  assert.equal(preview.getAllByRole('columnheader').length, 20);
  assert.equal(preview.getAllByRole('cell').length, 100);
  choose('纵轴列', 'C21');
  assert.equal(field('纵轴列').value, 'C21');
});

test('malformed or ambiguous tables fail with no callable render action', () => {
  for (const [source, msg] of [
    ['', /缺少列名/], ['x,y', /没有数据/], ['a,a\n1,2', /重复/], ['a,\n1,2', /不能为空/],
    ['a,b\n"open,2', /未闭合/], ['a,b\n"x"bad,2', /位置/], ['a,b\nx,2,3', /列数不符/], ['a,b\nx,\0', /UTF-8/],
  ]) assert.throws(() => summarizeTabularData(source), msg);
  render(mapper({ text: 'x,x\n1,2' }));
  assert.match(screen.getByRole('alert').textContent, /重复/);
  assert.equal(screen.queryByRole('button', { name: /直出/ }), null);
});

test('typed rows and inferred headers, blank cells are preserved and never converted to zeros', () => {
  const rows = [{ subject: 'A', value: 0 }, { subject: 'B', value: null }];
  assert.deepEqual(summarizeTabularData({ rows }).previewRows, [['A', '0'], ['B', '']]);
  assert.deepEqual(summarizeTabularData(rows).previewRows, [['A', '0'], ['B', '']]);
  const table = { rows, columns: [{ name: 'subject' }, { name: 'value', type: 'number' }] };
  render(mapper({ table }));
  assert.equal(field('横轴列').value, 'subject');
  assert.equal(field('纵轴列').value, 'value');
});

test('host can request full parsed rows independently of the bounded preview and selected worksheet', () => {
  const full = parseTabularData('样品,体积\n"A,B",1\nB,2\nC,3\nD,4\nE,5\nF,6');
  assert.deepEqual(full.headers, ['样品', '体积']);
  assert.deepEqual(full.rows[0], ['A,B', '1']);
  assert.deepEqual(full.rows[5], ['F', '6']);
  assert.deepEqual(parseTabularData([{ sample: 'A', count: 0 }, { sample: 'B' }]),
    { headers: ['sample', 'count'], rows: [['A', 0], ['B', null]] });
  const book = { format: 'xlsx', text: '[工作表：实验一]\nA1: "测量"\nA2: "4"\n\n[工作表：实验二]\nB1: "时间"\nB2: "12"' };
  assert.deepEqual(parseTabularData(book), { headers: ['测量'], rows: [['4']] });
  assert.deepEqual(parseTabularData(book, 'xlsx', '实验二'), { headers: ['时间'], rows: [['12']] });
  assert.throws(() => parseTabularData(book, 'xlsx', '缺失'), /没有数据/);
});

test('large tables and fields fail before building an unbounded preview', () => {
  assert.throws(() => summarizeTabularData('x,y\nA,"' + 'x'.repeat(257) + '"'), /256/);
  assert.throws(() => summarizeTabularData('a,'.repeat(128) + 'b'), /128/);
  assert.throws(() => summarizeTabularData(new Array(10001).fill({ x: 1 })), /1 万/);
  const wide = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['c' + i, i]));
  assert.throws(() => summarizeTabularData(new Array(2001).fill(wide)), /20 万/);
});

test('local TSV and CSV files use original header names, with invalid formats rejected', async () => {
  const { rerender } = render(mapper({ file: new File(['列,名\t体积\nA\t0'], '科研.TSV') }));
  await screen.findByRole('combobox', { name: '横轴列' });
  assert.equal(field('横轴列').value, '列,名');
  assert.equal(field('纵轴列').value, '体积');
  rerender(mapper({ file: new File(['x,"y,1"\nA,3'], 'study.csv') }));
  await screen.findByRole('combobox', { name: '纵轴列' });
  assert.equal(field('纵轴列').value, 'y,1');
  rerender(mapper({ file: new File(['x,y'], 'legacy.xls') }));
  assert.match((await screen.findByRole('alert')).textContent, /仅支持 CSV/);
  assert.equal(screen.queryByRole('button', { name: /直出/ }), null);
});

test('mapping actions are explicit, use shared palettes and width, never forward raw data', async () => {
  const rendered = [], switched = [];
  render(mapper({ onRenderDeterministic: mapping => rendered.push(mapping), onSwitchToAi: mapping => switched.push(mapping) }));
  assert.equal(field('图型').value, 'bar');
  assert.equal(field('横轴列').value, '样本');
  assert.equal(field('纵轴列').value, '浓度');
  choose('分组列', '批次');
  choose('误差棒', '95% 置信区间');
  fireEvent.click(field('出版色板'));
  assert.deepEqual(screen.getAllByRole('option').map(node => node.dataset.value), PUBLICATION_PALETTES.map(p => p.id));
  fireEvent.click(screen.getByRole('option', { name: /^Okabe-Ito/ }));
  choose('目标栏宽', '1.5 栏 120 mm');
  assert.deepEqual([rendered.length, switched.length], [0, 0]);
  await act(async () => { fireEvent.click(action()); });
  const mapping = { figureTypeId: 'bar', xColumn: '样本', yColumn: '浓度', groupColumn: '批次', errorBars: 'ci95', palette: 'okabe_ito', widthMm: 120 };
  assert.deepEqual(rendered, [mapping]);
  assert.equal(switched.length, 0);
  await act(async () => { fireEvent.click(ai()); });
  assert.deepEqual(switched, [mapping]);
  assert.equal(rendered.length, 1);
});

test('table renderer supports line errors as well as distribution errors, with no hidden values', async () => {
  const mappings = [];
  render(mapper({ onRenderDeterministic: m => mappings.push(m) }));
  for (const [id, name, bars] of [['bar', '柱状图', true], ['line', '折线图', true], ['boxplot', '箱线图', true], ['scatter', '散点图', false], ['violin', '小提琴图', true], ['heatmap', '热图', false]]) {
    choose('图型', name);
    if (['line', 'scatter'].includes(id)) {
      assert.match(screen.getByRole('alert').textContent, /数值横轴列/);
      choose('横轴列', '时间');
    }
    else choose('横轴列', '样本');
    assert.equal(!!screen.queryByRole('combobox', { name: '误差棒' }), bars);
    if (bars) {
      assert.equal(field('误差棒').value, 'none');
      choose('误差棒', id === 'boxplot' ? '标准误 SE' : '标准差 SD');
    }
    await act(async () => { fireEvent.click(action()); });
    const mapping = mappings.at(-1);
    assert.equal(mapping.figureTypeId, id);
    assert.equal(Object.hasOwn(mapping, 'errorBars'), bars);
    assert.equal(Object.hasOwn(mapping, 'groupColumn'), false);
    const options = { widthMm: mapping.widthMm, palette: mapping.palette, ...(bars && { errorBars: mapping.errorBars }) };
    const rows = [{ group: 'A', label: 'A', value: 1 }, { group: 'A', label: 'A', value: 2 }];
    if (id === 'line') assert.equal(mapping.errorBars, 'sd');
    else assert.doesNotThrow(() => publicationStyle({ figureTypeId: id, figureData: { rows, options } }, message => { throw Error(message); }));
  }
});

test('required fields, nonnumeric Y, duplicate mapping and custom widths are checked before either action', () => {
  render(mapper({ defaultWidthMm: 92.5 }));
  const custom = screen.getByLabelText('自定义栏宽（mm）');
  assert.equal(custom.value, '92.5');
  choose('纵轴列', '批次');
  assert.match(screen.getByRole('alert').textContent, /纵轴列必须是数值列/);
  assert.ok(ai().disabled && action().disabled);
  choose('纵轴列', '请选择');
  assert.match(screen.getByRole('alert').textContent, /请选择横轴列/);
  choose('纵轴列', '浓度');
  choose('分组列', '浓度');
  assert.match(screen.getByRole('alert').textContent, /不同的列/);
  choose('分组列', '不分组');
  choose('横轴列', '请选择');
  assert.ok(action().disabled);
  choose('横轴列', '样本');
  for (const value of ['9', '', '501']) {
    fireEvent.change(custom, { target: { value } });
    assert.match(screen.getByRole('alert').textContent, /10–500/);
    assert.ok(action().disabled && ai().disabled);
  }
  fireEvent.change(custom, { target: { value: '10' } });
  assert.equal(screen.queryByRole('alert'), null);
  assert.ok(!action().disabled);
});

test('XLSX file via existing reader maps by cell address, switches sheets and handles cached values only', async t => {
  const old = globalThis.DOMParser;
  globalThis.DOMParser = window.DOMParser;
  t.after(() => { if (old) globalThis.DOMParser = old; else delete globalThis.DOMParser; });
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="rel"><sheets><sheet name="一期" r:id="r1"/><sheet name="二期" r:id="r2"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>');
  for (const n of [1, 2]) {
    zip.file(`xl/worksheets/sheet${n}.xml`, `<worksheet><sheetData>
      <row><c r="C1" t="inlineStr"><is><t>值${n}</t></is></c><c r="A1" t="inlineStr"><is><t>样品</t></is></c></row>
      <row><c r="A2" t="inlineStr"><is><t>甲</t></is></c><c r="C2"><f>2+2</f><v>4</v></c></row>
    </sheetData></worksheet>`);
  }
  const file = new File([await zip.generateAsync({ type: 'uint8array' })], 'source.xlsx');
  const mappings = [], sheets = [];
  render(mapper({ file, onSheetChange: name => sheets.push(name), onRenderDeterministic: m => mappings.push(m) }));
  await screen.findByRole('combobox', { name: '工作表' });
  assert.equal(field('纵轴列').value, '值1');
  assert.ok(screen.getByText(/未重新计算/));
  choose('工作表', '二期');
  assert.equal(field('纵轴列').value, '值2');
  await act(async () => { fireEvent.click(action()); });
  assert.deepEqual(sheets, ['二期']);
  assert.equal(Object.hasOwn(mappings[0], 'sheetName'), false);
  assert.equal(mappings[0].xColumn, '样品');
});

test('async render blocks repeat submission, reports failure and resets with another table', async () => {
  let fail;
  const { rerender } = render(mapper({ onRenderDeterministic: () => new Promise((_, reject) => { fail = reject; }) }));
  fireEvent.click(action());
  assert.ok(ai().disabled && field('图型').disabled);
  await act(async () => fail(Error('绘图队列繁忙')));
  assert.match(screen.getByRole('alert').textContent, /绘图队列繁忙/);
  assert.ok(!action().disabled);
  rerender(mapper({ material: { format: 'tsv', text: 'name\tcount\nA\t8' } }));
  assert.equal(field('纵轴列').value, 'count');
  assert.equal(screen.queryByRole('alert'), null);
});
