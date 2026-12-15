import type { ConnectorKind } from '../../../packages/types/src/figure-p2.js'

// The packaged rasterizer treats SVG2 auto-start-reverse as a fixed 0°
// angle. Mirrored geometry with SVG1.1 auto works in both that renderer
// and browsers, including for vertical, diagonal and leftward edges.
export function markerMarkup(kind: ConnectorKind, id: string, ink: string, start = false) {
  const path = kind === 'inhibition' ? 'M7 0H9V10H7Z' :
    kind === 'reversible' ? (start ? 'M10 9L1 5H10Z' : 'M0 1L9 5H0Z') :
    start ? 'M10 1L1 5L10 9Z' : 'M0 1L9 5L0 9Z'
  return `<marker id="${id}" markerWidth="7" markerHeight="7" viewBox="0 0 10 10" refX="${start ? 1 : 9}" refY="5" markerUnits="strokeWidth" orient="auto"><path d="${path}" fill="${ink}"/></marker>`
}
export function hasStartMarker(kind: ConnectorKind) {
  return kind === 'bidirectional' || kind === 'reversible'
}
