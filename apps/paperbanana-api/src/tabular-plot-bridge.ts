import { plotPublicationInstructions } from './material-plot-style.js'
import { isTabularMaterial as tabular } from '../../../packages/api/src/smart-vector.js'
export function delimited(text: string, delimiter: string, bounded = false) {
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false, cells = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && (quoted || !cell)) {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && c === delimiter) {
      if (bounded && (++cells > 200128 || row.length >= 127)) throw Error('Table too large')
      row.push(cell)
      cell = ''
    } else if (!quoted && /[\r\n]/.test(c)) {
      if (bounded && (++cells > 200128 || rows.length > 10000)) throw Error('Table too large')
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (quoted) throw Error('Incomplete quoted tabular field')
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}
export function summarizeTable(rows: string[][]) {
  const [columns = [], ...data] = rows
  const stats = columns.map(() => ({ count: 0, mean: 0, m2: 0, numeric: true }))
  for (const row of data) {
    for (const [i, cell] of row.entries()) {
      const stat = stats[i],
        value = String(cell ?? '').trim()
      if (!stat?.numeric || !value) continue
      const number = Number(value)
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(number)) {
        stat.numeric = false
        continue
      }
      const delta = number - stat.mean
      stat.count++
      stat.mean += delta / stat.count
      stat.m2 += delta * (number - stat.mean)
    }
  }
  const numeric = stats.flatMap(({ numeric, count, mean, m2 }, i) =>
    numeric && count
      ? [{ column: columns[i], count, mean, sampleStdDev: count > 1 ? Math.sqrt(m2 / (count - 1)) : null }]
      : []
  )
  return { columns, sample: data.slice(0, 5), readRows: data.length, numeric }
}
export function tabularPlotContext(body: Record<string, any>) {
  const tables: any[] = []
  type Sheet = Map<number, Map<number, string>>
  const files = new Map<string, {
    file: string
    materialId?: string
    format: string
    lines: Map<number, string>
    sheets: Map<string, Sheet>
  }>()
  function fileFor(f: { filename: string; format?: string; id?: string; materialId?: string }) {
    const materialId = f.materialId ?? f.id
    const key = JSON.stringify([materialId, f.filename])
    let file = files.get(key)
    if (!file) {
      file = {
        file: f.filename,
        materialId,
        format: f.format || f.filename.split('.').at(-1)?.toLowerCase() || '',
        lines: new Map(),
        sheets: new Map()
      }
      files.set(key, file)
    }
    return file
  }
  function addCell(sheets: Map<string, Sheet>, key: string, address: string, value: unknown) {
    const m = /^([A-Z]+)(\d+)$/.exec(address)
    if (!m) throw Error('Invalid table cell address')
    const col = [...m[1]].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1
    if (col >= 512) throw Error('Table columns exceed plotting limit')
    const sheet = sheets.get(key) || new Map<number, Map<number, string>>()
    sheets.set(key, sheet)
    const row = sheet.get(+m[2]) || new Map<number, string>()
    row.set(col, String(value ?? ''))
    sheet.set(+m[2], row)
  }
  for (const f of body.sourceMaterials || [])
    if (tabular(f)) {
      const file = fileFor(f)
      if (f.format === 'xlsx' && f.text.startsWith('[工作表：')) {
        let sheet = ''
        for (const line of f.text.split(/\r?\n/)) {
          if (!line.trim()) continue
          const header = /^\[工作表：(.*)\]$/.exec(line)
          if (header) {
            sheet = header[1]
            continue
          }
          const cell = /^([A-Z]+\d+): ("(?:[^"\\]|\\.)*")(?: \[formula=.*\])?$/.exec(line)
          if (!cell || !sheet) throw Error('Incomplete workbook material')
          addCell(file.sheets, sheet, cell[1], JSON.parse(cell[2]))
        }
        continue
      }
      const rows = delimited(f.text, file.format === 'csv' ? ',' : '\t')
      tables.push({ file: f.filename, materialId: file.materialId, ...summarizeTable(rows), rows })
    }
  // Combine actually read cells by physical coordinate (overlapping material
  // tool reads must not count a value twice). Keep sheets and files distinct.
  for (const r of body.materialReadContext?.records || [])
    if (tabular(r) && r.operation?.op === 'read') {
      const file = fileFor(r)
      for (const chunk of r.chunks || []) {
        if (chunk.cells) {
          for (const c of chunk.cells) addCell(file.sheets, chunk.sheet, c.address, c.value)
        } else if (chunk.lines && typeof chunk.text === 'string') {
          chunk.text.split('\n').forEach((s: string, i: number) => file.lines.set(chunk.lines[0] + i, s))
        }
      }
    }
  for (const { file, materialId, format, lines } of files.values()) {
    if (!lines.size) continue
    const entries = [...lines].sort((a, b) => a[0] - b[0])
    if (entries[0]?.[0] !== 1 || entries.some(([n], i) => n !== i + 1))
      throw Error('Tabular reading needs contiguous rows including the header')
    const rows = delimited(entries.map((e) => e[1]).join('\n'), format === 'csv' ? ',' : '\t')
    tables.push({ file, materialId, ...summarizeTable(rows), rows })
  }
  for (const { file, materialId, sheets } of files.values()) {
    for (const [sheetName, sheet] of sheets) {
      const source = { file, materialId, sheet: sheetName }
      const rows = [...sheet]
        .sort((a, b) => a[0] - b[0])
        .map(([, cells]) => Array.from({ length: Math.max(...cells.keys()) + 1 }, (_, i) => cells.get(i) || ''))
      if (sheet.has(1)) {
        tables.push({ ...source, ...summarizeTable(rows), rows })
      } else {
        const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
        const columns = Array.from({ length: width }, (_, i) => 'Column ' + (i + 1))
        tables.push({ ...source, headerRead: false, ...summarizeTable([columns, ...rows]), rows })
      }
    }
  }
  const type = body.requestedPlotType ? '\nRequested chart type: ' + body.requestedPlotType : ''
  return (
    type + (body.generationPath === 'smart-v2' && !body.figureData?.rows?.length ? plotPublicationInstructions(body) : '') +
    (tables.length
      ? '\nOriginal table values and statistics over read rows only:\n' + JSON.stringify(tables)
      : '')
  )
}
