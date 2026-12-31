import { SaxesParser } from 'saxes'
import { validSvgSize } from './svg-source-limit.cjs'

type Edit = { start: number; end: number; value: string }

// Edit exact source ranges only. No XML reserialization, reference rewriting,
// CSS interpretation, or removal of arbitrary attributes/elements.
export function normalizeSvg(raw: string): string {
  if (!validSvgSize(raw) || /(?:javascript|data):|<!|<\?|&|\\|<style\b|\s(?:style|class)\s*=|<use\b/i.test(raw) ||
      !/<(?:defs|clipPath|filter|mask)\b|\sopacity\s*=/.test(raw)) return raw
  const refs = new Set(Array.from(raw.matchAll(/#([\w.:-]+)/g), match => match[1]))
  const ids = new Set<string>()
  const edits: Edit[] = []
  const stack: { start: number; child: boolean; simple: boolean }[] = []
  const parser = new SaxesParser({ xmlns: false })
  let count = 0
  parser.on('opentag', tag => {
    if (++count > 20000 || stack.length >= 64) throw new Error('complex source')
    const start = raw.lastIndexOf('<', parser.position - 1)
    const parent = stack.at(-1)
    if (parent) parent.child = true
    const a = tag.attributes
    if (a.id && ids.has(a.id)) throw new Error('ambiguous ID')
    if (a.id) ids.add(a.id)
    const simple = (!parent ? tag.name === 'svg' : parent.simple && tag.name === 'g') &&
      !Object.keys(a).some(key => /^(?:fill-opacity|stroke-opacity|marker.*|filter|mask|clip-path)$/.test(key))
    stack.push({ start, child: false, simple })
    // Opacity on overlapping paints or markers is a compositing operation.
    // Even a single paint with fractional alpha can round differently on
    // antialiased pixels in Resvg. Only the exact endpoints are lossless.
    if (!parent?.simple || !tag.isSelfClosing || !/^(?:rect|circle|ellipse|line|path|polygon|polyline)$/.test(tag.name) ||
        !/^[01](?:\.0+)?$/.test(a.opacity) ||
        Object.keys(a).some(key => !/^(?:opacity|fill|stroke|stroke-width|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|points|d|id)$/.test(key))) return
    const paint = a.fill === 'none' ? 'stroke' : a.stroke === 'none' ? 'fill' : undefined
    if (!paint || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(a[paint])) return
    const original = raw.slice(start, parser.position)
    if (Object.values(a).some(v => /\sopacity\s*=/.test(v))) return
    const value = original.replace(/(\s)opacity(?=\s*=)/, '$1' + paint + '-opacity')
    edits.push({ start, end: parser.position, value })
  })
  parser.on('closetag', tag => {
    const { start, child } = stack.pop()!
    if (child || !/^(?:defs|filter|clipPath|mask)$/.test(tag.name)) return
    const original = raw.slice(start, parser.position)
    const match = /^<(defs|filter|clipPath|mask)(?:\s+id\s*=\s*(['"])([A-Za-z_][\w.-]*)\2)?\s*(?:\/>|>\s*<\/\1\s*>)$/.exec(original)
    if (match && !refs.has(match[3])) edits.push({ start, end: parser.position, value: '' })
  })
  try { parser.write(raw).close() } catch { return raw }
  let offset = 0, result = ''
  for (const edit of edits) {
    result += raw.slice(offset, edit.start) + edit.value
    offset = edit.end
  }
  return result + raw.slice(offset)
}
