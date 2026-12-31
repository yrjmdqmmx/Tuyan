import { SCIENTIFIC_ICON_PATHS } from '../../../packages/figure-taxonomy/src/scientific-icons.js'
import { svgElements, escapeXml } from './svg-semantic-layers.js'

function invalid(): never {
  throw Error('SVG_ICON_VALIDATION: unsafe or oversized SVG icon markup')
}
function safeTransform(value: string) {
  if (value.length > 180) return false
  let count = 0, valid = true
  const rest = value.replace(/(translate|scale|rotate)\s*\(([^()]*)\)/g, (_, name, args) => {
    const values = args.trim().split(/[\s,]+/)
    if (
      ++count > 4 ||
      !(name === 'rotate' ? [1, 3] : [1, 2]).includes(values.length) ||
      values.some(
        (v: string) =>
          !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v) ||
          Math.abs(Number(v)) > 100000 ||
          (name === 'scale' && (Number(v) === 0 || Math.abs(Number(v)) > 128))
      )
    )
      valid = false
    return ''
  })
  return valid && count > 0 && !rest.replace(/[,\s]/g, '')
}

/** Operates between SVG sanitization and the renderer's strict allowlist.
 * An icon hint on existing art must never replace the art. Rewrite only the
 * opening tag so nested groups still go through this same pass. */
export function expandScientificIcons(svg: string) {
  if (!svg.includes('data-tuyan-icon-ref')) return svg
  const limit = 2 * 1024 * 1024
  if (Buffer.byteLength(svg) > limit) invalid()
  const out: string[] = []
  let cursor = 0, count = 0
  for (const el of svgElements(svg)) {
    const a = el.attributes, id = a['data-tuyan-icon-ref']
    if (id === undefined) continue
    if (Object.keys(a).some(name => /^(?:on|(?:xlink:)?href$)/i.test(name))) invalid()
    const empty = el.openEnd === el.end || !svg.slice(el.openEnd, svg.lastIndexOf('</', el.end - 1)).trim()
    out.push(svg.slice(cursor, el.start))
    if (el.name !== 'g' || !empty) {
      const attrs = Object.entries(a).filter(([name]) => name !== 'data-tuyan-icon-ref')
        .map(([name,value]) => ' ' + name + '="' + escapeXml(value) + '"')
      out.push('<' + el.name + attrs.join('') + (el.openEnd === el.end ? '/>' : '>'))
      cursor = el.openEnd
      continue
    }
    cursor = el.end
    // Omit unusable empty hints instead of drawing a symbol in the wrong place.
    if (!Object.hasOwn(SCIENTIFIC_ICON_PATHS,id) || (a.transform !== undefined && !safeTransform(a.transform))) continue
    if (++count > 128) invalid()
    const attrs: string[] = []
    for (const name of ['id','data-tuyan-id','data-tuyan-node','data-tuyan-part','transform']) {
      const value = a[name]
      if (value === undefined) continue
      if (name === 'transform' || (name === 'data-tuyan-part' ? value === 'shape' : /^[\w-]{1,80}$/.test(value)))
        attrs.push(name + '="' + escapeXml(value) + '"')
    }
    const color = [a.color,a.stroke].find(v => /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) || '#263746'
    out.push(
      '<g data-tuyan-icon="' + id + '" fill="none" stroke="' + color +
      '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"' +
      (attrs.length ? ' ' + attrs.join(' ') : '') + '>',
      SCIENTIFIC_ICON_PATHS[id].replaceAll('currentColor', color),
      '</g>'
    )
  }
  const expanded = out.join('') + svg.slice(cursor)
  if (Buffer.byteLength(expanded) > limit) invalid()
  if (!/<(?:path|rect|line|polyline|polygon|ellipse|circle|text|use)\b/.test(expanded))
    throw Error('SVG_EMPTY: no drawable elements after icon expansion')
  return expanded
}
