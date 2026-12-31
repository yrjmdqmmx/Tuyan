import { globalSite } from '../lib/siteEdition.js';
import { parsePublicationSvg, serializeSvg, SVG_NS } from './svgDocument.js';
import { IDENTITY, apply, multiply, parseTransform, translate } from './svgMatrix.js';
import { layeredDocumentToSvg } from './layeredDocument.js';
import { RASTER_PATTERN } from './rasterLayer.js';

const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const nonPainting = new Set('defs title desc metadata style marker clipPath mask filter symbol pattern linearGradient radialGradient'.split(' '));
const inherited = 'color fill fill-opacity stroke stroke-width stroke-opacity stroke-dasharray stroke-linecap font-family font-weight font-style text-anchor dominant-baseline visibility marker-start marker-end'.split(' ');
const href = node => node.getAttribute('href') || node.getAttributeNS('http://www.w3.org/1999/xlink','href');
const num = (value,fallback=0) => Number.isFinite(parseFloat(value)) ? parseFloat(value) : fallback;
const attr = (node,key) => num(node.getAttribute(key));
const opacity = value => Math.min(1,Math.max(0,num(value,1)/(String(value).endsWith('%')?100:1)));
const reference = value => value?.match(/url\(\s*['"]?#([^'")\s]+)/i)?.[1];

// Reuse the editor's XML, CSS, local reference and publication-size checks.
// A small inert foreignObject subset is allowed only inside an isolated image.
// Its HTML never enters the live document or the editor.
function parseSource(source) {
  if (typeof source !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(source) || source.length>5*1024*1024)
    throw Error('SVG 格式或大小超出出版范围。');
  source=source.replace(/^(\s*(?:<\?xml[^?]*\?>\s*)?<svg)(?![^>]*\sxmlns\s*=)(?=[\s>])/,'$1 xmlns="'+SVG_NS+'"');
  if (!source.includes('<foreignObject')) return parsePublicationSvg(source);
  const root = new window.DOMParser().parseFromString(source,'image/svg+xml').documentElement;
  const islands = [...root.querySelectorAll('foreignObject')];
  const originals = [];
  for (const island of islands) {
    for (const child of island.querySelectorAll('*')) {
      if (!/^(div|span|p|br|b|strong|i|em|sub|sup)$/.test(child.localName) ||
          [...child.attributes].some(a=>a.name!=='xmlns' && (a.name!=='style' || /[\\@/]|url|expression/i.test(a.value))))
        throw Error('不支持含外部资源或动态内容的 HTML 图层。');
    }
    const box = root.ownerDocument.createElementNS(SVG_NS,'rect');
    for (const a of island.attributes) box.setAttributeNS(a.namespaceURI,a.name,a.value);
    box.setAttribute('data-island-index',String(originals.length));
    originals.push(island);
    island.replaceWith(box);
  }
  const parsed = parsePublicationSvg(serializeSvg(root));
  for (const node of parsed.root.querySelectorAll('[data-island-index]')) {
    const original = originals[Number(node.getAttribute('data-island-index'))];
    if (!original) throw Error('HTML 图层无效。');
    node.replaceWith(original);
  }
  return parsed;
}

function length(value,base) {
  const n = num(value,base);
  if (/em$/i.test(value)) return n*base;
  if (/%$/.test(value)) return n*base/100;
  return /pt$/i.test(value) ? n*96/72 : n;
}

function styleResolver(root) {
  const rules = [];
  for (const sheet of root.querySelectorAll('style')) {
    for (const [,selector,body] of sheet.textContent.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const style = document.createElement('span').style;
      style.cssText = body;
      rules.push({selector:selector.trim(),style});
    }
  }
  return (node,parent) => {
    const matching = rules.filter(rule=>node.matches(rule.selector)).reverse();
    const local = key => node.style?.getPropertyValue(key) ||
      matching.map(r=>r.style.getPropertyValue(key)).find(Boolean) || node.getAttribute(key);
    const style = {};
    for (const key of inherited) {
      const value = local(key);
      style[key] = !value || value==='inherit' ? parent[key] : value;
    }
    style.size = length(local('font-size') || parent.size,parent.size);
    style.alpha = parent.alpha*opacity(local('opacity'));
    style.shift = local('baseline-shift');
    style.hidden = local('display')==='none' || !style.alpha;
    style.effect = ['filter','mask','clip-path'].map(local).find(value=>value && value!=='none');
    return style;
  };
}

const colors=new Map();
function cssColor(value) {
  if (colors.has(value)) return colors.get(value);
  const sample=document.createElement('span');
  sample.style.color=value;
  if (!sample.style.color) return {color:'000000',alpha:1};
  let rgb=sample.style.color;
  if (!rgb.startsWith('rgb')) {
    document.body.append(sample);
    try { rgb=window.getComputedStyle(sample).color; }
    finally { sample.remove(); }
  }
  const channels=rgb.match(/[\d.]+/g);
  if (!channels || channels.length<3) return {color:'000000',alpha:1};
  const color=channels.slice(0,3).map(v=>Math.round(Number(v)).toString(16).padStart(2,'0')).join('').toUpperCase();
  const result={color,alpha:opacity(channels[3])};
  if (colors.size<1024) colors.set(value,result);
  return result;
}

function paint(style,property) {
  const value = /^currentcolor$/i.test(style[property]) ? style.color : style[property];
  if (!value || /^(none|transparent)$/i.test(value)) return {type:'none'};
  const {color,alpha}=cssColor(value);
  return {color,transparency:100*(1-style.alpha*opacity(style[property+'-opacity'])*alpha)};
}

function arrows(node,style) {
  const kind = node.closest('[data-tuyan-arrow-kind]')?.getAttribute('data-tuyan-arrow-kind');
  const marker = value => {
    const id = reference(value);
    if (!id) return;
    const definition = node.ownerDocument.getElementById(id);
    if (definition?.querySelector('circle,ellipse')) return 'oval';
    if (/diamond|inhibit/i.test(id)) return 'diamond';
    return 'triangle';
  };
  return {
    beginArrowType: kind==='bidirectional' ? 'triangle' : kind==='reversible' ? 'stealth' : marker(style['marker-start']),
    endArrowType: ({arrow:'triangle',bidirectional:'triangle',inhibition:'diamond',reversible:'stealth'})[kind] || marker(style['marker-end']),
  };
}

function bounds(points) {
  let x=Infinity, y=Infinity, right=-Infinity, bottom=-Infinity;
  for (const p of points) {
    x=Math.min(x,p.x); y=Math.min(y,p.y);
    right=Math.max(right,p.x); bottom=Math.max(bottom,p.y);
  }
  return {x,y,w:right-x,h:bottom-y};
}
const corners = ({x,y,w,h}) => [{x,y},{x:x+w,y},{x,y:y+h},{x:x+w,y:y+h}];
function frame(m,x,y,w,h) {
  const center = apply(m,x+w/2,y+h/2);
  const points = corners({x,y,w,h}).map(p=>apply(m,p.x,p.y));
  const width = Math.hypot(m[0],m[1])*w, height = Math.hypot(m[2],m[3])*h;
  return {
    box:bounds(points),
    rect:{x:center.x-width/2,y:center.y-height/2,w:width,h:height},
    rotate:(Math.atan2(m[1],m[0])*180/Math.PI+360)%360,
    flipV:m[0]*m[3]-m[1]*m[2]<0,
  };
}

// Exact transforms for every vertex and control point, including skew and
// reflections. Control bounds also keep all local OOXML points non-negative.
function customPath(svgpath,d,m,scale) {
  const path = svgpath(d).abs().unshort().unarc();
  if (path.err) throw Error('无法解析 SVG 路径。');
  path.iterate(([cmd,v],i,x,y)=>{
    if (cmd==='H') return [['L',v,y]];
    if (cmd==='V') return [['L',x,v]];
  });
  const controls = [];
  path.matrix(m).iterate(([cmd,...values])=>{
    for (let i=0;i<values.length;i+=2) controls.push({x:values[i],y:values[i+1]});
  });
  if (!controls.length) return;
  const box = bounds(controls);
  const X = x => (x-box.x)*scale, Y = y => (y-box.y)*scale;
  const points = path.segments.map(([cmd,...values])=>{
    if (cmd.toUpperCase()==='Z') return {close:true};
    const point = {x:X(values.at(-2)),y:Y(values.at(-1))};
    if (cmd==='M') point.moveTo=true;
    if (cmd==='Q' || cmd==='C') point.curve={
      type:cmd==='C'?'cubic':'quadratic',x1:X(values[0]),y1:Y(values[1]),
      ...(cmd==='C' && {x2:X(values[2]),y2:Y(values[3])}),
    };
    return point;
  });
  return {box,points};
}

function textGeometry(node,style,m,scale,resolve) {
  const runs = [];
  const scalePt = Math.hypot(m[2],m[3])*scale*72;
  let width=0, height=style.size;
  function collect(element,current) {
    if (current.hidden) return;
    const dy = length(element.getAttribute('dy') || 0,current.size);
    for (const child of element.childNodes) {
      if (child.nodeType===1 && ['tspan','textPath'].includes(child.localName)) {
        collect(child,resolve(child,current));
      } else if (child.nodeType===3 && child.textContent) {
        const text = child.textContent.replace(/\s+/g,' ');
        if (!text.trim() && /[\r\n]/.test(child.textContent)) continue;
        const shift = current.shift || (element!==node && Math.abs(dy)<current.size && (dy<0?'super':dy>0?'sub':''));
        const fontFace = (current['font-family'] || 'Arial').split(',')[0].replace(/["'<>&]/g,'').trim();
        const fill = paint(current,'fill');
        runs.push({text,options:{
          fontFace,fontSize:Math.max(1,current.size*scalePt),color:fill.color || '000000',
          transparency:fill.color ? fill.transparency : 100,
          bold:/bold|[6-9]00/.test(current['font-weight']),italic:/italic|oblique/.test(current['font-style']),
          subscript:shift==='sub',superscript:shift==='super',
        }});
        height=Math.max(height,current.size);
        for (const char of text) width+=current.size*(char.codePointAt(0)>255 ? 1.12 : .76);
      }
    }
  }
  collect(node,style);
  if (!runs.length) return;
  width+=height;
  const align = ({middle:'center',end:'right'})[style['text-anchor']] || 'left';
  const x=attr(node,'x')+attr(node,'dx')-(align==='center'?width/2:align==='right'?width:0);
  const y=attr(node,'y')+attr(node,'dy')-height*(/middle|central/.test(style['dominant-baseline']) ? .7 : 1.05);
  return {...frame(m,x,y,width,height*1.4),runs,align};
}

async function rasterizeSubtree({svg,width,height}) {
  const canvas = document.createElement('canvas');
  canvas.width=width; canvas.height=height;
  const image=new Image();
  // Chromium requires a data URL to keep an inert HTML island origin-clean.
  const url=svg.includes('<foreignObject') ? 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)
    : URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try {
    image.src=url;
    await image.decode();
    const context=canvas.getContext('2d');
    if (!context) throw Error('无法绘制特效图层。');
    context.drawImage(image,0,0,width,height);
    return canvas.toDataURL('image/png');
  } finally {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

function isolatedSvg(root,node,box,width,height) {
  // Shallow parent copies preserve transforms, selectors, and inherited paint.
  const svg = root.cloneNode(false);
  svg.removeAttribute('data-tuyan-infographic');
  svg.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));
  svg.setAttribute('width',width);
  svg.setAttribute('height',height);
  svg.setAttribute('preserveAspectRatio','none');
  for (const def of root.querySelectorAll('defs,style')) {
    if (!def.parentElement.closest('defs') && !node.contains(def)) svg.append(def.cloneNode(true));
  }
  let branch = node.cloneNode(true);
  for (let parent=node.parentElement; parent && parent!==root; parent=parent.parentElement) {
    const group=parent.cloneNode(false);
    group.append(branch);
    branch=group;
  }
  svg.append(branch);
  return serializeSvg(svg);
}

function objectLabel(node,parent) {
  const attr = key => node.getAttribute('data-'+key);
  return attr('tuyan-layer-name') || attr('layer-name') || attr('tuyan-node') ||
    attr('tuyan-icon') && [parent,attr('tuyan-icon')].filter(Boolean).join(' · ') ||
    attr('tuyan-layer') || (attr('tuyan-infographic') ? '信息图' : parent);
}

export function localPptxSource(target) {
  if (target.svg) return target.svg;
  if (target.layeredDocument) return layeredDocumentToSvg(target.layeredDocument);
  return import('./captionExtract.js').then(({localVersionSvg})=>localVersionSvg(target.version).catch(()=>''));
}

export async function exportSvgToPptx(svgSource,options={}) {
  const {root,box:[vx,vy,vw,vh]} = parseSource(svgSource);
  const physical = root.getAttribute('width')?.match(/^\s*([\d.]+)\s*mm\s*$/i);
  const widthMm=Number(options.widthMm ?? physical?.[1] ?? 160), heightMm=widthMm*vh/vw;
  const width=widthMm/25.4, height=heightMm/25.4, scale=width/vw;
  const ratio = options.slideLayout==='16:9' ? 16/9 : options.slideLayout==='4:3' ? 4/3 : vw/vh;
  const slideWidth=Math.max(width,height*ratio), slideHeight=slideWidth/ratio;
  if (!(width>0 && slideWidth<=56 && slideHeight<=56)) throw Error('画布尺寸超出 PowerPoint 范围，请调整导出宽度。');
  const [{default:Pptx},{default:svgpath}] = await Promise.all([import('pptxgenjs'),import('svgpath')]);
  const ppt = new Pptx();
  ppt.defineLayout({name:'Figure',width:slideWidth,height:slideHeight});
  ppt.layout='Figure';
  const slide=ppt.addSlide();
  if (options.background!=='transparent') slide.background={color:'FFFFFF'};
  const position = ({x,y,w,h}) => ({
    x:(slideWidth-width)/2+(x-vx)*scale,y:(slideHeight-height)/2+(y-vy)*scale,w:w*scale,h:h*scale,
  });
  const stats={nativeShapes:0,editableTexts:0,connectors:0,customPaths:0,embeddedImages:0,rasterFallbacks:0};
  const warnings=[];
  const resolve=styleResolver(root);
  const rasterize=options.rasterizeSubtree || rasterizeSubtree;
  const names=new Map();
  let visited=0, rasterPixels=0;
  function nameFor(layer,tag) {
    const base = [layer,tag].filter(Boolean).join(' · ').slice(0,110);
    const n = (names.get(base) || 0)+1;
    names.set(base,n);
    return n===1?base:base+' '+n;
  }

  async function fallback(node,layer,style,children,m) {
    if (!children.length) return;
    const objectName=nameFor(layer || node.id || node.localName,'特效');
    const box=bounds(children.flatMap(entry=>corners(entry.box)));
    // Include the SVG filter region (defaults extend 10% on each side).
    const def=root.ownerDocument.getElementById(reference(style.effect));
    const clip=def?.firstElementChild;
    if (def?.localName==='clipPath' && def.children.length===1 && clip.localName==='rect' &&
        !attr(clip,'rx') && !attr(clip,'ry') && !def.hasAttribute('transform') && !clip.hasAttribute('transform') &&
        def.getAttribute('clipPathUnits')!=='objectBoundingBox' && !m[1] && !m[2]) {
      const area=frame(m,attr(clip,'x'),attr(clip,'y'),attr(clip,'width'),attr(clip,'height')).box;
      // Common chart viewport: interior marks stay native. Never discard an
      // actual crop, e.g. a series crossing an axis or a clipped photograph.
      if (box.x>=area.x && box.y>=area.y && box.x+box.w<=area.x+area.w && box.y+box.h<=area.y+area.h &&
          !node.querySelector('[mask],[filter],[clip-path],[style],foreignObject,[fill*="url("],[stroke*="url("]') &&
          !reference(style.fill) && !reference(style.stroke)) {
        for (const child of children) child.draw();
        return;
      }
    }
    if (def?.localName==='filter') {
      const factor=(key,initial)=>{
        const v=def.getAttribute(key);
        return v ? num(v)/(v.endsWith('%')?100:1) : initial;
      };
      if (def.getAttribute('filterUnits')==='userSpaceOnUse') {
        const margin=Math.max(1,...[...def.querySelectorAll('feGaussianBlur,feDropShadow,feOffset')].map(effect=>
          3*attr(effect,'stdDeviation')+Math.max(Math.abs(attr(effect,'dx')),Math.abs(attr(effect,'dy')))));
        box.x-=margin; box.y-=margin; box.w+=2*margin; box.h+=2*margin;
      } else {
        box.x+=box.w*factor('x',-.1); box.y+=box.h*factor('y',-.1);
        box.w*=factor('width',1.2); box.h*=factor('height',1.2);
      }
    }
    const pos=position(box);
    const width=Math.max(1,Math.ceil(pos.w*300)), height=Math.max(1,Math.ceil(pos.h*300));
    rasterPixels+=width*height;
    if (width>16384 || height>16384 || rasterPixels>32000000) throw Error('300 DPI 特效图层过大，请减小导出宽度。');
    const svg=isolatedSvg(root,node,box,width,height);
    const data=await rasterize({svg,width,height,box,dpi:300,objectName});
    if (!/^data:image\/png;base64,/i.test(data)) throw Error('无法生成特效图层。');
    slide.addImage({data,...pos,objectName});
    stats.rasterFallbacks++;
    warnings.push(objectName+' 已单独转为 300 DPI 位图。');
  }

  function primitive(node,style,m,layer) {
    const tag=node.localName;
    const x=attr(node,'x'), y=attr(node,'y');
    const w=attr(node,'width'), h=attr(node,'height');
    const sx=Math.hypot(m[0],m[1]), sy=Math.hypot(m[2],m[3]);
    const shear=Math.abs(m[0]*m[2]+m[1]*m[3])>1e-7*sx*sy;
    const fill=paint(style,'fill');
    const stroke=paint(style,'stroke');
    const lineWidth=num(style['stroke-width'],1)*scale*72*Math.sqrt(sx*sy);
    const dash=style['stroke-dasharray'];
    const line=stroke.color && lineWidth>0 ? {
      ...stroke,width:lineWidth,...arrows(node,style),
      dashType:!dash || dash==='none'?'solid':num(dash)<=num(style['stroke-width'],1)?'sysDot':'dash',
    } : {type:'none'};
    function shape(kind,geometry,extra={}) {
      const {box,rect,rotate,flipV}=geometry;
      return {box,draw(){
        const pos=position(rect);
        const radius=extra.radius || 0;
        slide.addShape(ppt.ShapeType[kind],{objectName:nameFor(layer,kind),...pos,rotate,flipV,fill,line,
          // PptxGenJS 4 expects the normalized corner fraction in inches.
          rectRadius:radius*Math.min(pos.w,pos.h)});
        stats.nativeShapes++;
      }};
    }
    if (!sx || !sy) return;
    let d=node.getAttribute('d');
    if (tag==='rect') {
      if (w<=0 || h<=0) return;
      const radius=Math.min(.5,Math.max(attr(node,'rx'),attr(node,'ry'))/Math.min(w,h));
      if (!shear) return shape(radius?'roundRect':'rect',frame(m,x,y,w,h),{radius});
      const r=radius*Math.min(w,h);
      d=['M',x+r,y,'H',x+w-r,'Q',x+w,y,x+w,y+r,'V',y+h-r,'Q',x+w,y+h,x+w-r,y+h,
        'H',x+r,'Q',x,y+h,x,y+h-r,'V',y+r,'Q',x,y,x+r,y,'Z'].join(' ');
    } else if (tag==='circle' || tag==='ellipse') {
      const cx=attr(node,'cx'),cy=attr(node,'cy');
      const rx=attr(node,tag==='circle'?'r':'rx'),ry=attr(node,tag==='circle'?'r':'ry');
      if (rx<=0 || ry<=0) return;
      if (!shear) return shape('ellipse',frame(m,cx-rx,cy-ry,2*rx,2*ry));
      d=['M',cx-rx,cy,'A',rx,ry,0,1,0,cx+rx,cy,'A',rx,ry,0,1,0,cx-rx,cy,'Z'].join(' ');
    } else if (tag==='image' || tag==='foreignObject') {
      const {box,rect,rotate,flipV}=frame(m,x,y,w,h);
      return {box,draw(){
        const data=href(node);
        if (!RASTER_PATTERN.test(data) || /image\/webp/i.test(data)) throw Error('PPTX 仅支持内嵌 PNG 或 JPEG 图像。');
        slide.addImage({data,...position(rect),rotate,flipV,transparency:100*(1-style.alpha),objectName:nameFor(layer,'图像')});
        stats.embeddedImages++;
      }};
    } else if (tag==='text') {
      const geometry=textGeometry(node,style,m,scale,resolve);
      if (!geometry) return;
      const {box,rect,rotate,runs,align}=geometry;
      return {box,draw(){
        slide.addText(runs,{...position(rect),rotate,align,margin:0,wrap:false,valign:'mid',
          objectName:nameFor(layer,node.textContent.trim().slice(0,42))});
        stats.editableTexts++;
      }};
    } else if (tag==='line' || tag==='polyline' || tag==='polygon') {
      const coords=tag==='line'?['x1','y1','x2','y2'].map(k=>attr(node,k)):
        (node.getAttribute('points')?.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) || []).map(Number);
      if (tag!=='polygon' && coords.length===4) {
        const a=apply(m,coords[0],coords[1]), b=apply(m,coords[2],coords[3]);
        const box=bounds([a,b]);
        return {box,draw(){
          slide.addShape(ppt.ShapeType.line,{...position(box),flipH:b.x<a.x,flipV:b.y<a.y,line,objectName:nameFor(layer,'连接线')});
          stats.connectors++;
        }};
      }
      d='M'+coords.join(' ')+(tag==='polygon'?'Z':'');
    }
    if (!d) return;
    const path=customPath(svgpath,d,m,scale);
    if (!path) return;
    // Icon libraries draw dots as almost-zero round-capped segments.
    // DrawingML uses a flat line cap, so preserve the diameter as an ellipse.
    const diameter=lineWidth/(72*scale);
    if (style['stroke-linecap']==='round' && stroke.color && path.points.length===2 &&
        Math.max(path.box.w,path.box.h)<diameter*.1) {
      const box={x:path.box.x+(path.box.w-diameter)/2,y:path.box.y+(path.box.h-diameter)/2,w:diameter,h:diameter};
      return {box,draw(){
        slide.addShape(ppt.ShapeType.ellipse,{...position(box),fill:stroke,line:{type:'none'},objectName:nameFor(layer,'圆点')});
        stats.nativeShapes++;
      }};
    }
    return {box:path.box,draw(){
      const pos=position(path.box);
      slide.addShape(ppt.ShapeType.custGeom,{...pos,w:Math.max(.00001,pos.w),h:Math.max(.00001,pos.h),
        points:path.points,fill,line,objectName:nameFor(layer,'路径')});
      stats.customPaths++;
    }};
  }

  async function walk(node,parent,matrix,group,collector,depth=0,instance=false) {
    if (++visited>40000 || depth>100) throw Error('SVG 嵌套或重复引用过多。');
    const tag=node.localName;
    if (nonPainting.has(tag) && !(instance && tag==='symbol')) return;
    const style=resolve(node,parent);
    if (style.hidden) return;
    const layer=objectLabel(node,group);
    const m=multiply(matrix,parseTransform(node.getAttribute('transform')));
    const container=['g','svg','symbol','use'].includes(tag);
    // AntV step arrows use a one-color fade. Preserve their editable vertices.
    for (const key of ['fill','stroke']) {
      const id=reference(style[key]);
      if (!id || container || collector) continue;
      const gradient=root.ownerDocument.getElementById(id);
      if (gradient?.localName!=='linearGradient') continue;
      const stops=[...gradient.querySelectorAll('stop')];
      const color=stops[0]?.getAttribute('stop-color');
      if (stops.length===2 && color && stops[1].getAttribute('stop-color')===color) {
        style[key]=color;
        style[key+'-opacity']=opacity(style[key+'-opacity'])*stops.reduce((sum,s)=>sum+opacity(s.getAttribute('stop-opacity')),0)/2;
        const notice=(layer || '图形')+' 的同色渐变已改为平均透明度，保留可编辑路径。';
        if (!warnings.includes(notice)) warnings.push(notice);
      }
    }
    const complex=style.effect || tag==='foreignObject' || (!container && (reference(style.fill) || reference(style.stroke)));
    if (complex && node===root) throw Error('请将整图特效移到单独的图层，以保留可编辑对象。');
    const entries=collector || (complex ? [] : null);
    if (tag==='use') {
      const target=root.ownerDocument.getElementById(href(node)?.slice(1));
      if (target) await walk(target,style,multiply(m,translate(attr(node,'x'),attr(node,'y'))),layer,entries,depth+1,true);
    } else if (container) {
      for (const child of node.children) await walk(child,style,m,layer,entries,depth+1);
    } else if (!['hidden','collapse'].includes(style.visibility)) {
      const entry=primitive(node,style,m,layer);
      if (entry) {
        if (entries) entries.push(entry);
        else entry.draw();
      }
    }
    if (!collector && entries) await fallback(node,layer,style,entries,m);
  }
  await walk(root,{size:16,alpha:1,color:'black',fill:'black',stroke:'none'},IDENTITY,'',null);
  if (!Object.values(stats).some(Boolean)) throw Error('未找到可导出的图形或文字。');
  if (options.speakerNotes?.trim()) slide.addNotes(options.speakerNotes.trim());
  const bytes=new Uint8Array(await ppt.write({outputType:'arraybuffer',compression:true}));
  const blob=new Blob([bytes],{type:mime});
  return {blob,bytes,filename:options.filename || 'Tuyan-figure.pptx',widthMm,heightMm,stats,warnings};
}

export function downloadPptxResult({blob,filename}) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function fidelitySummary({nativeShapes,editableTexts,connectors,customPaths,embeddedImages,rasterFallbacks}) {
  if (globalSite) return [nativeShapes+' native shapes',editableTexts+' editable text elements',connectors && connectors+' connectors',
    customPaths && customPaths+' editable paths',embeddedImages && embeddedImages+' embedded images',rasterFallbacks+' rasterized effects'].filter(Boolean).join(' · ');
  return [nativeShapes+' 个原生形状',editableTexts+' 段可编辑文字',connectors && connectors+' 条连接线',
    customPaths && customPaths+' 条可编辑路径',embeddedImages && embeddedImages+' 张内嵌图片',rasterFallbacks+' 处特效高分回退'].filter(Boolean).join(' · ');
}
