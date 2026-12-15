'use strict'
const svgpath=require('svgpath')
const sharp=require('sharp')
const {node,stringify,length,walk}=require('./scene.cjs')
const I=[1,0,0,1,0,0]
function mul([a,b,c,d,e,f],[g,h,i,j,k,l]) { return [a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f] }
const at=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]]
function matrix(s) {return s ? s.slice(7,-1).trim().split(/[ ,]+/).map(Number) : I}
function segments(d,m) {
  const p=svgpath(d).abs().unshort().unarc().matrix(m)
  p.iterate((s,i,x,y)=>s[0]==='H'?[['L',s[1],y]]:s[0]==='V'?[['L',x,s[1]]]:undefined)
  if(p.err)throw Error('Invalid vector path')
  return p.segments
}
function bounds(segs) {
  let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity
  for(const [, ...pts] of segs)for(let i=0;i<pts.length;i+=2){x=Math.min(x,pts[i]);r=Math.max(r,pts[i]);y=Math.min(y,pts[i+1]);b=Math.max(b,pts[i+1])}
  return {x,y,w:r-x,h:b-y}
}
const {styles,textRuns,pptxArrows}=require('./pptx-objects.cjs')
function labelObjects(doc,format,notice) {
  const map=new Map(), ids=new Set(), markers=new Map()
  let hasMarkerRules=false
  walk(doc,n=>{
    ids.add(n.attrs.id)
    if(n.tag==='marker' && n.attrs.id)markers.set(n.attrs.id,n)
    if(n.tag==='style'){
      const css=n.children.join('')
      if(/marker(?:-start|-mid|-end)?\s*:/i.test(css)){
        hasMarkerRules=true
        if(format==='pptx')notice('PowerPoint 样式表中的 marker 交由 SVG 渲染器展开，无法作为原生箭头编辑')
      }
      if(format==='pptx' && /baseline-shift\s*:/i.test(css))notice('PowerPoint 不解析样式表中的 baseline-shift，请核对上下标')
    }
  })
  let index=0
  function visit(n, inherited={}, layer=''){
    if(typeof n!=='object')return
    const style=styles(n.attrs,inherited)
    layer=n.attrs['data-layer-name']||layer
    let id=n.attrs.id
    if(!id){do{id='tuyan-object-'+(++index)}while(ids.has(id));n.attrs.id=id}
    const arrows=format==='pptx'?pptxArrows(n,style,markers,hasMarkerRules,notice):undefined
    map.set(id,{layer,tag:n.tag,style,arrows,runs:n.tag==='text'?textRuns(n,inherited,format==='pptx'?notice:()=>{}):undefined})
    for(const child of n.children)visit(child,style,layer)
  }
  visit(doc)
  return map
}
// resvg inserts a rectangular clipping group for nested SVG viewports. Keep
// its children editable when their entire painted bounds fit inside the clip.
function clipRectangle(definition) {
  if (definition?.tag !== 'clipPath' || definition.attrs.transform) return
  const shapes = definition.children.filter(n => typeof n === 'object')
  if (shapes.length !== 1 || shapes[0].tag !== 'path' || shapes[0].attrs.transform) return
  const points = segments(shapes[0].attrs.d, I)
  if (points.map(p => p[0].toUpperCase()).join('') !== 'MLLLZ') return
  const box = bounds(points)
  const corners = points.slice(0, 4)
  if (box.w && box.h && corners.every(([, x, y], i) => {
    const [, nextX, nextY] = corners[(i+1)%4]
    return (x === nextX) !== (y === nextY)
  })) return box
}

function fitsClip(n, parent, clip) {
  if (typeof n === 'string') return true
  const a = n.attrs, m = mul(parent, matrix(a.transform))
  if (a.filter || a.mask) return false
  if (n.tag === 'g') return n.children.every(child => fitsClip(child, m, clip))
  let b
  if (n.tag === 'path') {
    b = bounds(segments(a.d, m))
    if (a.stroke && a.stroke !== 'none') {
      const pad = Number(a['stroke-width'] || 1) * Math.max(Math.abs(m[0])+Math.abs(m[2]), Math.abs(m[1])+Math.abs(m[3])) *
        (a['stroke-linejoin'] === 'round' || a['stroke-linejoin'] === 'bevel' ? 1 : Number(a['stroke-miterlimit'] || 4))/2
      b = {x:b.x-pad, y:b.y-pad, w:b.w+2*pad, h:b.h+2*pad}
    }
  } else if (n.tag === 'image') {
    const x = Number(a.x || 0), y = Number(a.y || 0), w = Number(a.width), h = Number(a.height)
    b = bounds([[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([x,y]) => ['M', ...at(m,x,y)]))
  } else return false
  return b.x >= clip.x && b.y >= clip.y && b.x+b.w <= clip.x+clip.w && b.y+b.h <= clip.y+clip.h
}
// The resvg-normalized tree has resolved CSS, primitives, nested viewports,
// path arcs and local references. Text IDs still identify their editable runs.
async function draw(doc,context,sink) {
  const {render,objects,width,height,notice}=context
  const vb=doc.attrs.viewBox.split(/[ ,]+/).map(Number)
  const scale=Math.min(width/vb[2],height/vb[3])
  const sx=context.stretch?width/vb[2]:scale,sy=context.stretch?height/vb[3]:scale
  const defs=doc.children.filter(n=>n.tag==='defs')
  const clips = new Map()
  for (const def of defs) walk(def, n => {
    const rect = clipRectangle(n)
    if (rect) clips.set(n.attrs.id, rect)
  })
  let fragmentPixels=0
  async function fragment(n,m,opacity,reason) {
    const root=node('svg',{...doc.attrs,width:context.pxW,height:context.pxH,viewBox:'0 0 '+width+' '+height,preserveAspectRatio:'none'},[...defs,node('g',{transform:'matrix('+m.join(' ')+')',opacity},[n])])
    fragmentPixels+=context.pxW*context.pxH
    if(fragmentPixels>160_000_000)throw Error('局部特效超过导出像素预算')
    const data=await sharp(render(stringify(root))).trim({background:'#00000000',threshold:0}).png().toBuffer({resolveWithObject:true})
    const box={x:-(data.info.trimOffsetLeft||0)*width/context.pxW,y:-(data.info.trimOffsetTop||0)*height/context.pxH,w:data.info.width*width/context.pxW,h:data.info.height*height/context.pxH}
    await sink.image(data.data,box,0,1,objects.get(n.attrs.id)?.layer)
    notice(reason+'已导出为局部位图')
  }
  async function visit(n,parent,alpha) {
    if(typeof n!=='object'||['defs','title','desc','metadata'].includes(n.tag))return
    const a=n.attrs, m=mul(parent,matrix(a.transform)), opacity=alpha*Number(a.opacity??1)
    if(!opacity)return
    const source=objects.get(a.id)||{}
    const clip = clips.get(a['clip-path']?.match(/^url\(#(.+)\)$/)?.[1])
    const clipped = a['clip-path'] && !(clip && n.tag === 'g' && n.children.every(child => fitsClip(child, I, clip)))
    if(a.filter||a.mask||clipped||[a.fill,a.stroke].some(v=>v?.startsWith('url(')))return fragment(n,parent,alpha,'滤镜、裁剪或纹理')
    if(n.tag==='g' && a.opacity < 1 && n.children.filter(c=>typeof c==='object').length>1 && !source.runs)
      return fragment(n,parent,alpha,'半透明组合')
    if(!sink.text && source.runs && n.tag==='g' && n.children.some(c=>c.tag==='path'))notice('EPS 文本已转为矢量轮廓，无法作为文字编辑或检索')
    if(sink.text && source.runs && n.tag==='g'){
      const paths=[]
      function outlines(el,mat){
        if(typeof el!=='object')return
        const local=mul(mat,matrix(el.attrs.transform))
        if(el.tag==='path')paths.push(...segments(el.attrs.d,local))
        else el.children.forEach(c=>outlines(c,local))
      }
      n.children.forEach(c=>outlines(c,I))
      if(paths.length)await sink.text(source,m,bounds(paths),opacity,n.children.find(c=>c.tag==='path')?.attrs.fill)
      return
    }
    if(n.tag==='path'){
      if(a.d)await sink.path(segments(a.d,m),a,opacity,m,source)
    }else if(n.tag==='image'){
      const uri=a['xlink:href']||a.href
      if(!uri?.startsWith('data:image/png;base64,'))throw Error('Unsupported embedded image')
      if(Math.abs(m[0]*m[2]+m[1]*m[3])>1e-7 || m[0]*m[3]-m[1]*m[2]<0)
        return fragment(n,parent,alpha,'位图斜切或镜像')
      const w=Number(a.width),h=Number(a.height),[cx,cy]=at(m,(+a.x||0)+w/2,(+a.y||0)+h/2)
      const dw=w*Math.hypot(m[0],m[1]),dh=h*Math.hypot(m[2],m[3])
      await sink.image(Buffer.from(uri.split(',')[1],'base64'),{x:cx-dw/2,y:cy-dh/2,w:dw,h:dh},Math.atan2(m[1],m[0])*180/Math.PI,opacity,source.layer)
    }else if(n.tag==='g'||n.tag==='svg'){
      for(const child of n.children)await visit(child,m,opacity)
    }else await fragment(n,parent,alpha,n.tag)
  }
  const initial=[sx,0,0,sy,(width-vb[2]*sx)/2-vb[0]*sx,(height-vb[3]*sy)/2-vb[1]*sy]
  for(const n of doc.children)await visit(n,initial,1)
}
const color=(v,fallback='000000')=>/^#[a-f\d]{6}$/i.test(v)?v.slice(1):fallback
module.exports={draw,labelObjects,at,bounds,color,length}
