import { SaxesParser } from 'saxes'

export type SvgElement = {
  name: string
  attributes: Record<string, string>
  start: number
  openEnd: number
  end: number
  directText?: string
  parent?: SvgElement
}
export function svgElements(svg: string, allowPublicDoctype = false, collectText = false): SvgElement[] {
  const parser = new SaxesParser(),
    elements: SvgElement[] = [],
    stack: SvgElement[] = []
  let start = 0
  parser.on('doctype', (value) => {
    if (
      !allowPublicDoctype ||
      !/^\s*svg PUBLIC\s+"-\/\/W3C\/\/DTD SVG 1\.1\/\/EN"\s+"https?:\/\/www\.w3\.org\/Graphics\/SVG\/1\.1\/DTD\/svg11\.dtd"\s*$/.test(
        value
      )
    )
      throw Error('Unsupported SVG doctype')
  })
  parser.on('processinginstruction', () => {
    throw Error('Unsupported XML instruction')
  })
  parser.on('opentagstart', () => {
    start = svg.lastIndexOf('<', parser.position - 1)
  })
  parser.on('opentag', (tag) => {
    if (stack.length > 128 || elements.length >= 150000) throw Error('SVG structure too large')
    const el = {
      name: tag.name,
      attributes: tag.attributes,
      start,
      openEnd: parser.position,
      end: 0,
      parent: stack.at(-1)
    }
    elements.push(el)
    stack.push(el)
  })
  if (collectText) for (const event of ['text','cdata'] as const) parser.on(event, text => {
    const el = stack.at(-1)
    if (el && ['text','tspan','textPath'].includes(el.name)) el.directText = (el.directText || '') + text
  })
  parser.on('closetag', () => {
    stack.pop()!.end = parser.position
  })
  parser.write(svg).close()
  return elements
}
export function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function role(el: SvgElement) {
  const hint = (el.attributes.class || '') + ' ' + (el.attributes.id || '')
  if (el.name === 'text' || /(?:nodeLabel|edgeLabel|label|ticktext)/i.test(hint)) return 'labels'
  if (
    /background|^\s*patch_1$/.test(hint) ||
    (el.name === 'rect' && !el.attributes.x && !el.attributes.y && !el.attributes.stroke)
  )
    return 'background'
  if (/axis|axes|tick|grid/i.test(hint)) return 'axes'
  if (/arrow|edge|connector/i.test(hint) || el.name === 'line') return 'connectors'
  if (/legend|annotation|title/i.test(hint)) return 'annotations'
  if (/series|data|mark|collection|line2d/i.test(hint)) return 'data'
  if (
    ['rect', 'circle', 'ellipse', 'polygon', 'path', 'polyline', 'image', 'use'].includes(el.name) ||
    /node|cluster/i.test(hint)
  )
    return 'shapes'
  return ''
}
// Insert attributes only. Reparenting can alter CSS selectors, transforms and z-order.
export function normalizeSvgLayers(svg: string) {
  const elements = svgElements(svg, true),
    ignored = new Set<SvgElement>(),
    insertions: Array<[number, string]> = []
  if (elements[0]?.attributes['data-tuyan-layer']) return svg
  for (const el of elements) {
    if (!el.parent) continue
    if (
      ignored.has(el.parent) ||
      [
        'defs',
        'clipPath',
        'mask',
        'pattern',
        'symbol',
        'marker',
        'metadata',
        'style',
        'title',
        'desc'
      ].includes(el.name)
    ) {
      ignored.add(el)
      continue
    }
    if (el.attributes['data-tuyan-layer']) {
      ignored.add(el)
      continue
    }
    const semantic = role(el)
    if (semantic) insertions.push([el.start + 1 + el.name.length, ' data-tuyan-layer="' + semantic + '"'])
  }
  let offset = 0
  const parts: string[] = []
  for (const [at, attr] of insertions) {
    parts.push(svg.slice(offset, at), attr)
    offset = at
  }
  return parts.join('') + svg.slice(offset)
}

// Only split self-contained paint runs. Shared definitions, global CSS and
// group-level compositing need the original SVG to retain their semantics.
export function layeredDocumentFromSvg(
  svg: string
): import('../../../packages/types/src/index.js').LayeredFigureDocument | undefined {
  if (Buffer.byteLength(svg) > 240 * 1024) return
  const elements = svgElements(svg, true),
    root = elements[0]
  if (
    !root ||
    Object.keys(root.attributes).some(
      (a) =>
        ![
          'xmlns',
          'xmlns:xlink',
          'width',
          'height',
          'viewBox',
          'font-family',
          'font-size',
          'text-anchor'
        ].includes(a)
    )
  )
    return
  const box = root.attributes.viewBox
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  const width = Number(root.attributes.width || box?.[2]),
    height = Number(root.attributes.height || box?.[3])
  if (![width, height].every((v) => Number.isFinite(v) && v > 0)) return
  type Layer = import('../../../packages/types/src/index.js').LayeredFigureLayer
  const runs: Array<{ role: NonNullable<Layer['semanticRole']>; parts: string[] }> = []
  for (const el of elements) {
    if (['style', 'defs', 'filter', 'mask', 'use', 'image'].includes(el.name)) return
    if (el.parent !== root || ['title', 'desc'].includes(el.name)) continue
    const role = el.attributes['data-tuyan-layer'] as Layer['semanticRole']
    if (
      !role ||
      !['background', 'axes', 'data', 'shapes', 'connectors', 'labels', 'annotations'].includes(role)
    )
      return
    if (runs.at(-1)?.role !== role) runs.push({ role, parts: [] })
    if (runs.length > 64) return
    runs.at(-1)!.parts.push(svg.slice(el.start, el.end))
  }
  if (runs.length < 2) return
  return {
    schemaVersion: 1,
    width,
    height,
    unit: 'px',
    layers: runs.map(({ role, parts }, i) => ({
      id: role + '-' + i,
      name: role,
      semanticRole: role,
      kind: 'svg',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0,
      y: 0,
      width,
      height,
      zIndex: i,
      svgContent: svg.slice(root.start, root.openEnd) + parts.join('') + '</svg>'
    }))
  }
}
