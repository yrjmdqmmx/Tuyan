import { SaxesParser } from 'saxes'
import { auditVector } from './preflight-vector.js'
import { identity, multiply, transform, textBounds, textOverlaps } from './text-geometry.js'
/** Source text + inherited transforms, measured in final panel pixels. Does not
 * move glyphs/marks or mutate validated numeric SVG. Unknown CSS is a non-pass. */
export function inspectPanelReadability(
  svg: string,
  viewport: { width: number; height: number; minFontPx: number; minStrokePx?: number }
) {
  const issues: string[] = [],
    texts: any[] = [],
    stack: any[] = []
  let viewBox: number[] = [],
    css = ''
  const p = new SaxesParser({ xmlns: true })
  p.on('error', (e) => {
    throw e
  })
  p.on('opentag', (t) => {
    const a = Object.fromEntries(Object.values(t.attributes).map((v) => [v.local, v.value]))
    const parent = stack.at(-1) || {
      m: identity,
      font: 16,
      anchor: 'start',
      family: 'Noto Sans',
      weight: '400',
      slant: 'normal'
    }
    const style = Object.fromEntries(
      (a.style || '')
        .split(';')
        .map((v) => v.trim().split(/\s*:\s*/))
        .filter((pair) => pair.length === 2)
    )
    const short = style.font?.match(/([\d.]+)(px|pt)(?:\s|\/)/)
    const size = style['font-size'] || (short?.[1] && short[1] + short[2]) || a['font-size']
    const font = size
      ? parseFloat(size) *
        (/pt$/.test(size)
          ? 96 / 72
          : /em$/.test(size)
            ? parent.font
            : /%$/.test(size)
              ? parent.font / 100
              : 1)
      : parent.font
    const m = multiply(parent.m, transform(a.transform || ''))
    if (stack.length && t.local === 'svg') issues.push('unsupported_nested_viewport')
    if (t.local === 'tspan') issues.push('unsupported_tspan_positioning')
    if (!stack.length)
      viewBox = (a.viewBox || `0 0 ${parseFloat(a.width)} ${parseFloat(a.height)}`)
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    if (a.transform?.replace(/(?:translate|scale|rotate|matrix)\s*\([^)]*\)/g, '').trim())
      issues.push('unsupported_text_transform')
    stack.push({
      tag: t.local,
      a,
      m,
      font,
      text: '',
      anchor: style['text-anchor'] || a['text-anchor'] || parent.anchor,
      family: style['font-family'] || a['font-family'] || parent.family,
      weight: style['font-weight'] || a['font-weight'] || parent.weight,
      slant: style['font-style'] || a['font-style'] || parent.slant
    })
  })
  p.on('text', (text) => {
    if (stack.length) stack.at(-1).text += text
  })
  p.on('closetag', () => {
    const e = stack.pop()
    if (e.tag === 'style') css += e.text
    if (e.tag === 'text' && e.text.trim()) texts.push(e)
  })
  p.write(svg).close()
  if (viewBox.length !== 4 || !viewBox.every(Number.isFinite) || viewBox[2] <= 0 || viewBox[3] <= 0)
    return {
      passed: false,
      issues: ['invalid_viewbox'],
      minTextPx: 0,
      textCount: texts.length,
      textBounds: []
    }
  // Arbitrary selector font sizing cannot safely be inferred here.
  if (/font(?:-size)?\s*:/.test(css)) issues.push('unsupported_css_font_size')
  const scale = Math.min(viewport.width / viewBox[2], viewport.height / viewBox[3]),
    bounds: any[] = [],
    minimum: number[] = []
  for (const t of texts) {
    if (!(t.font > 0 && Number.isFinite(t.font))) {
      issues.push('invalid_font_size')
      continue
    }
    const [a, b, c, d] = t.m,
      x = parseFloat(t.a.x || '0') + parseFloat(t.a.dx || '0'),
      y = parseFloat(t.a.y || '0') + parseFloat(t.a.dy || '0')
    const box = textBounds(t.text, t.m, x, y, t)
    const { x: minX, y: minY } = box,
      maxX = minX + box.width,
      maxY = minY + box.height,
      trace = a * a + b * b + c * c + d * d,
      det = a * d - b * c,
      minScale = Math.sqrt(Math.max(0, (trace - Math.sqrt(Math.max(0, trace * trace - 4 * det * det))) / 2)),
      fontPx = t.font * minScale * scale
    minimum.push(fontPx)
    if (!Number.isFinite(fontPx) || fontPx < viewport.minFontPx - 0.1)
      issues.push('text_below_minimum:' + t.text)
    if (
      minX < viewBox[0] - 0.1 ||
      minY < viewBox[1] - 0.1 ||
      maxX > viewBox[0] + viewBox[2] + 0.1 ||
      maxY > viewBox[1] + viewBox[3] + 0.1
    )
      issues.push('text_outside_source:' + t.text)
    bounds.push({ text: t.text, x: minX, y: minY, width: maxX - minX, height: maxY - minY, fontPx })
  }
  for (const pair of textOverlaps(bounds, undefined, 1)) issues.push('possible_text_overlap:' + pair)
  // Use the same nested viewport, inherited paint and stroke rules as the
  // print preflight. Here the target dimensions are in final viewport pixels.
  const strokeFloor = viewport.minStrokePx ?? 0
  const stroke =
    strokeFloor > 0
      ? auditVector(svg, viewport.width, viewport.minFontPx, strokeFloor, undefined, viewport.height).strokes
      : undefined
  if (stroke?.thinStrokeCount) issues.push('stroke_below_minimum:' + stroke.minStrokePt + 'px')
  if (!texts.length) issues.push('no_measurable_editable_text')
  return {
    passed: issues.length === 0,
    issues: [...new Set(issues)],
    minTextPx: Math.min(...minimum),
    ...(stroke ? { minStrokePx: stroke.minStrokePt } : {}),
    textCount: texts.length,
    sourceViewBox: viewBox,
    uniformScale: scale,
    textBounds: bounds
  }
}
