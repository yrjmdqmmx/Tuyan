'use strict'
// This module also goes into the ESM Core bundle, where require is unavailable.
const {crc32, inflateSync} = process.getBuiltinModule?.('zlib') ?? require('node:zlib')
const producer = 'Ningbo Topology Technology Co., Ltd.'
const signature = Buffer.from('89504e470d0a1a0a','hex')
const keyword = Buffer.from('AIGC\0')

function metadata(id) {
  return {Label:'1', ContentProducer:producer, ProduceID:id, ReservedCode1:'',
    ContentPropagator:producer, PropagateID:id, ReservedCode2:''}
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
    if (marks(bytes).some(chunk => chunk.equals(own))) return bytes
    if (bytes.readUInt32BE(8)!==13 || bytes.toString('ascii',12,16)!=='IHDR') throw Error('Invalid PNG')
    return Buffer.concat([bytes.subarray(0,33),own,bytes.subarray(33)])
  }
  if (bytes[0]===255 && bytes[1]===216) {
    const text=Buffer.from('AIGC\0'+JSON.stringify(metadata(id)))
    const header=Buffer.from([255,254,0,0])
    header.writeUInt16BE(text.length+2,2)
    const segment=Buffer.concat([header,text])
    if (bytes.subarray(2,2+segment.length).equals(segment)) return bytes
    return Buffer.concat([bytes.subarray(0,2),segment,bytes.subarray(2)])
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
    const escaped=text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    return '<tuyan:AIGC>'+escaped+'</tuyan:AIGC>'
  }).join('')
  return pipeline.withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:tuyan="https://tuyansci.cn/metadata/">'+fields+'</rdf:Description></rdf:RDF></x:xmpmeta>')
}
module.exports={isMark, marks, markRaster, withAigcXmp}
