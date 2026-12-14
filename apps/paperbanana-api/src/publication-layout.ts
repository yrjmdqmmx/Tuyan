import {
  figureStyleForRequest,
  resolveFigureStyle,
  type FigureStyle
} from '../../../packages/figure-taxonomy/src/figure-style.js'

export type LayoutStyle = FigureStyle & { figureStyle?: FigureStyle }
export type DiagramViewport = LayoutStyle & {
  width: number
  height: number
  minFontPx: number
  minStrokePx?: number
}
export function publicationLayout(options: LayoutStyle, width: number, minimum = 0) {
  const style = figureStyleForRequest(options)
  const token = resolveFigureStyle(style)
  // No physical target on a legacy request means its original pixel floor
  // still governs. Use the final viewBox width, including any 8MP downscale.
  const pxPerPt = style.widthMm ? (width * 25.4) / (72 * style.widthMm) : 0
  const ceil = (n: number) => Math.ceil(n * 1000) / 1000
  const minFontPx = Math.max(minimum, ceil(token.minFontPt * pxPerPt))
  const minStrokePx = ceil(token.minStrokePt * pxPerPt)
  const maxFontPx = Math.max(18, minimum * 1.4, token.typography.body.pt * pxPerPt, minFontPx)
  return { style, token, minFontPx, minStrokePx, maxFontPx, pxPerPt }
}
export function readabilityError(fontPx: number, layout: ReturnType<typeof publicationLayout>) {
  const { pxPerPt, token, minFontPx } = layout
  if (!pxPerPt)
    return 'readability: ' + fontPx + 'px < ' + minFontPx + 'px; enlarge output or reduce panel density'
  return (
    'readability: ' +
    token.widthMm +
    ' mm 内字号仅 ' +
    (fontPx / pxPerPt).toFixed(2) +
    ' pt，目标至少 ' +
    token.minFontPt +
    ' pt、线宽至少 ' +
    token.minStrokePt +
    ' pt。请减少节点、拆分面板或改用更宽的栏幅。'
  )
}
