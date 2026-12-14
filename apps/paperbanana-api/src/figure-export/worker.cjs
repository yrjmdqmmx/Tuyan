'use strict'
const {parentPort,workerData}=require('node:worker_threads')
const {readFileSync}=require('node:fs')
const {lockedFonts,rasterTextRuns}=require('../../assets/svg-review/locked-fonts.cjs')
const {styles}=require('./pptx-objects.cjs')
const sharp=require('sharp')
const {compose,numeric,stringify,node,parse,walk}=require('./scene.cjs')
const {labelObjects}=require('./drawing.cjs')
const {compileBoundedResvgWasm}=require('../../assets/svg-review/wasm-memory.cjs')
const {systemFaces,resolveFontAliases}=require('../../assets/svg-review/paint-effects.cjs')
const mime={svg:'image/svg+xml',png:'image/png',tiff:'image/tiff',pdf:'application/pdf',eps:'application/postscript',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'}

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
async function encode(input) {
  const format=input.format
  if(![true,false,undefined].includes(input.stretch)||!Object.hasOwn(mime,format)||![300,600,undefined].includes(input.dpi)||!['white','transparent',undefined].includes(input.background)||!['fit','16:9','4:3',undefined].includes(input.slideLayout))throw Error('Unsupported figure export option')
  const {doc,w,h,mm}=await compose(input)
  const widthMm=numeric(input.widthMm??(input.heightMm?input.heightMm*w/h:mm??85),.1,1500,'widthMm'),heightMm=numeric(input.heightMm??widthMm*h/w,.1,1500,'heightMm')
  const dpi=input.dpi??300,pxW=Math.max(1,Math.round(widthMm*dpi/25.4)),pxH=Math.max(1,Math.round(heightMm*dpi/25.4))
  const checkPixels=()=>{if(Math.max(pxW,pxH)>8192||pxW*pxH>24_000_000)throw Error('Raster exceeds 8192 px edge / 24 MP limit')}
  const degradations=new Set()
  const notice=text=>degradations.add(text)
  if(!doc.attrs.viewBox)doc.attrs.viewBox='0 0 '+w+' '+h
  const stretch=input.stretch===true
  doc.attrs.preserveAspectRatio=stretch?'none':'xMidYMid meet'
  if(stretch)notice('已按 stretch 选项拉伸图形，非等比缩放可能改变科学图形的比例')
  if(input.background==='white'||format==='tiff'){
    const [x,y,width,height]=doc.attrs.viewBox.trim().split(/[\s,]+/).map(Number)
    const ratio=['png','tiff'].includes(format)?pxW/pxH:widthMm/heightMm
    const padX=stretch?0:Math.max(0,(height*ratio-width)/2),padY=stretch?0:Math.max(0,(width/ratio-height)/2)
    doc.children.unshift(node('rect',{x:x-padX,y:y-padY,width:width+2*padX,height:height+2*padY,fill:'white','data-tuyan-document-background':'true'}))
  }
  let bytes
  if(format==='svg'){
    Object.assign(doc.attrs,{width:widthMm+'mm',height:heightMm+'mm'})
    walk(doc,n=>{if(n.tag==='image'&&n.attrs['xlink:href']){n.attrs.href=n.attrs['xlink:href'];delete n.attrs['xlink:href']}})
    bytes=Buffer.from(stringify(doc))
  }else if(format==='pdf'){
    bytes=await pdf(doc,widthMm*72/25.4,heightMm*72/25.4,notice)
  }else{
    const {Resvg,initWasm}=require('@resvg/resvg-wasm')
    const wasm=compileBoundedResvgWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')),256*1024*1024)
    await initWasm(wasm.module)
    const {buffers}=lockedFonts()
    const opts={font:{fontBuffers:[...buffers,...systemFaces()],defaultFontFamily:'Noto Sans',sansSerifFamily:'Noto Sans'},languages:['zh-CN','en']}
    function render(svg){
      checkPixels()
      const instance=new Resvg(resolveFontAliases(rasterTextRuns(svg)),opts),image=instance.render()
      const png=Buffer.from(image.asPng());image.free();instance.free()
      return png
    }
    if(format==='png'||format==='tiff'){
      Object.assign(doc.attrs,{width:pxW,height:pxH})
      const png=render(stringify(doc))
      const pipeline=sharp(png).withMetadata({density:dpi})
      bytes=format==='png'?await pipeline.png().toBuffer():await pipeline.flatten({background:'white'}).toColourspace('srgb').tiff({compression:'lzw',xres:dpi/25.4,yres:dpi/25.4,resolutionUnit:'inch'}).toBuffer()
    }else{
      const objects=labelObjects(doc,format,notice)
      const instance=new Resvg(resolveFontAliases(rasterTextRuns(stringify(doc))),opts)
      const scene=parse(instance.toString());instance.free()
      const writer=require('./vector.cjs')[format]
      bytes=await writer(scene,{width:widthMm*72/25.4,height:heightMm*72/25.4,pxW,pxH,stretch,layout:input.slideLayout||'fit',render,objects,notice})
    }
  }
  if(bytes.length>40*1024*1024)throw Error('Export exceeds 40 MiB')
  return {file:{filename:'tuyan-figure.'+format,mimeType:mime[format],base64:bytes.toString('base64')},widthMm,heightMm,degradations:[...degradations]}
}
encode(workerData).then(result=>parentPort.postMessage({result}),e=>parentPort.postMessage({error:String(e.message).slice(0,400)}))
