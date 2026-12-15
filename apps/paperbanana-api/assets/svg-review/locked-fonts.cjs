'use strict'
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')

// One source of truth for the layout engine, both resvg workers and PDF runs.
// Never look up font files by a user-supplied family name.
const families = { latin: 'Noto Sans', cjk: 'Noto Sans CJK SC', math: 'Noto Sans Math' }
const key = (family, bold, italic) => family + (bold ? '-bold' : '') + (italic ? '-italic' : '')
const required = new Set([
  'latin',
  'latin-bold',
  'latin-italic',
  'latin-bold-italic',
  'cjk',
  'cjk-bold',
  'math'
])

function table(font, name) {
  for (let i = 0; i < font.readUInt16BE(4); i++) {
    const entry = 12 + i * 16
    if (font.toString('ascii', entry, entry + 4) === name) return font.readUInt32BE(entry + 8)
  }
  throw Error('Missing font table ' + name)
}

// Unicode cmap formats 4 and 12. Binary search both the BMP segments and
// the full Unicode groups. A glyph index of zero denotes .notdef.
function glyphLookup(font) {
  const cmap = table(font, 'cmap')
  const lookups = new Map()
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const record = cmap + 4 + i * 8
    const platform = font.readUInt16BE(record),
      encoding = font.readUInt16BE(record + 2)
    if (platform !== 0 && !(platform === 3 && [1, 10].includes(encoding))) continue
    const offset = cmap + font.readUInt32BE(record + 4)
    const format = font.readUInt16BE(offset)
    if (format === 12) {
      const groups = font.readUInt32BE(offset + 12)
      lookups.set(offset, (code) => {
        let low = 0,
          high = groups - 1
        while (low <= high) {
          const mid = (low + high) >>> 1
          const entry = offset + 16 + mid * 12
          const start = font.readUInt32BE(entry),
            end = font.readUInt32BE(entry + 4)
          if (code < start) high = mid - 1
          else if (code > end) low = mid + 1
          else return font.readUInt32BE(entry + 8) + code - start
        }
        return 0
      })
    } else if (format === 4) {
      const segments = font.readUInt16BE(offset + 6) / 2
      lookups.set(offset, (code) => {
        if (code > 0xffff) return 0
        let lo = 0,
          hi = segments
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (font.readUInt16BE(offset + 14 + mid * 2) < code) lo = mid + 1
          else hi = mid
        }
        if (lo === segments) return 0
        const start = font.readUInt16BE(offset + 16 + segments * 2 + lo * 2)
        if (code < start) return 0
        const delta = font.readInt16BE(offset + 16 + segments * 4 + lo * 2)
        const pos = offset + 16 + segments * 6 + lo * 2
        const range = font.readUInt16BE(pos)
        if (!range) return (code + delta) & 0xffff
        const glyph = font.readUInt16BE(pos + range + (code - start) * 2)
        return glyph ? (glyph + delta) & 0xffff : 0
      })
    }
  }
  if (!lookups.size) throw Error('Unsupported font Unicode cmap')
  return (code) => {
    for (const lookup of lookups.values()) {
      const glyph = lookup(code)
      if (glyph) return glyph
    }
    return 0
  }
}

let cached
function lockedFonts() {
  if (cached) return cached
  const dir = join(__dirname, 'fonts')
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  const faces = new Map()
  for (const record of manifest.fonts) {
    const { file, family, weight, style, sha256 } = record
    const name = Object.keys(families).find((k) => families[k] === family)
    const id = key(name, weight === 700, style === 'italic')
    if (
      !required.has(id) ||
      faces.has(id) ||
      ![400, 700].includes(weight) ||
      !['normal', 'italic'].includes(style) ||
      !/^NotoSans\w*-\w+\.[ot]tf$/.test(file)
    )
      throw Error('Invalid font manifest')
    const path = join(dir, file)
    const buffer = readFileSync(path)
    if (createHash('sha256').update(buffer).digest('hex') !== sha256)
      throw Error('Font checksum mismatch: ' + file)
    const units = buffer.readUInt16BE(table(buffer, 'head') + 18)
    const count = buffer.readUInt16BE(table(buffer, 'hhea') + 34)
    const hmtx = table(buffer, 'hmtx')
    if (
      !units ||
      !count ||
      buffer.readUInt16BE(table(buffer, 'OS/2') + 4) !== weight ||
      (buffer.readInt32BE(table(buffer, 'post') + 4) !== 0) !== (style === 'italic')
    )
      throw Error('Font face metadata mismatch')
    faces.set(id, {
      ...record,
      name,
      path,
      buffer,
      glyph: glyphLookup(buffer),
      advance: (glyph) => buffer.readUInt16BE(hmtx + Math.min(count - 1, glyph) * 4) / units
    })
  }
  if (faces.size !== required.size) throw Error('Incomplete Latin, CJK and Math font set')
  const get = (name, bold, italic) =>
    faces.get(key(name, bold && name !== 'math', italic && name === 'latin'))
  function resolve(code, bold, italic, preferred = '') {
    const family = String(preferred).split(',')[0].trim().replace(/['"]/g, '').toLowerCase()
    // CJK faces also cover Latin. An italic Latin run inside a Chinese text
    // object can use a real italic instead of shearing the CJK outlines.
    const first =
      family === 'noto sans cjk sc' && !italic ? 'cjk' : family === 'noto sans math' ? 'math' : 'latin'
    const symbolic = (code >= 0x2200 && code <= 0x22ff) || (code >= 0x1d400 && code <= 0x1d7ff)
    for (const name of [first, 'latin', symbolic ? 'math' : 'cjk', symbolic ? 'cjk' : 'math']) {
      const face = get(name, bold, italic)
      const glyph = face.glyph(code)
      if (glyph) return { face, glyph }
    }
    return { face: get('latin', bold, italic), glyph: 0 }
  }
  cached = { manifest, buffers: Array.from(faces.values(), (face) => face.buffer), get, resolve }
  return cached
}

function checkFontStyle(property, value, issues) {
  const normalized = value
    .trim()
    .replace(/\s*!important\s*$/i, '')
    .toLowerCase()
  const allowed =
    property === 'weight'
      ? ['400', '600', '700', 'bold', 'normal', 'inherit']
      : ['normal', 'italic', 'inherit']
  if (!allowed.includes(normalized))
    issues.add('Unsupported font-' + property + ': use 400, 600, 700 or bold and normal or Latin italic.')
}

// resvg selects the first fallback face containing a missing glyph, even for
// bold text. Make the script runs explicit in its private paint copy only.
// Do not rewrite the reviewed source, its IDs, CSS, x/y coordinates or hashes.
function rasterTextRuns(svg) {
  if (
    !/(?:font-weight|font-style|font\s*:|&#)/i.test(svg) ||
    !/(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uffef]|&#|Noto Sans CJK)/u.test(
      svg
    )
  )
    return svg
  const { SaxesParser } = require('saxes')
  const parser = new SaxesParser({ xmlns: true })
  const stack = [],
    out = []
  let start = 0,
    cursor = 0,
    runs = 0
  const sheets = /<(?:\w+:)?style\b/i.test(svg)
  parser.on('opentag', (tag) => {
    start = parser.position
    const parent = stack.at(-1)
    const inline = Object.fromEntries(
      (tag.attributes.style?.value || '')
        .split(';')
        .map((v) => v.trim().split(/\s*:\s*/))
        .filter((pair) => pair.length === 2)
    )
    const property = (key, fallback) => {
      const v = (inline[key] ?? tag.attributes[key]?.value)
        ?.replace(/\s*!important\s*$/i, '')
        .trim()
        .toLowerCase()
      return !v || v === 'inherit' ? fallback : v
    }
    stack.push({
      target: ['text', 'tspan', 'textPath'].includes(tag.local),
      span: tag.prefix ? tag.prefix + ':tspan' : 'tspan',
      family: property('font-family', parent?.family),
      weight: property('font-weight', parent?.weight),
      slant: property('font-style', parent?.slant)
    })
  })
  parser.on('closetag', () => {
    stack.pop()
    start = parser.position
  })
  parser.on('comment', () => {
    start = parser.position + (svg[parser.position] === '>' ? 1 : 0)
  })
  function paint(value, end) {
    const parent = stack.at(-1)
    if (!parent?.target || !value) return
    const explicitCjk = /^['"]?noto sans cjk sc\b/i.test(parent.family || '')
    const needsCjk = !explicitCjk && (sheets || /^(?:[6-9]00|bold|bolder)$/.test(parent.weight))
    const needsLatin = explicitCjk && parent.slant === 'italic'
    if (!needsCjk && !needsLatin) return
    const pattern = needsCjk
      ? /(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uffef]\p{M}*)+/gu
      : /(?:[\p{Script=Latin}\d]\p{M}*)+/gu
    const family = needsCjk ? families.cjk : families.latin
    const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    let offset = 0
    for (const match of value.matchAll(pattern)) {
      if (++runs > 20000) throw Error('Too many script runs for raster text')
      if (!offset) out.push(svg.slice(cursor, start))
      out.push(
        xml(value.slice(offset, match.index)),
        '<' + parent.span + ' font-family="' + family + '">',
        match[0],
        '</' + parent.span + '>'
      )
      offset = match.index + match[0].length
    }
    if (offset) {
      out.push(xml(value.slice(offset)))
      cursor = end
    }
  }
  // Saxes reports text immediately after consuming the next '<', and CDATA
  // after the closing delimiter. Splice whole events so entities remain text.
  parser.on('text', (v) => paint(v, parser.position - 1))
  parser.on('cdata', (v) => {
    paint(v, parser.position)
    start = parser.position
  })
  parser.write(svg).close()
  return runs ? out.join('') + svg.slice(cursor) : svg
}
module.exports = { lockedFonts, glyphLookup, checkFontStyle, rasterTextRuns }
