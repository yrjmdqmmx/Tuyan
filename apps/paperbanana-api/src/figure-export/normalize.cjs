'use strict'

const { SaxesParser } = require('saxes')
const { SVG_SIZE_ERROR, validSvgSize } = require('../svg-source-limit.cjs')

// Editor-created objects carry both presentation attributes and inline CSS.
// Only elide exact inert declarations. Never rewrite XML text, stylesheets,
// namespace declarations, URLs, active effects or an overriding reset.
const defaults = new Map([
  ['mask', /^none$/i],
  ['clip-path', /^none$/i],
  ['filter', /^none$/i],
  ['opacity', /^1(?:\.0+)?$/],
  ['isolation', /^auto$/i],
  ['mix-blend-mode', /^normal$/i]
])
const isDefault = (key, value) => defaults.get(key)?.test(value.trim())

function cleanStyle(css, attrs, hasStylesheet) {
  if (/[\\{}@]|\/\*/.test(css)) return css
  let quote = ''
  for (const char of css) {
    if (quote) {
      if (char === quote) quote = ''
      else if (char === ';') return css
    } else if (char === '"' || char === "'") quote = char
  }
  if (quote) return css
  const items = css.split(';').map((item) => {
    const i = item.indexOf(':')
    const key = i < 0 ? '' : item.slice(0, i).trim().toLowerCase()
    const value = item.slice(i + 1).replace(/!\s*important\s*$/i, '')
    return { item, key, inert: isDefault(key, value) }
  })
  const active = new Set(items.filter((x) => !x.inert).map((x) => x.key))
  return items
    .filter(({ key, inert }) => {
      if (!inert || active.has(key)) return true
      if (attrs[key] && !isDefault(key, attrs[key].value)) return true
      // An inline reset can override a real style rule. A stylesheet cannot
      // set mask, blending, isolation or filter under the renderer allowlist.
      return hasStylesheet && (key === 'clip-path' || key === 'opacity')
    })
    .map((x) => (x.key === 'opacity' && x.inert && !active.has(x.key) ? 'opacity:1' : x.item))
    .join(';')
}

function normalizeExportSvg(source, limits) {
  if (!validSvgSize(source)) throw Error(SVG_SIZE_ERROR)
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source))
    throw Error('PROGRAMMATIC_SVG_UNSAFE: DTD/entity declarations are forbidden')
  if (!/mask|clip-path|opacity|filter|isolation|mix-blend-mode/i.test(source)) return source
  const parser = new SaxesParser({ xmlns: true, defaultXMLVersion: '1.0', forceXMLVersion: true })
  const hasStylesheet = /<(?:[\w.-]+:)?style\b/.test(source)
  const parts = []
  let offset = 0,
    count = 0,
    depth = 0,
    candidates = [],
    attributes = 0
  parser.on('opentagstart', () => {
    if (++count > limits.maxElements || ++depth > limits.maxDepth)
      throw Error('PROGRAMMATIC_SVG_COMPLEXITY: element count or nesting limit exceeded')
    attributes = 0
    candidates = []
  })
  parser.on('closetag', () => {
    depth--
  })
  parser.on('attribute', ({ name, value }) => {
    if (++attributes > limits.maxAttributes)
      throw Error('PROGRAMMATIC_SVG_COMPLEXITY: too many attributes on an element')
    if (name !== 'style' && !isDefault(name, value)) return
    // Saxes reports the position after the closing quote. Match only this
    // exact attribute, leaving XML validation and every other byte intact.
    const end = parser.position
    const quote = source[end - 1]
    const open = source.lastIndexOf(quote, end - 2)
    let i = open
    while (/\s/.test(source[i - 1])) i--
    if (source[--i] !== '=') return
    while (/\s/.test(source[i - 1])) i--
    if (source.slice(i - name.length, i) !== name) return
    candidates.push({ start: i - name.length, end, name, value })
  })
  parser.on('opentag', (tag) => {
    for (const { start, end, name, value } of candidates) {
      const clean = name === 'style' ? cleanStyle(value, tag.attributes, hasStylesheet) : ''
      if (clean === value) continue
      parts.push(source.slice(offset, start))
      if (clean.replace(/[;\s]/g, ''))
        parts.push(
          'style="' + clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '"'
        )
      offset = end
    }
  })
  parser.write(source).close()
  return parts.join('') + source.slice(offset)
}

module.exports = { normalizeExportSvg }
