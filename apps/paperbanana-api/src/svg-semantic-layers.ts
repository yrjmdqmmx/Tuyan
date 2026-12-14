import { markerMarkup } from './svg-connector-marker.js'
import type { ConnectorKind } from '../../../packages/types/src/figure-p2.js'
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
  if (collectText)
    for (const event of ['text', 'cdata'] as const)
      parser.on(event, (text) => {
        const el = stack.at(-1)
        if (el && ['text', 'tspan', 'textPath'].includes(el.name))
          el.directText = (el.directText || '') + text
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
  if (el.attributes['data-panel']) return 'panel'
  const hint = (el.attributes.class || '') + ' ' + (el.attributes.id || '')
  if (/legend|annotation|title/i.test(hint)) return 'annotations'
  if (el.name === 'text' || /(?:nodeLabel|edgeLabel|label|ticktext)/i.test(hint)) return 'labels'
  if (
    /background|^\s*patch_1$/.test(hint) ||
    (el.name === 'rect' && !el.attributes.x && !el.attributes.y && !el.attributes.stroke)
  )
    return 'background'
  if (/axis|axes|tick|grid/i.test(hint)) return 'axes'
  if (/arrow|edge|connector/i.test(hint) || el.name === 'line') return 'connectors'
  if (/series|data|mark|collection|line2d/i.test(hint)) return 'data'
  if (
    ['rect', 'circle', 'ellipse', 'polygon', 'path', 'polyline', 'image', 'use'].includes(el.name) ||
    /node|cluster/i.test(hint)
  )
    return 'shapes'
  return ''
}
type SemanticRole = NonNullable<
  import('../../../packages/types/src/index.js').LayeredFigureLayer['semanticRole']
>
const roles = new Set([
  'background',
  'axes',
  'data',
  'shapes',
  'connectors',
  'labels',
  'annotations',
  'panel',
  'custom'
])
const nonPaint = new Set([
  'defs',
  'clipPath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'metadata',
  'style',
  'title',
  'desc',
  'linearGradient',
  'radialGradient',
  'filter'
])
function semanticRole(el: SvgElement): SemanticRole {
  const declared = el.attributes['data-tuyan-layer']
  if (declared === 'legend') return 'annotations'
  if (roles.has(declared)) return declared as SemanticRole
  return role(el) || 'custom'
}
// Match complete quoted attributes. Text inside another property's value is
// never treated as an attribute, even when it contains the literal name.
function opening(svg: string, el: SvgElement, marker: string) {
  const tag = svg.slice(el.start, el.openEnd)
  const stripped = !Object.hasOwn(el.attributes, 'data-tuyan-layer')
    ? tag
    : tag.replace(/"[^"]*"|'[^']*'|(\sdata-tuyan-layer\s*=\s*(?:"[^"]*"|'[^']*'))/g, (attr, layer) =>
        layer ? '' : attr
      )
  const insertion = el.name.length + 1
  return stripped.slice(0, insertion) + marker + stripped.slice(insertion)
}

// Simple selectors for existing elements cannot match a new unstyled group.
// Unknown CSS, positional selectors and rules for g itself stay untouched.
function dependsOnAncestry(svg: string, el: SvgElement) {
  if (el.name !== 'style' || el.openEnd === el.end) return false
  const css = svg.slice(el.openEnd, svg.lastIndexOf('</', el.end - 1))
  const rules = css.split('}')
  if (rules.pop()!.trim()) return true
  const simple = /^(?:[.#][\w-]+|text|tspan|rect|line|path|polyline|polygon|circle|ellipse|image|use)$/
  return rules.some((rule) => {
    const brace = rule.indexOf('{')
    if (brace < 1 || rule.lastIndexOf('{') !== brace) return true
    return rule
      .slice(0, brace)
      .split(',')
      .some((selector) =>
        selector
          .trim()
          .split(/\s+/)
          .some((token) => !simple.test(token))
      )
  })
}

// Semantic layers belong on direct child groups. Keep the original z-order,
// never split a transformed group, and do not change ancestry for global CSS
// that might select the wrappers or depend on child/sibling relationships.
export function normalizeSvgLayers(svg: string) {
  const elements = svgElements(svg, true),
    root = elements[0]
  if (root?.name !== 'svg') return svg
  const structuralStyles = elements.some((el) => dependsOnAncestry(svg, el))
  let offset = root.openEnd,
    run = '',
    runEnd = 0
  const parts = [svg.slice(0, root.start), opening(svg, root, '')]
  function closeRun() {
    if (!run) return
    parts.push(svg.slice(offset, runEnd), '</g>')
    offset = runEnd
    run = ''
  }
  for (const el of elements) {
    if (el === root) continue
    if (el.parent !== root) {
      // Legacy renderers sometimes marked every descendant. Keep their
      // geometry, order and transforms, with a single editable role at root.
      if (Object.hasOwn(el.attributes, 'data-tuyan-layer')) {
        parts.push(svg.slice(offset, el.start), opening(svg, el, ''))
        offset = el.openEnd
      }
      continue
    }
    const paint = !nonPaint.has(el.name) && !Object.hasOwn(el.attributes, 'data-tuyan-document-background')
    const semantic = paint ? semanticRole(el) : ''
    const wrap = paint && el.name !== 'g' && !structuralStyles
    if (!wrap || semantic !== run) closeRun()
    parts.push(svg.slice(offset, el.start))
    if (wrap && !run) {
      run = semantic
      parts.push('<g data-tuyan-layer="' + run + '">')
    }
    const attr = paint && el.name === 'g' ? ' data-tuyan-layer="' + semantic + '"' : ''
    parts.push(opening(svg, el, attr))
    offset = el.openEnd
    runEnd = el.end
  }
  closeRun()
  return parts.join('') + svg.slice(offset)
}

// The editor recreates the semantic group itself. Only preserve a content
// wrapper if its other attributes (e.g. transform/opacity) must be copied.
export function semanticLayerContent(svg: string, el: SvgElement) {
  if (el.name !== 'g') return opening(svg, el, '') + svg.slice(el.openEnd, el.end)
  if (Object.keys(el.attributes).some((key) => key !== 'data-tuyan-layer')) {
    const marker = el.attributes['data-tuyan-layer-content'] ? '' : ' data-tuyan-layer-content="true"'
    return opening(svg, el, marker) + svg.slice(el.openEnd, el.end)
  }
  return el.end === el.openEnd ? '' : svg.slice(el.openEnd, svg.lastIndexOf('</', el.end - 1))
}
// Only the fixed compiler's static polygons and P2's single-path markers
// can move with a connector layer. Leave other defs and shared paints opaque.
export function connectorDefinitions(svg:string,elements:SvgElement[]) {
  const root=elements[0], defs=elements.filter(e=>e.name==='defs')
  if(!defs.length)return ''
  if(defs.length!==1||defs[0].parent!==root||Object.keys(defs[0].attributes).length)return
  const ids=new Set<string>()
  for(const el of elements){
    const a=el.attributes
    if(el.parent===defs[0]){
      const compilerMarker = /^tuyan-(arrow|inhibition|bidirectional|reversible)(-start)?$/.exec(a.id)
      if (el.name === 'marker' && compilerMarker) {
        const markup = svg.slice(el.start,el.end)
        const ink = /fill="(#[0-9a-f]{6})"/i.exec(markup)?.[1]
        const kind = compilerMarker[1] as ConnectorKind
        if (ids.has(a.id) || !ink || markup !== markerMarkup(kind,a.id,ink,Boolean(compilerMarker[2]))) return
        ids.add(a.id)
        continue
      }
      if(el.name!=='marker'||!/^marker(?:Back)?_[-\w]+$/.test(a.id)||ids.has(a.id)||
        !Object.keys(a).every(k=>['id','markerUnits','markerWidth','markerHeight','viewBox','refX','refY','orient','overflow'].includes(k))||
        a.orient!=='auto'||a.markerUnits!=='strokeWidth'||a.overflow!=='visible'||
        !['markerWidth','markerHeight','refX','refY','viewBox'].every(k=>/^[\d. ]+$/.test(a[k])))return
      ids.add(a.id)
    }else if(el.start>defs[0].start&&el.end<defs[0].end){
      if(el.parent?.name==='marker'&&el.parent.attributes.id?.startsWith('tuyan-')&&el.name==='path')continue
      if(el.parent?.name!=='marker'||el.name!=='polygon'||
        !Object.keys(a).every(k=>['id','points','fill'].includes(k))||
        !/^arrow(?:Back)?_[-\w]+$/.test(a.id)||!/^[\d., -]+$/.test(a.points)||!/^#[0-9a-f]{6}$/i.test(a.fill))return
    }
  }
  if(!ids.size)return
  let used=false
  for(const el of elements)for(const [name,value] of Object.entries(el.attributes)){
    if(!/url\s*\(/i.test(value))continue
    const id=/^url\(#([-\w]+)\)$/.exec(value)?.[1]
    if(!['marker-start','marker-end'].includes(name)||!id||!ids.has(id)||
      el.parent?.attributes['data-tuyan-layer']!=='connectors'||el.parent?.parent!==root)return
    used=true
  }
  return used?svg.slice(defs[0].start,defs[0].end):undefined
}
// Only split self-contained paint runs. Shared definitions, global CSS and
// group-level compositing need the original SVG to retain their semantics.
export function layeredDocumentFromSvg(
  svg: string
): import('../../../packages/types/src/index.js').LayeredFigureDocument | undefined {
  if (Buffer.byteLength(svg) > 240 * 1024) return
  svg = normalizeSvgLayers(svg)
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
  const mm = (v:string) => /^\d+(?:\.\d+)?mm$/.test(v) && parseFloat(v) > 0
  const physical = mm(root.attributes.width) && mm(root.attributes.height) && box?.length === 4 && box.every(Number.isFinite)
  const width = Number(physical ? box[2] : root.attributes.width || box?.[2]),
    height = Number(physical ? box[3] : root.attributes.height || box?.[3])
  if (![width, height].every((v) => Number.isFinite(v) && v > 0)) return
  const definitions=connectorDefinitions(svg,elements)
  if(definitions===undefined)return
  const runs: Array<{ role: SemanticRole; content: string }> = []
  for (const el of elements) {
    if (['style', 'filter', 'mask', 'use', 'image'].includes(el.name)) return
    if(el.name==='defs')continue
    if (el.parent !== root || ['title', 'desc', 'metadata'].includes(el.name)) continue
    const role = el.attributes['data-tuyan-layer'] as SemanticRole
    if (!roles.has(role) || el.name !== 'g') return
    const content=semanticLayerContent(svg,el)
    if(!content.trim())continue
    if(definitions&&role==='connectors'&&runs.some(run=>run.role==='connectors'))return
    runs.push({ role, content: (role==='connectors'?definitions:'')+content })
    if (runs.length > 64) return
  }
  if (runs.length < 2) return
  return {
    schemaVersion: 1,
    width,
    height,
    unit: 'px',
    layers: runs.map(({ role, content }, i) => ({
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
      svgContent: svg.slice(root.start, root.openEnd) + content + '</svg>'
    }))
  }
}
