'use strict'

const svgpath = require('svgpath')
const { length } = require('./scene.cjs')

function styles(a, inherited = {}) {
  const out = { ...inherited, ...a }
  for (const item of (a.style || '').split(';')) {
    const i = item.indexOf(':')
    if (i > 0)
      out[item.slice(0, i).trim().toLowerCase()] = item
        .slice(i + 1)
        .replace(/!\s*important\s*$/i, '')
        .trim()
  }
  return out
}

// Recognize geometry, never IDs such as "arrow" or "inhibit". Everything
// else stays in the SVG so resvg can resolve markerUnits, viewBox and orient.
function simpleTriangle(marker, end) {
  if (!marker || marker.attrs.transform || marker.attrs.style) return false
  const shapes = marker.children.filter((n) => typeof n === 'object')
  if (shapes.length !== 1 || !['path', 'polygon'].includes(shapes[0].tag)) return false
  if ([marker.attrs.markerWidth, marker.attrs.markerHeight].some((v) => v != null && !(parseFloat(v) > 0)))
    return false
  const a = shapes[0].attrs
  for (const attrs of [marker.attrs, a]) {
    if (
      attrs.transform ||
      attrs.style ||
      attrs.class ||
      attrs['clip-path'] ||
      attrs.filter ||
      attrs.display === 'none' ||
      attrs.visibility === 'hidden' ||
      attrs.opacity != null ||
      attrs['fill-opacity'] != null ||
      /^(?:none|transparent|url\()/i.test(attrs.fill || '') ||
      (attrs.stroke && attrs.stroke !== 'none')
    )
      return false
  }
  const d = a.d || 'M' + a.points + 'Z'
  const path = svgpath(d).abs()
  if (path.err || !/^MLLZ?$/i.test(path.segments.map((s) => s[0]).join(''))) return false
  const vertices = path.segments.slice(0, 3)
  const orient = marker.attrs.orient
  if (orient && !['auto', 'auto-start-reverse', '0'].includes(orient)) return false
  const direction = end === 'start' && orient !== 'auto-start-reverse' ? -1 : 1
  return vertices.some(([, x, y], i) => {
    const [, x1, y1] = vertices[(i + 1) % 3],
      [, x2, y2] = vertices[(i + 2) % 3]
    return x1 === x2 && (x - x1) * direction > 0 && y1 !== y2 && y === (y1 + y2) / 2
  })
}
const markerId = (value) => value?.trim().match(/^url\(\s*(['"]?)#([\w.:-]+)\1\s*\)$/i)?.[2]

function pptxArrows(n, style, markers, hasMarkerRules, notice) {
  const arrows = {}
  if (!['line', 'path', 'polyline'].includes(n.tag)) return arrows
  for (const end of ['start', 'mid', 'end']) {
    const key = 'marker-' + end
    const id = markerId(style[key])
    if (!id) continue
    const marker = markers.get(id)
    if (!marker) {
      notice('PowerPoint ' + key + ' 引用的 #' + id + ' 不是 marker，未添加箭头')
      continue
    }
    if (hasMarkerRules || end === 'mid' || style.marker || !simpleTriangle(marker, end)) {
      notice(
        'PowerPoint ' + key + ' #' + id + ' 按 SVG 标记几何单独绘制，非原生三角箭头；裁剪效果可能转为局部位图'
      )
      continue
    }
    if (!['auto', 'auto-start-reverse'].includes(marker.attrs.orient))
      notice('PowerPoint ' + key + ' #' + id + ' 固定方向的三角标记已随线条旋转，请核对方向')
    arrows[end] = true
    // Suppress only a successfully mapped marker, including the editor's
    // inline !important copy, so it is never rendered a second time.
    n.attrs[key] = 'none'
    if (n.attrs.style)
      n.attrs.style = n.attrs.style
        .split(';')
        .filter((item) => item.split(':')[0].trim().toLowerCase() !== key)
        .join(';')
  }
  return arrows
}

function relative(value, em, allowPercent = true) {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+))(em|%)$/i.exec(value?.trim())
  if (match) return match[2] === '%' ? (allowPercent ? (+match[1] * em) / 100 : NaN) : +match[1] * em
  return length(value)
}

function textRuns(n, inherited, notice) {
  let cursor = 0
  const runs = []
  function visit(el, parent, parentFont, shift) {
    const own = styles(el.attrs)
    const style = { ...parent, ...own }
    const font =
      relative(own['font-size'] || own.font?.match(/([\d.]+(?:px|pt))\s+/)?.[1], parentFont) || parentFont
    if (el !== n && (own.x != null || own.y != null || own.dx != null)) {
      notice('PowerPoint 不支持逐字绝对定位或水平位移，已按连续文本排列 tspan')
    }
    if (el !== n && own.dy != null) {
      const dy = relative(own.dy, font, false)
      if (Number.isFinite(dy)) cursor -= dy
      else notice('PowerPoint 无法还原 tspan dy 的多值或相对画布位移，请核对上下标')
    }
    const baseline = own['baseline-shift']
    if (baseline && baseline !== 'baseline') {
      const delta =
        baseline === 'sub' ? -0.4 * font : baseline === 'super' ? 0.3 * font : relative(baseline, font)
      if (Number.isFinite(delta)) shift += delta
      else notice('PowerPoint 无法还原此 baseline-shift，请核对上下标')
    }
    for (const child of el.children) {
      if (typeof child === 'string') {
        // pptxgenjs 4 multiplies baseline by 50. OOXML uses 100000
        // for a shift of one em and positive offsets move text upward.
        const baseline = ((cursor + shift) / font) * 2000
        if (Math.abs(baseline) > 2000)
          notice('PowerPoint 文本基线超过一个字号，已限制偏移，请核对上下标或多行排版')
        runs.push({ text: child, style, font, baseline: Math.max(-2000, Math.min(2000, baseline)) })
      } else visit(child, style, font, shift)
    }
  }
  visit(n, inherited, relative(inherited['font-size'], 16) || 16, 0)
  return runs
}
module.exports = { styles, textRuns, pptxArrows }
