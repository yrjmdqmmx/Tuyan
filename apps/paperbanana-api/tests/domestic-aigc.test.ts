import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {crc32} from 'node:zlib'
import sharp from 'sharp'
import {markRaster,marks} from '../src/figure-export/aigc.cjs'
import {domesticExport} from '../src/figure-export.js'
const pngWithDensity=createRequire(import.meta.url)('../src/figure-export/png-density.cjs')
const company='Ningbo Topology Technology Co., Ltd.'
const metadata={Label:'1',ContentProducer:company,ProduceID:'job/1',ReservedCode1:'',
  ContentPropagator:company,PropagateID:'job/1',ReservedCode2:''}
const sample=()=>sharp({create:{width:50,height:30,channels:4,background:'#abcdef'}})

test('PNG AIGC tEXt and iTXt survive density replacement without copying unrelated text',async()=>{
  const png=await sample().png().toBuffer()
  const marked=markRaster(png,'job/1')
  const chunk=marks(marked)[0]
  assert.equal(chunk.readUInt32BE(chunk.length-4),crc32(chunk.subarray(4,-4)))
  assert.deepEqual(JSON.parse(chunk.toString('utf8',13,chunk.length-4)),metadata)
  assert.deepEqual(marks(pngWithDensity(marked,300)),[chunk])
  const itxt=Buffer.concat([chunk.subarray(0,13),Buffer.alloc(4),chunk.subarray(13)])
  itxt.writeUInt32BE(itxt.length-12)
  itxt.write('iTXt',4)
  itxt.writeUInt32BE(crc32(itxt.subarray(4,-4)),itxt.length-4)
  const other=Buffer.from(chunk)
  other.write('Note',8)
  other.writeUInt32BE(crc32(other.subarray(4,-4)),other.length-4)
  const source=Buffer.concat([png.subarray(0,33),other,itxt,png.subarray(33)])
  const output=pngWithDensity(source,600)
  assert.equal(output.includes(other),false)
  assert.deepEqual(marks(output),[itxt])
  assert.deepEqual(marks(pngWithDensity(png,300,source)),[itxt])
})

test('domestic job download and worker white-background resize retain the same mark and owner',async()=>{
  const png=await sample().png().toBuffer()
  const storage={job:async()=>({userId:'owner',resultImages:[{candidateId:1,objectKey:'job/out.png'}]}),
    deleted:async()=>false, readObject:async()=>png}
  const request={jobId:'job',candidateId:1,format:'original'}
  await assert.rejects(domesticExport(request,{userId:'other'},storage),/access denied/)
  for(const format of ['original','png','jpeg','tiff']){
    const output=await domesticExport({...request,format,widthMm:12,dpi:300,background:'white'},{userId:'owner'},storage)
    assert.equal(output.identity.produceId,'job/1')
    const bytes=Buffer.from(output.file.base64,'base64')
    if(format==='tiff') assert.match((await sharp(bytes).metadata()).xmp?.toString()||'',/job\/1/)
    else if(format==='jpeg') assert.deepEqual(JSON.parse(bytes.subarray(11,4+bytes.readUInt16BE(4)).toString()),metadata)
    else assert.deepEqual(JSON.parse(marks(bytes)[0].subarray(13,-4).toString()),metadata)
  }
})

test('JPEG COM contains the same AIGC JSON and preserves decoded pixels',async()=>{
  const jpeg=await sample().jpeg().toBuffer()
  const out=markRaster(jpeg,'job/1')
  assert.equal(out.readUInt16BE(2),0xfffe)
  assert.equal(out.toString('ascii',6,11),'AIGC\0')
  assert.deepEqual(JSON.parse(out.toString('utf8',11,4+out.readUInt16BE(4))),metadata)
  assert.deepEqual(await sharp(out).raw().toBuffer(),await sharp(jpeg).raw().toBuffer())
})
