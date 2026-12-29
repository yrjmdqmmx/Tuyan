'use strict'

// Map source units to the output viewport. Its inverse gives the full rectangle
// to paint in source coordinates, including any margins left by "meet".
function svgViewport([x, y, w, h], width, height, aspect = '') {
  const match = /^(?:(none)|x(Min|Mid|Max)Y(Min|Mid|Max)(?:\s+(meet|slice))?)$/.exec(aspect.trim())
  let sx = width / w, sy = height / h
  if (!match?.[1]) sx = sy = match?.[4] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy)
  const align = side => side === 'Min' ? 0 : side === 'Max' ? 1 : 0.5
  const vw = width / sx, vh = height / sy
  return {sx, sy, frame: {x: x + (w-vw)*align(match?.[2]), y: y + (h-vh)*align(match?.[3]), width: vw, height: vh}}
}
function length(v) {
  const m=/^\s*([+\-\d.eE]+)\s*(px|mm|cm|in|pc|pt)?\s*$/.exec(v)
  return m?Number(m[1])*({px:1,mm:96/25.4,cm:96/2.54,in:96,pt:96/72,pc:16}[m[2]||'px']):undefined
}
module.exports = {svgViewport,length}
