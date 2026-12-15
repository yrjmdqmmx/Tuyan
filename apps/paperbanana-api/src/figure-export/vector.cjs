'use strict'
const sharp=require('sharp')
const {draw,at,bounds,color}=require('./drawing.cjs')

async function pptx(scene,c) {
  const Pptx=require('pptxgenjs'),ppt=new Pptx()
  const w=c.width/72,h=c.height/72, ratio=c.layout==='16:9'?16/9:c.layout==='4:3'?4/3:w/h
  const sw=Math.max(w,h*ratio),sh=sw/ratio,dx=(sw-w)/2,dy=(sh-h)/2
  ppt.defineLayout({name:'Figure',width:sw,height:sh});ppt.layout='Figure'
  const slide=ppt.addSlide()
  await draw(scene,c,{
    path(segments,a,alpha,m,source){
      const b=bounds(segments)
      if(!Number.isFinite(b.x))return
      const xx=v=>(v-b.x)/72, yy=v=>(v-b.y)/72
      const points=segments.map(([cmd,...p])=>{
        if(cmd.toUpperCase()==='Z')return {close:true}
        const point={x:xx(p.at(-2)),y:yy(p.at(-1))}
        if(cmd==='M')point.moveTo=true
        if(cmd==='Q'||cmd==='C')point.curve={type:cmd==='Q'?'quadratic':'cubic',x1:xx(p[0]),y1:yy(p[1]),...(cmd==='C'?{x2:xx(p[2]),y2:yy(p[3])}:{})}
        return point
      })
      const stroke=Number(a['stroke-width']??1)*Math.hypot(m[0],m[1])
      const hasFill=a.fill!=='none'&&a.fill!=='transparent'
      const hasStroke=Boolean(a.stroke&&a.stroke!=='none'&&a.stroke!=='transparent'&&stroke>0)
      if(source.arrows?.end || source.arrows?.start)c.notice(hasStroke?'SVG 三角标记映射为 PowerPoint 原生三角箭头，大小和颜色随线条调整':'PowerPoint 无法为无描边路径添加箭头，已省略三角标记')
      slide.addShape(ppt.ShapeType.custGeom,{objectName:source.layer||source.tag||'Path',x:dx+b.x/72,y:dy+b.y/72,w:Math.max(b.w/72,.00001),h:Math.max(b.h/72,.00001),points,
        fill:hasFill?{color:color(a.fill),transparency:100*(1-alpha*Number(a['fill-opacity']??1))}:{type:'none'},
        ...(hasStroke?{line:{color:color(a.stroke),width:stroke,transparency:100*(1-alpha*Number(a['stroke-opacity']??1)),
          ...(a['stroke-dasharray']?{dashType:'dash'}:{}),...(source.arrows?.end?{endArrowType:'triangle'}:{}),...(source.arrows?.start?{beginArrowType:'triangle'}:{})}}:{})})
    },
    text(source,m,b,alpha,fill) {
      const scale=Math.hypot(m[0],m[1]), sy=Math.hypot(m[2],m[3])
      const runs=source.runs.map(({text,style:s,font:fontSize,baseline})=>{
        const shorthand=s.font?.match(/([\d.]+(?:px|pt))\s+(.+)/)
        const size=fontSize*sy
        const font=(s['font-family']||shorthand?.[2]||'Noto Sans').split(',')[0].replace(/['"]/g,'').trim()
        return {text,options:{fontFace:font,fontSize:size,baseline,bold:/bold|[6-9]00/.test(s['font-weight']||s.font||''),italic:/italic|oblique/.test(s['font-style']||s.font||''),color:color(s.fill,color(fill)),transparency:100*(1-alpha)}}
      })
      const font=Math.max(...runs.map(r=>r.options.fontSize)), width=Math.max(b.w*scale+font*.25,1)
      const height=Math.max(font*1.25,b.h*sy)
      const [cx,cy]=at(m,b.x+b.w/2,b.y+b.h/2)
      slide.addText(runs,{objectName:source.layer||'Text',x:dx+(cx-width/2)/72,y:dy+(cy-height/2)/72,w:width/72,h:height/72,margin:0,breakLine:false,wrap:false,valign:'mid',align:({middle:'center',end:'right'})[source.style['text-anchor']]||'left',rotate:(Math.atan2(m[1],m[0])*180/Math.PI+360)%360})
    },
    image(bytes,b,rot,alpha,name){slide.addImage({objectName:name||'Image',data:'image/png;base64,'+bytes.toString('base64'),x:dx+b.x/72,y:dy+b.y/72,w:b.w/72,h:b.h/72,rotate:(rot+360)%360,transparency:(1-alpha)*100})},
  })
  return Buffer.from(await ppt.write({outputType:'nodebuffer',compression:true}))
}

async function eps(scene,c) {
  const fmt=n=>Number(n.toFixed(5)).toString()
  const out=['%!PS-Adobe-3.0 EPSF-3.0','%%BoundingBox: 0 0 '+Math.ceil(c.width)+' '+Math.ceil(c.height),'%%HiResBoundingBox: 0 0 '+fmt(c.width)+' '+fmt(c.height),'%%LanguageLevel: 3','%%Pages: 1','%%EndComments','gsave','0 '+fmt(c.height)+' translate 1 -1 scale']
  function paint(hex,alpha) {
    if(alpha<1)c.notice('EPS 不支持半透明矢量，颜色已按白底混合')
    const rgb=color(hex).match(/../g).map(v=>fmt(1-alpha+alpha*parseInt(v,16)/255))
    out.push(rgb.join(' ')+' setrgbcolor')
  }
  await draw(scene,c,{
    path(segs,a,opacity,m) {
      let x=0,y=0,x0=0,y0=0
      out.push('newpath')
      for(const [cmd,...v] of segs){
        if(cmd==='M'){[x0,y0]=v;out.push(v.map(fmt).join(' ')+' moveto')}
        else if(cmd==='L')out.push(v.map(fmt).join(' ')+' lineto')
        else if(cmd==='C')out.push(v.map(fmt).join(' ')+' curveto')
        else if(cmd==='Q'){const [cx,cy,ex,ey]=v;out.push([x+2*(cx-x)/3,y+2*(cy-y)/3,ex+2*(cx-ex)/3,ey+2*(cy-ey)/3,ex,ey].map(fmt).join(' ')+' curveto')}
        else if(cmd.toUpperCase()==='Z'){out.push('closepath');x=x0;y=y0;continue}
        x=v.at(-2);y=v.at(-1)
      }
      if(a.fill!=='none'){out.push('gsave');paint(a.fill,opacity*Number(a['fill-opacity']??1));out.push((a['fill-rule']==='evenodd'?'eofill':'fill')+' grestore')}
      if(a.stroke && a.stroke!=='none'){
        const scale=Math.hypot(m[0],m[1])
        paint(a.stroke,opacity*Number(a['stroke-opacity']??1))
        const dash=(a['stroke-dasharray']||'').split(/[ ,]+/).filter(v=>v&&Number.isFinite(Number(v))).map(v=>fmt(Number(v)*scale))
        out.push(fmt(Number(a['stroke-width']||1)*scale)+' setlinewidth','['+dash.join(' ')+'] '+fmt(Number(a['stroke-dashoffset']||0)*scale)+' setdash',({round:1,square:2}[a['stroke-linecap']]||0)+' setlinecap',({round:1,bevel:2}[a['stroke-linejoin']]||0)+' setlinejoin','stroke')
      }
    },
    async image(bytes,b,rot,alpha) {
      const {data,info}=await sharp(bytes).flatten({background:'white'}).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
      if(alpha<1)for(let i=0;i<data.length;i++)data[i]=255*(1-alpha)+data[i]*alpha
      c.notice('EPS 中的位图透明区域按白底合成')
      out.push('gsave',[b.x+b.w/2,b.y+b.h/2].map(fmt).join(' ')+' translate',fmt(rot)+' rotate',[-b.w/2,-b.h/2].map(fmt).join(' ')+' translate',[b.w,b.h].map(fmt).join(' ')+' scale',
        '/DeviceRGB setcolorspace','<< /ImageType 1 /Width '+info.width+' /Height '+info.height+' /BitsPerComponent 8 /Decode [0 1 0 1 0 1] /ImageMatrix ['+info.width+' 0 0 '+info.height+' 0 0] /DataSource currentfile /ASCIIHexDecode filter /FlateDecode filter >> image',require('node:zlib').deflateSync(data).toString('hex')+'>','grestore')
    }
  })
  out.push('grestore','showpage','%%EOF')
  return Buffer.from(out.join('\n')+'\n')
}
module.exports={eps,pptx}
