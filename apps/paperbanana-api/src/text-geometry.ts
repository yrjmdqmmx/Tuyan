import { measureText } from './font-metrics.js'
export type Matrix = [number, number, number, number, number, number]
export const identity: Matrix = [1, 0, 0, 1, 0, 0]
export const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5]
]
export function transform(raw: string) {
  let out = identity
  for (const m of raw.matchAll(/(translate|scale|rotate|matrix|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const n = m[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    let v: Matrix = identity
    const angle = (n[0] * Math.PI) / 180
    if (m[1] === 'translate') v = [1, 0, 0, 1, n[0], n[1] || 0]
    if (m[1] === 'scale') v = [n[0], 0, 0, n[1] ?? n[0], 0, 0]
    if (m[1] === 'matrix') v = n as Matrix
    if (m[1] === 'skewX') v = [1, 0, Math.tan(angle), 1, 0, 0]
    if (m[1] === 'skewY') v = [1, Math.tan(angle), 0, 1, 0, 0]
    if (m[1] === 'rotate') {
      const c = Math.cos(angle),
        s = Math.sin(angle)
      v = multiply(multiply([1, 0, 0, 1, n[1] || 0, n[2] || 0], [c, s, -s, c, 0, 0]), [
        1,
        0,
        0,
        1,
        -(n[1] || 0),
        -(n[2] || 0)
      ])
    }
    out = multiply(out, v)
  }
  return out
}

export type TextBounds = { text: string; x: number; y: number; width: number; height: number }
type TextStyle = { anchor: string; family: string; weight: string; slant: string; font: number }
/** Advance-based bounds under the full affine transform. A potential collision
 * calls for review, it does not establish glyph-by-glyph ink overlap. */
export function textBounds(text: string, m: Matrix, x: number, y: number, style: TextStyle): TextBounds {
  const [a, b, c, d, e, f] = m
  const fontSize = style.font
  const w = measureText(text, {
    fontSize,
    family: style.family,
    bold: /^(?:bold|bolder|[6-9]00)$/.test(style.weight),
    italic: style.slant === 'italic'
  })
  const left = x - (style.anchor === 'middle' ? w / 2 : style.anchor === 'end' ? w : 0)
  const points = [left, left + w].flatMap((px) =>
    [y - fontSize * 0.96, y + fontSize * 0.23].map((py) => ({
      x: a * px + c * py + e,
      y: b * px + d * py + f
    }))
  )
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  const minX = Math.min(...xs),
    minY = Math.min(...ys)
  return { text, x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY }
}

function intersects(a: TextBounds, b: TextBounds, tolerance: number) {
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > tolerance &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > tolerance
  )
}
/** Preserve text order when matching the original and fixed document. Bounded
 * sweep prevents adversarial dense SVGs from triggering quadratic work. */
export function textOverlaps(boxes: TextBounds[], before?: TextBounds[], tolerance = 0.1) {
  const warnings: string[] = []
  const order = boxes.map((_, i) => i).sort((i, j) => boxes[i].x - boxes[j].x)
  let comparisons = 0
  for (let i = 0; i < order.length; i++) {
    const a = boxes[order[i]]
    for (let j = i + 1; j < order.length; j++) {
      const b = boxes[order[j]]
      if (b.x >= a.x + a.width - tolerance) break
      if (++comparisons > 100000) return [...warnings, '文字密集，部分重叠需人工复核']
      if (!intersects(a, b, tolerance)) continue
      if (
        before?.[order[i]] &&
        before?.[order[j]] &&
        intersects(before[order[i]], before[order[j]], tolerance)
      )
        continue
      warnings.push(a.text.trim().slice(0, 70) + ' / ' + b.text.trim().slice(0, 70))
      if (warnings.length >= 24) return warnings
    }
  }
  return warnings
}
