import {crc32} from 'node:zlib'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

function expectedLabel(jobId,candidateId) {
  assert.ok(jobId && Number.isSafeInteger(candidateId))
  const id=jobId+'/'+candidateId
  const company='001191330212MAK5HGAJ3C00000'
  return JSON.stringify({
    Label:'1',ContentProducer:company,ProduceID:id,ReservedCode1:'',
    ContentPropagator:company,PropagateID:id,ReservedCode2:'',
  })
}

// Check both the actual delivery and the exact version evaluated by the reviewer.
export function checkedSvgSource(bytes,jobId,review,candidateId=0) {
  const hash=data=>createHash('sha256').update(data).digest('hex')
  assert.equal(hash(bytes),review.deliveredSvgFileHash)
  const text=bytes.toString('utf8')
  const label='<metadata><tuyan:AIGC xmlns:tuyan="https://tuyansci.cn/metadata/">'+expectedLabel(jobId,candidateId)+'</tuyan:AIGC></metadata>'
  assert.ok(text.includes(label))
  assert.equal(text.split('<tuyan:AIGC').length,2)
  const source=Buffer.from(text.replace(label,''))
  assert.equal(hash(source),review.deliveredSvgHash)
  return source
}

// Independent fixture. Every input byte, including compressed pixels and
// ancillary chunks, must be unchanged except for this one new tEXt segment.
export function expectedPng(original,jobId,candidateId=0) {
  const payload=Buffer.from('tEXtAIGC\0'+expectedLabel(jobId,candidateId))
  const length=Buffer.alloc(4),crc=Buffer.alloc(4)
  length.writeUInt32BE(payload.length-4)
  crc.writeUInt32BE(crc32(payload))
  return Buffer.concat([original.subarray(0,33),length,payload,crc,original.subarray(33)])
}
