import {crc32} from 'node:zlib'
import assert from 'node:assert/strict'

// Independent fixture. Every input byte, including compressed pixels and
// ancillary chunks, must be unchanged except for this one new tEXt segment.
export function expectedPng(original,jobId,candidateId=0) {
  assert.ok(jobId && Number.isSafeInteger(candidateId))
  const id=jobId+'/'+candidateId
  const company='Ningbo Topology Technology Co., Ltd.'
  const payload=Buffer.from('tEXtAIGC\0'+JSON.stringify({
    Label:'1',ContentProducer:company,ProduceID:id,ReservedCode1:'',
    ContentPropagator:company,PropagateID:id,ReservedCode2:'',
  }))
  const length=Buffer.alloc(4),crc=Buffer.alloc(4)
  length.writeUInt32BE(payload.length-4)
  crc.writeUInt32BE(crc32(payload))
  return Buffer.concat([original.subarray(0,33),length,payload,crc,original.subarray(33)])
}
