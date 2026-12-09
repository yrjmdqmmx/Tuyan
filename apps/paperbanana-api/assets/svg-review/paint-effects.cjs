'use strict'
const {existsSync, readFileSync} = require('node:fs')
const {join} = require('node:path')

// Debian supplies this fixed set of redistributable fonts. SVG attributes
// never supply filenames. Local development can use only the packaged faces.
const fontAliases = {arial:'Liberation Sans', 'times new roman':'Liberation Serif', 'courier new':'Liberation Mono'}
const liberationDirectories = ['liberation2','liberation'].map(dir => join('/usr/share/fonts/truetype',dir))
const hasLiberation = liberationDirectories.some(dir => existsSync(join(dir,'LiberationSans-Regular.ttf')))
function localFamily(family) {
  return hasLiberation && (fontAliases[family.toLowerCase()] || /^Liberation (Sans|Serif|Mono)$/i.test(family))
}
function resolveFontAliases(svg) {
  if (!hasLiberation) return svg
  return svg.replace(/(font-family\s*[:=]\s*["']?\s*['"]?)(Arial|Times New Roman|Courier New)\b/gi,
    (_, key, family) => key + fontAliases[family.toLowerCase()])
}
function systemFaces() {
  const buffers = []
  for (const family of ['Sans','Serif','Mono']) {
    for (const face of ['Regular','Bold','Italic','BoldItalic']) {
      const name = 'Liberation'+family+'-'+face+'.ttf'
      const location = liberationDirectories.map(dir=>join(dir,name)).find(existsSync)
      if (location) buffers.push(readFileSync(location))
    }
  }
  return buffers
}

function validateEffect(node, fail) {
  const a = node.attrs
  const check = (value, min, max) => value !== '' && Number.isFinite(Number(value)) && Number(value)>=min && Number(value)<=max
  if (a.filter && a.filter !== 'none' && !/^url\(\s*['"]?#[\w.:-]+['"]?\s*\)$/.test(a.filter))
    fail('COMPOSITING','use a bounded local SVG filter')
  if (node.name === 'filter') {
    if (a.filterRes || a.href || a.primitiveUnits && a.primitiveUnits !== 'userSpaceOnUse') fail('COMPOSITING','unsupported filter resolution or units')
    for (const key of ['x','y','width','height']) {
      if (a[key] !== undefined && !(/^[-+]?[\d.]+%$/.test(a[key]) && check(a[key].slice(0,-1),key==='x'||key==='y'?-50:1,200)))
        fail('COMPOSITING','use bounded percentage filter regions')
    }
    if (a.filterUnits && a.filterUnits !== 'objectBoundingBox') fail('COMPOSITING','unsupported filter region units')
  }
  if (['feGaussianBlur','feDropShadow'].includes(node.name)) {
    const radii = (a.stdDeviation ?? '0').trim().split(/[\s,]+/)
    if (radii.length > 2 || !radii.every(n=>check(n,0,6))) fail('COMPOSITING','use one or two blur radii up to 6')
  }
  if (['feDropShadow','feOffset'].includes(node.name) && ![a.dx??0,a.dy??0].every(n=>check(n,-32,32)))
    fail('COMPOSITING','offset exceeds 32')
  if (node.name === 'pattern' && (a.patternUnits!=='userSpaceOnUse' || ![a.width,a.height].every(n=>check(n,1,256)) || a.patternTransform || a.href))
    fail('COMPOSITING','use an independent 1..256 user-unit pattern tile')
}

function checkOpacity(value, owner, fail) {
  if (!/^(?:0(?:\.\d+)?|\.\d+|1(?:\.0+)?)$/.test(value.trim())) fail('COMPOSITING','invalid opacity')
  if (Number(value)>0 && Number(value)<1) {
    if (owner.name==='style') fail('COMPOSITING','use inline opacity on a bounded group')
    owner.translucent = true
  }
}
module.exports = {systemFaces, localFamily, resolveFontAliases, validateEffect, checkOpacity}
