'use strict'
// This module also goes into the ESM Core bundle, where require is unavailable.
const {crc32, inflateSync} = process.getBuiltinModule?.('zlib') ?? require('node:zlib')
const {SaxesParser} = require('saxes')
const {svgBadge} = require('./badge.cjs')
// TC260-PG-20252A §4.3 requires 00000 when no service extension is assigned.
const producer = '001191330212MAK5HGAJ3C00000'
const namespace = 'https://tuyansci.cn/metadata/'
const signature = Buffer.from('89504e470d0a1a0a','hex')
const keyword = Buffer.from('AIGC\0')

function metadata(id) {
  return {Label:'1', ContentProducer:producer, ProduceID:id, ReservedCode1:'',
    ContentPropagator:producer, PropagateID:id, ReservedCode2:''}
}

function escapeXml(text) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

// Use XML offsets rather than serializing the document. Retain the prolog,
// comments, user metadata, quoted '>' and all original drawing instructions.
function markSvg(svg, id, explicit = false) {
  const parser = new SaxesParser()
  const stack = [], remove = []
  let start, root, count = 0
  parser.on('opentagstart', () => { start = svg.lastIndexOf('<',parser.position-1) })
  parser.on('opentag', tag => {
    if (++count>150000) throw Error('SVG element limit exceeded')
    const item = {tag, start, open:parser.position}
    if (!root) {
      if (tag.name!=='svg') throw Error('Expected SVG')
      root = item
    }
    if (stack.length>128) throw Error('SVG nesting limit exceeded')
    stack.push(item)
  })
  parser.on('closetag', tag => {
    const item = stack.pop()
    const end = parser.position
    if (item===root) root.close = tag.isSelfClosing ? end : svg.lastIndexOf('</',end-1)
    const parent = stack.at(-1)
    if (tag.name==='tuyan:AIGC' && parent?.tag.name==='metadata') {
      remove.push([item.start,end])
      parent.mark = item
      item.end = end
    } else if (item.mark && item.open===item.mark.start && item.mark.end===svg.lastIndexOf('</',end-1)) {
      remove.pop()
      remove.push([item.start,end])
    } else if (explicit && parent===root && tag.name==='g' && tag.attributes['data-tuyan-ai-explicit']==='1') {
      remove.push([item.start,end])
    }
  })
  parser.write(svg).close()
  const label = '<metadata><tuyan:AIGC xmlns:tuyan="'+namespace+'">'+escapeXml(JSON.stringify(metadata(id)))+'</tuyan:AIGC></metadata>'
  const badge = explicit ? svgBadge(root.tag.attributes) : ''
  if (root.tag.isSelfClosing) return svg.slice(0,root.open-2)+'>'+label+badge+'</svg>'+svg.slice(root.open)
  const parts = [svg.slice(0,root.open),label]
  let pos = root.open
  for (const [from,to] of remove.sort((a,b)=>a[0]-b[0])) {
    if (from>=pos) parts.push(svg.slice(pos,from))
    pos = Math.max(pos,to)
  }
  return parts.join('')+svg.slice(pos,root.close)+badge+svg.slice(root.close)
}

function isMark(bytes, pos, name) {
  return (name==='tEXt' || name==='iTXt') && bytes.readUInt32BE(pos)>=keyword.length &&
    bytes.subarray(pos+8,pos+13).equals(keyword)
}

function pngMark(id) {
  const text = Buffer.from(JSON.stringify(metadata(id)))
  const chunk = Buffer.alloc(12 + keyword.length + text.length)
  chunk.writeUInt32BE(chunk.length-12)
  chunk.write('tEXt',4)
  keyword.copy(chunk,8)
  text.copy(chunk,13)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4)
  return chunk
}

// Walk bounded chunks, never search compressed pixel data for text markers.
function marks(bytes) {
  const found = []
  if (!bytes.subarray(0,8).equals(signature)) return found
  for (let pos=8; pos+12<=bytes.length;) {
    const end=pos+12+bytes.readUInt32BE(pos)
    if (end>bytes.length) break
    const name=bytes.toString('latin1',pos+4,pos+8)
    if (isMark(bytes,pos,name)) {
      if (crc32(bytes.subarray(pos+4,end-4))!==bytes.readUInt32BE(end-4)) throw Error('Invalid AIGC checksum')
      found.push(bytes.subarray(pos,end))
    }
    if (name==='IEND') return found
    pos=end
  }
  throw Error('Incomplete PNG data')
}

function markRaster(bytes,id) {
  if (bytes.subarray(0,8).equals(signature)) {
    const own = pngMark(id)
    const existing=marks(bytes)
    if (existing.length===1 && existing[0].equals(own)) return bytes
    if (bytes.readUInt32BE(8)!==13 || bytes.toString('ascii',12,16)!=='IHDR') throw Error('Invalid PNG')
    const parts=[bytes.subarray(0,33),own]
    let offset=33
    for (const chunk of existing) {
      const start=chunk.byteOffset-bytes.byteOffset
      parts.push(bytes.subarray(offset,start))
      offset=start+chunk.length
    }
    return Buffer.concat([...parts,bytes.subarray(offset)])
  }
  if (bytes[0]===255 && bytes[1]===216) {
    const text=Buffer.from('AIGC\0'+JSON.stringify(metadata(id)))
    const header=Buffer.from([255,254,0,0])
    header.writeUInt16BE(text.length+2,2)
    const segment=Buffer.concat([header,text])
    const parts=[bytes.subarray(0,2),segment]
    let offset=2
    // Replace only AIGC comments before the first scan. Leave EXIF, ordinary
    // comments and the compressed image stream byte-for-byte intact.
    for (let p=2; p+4<=bytes.length && bytes[p]===255;) {
      const marker=bytes[p+1]
      if (marker===0xda || marker===0xd9) break
      if (marker===255) { p++; continue }
      const size=bytes.readUInt16BE(p+2)
      if (size<2 || p+2+size>bytes.length) throw Error('Invalid JPEG segment')
      if (marker===254 && size>=7 && bytes.subarray(p+4,p+9).equals(keyword)) {
        parts.push(bytes.subarray(offset,p))
        offset=p+2+size
      }
      p+=2+size
    }
    return Buffer.concat([...parts,bytes.subarray(offset)])
  }
  throw Error('Expected PNG or JPEG')
}

function withAigcXmp(pipeline, bytes) {
  const chunks=marks(bytes)
  if (!chunks.length) return pipeline
  const fields=chunks.map(chunk=>{
    const payload=chunk.subarray(13,-4)
    let text=payload.toString('utf8')
    if (chunk.toString('ascii',4,8)==='iTXt') {
      const languageEnd=payload.indexOf(0,2)
      const translatedEnd=payload.indexOf(0,languageEnd+1)
      if (languageEnd<0 || translatedEnd<0 || payload[0]>1 || payload[1]!==0) throw Error('Invalid AIGC iTXt')
      const data=payload.subarray(translatedEnd+1)
      text=(payload[0] ? inflateSync(data,{maxOutputLength:65536}) : data).toString('utf8')
    }
    const escaped=escapeXml(text)
    return '<tuyan:AIGC>'+escaped+'</tuyan:AIGC>'
  }).join('')
  return pipeline.withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:tuyan="'+namespace+'">'+fields+'</rdf:Description></rdf:RDF></x:xmpmeta>')
}
module.exports={isMark, marks, markRaster, markSvg, withAigcXmp}
