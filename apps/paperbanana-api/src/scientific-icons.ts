import { SCIENTIFIC_ICON_PATHS } from '../../../packages/figure-taxonomy/src/scientific-icons.js'
import { svgElements, escapeXml } from './svg-semantic-layers.js'

function invalid(): never {
  throw Error('INVALID_SCIENTIFIC_ICON: use an empty g, a registered icon and numeric transforms only')
}
function safeTransform(value: string) {
  if (value.length > 180) return false
  let count = 0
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
      invalid()
    return ''
  })
  return count > 0 && !rest.replace(/[,\s]/g, '')
}

/** Replace only an empty, closed placeholder. This never serializes arbitrary
 * attributes into new elements, resolves URLs, or bypasses the SVG allowlist. */
export function expandScientificIcons(svg: string) {
  if (!svg.includes('data-tuyan-icon-ref')) return svg
  if (Buffer.byteLength(svg) > 2 * 1024 * 1024) invalid()
  const out: string[] = []
  let cursor = 0,
    count = 0
  for (const el of svgElements(svg)) {
    const a = el.attributes,
      id = a['data-tuyan-icon-ref']
    if (id === undefined) continue
    if (
      el.name !== 'g' ||
      !Object.hasOwn(SCIENTIFIC_ICON_PATHS, id) ||
      ++count > 128 ||
      (el.openEnd !== el.end && svg.slice(el.openEnd, svg.lastIndexOf('</', el.end - 1)).trim())
    )
      invalid()
    const attrs: string[] = []
    for (const [name, value] of Object.entries(a)) {
      if (name === 'data-tuyan-icon-ref') continue
      if (name === 'color' || name === 'stroke') {
        if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) invalid()
        continue
      }
      if (name === 'transform') {
        if (!safeTransform(value)) invalid()
      } else if (['id', 'data-tuyan-id', 'data-tuyan-node'].includes(name)) {
        if (!/^[\w-]{1,80}$/.test(value)) invalid()
      } else if (name !== 'data-tuyan-part' || value !== 'shape') invalid()
      attrs.push(name + '="' + escapeXml(value) + '"')
    }
    const color = a.color || a.stroke || '#263746'
    out.push(
      svg.slice(cursor, el.start),
      '<g data-tuyan-icon="' +
        id +
        '" fill="none" stroke="' +
        color +
        '" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"' +
        (attrs.length ? ' ' + attrs.join(' ') : '') +
        '>',
      SCIENTIFIC_ICON_PATHS[id].replaceAll('currentColor', color),
      '</g>'
    )
    cursor = el.end
  }
  const expanded = out.join('') + svg.slice(cursor)
  if (Buffer.byteLength(expanded) > 2 * 1024 * 1024) invalid()
  return expanded
}
