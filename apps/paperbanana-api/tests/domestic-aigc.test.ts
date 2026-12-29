import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {crc32} from 'node:zlib'
import sharp from 'sharp'
import {markRaster,marks,markSvg} from '../src/figure-export/aigc.cjs'
import {SaxesParser} from 'saxes'
import {figureAction} from '../src/figure-actions.js'
import {defaultJournalSelection,journalSnapshot} from '../../../packages/api/src/journal-rules.js'
import {domesticExport,exportJournalFigure} from '../src/figure-export.js'
const pngWithDensity=createRequire(import.meta.url)('../src/figure-export/png-density.cjs')
const company='001191330212MAK5HGAJ3C00000'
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
  const request={jobId:'job',candidateId:1,format:'original',confirmedNoWatermark:true}
  await assert.rejects(domesticExport(request,{userId:'other'},storage),/access denied/)
  for(const format of ['original','png','jpeg','tiff']){
    const output=await domesticExport({...request,format,widthMm:12,dpi:300,background:'white'},{userId:'owner'},storage)
    assert.equal(output.identity?.produceId,'job/1')
    const bytes=Buffer.from(output.file.base64,'base64')
    if(format==='tiff') assert.deepEqual(readXml((await sharp(bytes).metadata()).xmp!.toString()),metadata)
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

function readXml(svg:string) {
  const parser=new SaxesParser({xmlns:true})
  const fields:string[]=[]
  let inside=false
  parser.on('opentag',tag=>{
    if (tag.uri==='https://tuyansci.cn/metadata/' && tag.local==='AIGC') {
      inside=true
      fields.push('')
    }
  })
  parser.on('text',text=>{ if(inside) fields[fields.length-1]+=text })
  parser.on('closetag',()=>{inside=false})
  parser.write(svg).close()
  assert.equal(fields.length,1)
  return JSON.parse(fields[0])
}

const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 5 640 360"><rect x="-10" y="5" width="640" height="360" fill="white"/></svg>'
const owner={userId:'owner'}
const storage=(bytes:Buffer)=>({
  job:async()=>({...owner,journalProfile:journalSnapshot(defaultJournalSelection('nature')!),
    resultImages:[{candidateId:1,objectKey:'job/output'}]}),
  deleted:async()=>false, readObject:async()=>bytes,
})
const candidate={jobId:'job',candidateId:1}

test('SVG marker preserves declarations, other metadata and pixels; replaces its own XML exactly once',async()=>{
  const prefix='<?xml version="1.0"?>\n<!DOCTYPE svg>\n<!-- <svg/> -->'
  const source=prefix+svg.replace('<rect','<metadata>user</metadata><rect').replace('<svg ','<svg data-note="a > b" ')
  const first=markSvg(source,'<a&b>')
  assert.equal(readXml(first).ProduceID,'<a&b>')
  assert.ok(first.startsWith(source.slice(0,source.indexOf('<metadata>'))+'<metadata><tuyan:AIGC '))
  assert.ok(first.includes('<metadata>user</metadata>'))
  assert.equal(markSvg(first,'<a&b>'),first)
  assert.deepEqual(readXml(markSvg(first,'job/1')),metadata)
  assert.deepEqual(readXml(markSvg('<svg xmlns="http://www.w3.org/2000/svg"/>','job/1')),metadata)
  assert.deepEqual(await sharp(Buffer.from(markSvg(svg,'job/1'))).raw().toBuffer(),await sharp(Buffer.from(svg)).raw().toBuffer())
  assert.throws(()=>markSvg('<svg><path></svg>','bad'))
})

test('old PNG/JPEG provenance is replaced, with a single marker and unchanged image data',async()=>{
  for(const bytes of [await sample().png().toBuffer(),await sample().jpeg().toBuffer()]) {
    const output=markRaster(markRaster(bytes,'old/0'),'job/1')
    assert.equal(output.includes(Buffer.from('old/0')),false)
    assert.deepEqual(markRaster(output,'job/1'),output)
    assert.equal(output.toString('latin1').split('AIGC\0').length,2)
    assert.deepEqual(await sharp(output).raw().toBuffer(),await sharp(bytes).raw().toBuffer())
  }
})

async function checkBadge(bytes:Buffer) {
  const {data,info:{width,height}}=await sharp(bytes).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true})
  assert.equal(data[0],255)
  const darkRows=new Set<number>(), inkRows=new Set<number>()
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    if(data[y*width+x]<120) {
      assert.ok(x>width*.6 && y>height*.8,'badge stays in the lower right')
      darkRows.add(y)
    }
  }
  for (const y of darkRows) {
    const row=data.subarray(y*width,(y+1)*width)
    const first=row.findIndex(pixel=>pixel<120),last=row.findLastIndex(pixel=>pixel<120)
    if(row.subarray(first,last).some(pixel=>pixel>225)) inkRows.add(y)
  }
  assert.ok(inkRows.size>=Math.floor(Math.min(width,height)*.05),`visible white lettering on a dark pill: ${inkRows.size} rows at ${width}×${height}`)
}

test('domestic explicit originals, PNG, JPEG, TIFF and SVG have pixels and provenance without confirmation',async()=>{
  const white=()=>sharp({create:{width:640,height:360,channels:3,background:'white'}})
  const png=await white().png().toBuffer(), jpeg=await white().jpeg().toBuffer()
  for(const [format,bytes] of [['original',png],['original',jpeg],['png',png],['jpeg',png],['tiff',png],
    ['original',Buffer.from(svg.replace('<rect','<style>path,rect{fill:white}</style><rect'))],['svg',Buffer.from(markSvg(svg,'old/0'))],['png',Buffer.from(markSvg(svg,'old/0'))]] as const){
    const result=await domesticExport({...candidate,format,watermarkMode:'explicit',widthMm:169.33,
      preserveNativePixels:format==='png' && bytes===png},owner,storage(bytes))
    const output=Buffer.from(result.file.base64,'base64')
    assert.equal(result.watermarkMode,'explicit')
    if (result.file.mimeType==='image/svg+xml') {
      const text=output.toString()
      assert.deepEqual(readXml(text),metadata)
      assert.match(text,/<g data-tuyan-ai-explicit="1" aria-label="AI生成"/)
      assert.equal(markSvg(text,'job/1',true),text)
    } else if(result.file.mimeType==='image/tiff') {
      assert.deepEqual(readXml((await sharp(output).metadata()).xmp!.toString()),metadata)
    } else if(result.file.mimeType==='image/jpeg') {
      assert.deepEqual(JSON.parse(output.subarray(11,4+output.readUInt16BE(4)).toString()),metadata)
    } else assert.deepEqual(JSON.parse(marks(output)[0].subarray(13,-4).toString()),metadata)
    await checkBadge(output)
  }
})

test('domestic SVG download, publication and journal paths keep a single marker and enforce the chosen mode',async()=>{
  const store=storage(Buffer.from(markSvg(svg,'old/0')))
  for(const format of ['original','svg']){
    const request={...candidate,format,watermarkMode:'none'}
    await assert.rejects(domesticExport(request,owner,store),/CONFIRMATION_REQUIRED/)
    const {file}=await domesticExport({...request,confirmedNoWatermark:true},owner,store)
    const text=Buffer.from(file.base64,'base64').toString()
    assert.deepEqual(readXml(text),metadata)
    assert.doesNotMatch(text,/data-tuyan-ai-explicit/)
  }
  const journal={...candidate,...owner,download:true,auditedDownload:true,format:'original'}
  await assert.rejects(exportJournalFigure(journal,store),/CONFIRMATION_REQUIRED/)
  const {file}=await exportJournalFigure({...journal,watermarkMode:'explicit'},store)
  const text=Buffer.from(file!.base64,'base64').toString()
  assert.deepEqual(readXml(text),metadata)
  assert.match(text,/data-tuyan-ai-explicit/)
  await assert.rejects(domesticExport({...candidate,format:'pdf',watermarkMode:'explicit'},owner,store),/Unsupported watermark/)
})

test('Global Core ignores domestic download flags even on direct worker and journal dispatch',async t=>{
  const before=process.env.SITE_EDITION
  t.after(()=>{if(before===undefined) delete process.env.SITE_EDITION; else process.env.SITE_EDITION=before})
  process.env.SITE_EDITION='global'
  const store=storage(Buffer.from(svg))
  const input={...candidate,action:'exportFigure',auditedDownload:true,watermarkMode:'explicit' as const}
  for(const format of ['svg','png','tiff']){
    const response=await figureAction({...input,format},owner,store,{} as any)
    assert.ok('file' in response)
    const output=Buffer.from(response.file.base64,'base64')
    assert.doesNotMatch(output.toString(),/91330212MAK5HGAJ3C|AI生成|data-tuyan-ai-explicit|AIGC/)
    assert.equal((await sharp(output).greyscale().stats()).channels[0].min,255)
  }
  const {file}=await exportJournalFigure({...input,...owner,download:true,format:'original'},store)
  assert.equal(Buffer.from(file!.base64,'base64').toString(),svg)
})
