'use strict'
const {isMark, marks} = require('./aigc.cjs')
const {crc32} = require('node:zlib')

// compose() has already decoded the bounded input. Preserve the original
// palette, transparency, depth, profiles and compressed pixels. Do not copy
// unrelated metadata (e.g. private EXIF) or an old density into a new export.
const retained = new Set(['IHDR','PLTE','tRNS','sBIT','gAMA','cHRM','sRGB','iCCP','cICP','mDCV','cLLI','IDAT','IEND'])
module.exports = function pngWithDensity(bytes,dpi,source=bytes) {
  const ppm = Math.round(dpi / 0.0254)
  if (!Number.isSafeInteger(ppm) || ppm < 1 || ppm > 0xffffffff) throw Error('Invalid PNG density')
  const density = Buffer.alloc(21)
  density.writeUInt32BE(9)
  density.write('pHYs',4,'ascii')
  density.writeUInt32BE(ppm,8)
  density.writeUInt32BE(ppm,12)
  density[16] = 1
  density.writeUInt32BE(crc32(density.subarray(4,17)),17)
  const inherited = source===bytes ? [] : marks(source)
  const result = Buffer.alloc(bytes.length + density.length + inherited.reduce((n,b)=>n+b.length,0))
  let dest = bytes.copy(result,0,0,8), inserted = false
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const end = pos + 12 + bytes.readUInt32BE(pos)
    if (end > bytes.length) break
    const name = bytes.toString('latin1',pos+4,pos+8)
    if (name === 'IDAT' && !inserted) {
      for (const mark of inherited) dest += mark.copy(result,dest)
      dest += density.copy(result,dest)
      inserted = true
    }
    if (retained.has(name) || !inherited.length && isMark(bytes,pos,name)) dest += bytes.copy(result,dest,pos,end)
    if (name === 'IEND' && inserted) return result.subarray(0,dest)
    pos = end
  }
  throw Error('Incomplete PNG data')
}
