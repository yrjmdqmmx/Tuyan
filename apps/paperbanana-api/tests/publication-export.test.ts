import test from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { unzipSync, strFromU8 } from 'fflate'
import sharp from 'sharp'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { exportFigure } from '../src/figure-export.js'
import { preflightInlineFigure } from '../src/figure-preflight.js'
import type { ExportFigureRequest, LayeredFigureDocument } from '../../../packages/types/src/index.js'

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><defs><marker id="tip" markerWidth="3" markerHeight="3"><path d="M0 0L3 1L0 2Z"/></marker></defs><rect x="4" y="4" width="40" height="20" fill="#e86d23"/><line x1="10" y1="20" x2="85" y2="50" stroke="black" marker-end="url(#tip)"/><text x="4" y="30">科研 Label</text></svg>'
const noStorage = {job:async () => null, deleted:async () => false, readObject:async () => {throw Error('Unexpected read')}}
const run = (request: ExportFigureRequest) => exportFigure(request, {userId:'owner'}, noStorage)
const bytes = (result: Awaited<ReturnType<typeof run>>) => Buffer.from(result.file.base64, 'base64')

const square = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 100"><circle cx="100" cy="50" r="30"/><text fill="red" x="5" y="15" font-size="10pt">Probe</text></svg>'
const squareMm = 200 * 25.4 / 96
function checkCircle(data: Uint8Array, width: number, height: number, diameter: number) {
  let left = width, right = 0, top = height, bottom = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = 4 * (y * width + x)
    assert.equal(data[i + 3], 255, 'the white background must include the margins')
    if (Math.max(data[i], data[i + 1], data[i + 2]) >= 128) continue
    left = Math.min(left, x); right = Math.max(right, x)
    top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  assert.ok(Math.abs(right - left + 1 - diameter) <= 1)
  assert.ok(Math.abs(bottom - top + 1 - diameter) <= 1)
  assert.ok(Math.abs(left + right + 1 - width) <= 1 && Math.abs(top + bottom + 1 - height) <= 1)
}

test('publication SVG round trip and rendered PDF preserve the original viewport and 10 pt labels', async () => {
  const options = {svg:square, widthMm:squareMm, background:'white'} as const
  const original = await preflightInlineFigure({svg:square}, options)
  assert.equal(original.typography.minFontPt, 10)
  const out = await run({...options, format:'svg'})
  const exported = bytes(out).toString()
  const audit = await preflightInlineFigure({svg:exported}, {svg:exported, widthMm:out.widthMm})
  assert.equal(audit.typography.minFontPt, 10)
  assert.equal(audit.hasWhiteBackground, true)
  assert.doesNotMatch(exported, /preserveAspectRatio="none"/)
  const {data, info} = await sharp(bytes(out)).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([info.width, info.height], [150, 150])
  checkCircle(data, info.width, info.height, 45)

  const pdf = bytes(await run({...options, format:'pdf'}))
  const library = await PDFiumLibrary.init()
  try {
    const document = await library.loadDocument(pdf)
    try {
      const page = document.getPage(0)
      assert.match(page.getText(), /Probe/)
      const image = await page.render({scale:2, transparent:true, render:'bitmap'})
      assert.deepEqual([image.width, image.height], [300, 300])
      checkCircle(image.data, image.width, image.height, 90)
    } finally { document.destroy() }
  } finally { library.destroy() }
})

test('a custom page fits the entire source viewport and preserves explicit SVG alignment', async () => {
  const out = await run({svg:square, format:'svg', widthMm:2*squareMm, heightMm:squareMm, background:'white'})
  assert.ok(out.degradations.some(message => message.includes('等比')))
  const image = await sharp(bytes(out)).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([image.info.width, image.info.height], [300, 150])
  checkCircle(image.data, image.info.width, image.info.height, 45)
  for (const ratio of ['xMinYMax meet', 'xMidYMid slice', 'none']) {
    const source = square.replace('<svg ', '<svg preserveAspectRatio="' + ratio + '" ')
    const single = await run({svg:source, format:'svg', heightMm:squareMm, background:'white'})
    assert.ok(bytes(single).toString().includes('preserveAspectRatio="' + ratio + '"'))
    assert.ok(Math.abs(single.widthMm-squareMm)<1e-8)
  }
})

async function mixed(): Promise<LayeredFigureDocument> {
  const png = await sharp({create:{width:8,height:6,channels:4,background:'#20705080'}}).png().toBuffer()
  const layer = {visible:true,locked:false,opacity:1,x:0,y:0,width:100,height:60,zIndex:1}
  return {schemaVersion:1,width:100,height:60,layers:[
    {...layer, id:'marks',name:'Vectors',kind:'svg',semanticRole:'data',svgContent:svg},
    {...layer, id:'scan',name:'Microscopy',kind:'raster',width:20,height:12,x:65,zIndex:2,imageBase64:png.toString('base64')},
    {...layer, id:'hidden',name:'Hidden',kind:'svg',visible:false,svgContent:svg},
  ]}
}

test('layered PDF includes vector paints, embedded Noto Latin/CJK faces and a separate raster', async () => {
  const pdf = bytes(await run({source:{kind:'layered',layeredDocument:await mixed()},format:'pdf',widthMm:25.4})).toString('latin1')
  assert.ok(pdf.startsWith('%PDF-'))
  assert.match(pdf, /\/MediaBox \[0 0 72 43\.2\]/)
  assert.match(pdf, /NotoSansCJKsc/)
  assert.match(pdf, /NotoSans-Regular/)
  assert.match(pdf, /\/FontFile[23]/)
  assert.match(pdf, /\/Subtype \/Image/)
  const streams = [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m => {
    try {return [inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')]} catch {return []}
  })
  assert.ok(streams.some(s => /\d+ [\d.-]+ m\s/.test(s) && /\bl\s/.test(s)))
})

test('PowerPoint preserves editable native shapes, text, arrowheads and the independent PNG in each slide layout', async () => {
  const layeredDocument = await mixed()
  for (const slideLayout of ['fit','16:9','4:3'] as const) {
    const out = await run({format:'pptx',source:{kind:'layered',layeredDocument},slideLayout,widthMm:25.4})
    const archive = unzipSync(bytes(out))
    const slide = strFromU8(archive['ppt/slides/slide1.xml'])
    assert.match(slide, /<a:t>科研 Label<\/a:t>/)
    assert.match(slide, /<a:custGeom>/)
    assert.match(slide, /<a:tailEnd type="triangle"/)
    assert.match(slide, /name="Microscopy"/)
    assert.equal((slide.match(/<p:pic>/g)||[]).length, 1)
    const size = strFromU8(archive['ppt/presentation.xml']).match(/<p:sldSz cx="(\d+)" cy="(\d+)"/)!
    assert.ok(Math.abs(+size[1]/+size[2] - ({fit:5/3,'16:9':16/9,'4:3':4/3})[slideLayout]) < .00001)
  }
})

test('PowerPoint omits stroke outline on filled shapes without an SVG stroke attribute', async () => {
  const filledOnlySvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><rect x="4" y="4" width="40" height="20" fill="#e86d23"/><path d="M50 10 L90 10 L70 50 Z" fill="#3366aa"/></svg>'
  const out = await run({format:'pptx',source:{kind:'svg',svg:filledOnlySvg},slideLayout:'fit',widthMm:25.4})
  const slide = strFromU8(unzipSync(bytes(out))['ppt/slides/slide1.xml'])
  assert.match(slide, /<a:srgbClr val="E86D23"/)
  assert.match(slide, /<a:srgbClr val="3366AA"/)
  assert.deepEqual(slide.match(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/g), ['<a:ln></a:ln>', '<a:ln></a:ln>'])
})

test('semantic SVG respects z-order/visibility; EPS records its DSC box, paths and raster fallback', async () => {
  const source = {kind:'layered' as const,layeredDocument:await mixed()}
  const merged = bytes(await run({source,format:'svg',widthMm:25.4})).toString()
  assert.match(merged, /data-tuyan-layer="data"/)
  assert.ok(merged.indexOf('data-layer-id="scan"') > merged.indexOf('data-layer-id="marks"'))
  assert.ok(!merged.includes('data-layer-id="hidden"'))
  assert.match(merged, /href="data:image\/png;base64,/)
  const eps = await run({source,format:'eps',widthMm:25.4})
  const content = bytes(eps).toString()
  assert.match(content, /^%!PS-Adobe-3\.0 EPSF-3\.0\n%%BoundingBox: 0 0 72 44/)
  assert.match(content, /lineto/)
  assert.match(content, /\/ImageType 1/)
  assert.ok(eps.degradations.some(item => item.includes('白底')))
  const effect = svg.replace('<defs>','<defs><filter id="soft"><feGaussianBlur stdDeviation="1"/></filter>').replace('<rect ', '<rect filter="url(#soft)" ')
  const ppt = await run({source:{kind:'svg', svg:effect},format:'pptx'})
  assert.ok(ppt.degradations.length)
  assert.match(strFromU8(unzipSync(bytes(ppt))['ppt/slides/slide1.xml']), /科研 Label/)
})

test('physical PNG/TIFF exports encode exact pixels, channels, backgrounds, LZW and resolution', async () => {
  for (const dpi of [300,600] as const) {
    for (const [format,background] of [['png','transparent'],['png','white'],['tiff','transparent']] as const) {
      const buffer = bytes(await run({source:{kind:'svg',svg},format,widthMm:25.4,heightMm:12.7,background,dpi}))
      const image = sharp(buffer)
      const meta = await image.metadata()
      assert.deepEqual([meta.format,meta.width,meta.height,meta.density], [format,dpi,dpi/2,dpi])
      const pixel = await image.ensureAlpha().extract({left:0,top:0,width:1,height:1}).raw().toBuffer()
      if (format==='png' && background==='transparent') assert.equal(pixel[3],0)
      else assert.deepEqual([...pixel],[255,255,255,255])
      if (format==='tiff') {
        assert.deepEqual([meta.channels,meta.bitsPerSample,meta.space],[3,8,'srgb'])
        const ifd = buffer.readUInt32LE(4)
        const entries = Array.from({length:buffer.readUInt16LE(ifd)}, (_,i)=>ifd+2+12*i)
        const compression = entries.find(p=>buffer.readUInt16LE(p)===259)!
        assert.equal(buffer.readUInt16LE(compression+8),5)
      }
    }
  }
})

test('saved references bind job owner, guest, admin and library records before reading bytes', async () => {
  const request = {jobId:'saved',candidateId:3,format:'svg'} as const
  const job = {user_id:'guest:owner',result_images:[{candidate_id:3,object_key:'saved/3.svg'}]}
  let reads = 0
  const storage = {...noStorage, job:async () => job, readObject:async (key:string) => {reads++;assert.equal(key,'saved/3.svg');return Buffer.from(svg)}}
  for (const principal of [undefined, {userId:'other'}, {guestOwner:'guest:other'}])
    await assert.rejects(exportFigure(request,principal,storage), /Sign in required|access denied/)
  await assert.rejects(exportFigure(request,{isAdmin:true,userId:'admin'},{...storage,deleted:async()=>true}),/Task not found/)
  assert.equal(reads,0)
  for (const principal of [{guestOwner:'guest:owner'},{userId:'admin',isAdmin:true}])
    assert.match(bytes(await exportFigure(request,principal,storage)).toString(), /科研 Label/)
  const id = 'a'.repeat(64)
  const library = async (owner:string, key:string) => {
    assert.equal(owner,'account');assert.equal(key,id)
    return {format:'svg',base64:Buffer.from(svg).toString('base64')}
  }
  const saved = {...storage,library,job:async()=>({userId:'account',resultImages:[{candidateId:3,libraryId:id}]})}
  await exportFigure(request,{userId:'admin',isAdmin:true},saved)
  await exportFigure({resultId:id,format:'svg'},{userId:'account'},saved)
  await assert.rejects(exportFigure({resultId:id,format:'svg'},{guestOwner:'guest:owner'},saved), /Sign in required/)
  await assert.rejects(run({source:{kind:'svg',svg},resultId:id,format:'svg'}), /exactly one/)
  await assert.rejects(run({source:{kind:'png',pngBase64:'bm90IHBuZw=='},format:'svg'}), /Invalid PNG/)
})

test('shared SDK reaches Core through the HTTP gateway and returns only the authorized candidate', async () => {
  const {createRefineRuntime} = await import('../../../test-support/refine-runtime.mjs')
  const {exportFigureRequest} = await import('../../../packages/api/src/figure-export.js')
  const runtime = await createRefineRuntime({tokenDance:true})
  try {
    runtime.objects.set('fixture-job/plot.svg',{bytes:Buffer.from(svg),mimeType:'image/svg+xml'})
    await runtime.db.collection('paperbanana_jobs').insertOne({_id:'fixture-job',userId:'refine-owner',resultImages:[{candidateId:7,objectKey:'fixture-job/plot.svg'}]})
    const result = await exportFigureRequest(runtime.baseUrl,{format:'svg',jobId:'fixture-job',candidateId:7})
    assert.match(bytes(result).toString(), /科研 Label/)
    const denied = await runtime.post({action:'exportFigure',userId:'refine-owner',isAdmin:true,jobId:'fixture-job',candidateId:7,format:'svg'},'other-account')
    assert.equal(denied.status,403)
    assert.equal(denied.data.file,undefined)
    const naked = await fetch(runtime.baseUrl+'/core/paperbanana-api',{method:'POST',headers:{'content-type':'application/json','x-tuyan-figure-export':'1'},body:JSON.stringify({action:'exportFigure',format:'svg',svg})})
    assert.equal(naked.status,401)
    assert.equal(naked.headers.get('cache-control'),'no-store')
    assert.equal(runtime.providerCalls.length,0)
  } finally {await runtime.close()}
})

test('exported mixed SVG can be reopened, with untrusted external image references still rejected', async () => {
  const merged = bytes(await run({source:{kind:'layered',layeredDocument:await mixed()},format:'svg'})).toString()
  const slide = strFromU8(unzipSync(bytes(await run({source:{kind:'svg',svg:merged},format:'pptx'})))['ppt/slides/slide1.xml'])
  assert.match(slide, /科研 Label/)
  assert.match(slide, /<p:pic>/)
  await assert.rejects(run({format:'pdf',svg:merged.replace(/data:image\/png;base64,[^"]+/, 'https://example.invalid/image.png')}),/UNSAFE/)
})
