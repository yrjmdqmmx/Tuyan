'use strict'
const sharp = require('sharp')
const {SaxesParser} = require('saxes')
const {validate} = require('../../assets/svg-review/programmatic-worker.cjs')

const {normalizeExportSvg}=require('./normalize.cjs')
const {MAX_SVG_BYTES}=require('../svg-source-limit.cjs')
const MiB=1024*1024
const limits={maxBytes:MAX_SVG_BYTES,maxEdge:16384,maxPixels:64_000_000,maxElements:20000,maxDepth:64,maxAttributes:80,maxExpandedElements:50000,maxTextCharacters:100000}
const namespace='http://www.w3.org/2000/svg'
function invalid(msg) { throw new Error(msg) }
const xml = value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c])
const node=(tag,attrs={},children=[])=>({tag,attrs,children})
function parse(input) {
  const parser=new SaxesParser({xmlns:true}), stack=[]
  let root
  parser.on('opentag',tag=>{
    const attrs=Object.create(null)
    for(const a of Object.values(tag.attributes)){
      if(a.uri==='http://www.w3.org/2000/xmlns/')continue
      const key=a.uri==='http://www.w3.org/1999/xlink'?'xlink:'+a.local:a.uri==='http://www.w3.org/XML/1998/namespace'?'xml:'+a.local:a.local
      attrs[key]=a.value
    }
    if(!stack.length){attrs.xmlns=namespace;attrs['xmlns:xlink']='http://www.w3.org/1999/xlink'}
    const item=node(tag.local,attrs)
    if(stack.length) stack.at(-1).children.push(item)
    else root=item
    stack.push(item)
  })
  for(const event of ['text','cdata'])parser.on(event,text=>{if(stack.length)stack.at(-1).children.push(text)})
  parser.on('closetag',()=>stack.pop())
  parser.write(input).close()
  return root
}
function stringify(n) {
  if(typeof n==='string')return xml(n)
  return '<'+n.tag+Object.entries(n.attrs).map(([k,v])=>' '+k+'="'+xml(v)+'"').join('')+'>'+n.children.map(stringify).join('')+'</'+n.tag+'>'
}
function walk(n, fn) {
  if(typeof n !== 'object')return
  fn(n)
  for(const c of n.children)walk(c,fn)
}
function numeric(n,min,max,label) {
  if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)invalid('Invalid '+label)
  return n
}
function length(v) {
  const m=/^\s*([+\-\d.eE]+)\s*(px|mm|cm|in|pc|pt)?\s*$/.exec(v)
  return m?Number(m[1])*({px:1,mm:96/25.4,cm:96/2.54,in:96,pt:96/72,pc:16}[m[2]||'px']):undefined
}
function size(n) {
  const a=n.attrs,v=a.viewBox?.trim().split(/[\s,]+/).map(Number)
  const w=length(a.width),h=length(a.height)
  return {w:w??(h&&v?h*v[2]/v[3]:v?.[2]),h:h??(w&&v?w*v[3]/v[2]:v?.[3])}
}
async function safeSvg(source,budget,prefix='') {
  source=normalizeExportSvg(source,limits)
  validate(source,limits,{embeddedPng:true})
  const root=parse(source)
  const images=[]
  walk(root,n=>{if(n.tag==='image')images.push(n)})
  for(const n of images){
    const uri=n.attrs.href || n.attrs['xlink:href']
    const clean=await png(uri.slice('data:image/png;base64,'.length),budget)
    delete n.attrs.href
    n.attrs['xlink:href']=clean.node.attrs['xlink:href']
    root.attrs['xmlns:xlink']='http://www.w3.org/1999/xlink'
  }
  if(prefix){
    const ids=new Map()
    walk(root,n=>{if(n.attrs.id)ids.set(n.attrs.id,prefix+n.attrs.id)})
    const refs=s=>s.replace(/url\(\s*(['"]?)#([^)'"]+)\1\s*\)/gi,(v,q,id)=>'url(#'+(ids.get(id)||id)+')')
    walk(root,n=>{
      if(ids.has(n.attrs.id))n.attrs.id=ids.get(n.attrs.id)
      for(const [k,v] of Object.entries(n.attrs)){
        if(['href','xlink:href'].includes(k)&&v.startsWith('#'))n.attrs[k]='#'+ids.get(v.slice(1))
        else n.attrs[k]=refs(v)
      }
      if(n.tag==='style')n.children=n.children.map(s=>refs(s).replace(/([^{}]+)\{([^{}]*)\}/g,(_,selectors,declarations)=>{
        const scoped=selectors.split(',').map(sel=>'#tuyan-scope-'+prefix+' '+sel.trim().replace(/#([\w-]+)/g,(v,id)=>ids.has(id)?'#'+ids.get(id):v))
        return scoped.join(',')+'{'+declarations+'}'
      }))
    })
  }
  return root
}
async function png(input,budget) {
  if(typeof input!=='string'||input.length>4*Math.ceil(10*MiB/3)||!input.length||input.length%4||/[^A-Za-z0-9+/=]/.test(input))invalid('Invalid PNG base64 or exceeds 10 MiB')
  const bytes=Buffer.from(input,'base64')
  if(bytes.length>10*MiB || bytes.toString('base64')!==input||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))invalid('Invalid PNG')
  const decoder=sharp(bytes,{limitInputPixels:24_000_000,failOn:'warning'})
  const {width:w,height:h,pages}=await decoder.metadata()
  if(pages>1||w>8192||h>8192)invalid('Unsupported PNG dimensions or animation')
  budget.pixels+=w*h
  if(budget.pixels>32_000_000)invalid('Layer pixel budget exceeded')
  const clean=await decoder.png().toBuffer()
  return {w,h,node:node('image',{width:w,height:h,'xlink:href':'data:image/png;base64,'+clean.toString('base64')})}
}
const root=(w,h,children)=>node('svg',{xmlns:namespace,'xmlns:xlink':'http://www.w3.org/1999/xlink',width:w,height:h,viewBox:'0 0 '+w+' '+h},children)
const roles=['background','axes','data','shapes','connectors','labels','annotations','panel','custom']
async function compose(input) {
  const budget={pixels:0}
  if(input.svg!==undefined){const doc=await safeSvg(input.svg,budget);return {doc,...size(doc)}}
  if(input.pngBase64!==undefined){const image=await png(input.pngBase64,budget);return {doc:root(image.w,image.h,[image.node]),w:image.w,h:image.h}}
  const d=input.layeredDocument
  if(!d||Buffer.byteLength(JSON.stringify(d))>15*MiB||d.schemaVersion!==1||!Array.isArray(d.layers)||d.layers.length>256||!['px','mm',undefined].includes(d.unit))invalid('Invalid layered document (15 MiB, 256 layers)')
  const w=numeric(d.width,.001,32768,'document width'),h=numeric(d.height,.001,32768,'document height')
  const names=new Set(),children=[]
  if(d.background && d.background!=='transparent'){
    if(!/^(?:#[\da-f]{3,8}|[a-z]{1,24})$/i.test(d.background))invalid('Invalid background color')
    children.push(node('rect',{width:w,height:h,fill:d.background,'data-tuyan-document-background':'true'}))
  }
  if(d.layers.some(l=>!l||typeof l!=='object'))invalid('Invalid layer')
  for(const [i,l] of [...d.layers].sort((a,b)=>a.zIndex-b.zIndex).entries()){
    if(!l||typeof l.id!=='string'||!l.id||l.id.length>256||names.has(l.id)||typeof l.name!=='string'||l.name.length>256||!['raster','svg','text','group'].includes(l.kind)||typeof l.visible!=='boolean'||typeof l.locked!=='boolean'||(l.semanticRole!==undefined&&!roles.includes(l.semanticRole)))invalid('Invalid or duplicate layer')
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\uFFFE\uFFFF\uD800-\uDFFF]/u.test(l.name+l.id))invalid('Invalid layer text')
    names.add(l.id)
    for(const k of ['x','y','rotation','zIndex'])if(k!=='rotation'||l[k]!==undefined)numeric(l[k],-1e6,1e6,k)
    for(const k of ['width','height'])numeric(l[k],.001,32768,k)
    numeric(l.opacity,0,1,'opacity')
    let content
    if(l.kind==='raster'){
      if(l.svgContent!==undefined||l.imageMimeType&&l.imageMimeType!=='image/png')invalid('Raster layers require PNG')
      const img=await png(l.imageBase64,budget)
      content=img.node
    }else{
      if(l.imageBase64!==undefined)invalid('Only raster layers may contain images')
      if(l.kind==='group'&&!l.svgContent)content=node('g')
      else content=await safeSvg(l.svgContent,budget,'l'+i+'_')
      if(content.tag==='svg'&&!content.attrs.viewBox){const s=size(content);content.attrs.viewBox='0 0 '+s.w+' '+s.h}
    }
    Object.assign(content.attrs,{width:l.width,height:l.height})
    // A positioned raster is sized by the editor. Vector layers retain their own viewBox alignment.
    if(l.kind==='raster')content.attrs.preserveAspectRatio='none'
    if(!l.visible)continue
    const transform='translate('+l.x+' '+l.y+')'+(l.rotation?' rotate('+l.rotation+' '+l.width/2+' '+l.height/2+')':'')
    children.push(node('g',{id:'tuyan-scope-l'+i+'_','data-tuyan-layer':l.semanticRole||'custom','data-layer-id':l.id,'data-layer-name':l.name,opacity:l.opacity,transform},[content]))
  }
  return {doc:root(w,h,children),w,h,mm:d.unit==='mm'?w:undefined}
}
module.exports={compose,xml,stringify,parse,walk,node,length,invalid,numeric}
