// Journal-inspired colors from https://github.com/nanxstats/ggsci/blob/master/R/palettes.R
// Cell uses the Hallmarks of Cancer illustration. These are visual presets.
const colors = {
 tuyan:['#2F6F8F','#E07A3F','#5B9A68','#C44E52','#8172B2','#937860','#DA8BC3','#8C8C8C'],
 nature:['#E64B35','#4DBBD5','#00A087','#3C5488','#F39B7F','#8491B4','#91D1C2'],
 science:['#3B4992','#EE0000','#008B45','#631879','#008280','#BB0021','#5F559B'],
 cell:['#165459','#7B0E0F','#5C8F39','#865C38','#9E3F52','#9E7F3B','#2D7A8B'],
 lancet:['#00468B','#ED0000','#42B540','#0099B4','#925E9F','#FDAF91','#AD002A'],
 nejm:['#BC3C29','#0072B5','#E18727','#20854E','#7876B1','#6F99AD','#FFDC91'],
 okabe_ito:['#0072B2','#E69F00','#009E73','#CC79A7','#D55E00','#56B4E9','#F0E442','#000000'],
 tol_bright:['#4477AA','#EE6677','#228833','#CCBB44','#66CCEE','#AA3377','#BBBBBB'],
 viridis:['#440154','#46327E','#365C8D','#277F8E','#1FA187','#4AC16D','#A0DA39','#FDE725'],
 grayscale:['#222222','#666666','#999999','#444444','#BBBBBB','#777777','#CCCCCC'],
}

const names = {
  nature:'Nature', science:'Science', cell:'Cell', lancet:'Lancet', nejm:'NEJM',
  okabe_ito:'Okabe-Ito 色盲友好', tol_bright:'Tol Bright', tuyan:'图研', viridis:'Viridis', grayscale:'灰度'
}
export const PUBLICATION_PALETTE_IDS = Object.freeze(Object.keys(names))
// The persistence-only import must not pull palette colors onto the first screen.
function buildPalettes() {
  return Object.freeze(PUBLICATION_PALETTE_IDS.map(id =>
    Object.freeze({id, label:names[id], name:names[id], colors:Object.freeze(colors[id])})))
}
export const PUBLICATION_PALETTES = /* @__PURE__ */ buildPalettes()

/** Undefined means unknown. Persistence must never substitute a default for it. */
export function normalizePublicationPaletteId(value) {
  if (typeof value !== 'string') return undefined
  const id = value.trim().toLowerCase().replaceAll('-', '_')
  return Object.hasOwn(names, id) ? id : undefined
}
export function publicationPalette(value) {
  const id = normalizePublicationPaletteId(value)
  return PUBLICATION_PALETTES.find(palette => palette.id === id)
}
