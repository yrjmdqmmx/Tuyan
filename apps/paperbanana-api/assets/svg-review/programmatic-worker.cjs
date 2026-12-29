'use strict'

const { parentPort, workerData } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const { SaxesParser } = require('saxes')
const { compileBoundedResvgWasm } = require('./wasm-memory.cjs')

const {systemFaces, localFamily, resolveFontAliases, validateEffect, checkOpacity} = require('./paint-effects.cjs')
const SVG_NS = 'http://www.w3.org/2000/svg'
const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
const ELEMENTS = new Set(('svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath '
  + 'linearGradient radialGradient stop pattern filter feDropShadow feGaussianBlur feOffset feMerge feMergeNode feColorMatrix clipPath marker title desc metadata style').split(' '))
const TEXT_ELEMENTS = new Set(['text', 'tspan', 'textPath'])
const FONT_FAMILIES = new Set(['Noto Sans', 'Noto Sans CJK SC', 'Noto Sans Math'])
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'inherit', 'initial'])
const CSS_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'calc', 'min', 'max', 'clamp',
  'matrix', 'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley', 'rotate', 'skewx', 'skewy'])

function fail(code, detail) { throw new Error(`PROGRAMMATIC_SVG_${code}: ${detail}`) }

// Packaging mistakes must use the worker's bounded error response too.
function fontTools() {
  try { return require('./locked-fonts.cjs') }
  catch { fail('FONT_UNAVAILABLE', 'font verifier is missing from this package') }
}

function dimensions(width, height, limits) {
  if (![width, height].every(n => Number.isFinite(n) && n > 0)) fail('DIMENSIONS', 'positive finite canvas dimensions are required')
  if (Math.ceil(width) > limits.maxEdge || Math.ceil(height) > limits.maxEdge
    || Math.ceil(width) * Math.ceil(height) > limits.maxPixels) fail('PIXELS', 'canvas exceeds 4096px edge or 8MP limit')
}

function length(value) {
  if (value === undefined) return undefined
  const match = /^\s*((?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(value)
  if (!match) fail('DIMENSIONS', 'unsupported canvas length (use px, pt, pc, mm, cm, in, or viewBox)')
  const units = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 }
  return Number(match[1]) * units[(match[2] || 'px').toLowerCase()]
}

function validate(svg, limits, {embeddedPng = false} = {}) {
  if (Buffer.byteLength(svg, 'utf8') > limits.maxBytes) fail('SIZE', 'source exceeds 5MiB')
  // Refuse DTDs even before parsing their contents. Entity expansion is never enabled.
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(svg)) fail('UNSAFE', 'DTD/entity declarations are forbidden')
  const parser = new SaxesParser({ xmlns: true, defaultXMLVersion: '1.0', forceXMLVersion: true })
  const stack = []
  const nodes = []
  const ids = new Map()
  const refs = []
  const issues = new Set()
  const { checkFontStyle } = fontTools()
  const requestedFamilies = new Set()
  let text = ''
  let root
  let hasTitle = false

  const reference = (value, owner) => {
    if (!/^#[^\s#"'<>]+$/u.test(value)) fail('UNSAFE', 'only local fragment references are allowed')
    const id = value.slice(1)
    refs.push({ id, owner })
    return id
  }
  const fontFamily = value => {
    for (const item of value.split(',')) {
      const family = item.trim().replace(/^['"]|['"]$/g, '')
      if (!family) continue
      requestedFamilies.add(family)
      if (requestedFamilies.size > 32) fail('COMPLEXITY', 'too many requested font families')
      if (!FONT_FAMILIES.has(family) && !GENERIC_FAMILIES.has(family) && !localFamily(family)) {
        issues.add(`Font "${family}" is not bundled; this raster uses the bundled Noto fallback.`)
      }
    }
  }
  const fontSize = value => {
    const number = /^\s*(\d+(?:\.\d+)?)\s*(px|pt)?\s*$/i.exec(value)
    if (number && Number(number[1]) * (number[2] === 'pt' ? 96 / 72 : 1) < 8) {
      issues.add(`Small declared font size (${value}); check actual readability in the raster.`)
    }
  }
  const inspectCss = (input, owner) => {
    const css = input.replace(/\/\*[\s\S]*?\*\//g, '')
    // No escape decoding ambiguity, external font declarations, CSS imports,
    // executable legacy properties, or custom property URL indirection.
    if (/[\\@]/.test(css) || /(?:expression|behavior|-moz-binding|var)\s*[:(]/i.test(css)) {
      fail('UNSAFE', 'CSS escapes, at-rules, variables and active properties are unsupported')
    }
    if (/(?:^|[;{])\s*(?:filter|mask|mix-blend-mode|isolation)\s*:/i.test(css)) fail('COMPOSITING', 'CSS offscreen effects are unsupported; use at most two bounded clip-path attributes')
    for (const match of css.matchAll(/(?:^|[;{])\s*opacity\s*:\s*([^;}]+)/gi)) {
      checkOpacity(match[1], owner, fail)
    }
    const withoutUrls = css.replace(/url\s*\(\s*(['"]?)([^'"()]*)\1\s*\)/gi, (_, quote, target) => {
      reference(target.trim(), owner)
      return ''
    })
    if (/url\s*\(/i.test(withoutUrls)) fail('UNSAFE', 'malformed CSS URL')
    for (const match of withoutUrls.matchAll(/([a-z_-][\w-]*)\s*\(/gi)) {
      if (!CSS_FUNCTIONS.has(match[1].toLowerCase())) fail('UNSAFE', 'unsupported CSS function')
    }
    for (const match of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) fontFamily(match[1])
    for (const match of css.matchAll(/font-size\s*:\s*([^;}]+)/gi)) fontSize(match[1])
    for (const match of css.matchAll(/font-(weight|style)\s*:\s*([^;}]+)/gi))
      checkFontStyle(match[1].toLowerCase(), match[2], issues)
  }

  parser.on('error', error => fail('XML', error.message))
  parser.on('doctype', () => fail('UNSAFE', 'DTD declarations are forbidden'))
  parser.on('processinginstruction', () => fail('UNSAFE', 'processing instructions are forbidden'))
  parser.on('xmldecl', declaration => {
    if (declaration.version !== '1.0' || declaration.encoding && !/^utf-8$/i.test(declaration.encoding)) {
      fail('XML', 'only XML 1.0 with UTF-8 encoding is supported')
    }
  })
  parser.on('opentag', tag => {
    const aigc = tag.name==='tuyan:AIGC' && tag.uri==='https://tuyansci.cn/metadata/' && stack.at(-1)?.name==='metadata'
    if (stack.at(-1)?.name==='AIGC') fail('UNSAFE', 'AIGC metadata must be text')
    if (!aigc && (tag.uri !== SVG_NS || !(ELEMENTS.has(tag.local) || embeddedPng && tag.local === 'image'))) fail('UNSAFE', `unsupported SVG element ${tag.local}`)
    if (++nodes.length > limits.maxElements || stack.length >= limits.maxDepth) fail('COMPLEXITY', 'element count or nesting limit exceeded')
    if (Object.keys(tag.attributes).length > limits.maxAttributes) fail('COMPLEXITY', 'too many attributes on an element')
    const node = { name: tag.local, attrs: {}, children: [], useTarget: undefined, refs: [], css: '' }
    nodes[nodes.length - 1] = node
    if (stack.length) stack[stack.length - 1].children.push(node)
    else {
      if (tag.local !== 'svg') fail('XML', 'the root element must be svg')
      root = node
    }
    stack.push(node)
    for (const attribute of Object.values(tag.attributes)) {
      const name = attribute.local
      const value = attribute.value
      if (aigc && attribute.name==='xmlns:tuyan') continue
      if (aigc && attribute.name!=='data-tuyan-id') fail('UNSAFE','unsupported AIGC attribute')
      if (attribute.uri === XMLNS_NS) {
        if (![SVG_NS, XLINK_NS, XML_NS].includes(value)) fail('UNSAFE', 'foreign namespaces are unsupported')
        continue
      }
      if (attribute.uri && ![XML_NS, XLINK_NS].includes(attribute.uri)) fail('UNSAFE', 'foreign namespaced attributes are unsupported')
      if (/^on/i.test(name) || ['src', 'base'].includes(name) || attribute.uri === XLINK_NS && name !== 'href') {
        fail('UNSAFE', `unsupported active/external attribute ${name}`)
      }
      if (/\b(?:NaN|Infinity)\b/.test(value)) fail('DIMENSIONS', 'non-finite numeric attribute')
      if (['mask','mix-blend-mode','isolation'].includes(name)) fail('COMPOSITING', 'filter/mask/blending offscreen effects are unsupported')
      if (name==='opacity') checkOpacity(value, node, fail)
      node.attrs[name] = value
      if (name === 'id') {
        if (!value || ids.has(value)) fail('REFERENCE', 'empty or duplicate SVG id')
        ids.set(value, node)
      }
      if (name === 'href' && tag.local === 'image') {
        if (!embeddedPng || !value.startsWith('data:image/png;base64,')) fail('UNSAFE','only embedded PNG images are supported for export')
      } else if (name === 'href') {
        const id = reference(value, node)
        if (tag.local === 'use') node.useTarget = id
      }
      if (name === 'style' || /url\s*\(|\\|@import/i.test(value)) inspectCss(value, node)
      if (name === 'font-family') fontFamily(value)
      if (name === 'font-size') fontSize(value)
      if (name === 'font-weight' || name === 'font-style') checkFontStyle(name.slice(5), value, issues)
    }
    if (tag.local === 'image' && !node.attrs.href) fail('UNSAFE','missing embedded PNG')
    validateEffect(node, fail)
    if (tag.local === 'title') hasTitle = true
    if (node === root) {
      let viewBox
      if (node.attrs.viewBox !== undefined) {
        viewBox = node.attrs.viewBox.trim().split(/[\s,]+/).map(Number)
        if (viewBox.length !== 4 || viewBox.some(n => !Number.isFinite(n)) || viewBox[2] <= 0 || viewBox[3] <= 0) {
          fail('DIMENSIONS', 'viewBox must have four finite numbers and positive extents')
        }
      }
      const width = length(node.attrs.width)
      const height = length(node.attrs.height)
      if ((!width || !height) && !viewBox) fail('DIMENSIONS', 'provide both dimensions or a viewBox')
      dimensions(width ?? (height ? height * viewBox[2] / viewBox[3] : viewBox[2]),
        height ?? (width ? width * viewBox[3] / viewBox[2] : viewBox[3]), limits)
    }
  })
  const characterData = value => {
    if (stack.at(-1)?.name === 'style') stack.at(-1).css += value
    if (stack.some(node => TEXT_ELEMENTS.has(node.name))) {
      text += value
      if (text.length > limits.maxTextCharacters) fail('COMPLEXITY', 'text character limit exceeded')
    }
  }
  parser.on('text', characterData)
  parser.on('cdata', characterData)
  parser.on('closetag', () => {
    const node = stack.pop()
    if (node.name === 'style') inspectCss(node.css, node)
  })
  parser.write(svg).close()
  if (!root) fail('XML', 'missing SVG root')
  for (const ref of refs) {
    if (!ids.has(ref.id)) fail('REFERENCE', `unresolved local reference #${ref.id}`)
    ref.owner.refs.push(ids.get(ref.id))
  }
  // Walk reference/child edges before resvg can expand an exponential <use>
  // tree, recurse through gradients, or encounter a reference cycle.
  const memo = new Map()
  const visiting = new Set()
  const expansion = (node, depth) => {
    if (visiting.has(node)) fail('REFERENCE', 'cyclic SVG reference')
    if (depth > limits.maxDepth) fail('REFERENCE', 'reference expansion is too deep')
    if (memo.has(node)) return memo.get(node)
    visiting.add(node)
    let count = 1
    for (const child of [...node.children, ...node.refs]) {
      count += expansion(child, depth + 1)
      if (count > limits.maxExpandedElements) fail('COMPLEXITY', 'expanded SVG element limit exceeded')
    }
    visiting.delete(node)
    memo.set(node, count)
    return count
  }
  expansion(root, 0)
  const effectCost = new Map()
  function checkEffects(node) {
    if (effectCost.has(node)) return effectCost.get(node)
    let depth = 0, count = 0
    for (const child of [...node.children,...node.refs]) {
      const sub = checkEffects(child)
      depth = Math.max(depth, sub.depth)
      count += sub.count
    }
    if (node.translucent || node.attrs.filter || ['pattern','filter'].includes(node.name)) depth++
    if (node.attrs.filter || node.name==='pattern' || node.name==='filter' || node.name.startsWith('fe')) count++
    if (depth>4 || count>96) fail('COMPOSITING','too many nested or expanded offscreen effects')
    const cost = {depth,count}
    effectCost.set(node,cost)
    return cost
  }
  checkEffects(root)
  const clipMemo=new Map()
  const clipCost=node=>{
    if(clipMemo.has(node))return clipMemo.get(node)
    let cost=(node.attrs['clip-path'] && node.attrs['clip-path']!=='none'?1:0)
      + (node.name==='symbol' || node.name==='svg' && node!==root ? 1 : 0)
    for(const child of [...node.children,...node.refs]) {cost+=clipCost(child);if(cost>2048)fail('COMPOSITING','scientific composition exceeds 2048 bounded clips/viewports')}
    clipMemo.set(node,cost);return cost
  }
  clipCost(root)
  // Markers also establish viewports. Bound recursive marker/reference chains,
  // while allowing many independent normal arrows in a scientific figure.
  const markerMemo = new Map()
  const markerDepth = node => {
    if (markerMemo.has(node)) return markerMemo.get(node)
    let nested = 0
    for (const child of [...node.children, ...node.refs]) nested = Math.max(nested, markerDepth(child))
    const depth = nested + (node.name === 'marker' ? 1 : 0)
    if (depth > 2) fail('COMPOSITING', 'nested marker viewport chains exceed depth two')
    markerMemo.set(node, depth)
    return depth
  }
  markerDepth(root)
  const weightMemo=new Map()
  const weight=node=>{
    if(weightMemo.has(node))return weightMemo.get(node)
    let size=Object.values(node.attrs).reduce((sum,value)=>sum+value.length,0)+node.css.length
    // In a generated composition these bytes are separately bounded by the
    // source limit and decoded pixel budget, not part of path expansion.
    if (workerData?.embeddedPng && embeddedPng && node.name === 'image') size -= node.attrs.href.length
    for(const child of [...node.children,...node.refs]) {size+=weight(child);if(size>2_000_000)fail('COMPLEXITY','expanded attribute/geometry content exceeds 2 million characters')}
    if(size>2_000_000)fail('COMPLEXITY','expanded geometry limit exceeded')
    weightMemo.set(node,size);return size
  }
  weight(root)
  if (!hasTitle) issues.add('SVG has no title element; check the figure description separately.')
  return { text, codeIssues: [...issues], requestedFamilies: [...requestedFamilies] }
}

async function render(svg, limits) {
  const validationOptions = {embeddedPng: workerData.embeddedPng === true}
  const validated = validate(svg, limits, validationOptions)
  const { lockedFonts, glyphLookup, rasterTextRuns } = fontTools()
  const paintSource = rasterTextRuns(svg)
  if (paintSource !== svg) validate(paintSource, limits, validationOptions)
  const paint = resolveFontAliases(paintSource)
  let manifest, buffers
  try {
    const fonts = lockedFonts()
    manifest = fonts.manifest
    buffers = [...fonts.buffers, ...systemFaces()]
  } catch (error) {
    fail('FONT_UNAVAILABLE', `packaged fonts could not be verified (${error.code || 'invalid font package'})`)
  }
  const lookups = buffers.map(glyphLookup)
  const unchanged = new Set(workerData.unchangedText)
  for (const character of new Set(validated.text)) {
    const code = character.codePointAt(0)
    if (/^[\t\r\n ]$/.test(character)) continue
    if (!lookups.some(lookup => lookup(code))) {
      // An existing unselected glyph can be outside the bundled fonts. Still
      // render the full SVG and disclose the fallback. New text stays strict.
      if (unchanged.has(character)) {
        validated.codeIssues.push('An unchanged original glyph is unavailable in the preview font.')
        continue
      }
      fail('FONT_GLYPH', `bundled fonts do not support U+${code.toString(16).toUpperCase().padStart(4, '0')}; use supported text or outline the glyph`)
    }
  }
  const { Resvg, initWasm } = require('@resvg/resvg-wasm')
  const bounded = compileBoundedResvgWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')), limits.maxWasmMemoryBytes)
  await initWasm(bounded.module)
  const options = {
    dpi: 96, languages: ['zh-CN', 'en'],
    font: { fontBuffers: buffers, defaultFontFamily: 'Noto Sans', sansSerifFamily: 'Noto Sans',
      serifFamily: 'Noto Sans', monospaceFamily: 'Noto Sans', cursiveFamily: 'Noto Sans', fantasyFamily: 'Noto Sans' },
  }
  let instance, raster, trapped = false
  try {
    instance = new Resvg(paint, options)
    dimensions(instance.width, instance.height, limits)
    if (instance.imagesToResolve().length) fail('UNSAFE', 'renderer found an external image dependency')
    raster = instance.render()
    dimensions(raster.width, raster.height, limits)
    return { ok: true, png: raster.asPng(), width: raster.width, height: raster.height,
      codeIssues: validated.codeIssues, renderer: 'resvg-wasm@2.6.2/scientific-composition-v2/memory-256MiB',
      fontInfo: { families: [...new Set(manifest.fonts.map(font => font.family))],
        sha256: Object.fromEntries(manifest.fonts.map(font => [font.file, font.sha256])), requestedFamilies: validated.requestedFamilies } }
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) {
      trapped = true
      // Rust's allocator traps on failed memory.grow; stack/bounds traps are also
      // failed bounded execution. Do not claim a specific allocation was measured.
      fail('RESOURCE_LIMIT', `bounded WASM execution failed (memory/stack/allocation trap; ${bounded.maximumBytes / 1048576}MiB linear-memory cap)`)
    }
    throw error
  } finally {
    // A trapped allocator may leave partial Rust objects; terminate the whole
    // worker instead of entering its destructors after a failed allocation.
    if (!trapped) { raster?.free(); instance?.free() }
  }
}

module.exports = {validate}
if (workerData?.svg && require.main === module) render(workerData.svg, workerData.limits)
  .then(result => parentPort.postMessage(result))
  .catch(error => parentPort.postMessage({ ok: false,
    error: error?.message?.startsWith('PROGRAMMATIC_SVG_') ? error.message : `PROGRAMMATIC_SVG_RENDER_FAILED: ${error?.message || 'unknown error'}` }))
