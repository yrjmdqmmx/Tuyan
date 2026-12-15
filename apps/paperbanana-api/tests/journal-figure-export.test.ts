import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {defaultJournalSelection, journalSnapshot} from '../../../packages/api/src/journal-rules.js'
import {exportFigureRequest} from '../../../packages/api/src/figure-export.js'
import {preflightFigureRequest} from '../../../packages/api/src/figure-preflight.js'
import {createRefineRuntime} from '../../../test-support/refine-runtime.mjs'
import {exportFigure, exportInlineFigure, exportJournalFigure} from '../src/figure-export.js'
import {inspectJournalFile} from '../src/journal-export.js'
import {executeMcpTool} from '../src/mcp-tools.js'

const hash = (b:Buffer) => createHash('sha256').update(b).digest('hex')
const fixture = () => sharp({create:{width:200,height:100,channels:4,background:'#22715680'}}).png().toBuffer()
const plos = {...defaultJournalSelection('plos-one')!, stage:'production' as const}
const denied = async ():Promise<never> => {throw Error('Unexpected read or render')}

test('native export measures the original 200 pixels and reports only the final encoded bytes', async () => {
  const bytes = await fixture(), pngBase64 = bytes.toString('base64')
  for (const format of ['png','tiff'] as const) {
    const out = await exportInlineFigure({pngBase64},{format, journalSelection:plos, preserveNativePixels:true, dpi:600})
    const final = Buffer.from(out.file.base64,'base64'), facts = out.pixelFacts!, report = out.journalReport!
    assert.deepEqual([facts.nativeWidth,facts.nativeHeight,facts.exportedWidth,facts.exportedHeight],[200,100,200,100])
    assert.equal(facts.resampled,false)
    assert.ok(Math.abs(facts.effectiveDpi-200*25.4/85)<1e-8)
    assert.equal(facts.sha256,hash(final))
    assert.equal(report.sourceSha256,hash(bytes))
    assert.equal(report.exportSha256,hash(final))
    assert.equal(report.facts.format,format)
    assert.equal(report.facts.width,200)
    assert.equal(report.facts.size,final.length)
    assert.equal(report.checks.find(c=>c.id==='plos-dpi')?.status, 'unmet')
    assert.ok(!out.degradations.some(s=>s.includes('重采样')))
    if (format==='png') {
      assert.equal((await sharp(final).metadata()).density,60)
      assert.deepEqual(await sharp(final).raw().toBuffer(), await sharp(bytes).raw().toBuffer())
    } else {
      assert.equal(report.facts.hasAlpha,false)
      assert.equal(report.facts.compression,5)
      assert.equal(report.checks.find(c=>c.id==='plos-format')?.status,'checked')
      await assert.rejects(inspectJournalFile(final,journalSnapshot(plos)), /PNG\/SVG/)
    }
  }
})

test('native palette PNG replaces only placement metadata and keeps every compressed image block', async () => {
  const source = await sharp(await fixture()).withExif({IFD0:{Artist:'synthetic-private-field'}})
    .png({palette:true,compressionLevel:9}).toBuffer()
  const blocks = (b:Buffer, name:string) => {
    const result=[]
    for(let p=8;p+12<=b.length;p+=b.readUInt32BE(p)+12) {
      if(b.toString('ascii',p+4,p+8)===name) result.push(b.subarray(p,p+12+b.readUInt32BE(p)))
    }
    return result
  }
  const out=await exportInlineFigure({pngBase64:source.toString('base64')},
    {format:'png',journalId:'nature',widthMm:85,preserveNativePixels:true})
  const file=Buffer.from(out.file.base64,'base64')
  for(const name of ['IHDR','IDAT','PLTE','tRNS']) {
    assert.ok(blocks(source,name).length)
    assert.deepEqual(blocks(file,name),blocks(source,name))
  }
  assert.equal(blocks(file,'pHYs').length,1)
  assert.equal(blocks(file,'pHYs')[0].readUInt32BE(8),Math.round(200*1000/85))
  assert.equal(blocks(file,'eXIf').length,0)
  assert.ok(!file.includes('synthetic-private-field'))
  assert.equal(out.journalReport?.facts.isPalette,true)
  assert.equal(out.journalReport?.exportSha256,hash(file))
})

test('resampling in either direction is disclosed with the exported density and source size', async () => {
  const pngBase64 = (await fixture()).toString('base64')
  for (const format of ['png','tiff'] as const) {
    for (const [widthMm, expected, direction] of [[85,1004,'放大'],[10,118,'缩小']] as const) {
      const out = await exportInlineFigure({pngBase64}, {format, journalSelection:plos, widthMm, dpi:300})
      assert.equal(out.pixelFacts?.nativeWidth,200)
      assert.equal(out.pixelFacts?.exportedWidth,expected)
      assert.equal(out.pixelFacts?.resampled,true)
      assert.ok(out.degradations.some(d=>d.includes('重采样'+direction)))
      assert.equal(out.journalReport?.selection.widthMm,widthMm)
      assert.equal(out.journalReport?.facts.width,expected)
      assert.equal(out.journalReport?.exportSha256,hash(Buffer.from(out.file.base64,'base64')))
    }
  }
  assert.equal(plos.widthMm,85)
  await assert.rejects(exportInlineFigure({pngBase64},{format:'png',journalSelection:plos,preserveNativePixels:true,stretch:true}),/cannot be stretched/)
  const stretched = await exportInlineFigure({pngBase64},{format:'png',journalSelection:plos,widthMm:25.4,heightMm:25.4,stretch:true})
  assert.equal(stretched.pixelFacts?.resampled,true)
  assert.equal(stretched.journalReport?.selection.widthMm,25.4)
  assert.equal(stretched.pixelFacts?.exportedHeight,300)
  assert.ok(stretched.degradations.some(d=>d.includes('拉伸')))
  await assert.rejects(exportInlineFigure({pngBase64},{format:'tiff',widthMm:85,heightMm:85,preserveNativePixels:true}),/aspect ratio/)
  await assert.rejects(exportInlineFigure({pngBase64},{format:'png',journalSelection:plos,journalId:'nature'}),/one journal/)
  await assert.rejects(exportInlineFigure({pngBase64},{format:'png',journalSelection:{...plos,version:'missing'}}),/版本不可用/)
  await assert.rejects(exportInlineFigure({pngBase64},{format:'svg',preserveNativePixels:true}),/PNG source/)
  const pdf = await exportInlineFigure({pngBase64},{format:'pdf',journalId:'nature'})
  assert.ok(!pdf.journalReport && !pdf.pixelFacts)
})

test('composite output reports placed raster layers without inventing a native canvas size', async () => {
  const source = (await fixture()).toString('base64')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
    '<image width="200" height="100" href="data:image/png;base64,'+source+'"/></svg>'
  const out = await exportInlineFigure({svg}, {format:'tiff',widthMm:85,background:'transparent',journalId:'plos-one'})
  assert.equal(out.pixelFacts?.nativeWidth,null)
  assert.equal(out.pixelFacts?.exportedWidth,1004)
  assert.ok(out.degradations.some(d=>d.includes('内嵌位图')&&d.includes('重采样')))
  assert.ok(out.degradations.some(d=>d.includes('白底')))
  assert.equal(out.journalReport?.exportSha256,hash(Buffer.from(out.file.base64,'base64')))
})

test('legacy saved export uses the owned library result and the post-read deletion check', async () => {
  const bytes = await fixture()
  const snapshot = journalSnapshot({...plos,version:'2026-10-19.v11'})
  const input = {jobId:'task', candidateId:4, userId:'author', download:true}
  let reads=0, checks=0
  const storage = {
    job:async () => ({userId:'author',generationContext:{journalProfile:snapshot},
      resultImages:[{candidateId:4,libraryId:'asset',objectKey:'task/moved.png'}]}),
    deleted:async () => {checks++; return false},
    library:async (owner:string,id:string) => {
      assert.equal(owner,'author')
      assert.equal(id,'asset')
      reads++
      return {format:'png',base64:bytes.toString('base64')}
    },
    readObject:denied,
  }
  const result = await exportJournalFigure(input,storage)
  assert.equal(reads,1)
  assert.equal(checks,2)
  assert.equal(result.file?.filename,'tuyan-candidate-5.png')
  assert.equal(result.file?.base64,bytes.toString('base64'))
  assert.equal(result.report.ruleVersion,snapshot!.version)
  await assert.rejects(exportJournalFigure({...input,userId:'other'},storage),{status:404})
  assert.equal(reads,1)
  let deleted = false
  await assert.rejects(exportJournalFigure(input,{...storage, deleted:async()=>deleted, library:async(...args)=>{
    const data=await storage.library(...args)
    deleted=true
    return data
  }}),{status:404})
})

test('export policy uses the stored operation, MCP accepts inline pixels only', async () => {
  const pngBase64=(await fixture()).toString('base64')
  const journalSelection={...defaultJournalSelection('cell-reports')!,contentType:'data' as const}
  const out = await exportFigure({jobId:'task',candidateId:1,format:'png',preserveNativePixels:true,journalSelection},
    {userId:'owner'}, {job:async()=>({jobType:'refine',userId:'owner',resultImages:[{candidateId:1,objectKey:'task/x.png'}]}),
    deleted:async()=>false,readObject:async()=>Buffer.from(pngBase64,'base64')})
  assert.equal(out.journalReport?.policy.find(p=>p.code==='policy-cell-data-refine')?.blocking,true)
  const mcp = await executeMcpTool('tuyan.export_figure', {source:{kind:'png',pngBase64},format:'tiff',journalSelection,preserveNativePixels:true}, denied)
  assert.ok('pixelFacts' in mcp && mcp.pixelFacts?.exportedWidth === 200)
  assert.equal(mcp.journalReport?.policy.find(p=>p.code==='policy-cell-data-refine')?.blocking,false)
  await assert.rejects(executeMcpTool('tuyan.export_figure',{pngBase64,format:'png',preserveNativePixels:'true'},denied))
  await assert.rejects(executeMcpTool('tuyan.preflight_figure',{pngBase64,checkMode:'invalid'},denied))
})

test('SDK and Gateway forward optional journal, mode and native pixel flags to Core', async () => {
  const runtime=await createRefineRuntime({tokenDance:true})
  try {
    const pngBase64=(await fixture()).toString('base64')
    const out=await exportFigureRequest(runtime.baseUrl,{pngBase64,format:'tiff',journalSelection:plos,preserveNativePixels:true})
    assert.equal(out.pixelFacts?.exportedWidth,200)
    assert.equal(out.journalReport?.facts.format,'tiff')
    const r=await preflightFigureRequest(runtime.baseUrl,{pngBase64,journalId:'nature',checkMode:'production-target'})
    assert.ok(r.checks.some(c=>c.id==='nature-format'))
    assert.equal(r.journalSelection?.stage,'initial')
    assert.equal(runtime.providerCalls.length,0)
  } finally {await runtime.close()}
})
