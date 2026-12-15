import { useEffect, useMemo, useState } from 'react';
import { ChartNoAxesColumn, Sparkles, Table2 } from 'lucide-react';
import { PUBLICATION_PALETTES, normalizePublicationPaletteId } from '../../../../packages/figure-taxonomy/src/publication-style.js';
import Field from './ControlField.jsx';
import Select from './MenuSelect.jsx';
import InfoTip from './InfoTip.jsx';
import './figureDialogs.css';
import './tabularColumnMapper.css';

/** @type {(props: {label: string, children: unknown}) => ReturnType<typeof Field>} */
const ControlField = Field;
/** @type {(props: {value: string | number, children: unknown, disabled?: boolean, onChange: (e: {target: {value: string}}) => void}) => ReturnType<typeof Select>} */
const MenuSelect = Select;

const CHARTS = [['bar', '柱状图'], ['line', '折线图'], ['scatter', '散点图'], ['boxplot', '箱线图'], ['violin', '小提琴图'], ['heatmap', '热图']];
const ERROR_BARS = [['none', '无'], ['sd', '标准差 SD'], ['se', '标准误 SE'], ['ci95', '95% 置信区间']];
const WIDTHS = [['85', '单栏 85 mm'], ['120', '1.5 栏 120 mm'], ['175', '双栏 175 mm']];
const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

// Keep only one record in flight. A delimiter, escaped quote or newline inside
// a quoted field belongs to the value, including in the header.
function* delimitedRows(text, format) {
  const source = text.replace(/^\uFEFF/, '');
  if (source.includes('\0')) throw Error('请使用 UTF-8 编码的表格。');
  let separator = format === 'tsv' ? '\t' : format === 'csv' ? ',' : '';
  let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= source.length; i++) {
    if (field.length > 256) throw Error('列名或单元格文字不能超过 256 字。');
    const ch = source[i];
    if (quoted) {
      if (ch === undefined) throw Error('表格引号未闭合。');
      if (ch !== '"') field += ch;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
      continue;
    }
    if (!separator && (ch === ',' || ch === '\t')) separator = ch;
    const end = ch === undefined || ch === '\r' || ch === '\n';
    if (end || ch === separator) {
      if (row.length >= 128) throw Error('表格最多支持 128 列。');
      row.push(field);
      field = '';
      closed = false;
      if (end) {
        if (row.length > 1 || row[0].trim()) yield row;
        row = [];
        if (ch === '\r' && source[i + 1] === '\n') i++;
      }
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (closed && /\s/.test(ch)) continue;
    else if (closed || ch === '"') throw Error('表格引号位置有误。');
    else field += ch;
  }
}

function tableSource(input, format) {
  let headers, rows;
  if (typeof input === 'string') {
    rows = delimitedRows(input, format);
    headers = rows.next().value;
  } else {
    rows = Array.isArray(input) ? input : input?.rows;
    if (!Array.isArray(rows)) throw Error('请提供已解析的表格或 CSV / TSV 文本。');
    if (rows.length > 10000) throw Error('表格超过 1 万行。');
    headers = input.columns ?? input.headers;
    if (!headers && rows[0] && !Array.isArray(rows[0])) {
      const keys = new Set();
      for (const row of rows) {
        for (const key of Object.keys(row ?? {})) keys.add(key);
        if (keys.size > 128) throw Error('表格最多支持 128 列。');
        if (keys.size * rows.length > 200000) throw Error('表格超过 20 万个单元格。');
      }
      headers = [...keys];
    }
  }
  if (!Array.isArray(headers) || !headers.length) throw Error('表格缺少列名。');
  if (headers.length > 128) throw Error('表格最多支持 128 列。');
  const names = headers.map(h => String(h?.name ?? h ?? ''));
  if (names.some(name => !name.trim()) || new Set(names).size !== names.length) throw Error('列名不能为空或重复。');
  if (names.some(name => name.length > 256)) throw Error('列名不能超过 256 字。');
  return { headers: names, rows: tableRows(names, rows) };
}

function* tableRows(headers, rows) {
  let count = 0;
  for (const row of rows) {
    count++;
    if (count > 10000 || count * headers.length > 200000) throw Error('表格超过 1 万行或 20 万个单元格。');
    if (!row || typeof row !== 'object' || (Array.isArray(row) && row.length !== headers.length)) {
      throw Error(`第 ${count} 行数据与表头列数不符。`);
    }
    const cells = Array.isArray(row) ? row : headers.map(key => Object.hasOwn(row, key) ? row[key] : null);
    if (cells.some(v => typeof v === 'string' && v.length > 256)) throw Error(`第 ${count} 行单元格文字超过 256 字。`);
    yield cells;
  }
  if (!count) throw Error('表格只有列名，没有数据。');
}

/** Materialize only when the host needs the original rows for the renderer.
 * A workbook defaults to the first sheet, matching the sheet selector. */
export function parseTabularData(input, format = input?.format, sheetName = undefined) {
  let source = input?.text ?? input;
  if (format === 'xlsx' && typeof source === 'string') {
    const sheets = workbookSheets(source);
    source = sheetTable(sheetName == null ? sheets[0] : sheets.find(s => s.name === sheetName));
  }
  const { headers, rows } = tableSource(source, format);
  return { headers, rows: Array.from(rows) };
}

/** Only retain five preview rows. Infer types from the full table. */
export function summarizeTabularData(input, format = undefined) {
  const { headers, rows } = tableSource(input, format);
  const columns = headers.map(name => ({ name, type: 'numeric', nonEmpty: 0 }));
  const previewRows = [];
  let rowCount = 0;
  for (const row of rows) {
    const preview = [];
    columns.forEach((column, i) => {
      const cell = String(row[i] ?? '').trim();
      if (cell) {
        column.nonEmpty++;
        if (!NUMERIC.test(cell) || Math.abs(Number(cell)) > 1e100) column.type = 'categorical';
      }
      if (rowCount < 5 && i < 20) preview.push(cell);
    });
    if (rowCount < 5) previewRows.push(preview);
    rowCount++;
  }
  for (const column of columns) if (!column.nonEmpty) column.type = 'empty';
  return { columns, previewRows, rowCount };
}

// parseMaterial reads the workbook locally with the existing file, ZIP, XML
// and cached-formula limits. Reconstruct cells by address, never by position
// in the XML stream. No formula is evaluated and no document is uploaded.
function workbookSheets(text) {
  const sheets = [];
  let sheet;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const title = line.match(/^\[工作表：(.+)\]$/);
    if (title) {
      sheet = { name: title[1], rows: new Map(), cached: false };
      sheets.push(sheet);
      continue;
    }
    const cell = line.match(/^([A-Z]{1,3})(\d+): ("(?:\\.|[^"\\])*")( \[formula=.*\])?$/);
    if (!sheet || !cell) throw Error('无法识别工作表，请传入已解析的表格。');
    const [, column, number, value, formula] = cell;
    if (!sheet.rows.has(+number)) sheet.rows.set(+number, new Map());
    sheet.rows.get(+number).set(column, JSON.parse(value));
    if (formula) sheet.cached = true;
  }
  return sheets;
}

function sheetTable(sheet) {
  if (!sheet?.rows.size) throw Error('工作表中没有数据。');
  const [header, ...data] = [...sheet.rows].sort(([a], [b]) => a - b).map(([, cells]) => cells);
  const keys = [...header.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b));
  return {
    columns: keys.map(k => header.get(k)),
    rows: data.map(row => {
      for (const [key, value] of row) if (!header.has(key) && value) throw Error('工作表中有数据列缺少列名。');
      return keys.map(k => row.get(k) ?? '');
    }),
  };
}

function LocalFile({ file, ...props }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    let active = true;
    async function read() {
      if (!/\.(csv|tsv|xlsx)$/i.test(file.name)) throw Error('仅支持 CSV、TSV 和 XLSX。');
      const { parseMaterial } = await import('../lib/materials.js');
      return parseMaterial(file);
    }
    read().then(material => { if (active) setState({ file, material }); },
      error => { if (active) setState({ file, error }); });
    return () => { active = false; };
  }, [file]);
  if (state?.file !== file) return <p role="status">正在读取表格…</p>;
  if (state.error) return <p role="alert" className="tw-figure-error">{state.error.message}</p>;
  return <TabularColumnMapper {...props} material={state.material} />;
}

/** Both callbacks receive mapping metadata and the active sheet name for
 * workbooks. The parent retains the data source, never just the preview. */
export default function TabularColumnMapper({ file = null, table = null, material = null, text = '', format = '', ...props }) {
  const source = table ?? material?.text ?? text;
  const kind = format || material?.format;
  const parsed = useMemo(() => {
    if (file) return null;
    try {
      if (kind === 'xlsx' && typeof source === 'string') return { sheets: workbookSheets(source) };
      return { summary: summarizeTabularData(source, kind) };
    } catch (e) { return { error: e.message }; }
  }, [source, kind, file]);
  if (file) return <LocalFile file={file} {...props} />;
  if (parsed.error) return <p role="alert" className="tw-figure-error">{parsed.error}</p>;
  if (parsed.sheets) return <Workbook key={material?.id || material?.filename} sheets={parsed.sheets} {...props} />;
  return <MappingForm key={JSON.stringify([material?.id, parsed.summary.columns])} summary={parsed.summary} {...props} />;
}

function Workbook({ sheets, onSheetChange = null, busy = false, ...props }) {
  const [index, setIndex] = useState(0);
  const sheet = sheets[index] || sheets[0];
  const parsed = useMemo(() => {
    try { return { summary: summarizeTabularData(sheetTable(sheet)) }; }
    catch (e) { return { error: e.message }; }
  }, [sheet]);
  return <div className="tcm-workbook">
    {sheets.length > 1 && <ControlField label="工作表"><MenuSelect value={index} disabled={busy} onChange={e => {
      const next = Number(e.target.value);
      setIndex(next);
      onSheetChange?.(sheets[next].name);
    }}>
      {sheets.map((s, i) => <option value={i} key={i}>{s.name}</option>)}
    </MenuSelect></ControlField>}
    {sheet?.cached && <p className="tw-figure-cost">公式使用工作簿中已保存的值，未重新计算。</p>}
    {parsed.error ? <p role="alert" className="tw-figure-error">{parsed.error}</p>
      : <MappingForm key={sheet.name} sheetName={sheet.name} summary={parsed.summary} {...props} />}
  </div>;
}

function DataPreview({ columns, previewRows, rowCount }) {
  const visible = columns.slice(0, 20);
  return <details className="tcm-preview">
    <summary><Table2 size={15} aria-hidden="true" />数据预览 <span>{rowCount} 行 · {columns.length} 列</span></summary>
    <div tabIndex={0} role="region" aria-label="表格预览">
      <table aria-label={`前 ${previewRows.length} 行、${visible.length} 列`}>
        <thead><tr>{visible.map(c => <th key={c.name} scope="col">{c.name} <small>{c.type === 'numeric' ? '数值' : c.type === 'empty' ? '空列' : '分类'}</small></th>)}</tr></thead>
        <tbody>{previewRows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} title={v}>{v || '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </details>;
}

function MappingForm({ summary, sheetName = undefined, onRenderDeterministic = null, onSwitchToAi = null, defaultWidthMm = 85, defaultPalette = 'tuyan' }) {
  const { columns } = summary;
  const firstX = columns.find(c => c.type === 'categorical') || columns.find(c => c.type === 'numeric') || columns[0];
  const firstY = columns.find(c => c !== firstX && c.type === 'numeric');
  const [figureTypeId, setFigureTypeId] = useState('bar');
  const [xColumn, setX] = useState(firstX.name);
  const [yColumn, setY] = useState(firstY?.name || '');
  const [groupColumn, setGroup] = useState('');
  const [errorBars, setBars] = useState('none');
  const [palette, setPalette] = useState(normalizePublicationPaletteId(defaultPalette) || 'tuyan');
  const [width, setWidth] = useState(WIDTHS.some(([w]) => +w === defaultWidthMm) ? String(defaultWidthMm) : 'custom');
  const [customWidth, setCustom] = useState(String(defaultWidthMm));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const supportsBars = ['bar', 'line', 'boxplot', 'violin'].includes(figureTypeId);
  const widthMm = Number(width === 'custom' ? customWidth : width);
  const x = columns.find(c => c.name === xColumn), y = columns.find(c => c.name === yColumn);
  const invalidX = ['line', 'scatter'].includes(figureTypeId) && x?.type !== 'numeric';
  const invalidWidth = !(widthMm >= 10 && widthMm <= 500);
  const validation = !xColumn || !yColumn ? '请选择横轴列和数值纵轴列。'
    : y?.type !== 'numeric' ? '纵轴列必须是数值列。'
    : invalidX ? '折线图和散点图需要数值横轴列。'
    : x?.type === 'empty' || columns.some(c => c.name === groupColumn && c.type === 'empty') ? '横轴或分组列没有数据。'
    : xColumn === yColumn || (groupColumn && [xColumn, yColumn].includes(groupColumn)) ? '横轴、纵轴和分组请选择不同的列。'
    : invalidWidth ? '栏宽需在 10–500 mm 之间。' : '';

  async function submit(mode, callback) {
    if (validation || busy || !callback) return;
    const mapping = {
      figureTypeId, xColumn, yColumn, ...(groupColumn && { groupColumn }),
      ...(supportsBars && { errorBars }), palette, widthMm,
    };
    setBusy(mode);
    setError('');
    try { await callback(mapping, sheetName); }
    catch (e) { setError(e?.message || '处理失败，请重试。'); }
    finally { setBusy(''); }
  }
  function menu(label, value, setValue, options, invalid = false) {
    return <ControlField label={label}>
      <MenuSelect value={value} disabled={!!busy} aria-invalid={invalid || undefined} onChange={e => { setError(''); setValue(e.target.value); }}>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </MenuSelect>
    </ControlField>;
  }
  const choices = columns.map(c => [c.name, c.name]);
  return <section className="tcm" aria-label="表格列映射" aria-busy={!!busy}>
    <div className="tcm-controls">
      {menu('图型', figureTypeId, value => { setFigureTypeId(value); setBars('none'); }, CHARTS)}
      {menu('横轴列', xColumn, setX, [['', '请选择'], ...choices], !xColumn || invalidX)}
      {menu('纵轴列', yColumn, setY, [['', '请选择'], ...choices], y?.type !== 'numeric')}
      {menu('分组列', groupColumn, setGroup, [['', '不分组'], ...choices])}
      {supportsBars && menu('误差棒', errorBars, setBars, ERROR_BARS)}
      {menu('出版色板', palette, setPalette, PUBLICATION_PALETTES.map(p => [p.id, p.name]))}
      {menu('目标栏宽', width, setWidth, [...WIDTHS, ['custom', '自定义']])}
      {width === 'custom' && <ControlField label="自定义栏宽（mm）">
        <input type="number" min="10" max="500" step="any" value={customWidth} aria-invalid={invalidWidth} disabled={!!busy}
          onChange={e => { setError(''); setCustom(e.target.value); }} />
      </ControlField>}
    </div>
    {(validation || error) && <p role="alert" className="tw-figure-error">{validation || error}</p>}
    <div className="tcm-foot">
      <DataPreview {...summary} />
      <div className="tw-figure-actions">
        <InfoTip label="绘图方式说明" title="数据与费用">直接绘图使用原始数据和所选列。切到 AI 后可继续编辑要求，提交生成时可能产生模型费用。</InfoTip>
        <button type="button" disabled={!!busy || !!validation || !onSwitchToAi} onClick={() => submit('ai', onSwitchToAi)}>
          <Sparkles size={15} aria-hidden="true" />切到 AI 深度定制</button>
        <button type="button" className="tw-figure-primary" disabled={!!busy || !!validation || !onRenderDeterministic} onClick={() => submit('render', onRenderDeterministic)}>
          <ChartNoAxesColumn size={15} aria-hidden="true" />{busy === 'render' ? '正在绘图…' : '零模型费直出矢量图'}</button>
      </div>
    </div>
  </section>;
}
