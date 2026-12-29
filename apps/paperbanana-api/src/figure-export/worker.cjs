'use strict'
const {parentPort,workerData}=require('node:worker_threads')
const {createHash}=require('node:crypto')
const {readFileSync}=require('node:fs')
const {lockedFonts,rasterTextRuns}=require('../../assets/svg-review/locked-fonts.cjs')
const {styles}=require('./pptx-objects.cjs')
const sharp=require('sharp')
const {withAigcXmp,markRaster,markSvg}=require('./aigc.cjs')
const {rasterBadge}=require('./badge.cjs')
const pngWithDensity=require('./png-density.cjs')
const {compose,numeric,stringify,node,parse,walk}=require('./scene.cjs')
const {svgViewport}=require('./viewport.cjs')
const {labelObjects}=require('./drawing.cjs')
const {compileBoundedResvgWasm}=require('../../assets/svg-review/wasm-memory.cjs')
const {systemFaces,resolveFontAliases}=require('../../assets/svg-review/paint-effects.cjs')
const mime={svg:'image/svg+xml',png:'image/png',jpeg:'image/jpeg',tiff:'image/tiff',pdf:'application/pdf',eps:'application/postscript',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'}

async function pdf(doc,w,h,notice) {
  const PDF=require('pdfkit'),svgToPDF=require('svg-to-pdfkit')
  const page=new PDF({size:[w,h],margin:0,compress:true})
  const chunks=[]
  const complete=new Promise((resolve,reject)=>page.on('data',chunk=>chunks.push(chunk)).once('error',reject).once('end',()=>resolve(Buffer.concat(chunks))))
  // Split fallback runs without changing the SVG's positioned text/tspans.
  const fonts=lockedFonts()
  function fallback(n,inherited={}){
    const style=styles(n.attrs,inherited)
    for(const child of n.children)if(typeof child==='object')fallback(child,style)
    if(!['text','tspan','textPath'].includes(n.tag))return
    n.children=n.children.flatMap(c=>{
      if(typeof c!=='string')return [c]
      const runs=[]
      for(const char of c){
        const {face,glyph}=fonts.resolve(char.codePointAt(0),/^(bold|[6-9]00)$/.test(style['font-weight']),style['font-style']==='italic',style['font-family'])
        if(!glyph&&!/\s/.test(char))notice('嵌入的 Noto 字体缺少部分字符')
        const key=face.name
        if(runs.at(-1)?.key===key)runs.at(-1).value+=char
        else runs.push({key,value:char})
      }
      return runs.map(run=>node('tspan',{'font-family':'tuyan-'+run.key},[run.value]))
    })
  }
  fallback(doc)
  walk(doc,n=>{if(n.attrs.filter)notice('PDF 转换器不保留 SVG 滤镜效果')})
  // The converter otherwise uses intrinsic dimensions even when the page size is supplied.
  Object.assign(doc.attrs,{x:0,y:0,width:'100%',height:'100%'})
  svgToPDF(page,stringify(doc),0,0,{width:w,height:h,preserveAspectRatio:doc.attrs.preserveAspectRatio,fontCallback:(family,bold,italic,options)=>{
      // Only injected glyph runs paint text. Ignore grouping callbacks when
      // reporting unavailable faces (e.g. an italic parent with normal spans).
      const name=/^tuyan-(latin|cjk|math)$/.exec(family)?.[1]
      const face=fonts.get(name||'latin',bold,italic)
      options.fauxBold=bold && face.weight!==700
      options.fauxItalic=italic && face.style!=='italic'
      if(name && (options.fauxBold||options.fauxItalic)) {
        const missing=[options.fauxBold?'粗体':'',options.fauxItalic?'斜体':''].filter(Boolean).join('和')
        notice('PDF 中 '+face.family+' 缺少真'+missing+'，仅该字体的相应文字使用合成'+missing)
      }
      return face.path
    },
    imageCallback:v=>{if(!v.startsWith('data:image/png;base64,'))throw Error('Invalid PDF image');return Buffer.from(v.split(',')[1],'base64')},
    documentCallback:()=>[],warningCallback:()=>notice('部分 SVG 特性无法在 PDF 中精确表示')})
  page.end()
  return complete
}
// One bounded WASM instance per export. The server's sharp allowlist stays
// raster-only, including when the source and destination are both bitmaps.
async function loadRenderer() {
  const {Resvg,initWasm}=require('@resvg/resvg-wasm')
  const wasm=compileBoundedResvgWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')),256*1024*1024)
  await initWasm(wasm.module)
  return Resvg
}

async function explicitOriginal(input) {
  const bytes=Buffer.from(input.pngBase64,'base64')
  if (bytes.length>40*1024*1024) throw Error('Image exceeds 40 MiB')
  const pipeline=sharp(bytes,{limitInputPixels:40_000_000,failOn:'warning'})
  const {width,height,format,pages}=await pipeline.metadata()
  if (!['png','jpeg'].includes(format) || pages>1) throw Error('Expected static PNG or JPEG')
  pipeline.composite([rasterBadge(await loadRenderer(),width,height)])
  const encoded=await (format==='jpeg' ? pipeline.jpeg({quality:95}) : pipeline.png()).toBuffer()
  const marked=markRaster(encoded,input.produceId)
  if (marked.length>40*1024*1024) throw Error('Export exceeds 40 MiB')
  return {file:{filename:'tuyan-original.'+format,mimeType:mime[format],base64:marked.toString('base64')}}
}

async function encode(input) {
  const format=input.format
  if (format==='original' && input.produceId && input.explicit) return explicitOriginal(input)
  if(![true,false,undefined].includes(input.stretch)||!Object.hasOwn(mime,format)||![300,600,undefined].includes(input.dpi)||!['white','transparent',undefined].includes(input.background)||!['fit','16:9','4:3',undefined].includes(input.slideLayout))throw Error('Unsupported figure export option')
  const jpeg=format==='jpeg'
  if(jpeg&&!input.produceId)throw Error('Unsupported figure export option')
  const raster=format==='png'||format==='tiff'||jpeg
  const bitmap=input.pngBase64!==undefined
  if(input.preserveNativePixels!==undefined && typeof input.preserveNativePixels!=='boolean')throw Error('Invalid preserveNativePixels')
  if(input.preserveNativePixels && (!raster || !bitmap))throw Error('Preserving native pixels requires a PNG source and PNG/TIFF output')
  const {doc:source,w,h,mm}=await compose(input)
  const widthMm=numeric(input.widthMm??(input.heightMm?input.heightMm*(w/h):mm??85),.1,1500,'widthMm'),heightMm=numeric(input.heightMm??widthMm*(h/w),.1,1500,'heightMm')
  const dpi=input.preserveNativePixels?w*25.4/widthMm:input.dpi??300
  const pxW=input.preserveNativePixels?w:Math.max(1,Math.round(widthMm*dpi/25.4))
  const pxH=input.preserveNativePixels?h:Math.max(1,Math.round(heightMm*dpi/25.4))
  const checkPixels=()=>{if(Math.max(pxW,pxH)>8192||pxW*pxH>24_000_000)throw Error('Raster exceeds 8192 px edge / 24 MP limit')}
  const degradations=new Set()
  const notice=text=>degradations.add(text)
  const stretch=input.stretch===true
  if(stretch && input.preserveNativePixels)throw Error('Native pixels cannot be stretched')
  if(stretch)notice('已按 stretch 选项拉伸图形，非等比缩放可能改变科学图形的比例')
  let doc=source
  if(!source.attrs.viewBox)source.attrs.viewBox='0 0 '+w+' '+h
  const white=input.background==='white'||format==='tiff'||jpeg
  const customFrame=input.widthMm!=null&&input.heightMm!=null&&Math.abs(widthMm/heightMm/(w/h)-1)>1e-9
  if(customFrame && input.preserveNativePixels)throw Error('Native pixels require the original aspect ratio')
  // Fit the *source viewport*, not just its viewBox. The original can itself
  // contain margins, an explicit non-uniform transform, or a slice crop.
  if(customFrame && !stretch)notice('目标画幅与原图比例不同，已等比居中适配并保留边距。')
  // PPTX and EPS fit the scene in drawing.cjs. A redundant nested SVG would
  // add a clip and rasterize editable objects crossing the original viewport.
  const frameInWriter=format==='pptx'||format==='eps'
  if((!frameInWriter && (customFrame || stretch)) || (white && ['transform','clip-path','mask','filter','opacity','style'].some(k=>source.attrs[k]))){
    const {frame}=svgViewport([0,0,w,h],widthMm,heightMm,stretch?'none':'xMidYMid meet')
    Object.assign(source.attrs,{x:0,y:0,width:w,height:h})
    doc=node('svg',{xmlns:source.attrs.xmlns,width:frame.width,height:frame.height,
      viewBox:[frame.x,frame.y,frame.width,frame.height].join(' '),preserveAspectRatio:stretch?'none':'xMidYMid meet'},[source])
  }
  if(white){
    const {frame}=svgViewport(doc.attrs.viewBox.trim().split(/[\s,]+/).map(Number),
      raster?pxW:widthMm,raster?pxH:heightMm,doc.attrs.preserveAspectRatio)
    doc.children.unshift(node('rect',{...frame,'data-tuyan-document-background':'true',fill:'white',stroke:'none','fill-opacity':1}))
  }
  let bytes, pixelFacts, Resvg
  async function encodeRaster(png, direct) {
    checkPixels()
    if(input.produceId)png=markRaster(png,input.produceId)
    const scale=direct?Math.min(pxW/w,pxH/h):1
    const resampled=direct && (stretch ? w!==pxW || h!==pxH : Math.abs(scale-1)>1e-9)
    if(resampled)notice(`位图已重采样${stretch?'拉伸':scale>1?'放大':'缩小'}（原图 ${w}×${h} px，导出 ${pxW}×${pxH} px）。导出像素密度不代表原生细节。`)
    if(!direct)walk(source, item=>{
      if(item.tag==='image')notice('内嵌位图已按导出画幅合成，可能发生重采样。输出密度不能证明各图层的原生分辨率。')
    })
    if(format==='tiff'&&input.background==='transparent')notice('TIFF 已将透明区域合成为白底。')
    // Do not expand a palette, reduce bit depth or re-encode IDAT just to
    // write a placement density. Explicit white compositing is a pixel edit.
    let data
    if(direct && input.preserveNativePixels && format==='png' && !white && !input.explicit) {
      data=pngWithDensity(png,dpi)
    } else {
      let pipeline=sharp(png,{limitInputPixels:24_000_000,failOn:'warning'})
      if(direct && !input.preserveNativePixels && (w!==pxW || h!==pxH)){
        pipeline=pipeline.resize(pxW,pxH,{fit:stretch?'fill':'contain',background:white?'white':'#00000000'})
      }
      if(white)pipeline=pipeline.flatten({background:'white'}).toColourspace('srgb')
      if(input.explicit) {
        pipeline.composite([rasterBadge(Resvg ?? await loadRenderer(),pxW,pxH)])
        if(white) pipeline.removeAlpha()
      }
      if(format==='tiff')pipeline=withAigcXmp(pipeline,png)
      const encoder=jpeg?pipeline.jpeg({quality:95}):format==='png'?pipeline.png():pipeline.tiff({compression:'lzw',xres:dpi/25.4,yres:dpi/25.4,resolutionUnit:'inch'})
      const output=await encoder.toBuffer({resolveWithObject:true})
      if(output.info.width!==pxW||output.info.height!==pxH)throw Error('Exported pixel dimensions do not match')
      data=jpeg?markRaster(output.data,input.produceId):format==='png'?pngWithDensity(output.data,dpi,png):output.data
    }
    pixelFacts={nativeWidth:direct?w:null,nativeHeight:direct?h:null,
      exportedWidth:pxW,exportedHeight:pxH,resampled,
      effectiveDpi:pxW*25.4/widthMm,sha256:createHash('sha256').update(data).digest('hex')}
    return data
  }
  if(format==='svg'){
    Object.assign(doc.attrs,{width:widthMm+'mm',height:heightMm+'mm'})
    walk(doc,n=>{if(n.tag==='image'&&n.attrs['xlink:href']){n.attrs.href=n.attrs['xlink:href'];delete n.attrs['xlink:href']}})
    const svg=stringify(doc)
    bytes=Buffer.from(input.produceId ? markSvg(svg,input.produceId,input.explicit) : svg)
  }else if(format==='pdf'){
    bytes=await pdf(doc,widthMm*72/25.4,heightMm*72/25.4,notice)
  }else if(raster && bitmap){
    bytes=await encodeRaster(Buffer.from(input.pngBase64,'base64'),true)
  }else{
    Resvg=await loadRenderer()
    const {buffers}=lockedFonts()
    const opts={font:{fontBuffers:[...buffers,...systemFaces()],defaultFontFamily:'Noto Sans',sansSerifFamily:'Noto Sans'},languages:['zh-CN','en']}
    function render(svg){
      checkPixels()
      const instance=new Resvg(resolveFontAliases(rasterTextRuns(svg)),opts),image=instance.render()
      const png=Buffer.from(image.asPng());image.free();instance.free()
      return png
    }
    if(raster){
      Object.assign(doc.attrs,{width:pxW,height:pxH})
      bytes=await encodeRaster(render(stringify(doc)),false)
    }else{
      const objects=labelObjects(doc,format,notice)
      const instance=new Resvg(resolveFontAliases(rasterTextRuns(stringify(doc))),opts)
      const scene=parse(instance.toString());instance.free()
      const writer=require('./vector.cjs')[format]
      bytes=await writer(scene,{width:widthMm*72/25.4,height:heightMm*72/25.4,pxW,pxH,stretch,layout:input.slideLayout||'fit',render,objects,notice})
    }
  }
  if(bytes.length>40*1024*1024)throw Error('Export exceeds 40 MiB')
  return {file:{filename:'tuyan-figure.'+format,mimeType:mime[format],base64:bytes.toString('base64')},widthMm,heightMm,degradations:[...degradations],...(pixelFacts&&{pixelFacts})}
}
encode(workerData).then(result=>parentPort.postMessage({result}),e=>parentPort.postMessage({error:String(e.message).slice(0,400)}))
