'use strict'
const assert = require('node:assert/strict')
const {exportFigure} = require('../dist/server.cjs')

async function smoke() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M2 2H80V20Z"/><text x="4" y="35" font-weight="bold">图 <tspan font-style="italic">A</tspan></text></svg>'
  for (const [format, header] of Object.entries({pdf:'%PDF-', pptx:'PK', png:'89504e47', tiff:'II', eps:'%!PS-Adobe-', svg:'<svg'})) {
    const {file} = await exportFigure({source:{kind:'svg', svg}, format, widthMm:25.4}, {userId:'smoke'}, {})
    const bytes = Buffer.from(file.base64,'base64')
    assert.ok(bytes.length > 100 && bytes.subarray(0, format === 'png' ? 4 : header.length).toString(format === 'png' ? 'hex' : 'ascii') === header, format)
    if (format === 'pdf') {
      const pdf = bytes.toString('latin1')
      assert.match(pdf, /\/FontFile[23] /)
      assert.match(pdf, /NotoSansCJKsc-Bold/)
      assert.match(pdf, /NotoSans-BoldItalic/)
    }
  }
  console.log('Built server exported PDF, PPTX, EPS, TIFF, PNG and SVG')
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
