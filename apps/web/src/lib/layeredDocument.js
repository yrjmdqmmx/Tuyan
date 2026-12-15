// Canvas <-> LayeredFigureDocument (packages/types, schemaVersion 1).
// Vector layers are full-canvas SVG documents so the server compositor (which
// stretches each layer to x/y/width/height) paints them exactly in place;
// raster layers carry PNG pixels plus their placed rectangle and rotation.
// Tuyan-only details ride in `metadata`, so our own documents reload losslessly
// while documents from other producers still load through the geometry.
import {SVG_NS,parseSvg,parseLayerFragment,serializeSvg} from './svgDocument.js';
import {physicalSize} from './svgCanvasSize.js';
import {setSvgHidden} from './svgLayers.js';
import {DOCUMENT_BACKGROUND,LAYER_ATTR,LAYER_KIND,LAYER_NAME,LAYER_ROLES,isSemanticLayer,svgLayerInfo,topLevelContent} from './svgSemanticLayers.js';
import {apply,decompose,multiply,parseTransform,round} from './svgMatrix.js';

/** @typedef {import('../../../../packages/types/src/index.ts').LayeredFigureDocument} LayeredFigureDocument */
/** @typedef {import('../../../../packages/types/src/index.ts').LayeredFigureLayer} LayeredFigureLayer */

export const LAYERED_SCHEMA_VERSION=1;
export const LAYER_KINDS=Object.freeze(['svg','raster','text','group']);
const ROLES=new Set(LAYER_ROLES.map(role=>role.id));
const MAX_BYTES=15*1024*1024;
const SHARED=new Set(['defs','style']);
const STATE_ATTRS=new Set(['data-tuyan-id',LAYER_ATTR,LAYER_NAME,LAYER_KIND,'opacity','style','data-tuyan-locked','data-tuyan-hidden','data-tuyan-hidden-style','data-tuyan-hidden-had-style']);
const ROOT_SKIP=new Set(['viewBox','width','height','xmlns','xmlns:xlink']);
const CONTENT='data-tuyan-layer-content',LOOSE='data-tuyan-loose',SHARED_MARK='data-tuyan-shared';
const fail=message=>{throw new Error(message);};
const close=(a,b,epsilon=1e-6)=>Math.abs(a-b)<=epsilon*Math.max(1,Math.abs(a),Math.abs(b));
const numeric=(value,min,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;

/** Contract checks mirroring the server compositor; returns readable issues. */
export function validateLayeredDocument(doc) {
  const issues=[];
  if(!doc||typeof doc!=='object')return ['分层文档为空。'];
  if(doc.schemaVersion!==1)issues.push('schemaVersion 必须为 1。');
  if(!numeric(doc.width,.001,32768)||!numeric(doc.height,.001,32768))issues.push('文档宽高需在 0.001–32768 之间。');
  if(![undefined,'px','mm'].includes(doc.unit))issues.push('unit 仅支持 px 或 mm。');
  if(doc.background!==undefined&&doc.background!=='transparent'&&!/^(?:#[\da-f]{3,8}|[a-z]{1,24})$/i.test(doc.background))issues.push('背景色格式无效。');
  if(!Array.isArray(doc.layers))return [...issues,'layers 必须是数组。'];
  if(doc.layers.length>256)issues.push('图层不能超过 256 个。');
  const ids=new Set();
  doc.layers.forEach((layer,index)=>{
    const at=`图层 ${index+1}`;
    if(!layer||typeof layer!=='object'){issues.push(`${at} 无效。`);return;}
    if(typeof layer.id!=='string'||!layer.id||layer.id.length>256||ids.has(layer.id))issues.push(`${at} 的 id 缺失或重复。`);ids.add(layer.id);
    if(typeof layer.name!=='string'||layer.name.length>256)issues.push(`${at} 的名称无效。`);
    if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/u.test(`${layer.name}${layer.id}`))issues.push(`${at} 含控制字符。`);
    if(!LAYER_KINDS.includes(layer.kind))issues.push(`${at} 的 kind 无效。`);
    if(layer.semanticRole!==undefined&&!ROLES.has(layer.semanticRole))issues.push(`${at} 的 semanticRole 无效。`);
    if(typeof layer.visible!=='boolean'||typeof layer.locked!=='boolean')issues.push(`${at} 的 visible / locked 必须为布尔值。`);
    for(const key of ['x','y','zIndex'])if(!numeric(layer[key],-1e6,1e6))issues.push(`${at} 的 ${key} 无效。`);
    if(layer.rotation!==undefined&&!numeric(layer.rotation,-1e6,1e6))issues.push(`${at} 的 rotation 无效。`);
    for(const key of ['width','height'])if(!numeric(layer[key],.001,32768))issues.push(`${at} 的 ${key} 需在 0.001–32768 之间。`);
    if(!numeric(layer.opacity,0,1))issues.push(`${at} 的 opacity 需在 0–1 之间。`);
    if(layer.kind==='raster'){
      if(layer.svgContent!==undefined)issues.push(`${at} 是位图层，不能包含 svgContent。`);
      if(layer.imageMimeType!==undefined&&layer.imageMimeType!=='image/png')issues.push(`${at} 位图层必须为 PNG。`);
      if(typeof layer.imageBase64!=='string'||!/^[a-z0-9+/]+=*$/i.test(layer.imageBase64))issues.push(`${at} 缺少 PNG 数据。`);
    }else{
      if(layer.imageBase64!==undefined||layer.imageMimeType!==undefined)issues.push(`${at} 只有位图层可以包含图片数据。`);
      if(layer.kind!=='group'&&typeof layer.svgContent!=='string')issues.push(`${at} 缺少 svgContent。`);
    }
  });
  try{if(new TextEncoder().encode(JSON.stringify(doc)).length>MAX_BYTES)issues.push('分层文档超过 15 MiB。');}catch{issues.push('分层文档无法序列化。');}
  return issues;
}
export function assertLayeredDocument(doc) {
  const issues=validateLayeredDocument(doc);
  if(issues.length)fail(`分层文档不符合契约：${issues.slice(0,3).join(' ')}`);
  return doc;
}

const PNG_URL=/^data:image\/png;base64,/i;
/** Browser PNG conversion for JPEG / WebP bitmap layers (the contract is PNG-only). */
export async function rasterToPng(dataUrl) {
  if(PNG_URL.test(dataUrl))return dataUrl.split(',')[1];
  if(typeof document==='undefined')fail('当前环境无法把位图转换为 PNG。');
  const image=new Image();image.src=dataUrl;await image.decode();
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
  const context=canvas.getContext('2d');if(!context)fail('浏览器无法转换位图层。');
  context.drawImage(image,0,0);
  return canvas.toDataURL('image/png').split(',')[1];
}
const copyRootAttributes=(from,to)=>{for(const attr of from.attributes)if(!ROOT_SKIP.has(attr.name)&&attr.namespaceURI!=='http://www.w3.org/2000/xmlns/')to.setAttributeNS(attr.namespaceURI,attr.name,attr.value);};
const attributes=(node,skip=new Set())=>Object.fromEntries([...node.attributes].filter(a=>!skip.has(a.name)).map(a=>[a.name,a.value]));
const hrefOf=image=>image.getAttribute('href')||image.getAttributeNS('http://www.w3.org/1999/xlink','href')||'';
/** Placed rectangle of an <image> (layer transform x image transform), or null when skewed. */
function rasterGeometry(layerTransform,imageAttributes) {
  const m=multiply(parseTransform(layerTransform),parseTransform(imageAttributes.transform));
  const [ix,iy,iw,ih]=['x','y','width','height'].map(key=>Number(imageAttributes[key]||0));
  const p0=apply(m,ix,iy),p1=apply(m,ix+iw,iy),p3=apply(m,ix,iy+ih),c=apply(m,ix+iw/2,iy+ih/2);
  const width=Math.hypot(p1.x-p0.x,p1.y-p0.y),height=Math.hypot(p3.x-p0.x,p3.y-p0.y);
  return {exact:!!decompose(m),cx:c.x,cy:c.y,width,height,rotation:Math.atan2(p1.y-p0.y,p1.x-p0.x)*180/Math.PI};
}
function styleWithout(value,names) {
  return String(value||'').split(';').map(s=>s.trim()).filter(s=>s&&!names.includes(s.slice(0,s.indexOf(':')).trim().toLowerCase())).join('; ');
}
function vectorContent(source,{box,shared,wrapper,children}) {
  const svg=source.ownerDocument.createElementNS(SVG_NS,'svg');
  copyRootAttributes(source,svg);
  svg.setAttribute('viewBox',box.join(' '));svg.setAttribute('width',String(box[2]));svg.setAttribute('height',String(box[3]));
  for(const node of shared){const copy=node.cloneNode(true);copy.setAttribute(SHARED_MARK,'true');svg.append(copy);}
  const inner=source.ownerDocument.createElementNS(SVG_NS,'g');
  for(const [name,value] of Object.entries(wrapper))inner.setAttribute(name,value);
  inner.setAttribute(CONTENT,'true');
  for(const child of children)inner.append(child.cloneNode(true));
  svg.append(inner);
  return serializeSvg(svg);
}
const leafKind=nodes=>{
  const painted=nodes.flatMap(n=>[n,...n.querySelectorAll('*')]).filter(n=>['rect','circle','ellipse','line','path','polygon','polyline','text','image','use'].includes(n.localName));
  return !painted.length?'group':painted.every(n=>n.localName==='text')?'text':'svg';
};

/**
 * Serialises the canvas. JPEG / WebP bitmaps are converted with `toPng`.
 * @param {string} svg
 * @param {{toPng?:(dataUrl:string)=>Promise<string>}} [options]
 * @returns {Promise<LayeredFigureDocument>}
 */
export async function svgToLayeredDocument(svg,{toPng=rasterToPng}={}) {
  const {root,box}=parseSvg(svg,{assignIds:false});
  const [vx,vy,vw,vh]=box,widthAttr=root.getAttribute('width'),heightAttr=root.getAttribute('height');
  const dimensions=physicalSize(root),unit=dimensions?'mm':'px';
  const W=dimensions?.widthMm??vw,H=dimensions?.heightMm??vh,kx=W/vw,ky=H/vh;
  const shared=[...root.children].filter(n=>SHARED.has(n.localName));
  const base={tuyanViewBox:[vx,vy,vw,vh],tuyanRootSize:[widthAttr,heightAttr]};
  const backgroundNode=root.querySelector(`:scope>rect[${DOCUMENT_BACKGROUND}]`),background=backgroundNode?.getAttribute('fill');
  if(backgroundNode)base.tuyanBackground=attributes(backgroundNode,new Set());
  const groups=[];let run=null;
  for(const node of topLevelContent(root)){
    if(isSemanticLayer(node)){groups.push({layer:node});run=null;continue;}
    if(!run){run={loose:[]};groups.push(run);}run.loose.push(node);
  }
  const layers=[];let looseCount=0;
  for(const [zIndex,group] of groups.entries()){
    if(group.loose){
      looseCount++;
      layers.push({id:`tuyan-loose-${looseCount}`,name:`未分层对象 ${looseCount}`,kind:leafKind(group.loose),semanticRole:'custom',visible:true,locked:false,opacity:1,x:0,y:0,width:W,height:H,rotation:0,zIndex,
        svgContent:vectorContent(root,{box,shared,wrapper:{[LOOSE]:'true'},children:group.loose}),metadata:{...base,tuyanLoose:true}});
      continue;
    }
    const node=group.layer,info=svgLayerInfo(root,node),common={id:info.id||`tuyan-layer-${zIndex+1}`,name:info.name,semanticRole:info.role,visible:!info.hidden,locked:info.locked,opacity:info.opacity,zIndex};
    // How the layer was authored, so reloading writes the same attributes back.
    const authoredState={...(node.hasAttribute(LAYER_NAME)?{}:{tuyanDefaultName:info.name}),...(node.style?.getPropertyValue('opacity')?{tuyanOpacityStyle:true}:{})};
    const image=node.children.length===1&&node.firstElementChild.localName==='image'?node.firstElementChild:null;
    if(info.kind==='raster'&&image){
      const imageAttributes=attributes(image,new Set(['href','xlink:href'])),layerAttributes=attributes(node,STATE_ATTRS);
      const g=rasterGeometry(layerAttributes.transform,imageAttributes),href=hrefOf(image);
      const width=g.width*kx,height=g.height*ky;
      layers.push({...common,kind:'raster',x:round((g.cx-vx)*kx-width/2),y:round((g.cy-vy)*ky-height/2),width:round(width),height:round(height),rotation:round(g.rotation),
        imageBase64:await toPng(href),imageMimeType:'image/png',metadata:{...base,...authoredState,tuyanId:info.id,tuyanLayerAttributes:layerAttributes,tuyanImageAttributes:imageAttributes,tuyanImageType:href.slice(5,href.indexOf(';')),...(g.exact?{}:{tuyanApproximate:true})}});
      continue;
    }
    const wrapper=attributes(node,STATE_ATTRS);
    const authored=info.hidden?(node.getAttribute('data-tuyan-hidden-had-style')==='true'?node.getAttribute('data-tuyan-hidden-style'):null):node.getAttribute('style');
    const style=styleWithout(authored,['opacity']);if(style)wrapper.style=style;
    if(info.kind==='raster')wrapper[LAYER_KIND]='raster';
    layers.push({...common,kind:leafKind([...node.children]),x:0,y:0,width:W,height:H,rotation:0,svgContent:vectorContent(root,{box,shared,wrapper,children:[...node.children]}),metadata:{...base,...authoredState,tuyanId:info.id}});
  }
  /** @type {LayeredFigureDocument} */
  const doc={schemaVersion:1,width:round(W),height:round(H),unit,...(background&&/^(?:#[\da-f]{3,8}|[a-z]{1,24})$/i.test(background)?{background}:{}),layers};
  return assertLayeredDocument(doc);
}

function prefixIds(container,prefix,renamed) {
  const map=new Map();
  for(const node of container.querySelectorAll('[id]')){map.set(node.id,prefix+node.id);node.id=prefix+node.id;}
  for(const [id,to] of map)renamed.set(id,renamed.has(id)?null:to);
  rewriteReferences(container,map);
}
function rewriteReferences(container,map) {
  if(!map.size)return;
  const rewrite=value=>value.replace(/url\(\s*(['"]?)#([^\s)'";]+)\1\s*\)/gi,(m,q,id)=>map.has(id)?`url(#${map.get(id)})`:m);
  for(const node of [container,...container.querySelectorAll('*')]){
    for(const attr of [...node.attributes]){
      let value=attr.localName==='href'&&attr.value.startsWith('#')&&map.has(attr.value.slice(1))?`#${map.get(attr.value.slice(1))}`:rewrite(attr.value);
      if(value!==attr.value)node.setAttributeNS(attr.namespaceURI,attr.name,value);
    }
    if(node.localName==='style')node.textContent=rewrite(node.textContent).replace(/([^{}]+)\{/g,selector=>selector.replace(/#([-\w]+)/g,(m,id)=>map.has(id)?`#${map.get(id)}`:m));
  }
}
const ID_PATTERN=/^[\w:.-]{1,128}$/;
/**
 * Builds an editable canvas from a LayeredFigureDocument.
 * @param {LayeredFigureDocument} doc
 * @returns {string}
 */
export function layeredDocumentToSvg(doc) {
  assertLayeredDocument(doc);
  const layers=[...doc.layers].sort((a,b)=>a.zIndex-b.zIndex),unit=doc.unit||'px',W=doc.width,H=doc.height;
  const stored=layers.map(l=>l.metadata?.tuyanViewBox).find(v=>Array.isArray(v)&&v.length===4&&v.every(Number.isFinite)&&v[2]>0&&v[3]>0);
  // Physical sizes are rounded to 0.01 mm, so the mm aspect check allows 0.1 %.
  const box=stored&&(unit==='mm'?close(stored[2]/stored[3],W/H,1e-3):close(stored[2],W)&&close(stored[3],H))?stored:[0,0,W,H];
  const [vx,vy,vw,vh]=box,kx=vw/W,ky=vh/H;
  const document=new window.DOMParser().parseFromString(`<svg xmlns="${SVG_NS}"/>`,'image/svg+xml'),root=document.documentElement;
  const size=layers.map(l=>l.metadata?.tuyanRootSize).find(Array.isArray);
  const sharedSlot=document.createElementNS(SVG_NS,'g');root.append(sharedSlot);
  const sharedSeen=new Set(),usedIds=new Set(),renamed=new Map();let rootAttributesSet=false;
  if(doc.background&&doc.background!=='transparent'){
    const rect=document.createElementNS(SVG_NS,'rect');
    const saved=layers.map(l=>l.metadata?.tuyanBackground).find(v=>v&&typeof v==='object'&&v.fill===doc.background&&v[DOCUMENT_BACKGROUND]==='true');
    for(const [k,v] of Object.entries(saved||{x:vx,y:vy,width:vw,height:vh,fill:doc.background,[DOCUMENT_BACKGROUND]:'true'}))rect.setAttribute(k,String(v));
    root.append(rect);
  }
  const hide=[];
  layers.forEach((layer,index)=>{
    const meta=layer.metadata||{};
    const layerId=[meta.tuyanId,layer.id].find(v=>typeof v==='string'&&ID_PATTERN.test(v)&&!usedIds.has(v))||`ty-layer-${index+1}`;
    usedIds.add(layerId);
    const identity=close(layer.x,0)&&close(layer.y,0)&&close(layer.width,W)&&close(layer.height,H)&&!layer.rotation;
    const group=document.createElementNS(SVG_NS,'g');
    if(layer.kind==='raster'){
      const href=`data:image/png;base64,${layer.imageBase64}`,image=document.createElementNS(SVG_NS,'image');
      const savedImage=meta.tuyanImageAttributes&&typeof meta.tuyanImageAttributes==='object'?meta.tuyanImageAttributes:null,savedLayer=meta.tuyanLayerAttributes&&typeof meta.tuyanLayerAttributes==='object'?meta.tuyanLayerAttributes:{};
      let restored=false;
      if(savedImage){
        const g=rasterGeometry(savedLayer.transform,savedImage),width=g.width*(W/vw),height=g.height*(H/vh);
        restored=close(round((g.cx-vx)*(W/vw)-width/2),layer.x,1e-5)&&close(round((g.cy-vy)*(H/vh)-height/2),layer.y,1e-5)&&close(round(width),layer.width,1e-5)&&close(round(height),layer.height,1e-5)&&close(round(g.rotation),layer.rotation||0,1e-5);
      }
      if(restored){
        for(const [k,v] of Object.entries(savedLayer))group.setAttribute(k,String(v));
        for(const [k,v] of Object.entries(savedImage))image.setAttribute(k,String(v));
      }else{
        const x=vx+layer.x*kx,y=vy+layer.y*ky,w=layer.width*kx,h=layer.height*ky;
        for(const [k,v] of Object.entries({x:round(x),y:round(y),width:round(w),height:round(h),preserveAspectRatio:'none'}))image.setAttribute(k,String(v));
        if(layer.rotation)image.setAttribute('transform',`rotate(${round(layer.rotation)} ${round(x+w/2)} ${round(y+h/2)})`);
      }
      image.setAttribute('href',href);
      group.append(image);
    }else if(typeof layer.svgContent==='string'){
      const content=parseLayerFragment(layer.svgContent),[bx,by,bw,bh]=content.getAttribute('viewBox').split(/[ ,]+/).map(Number);
      const placed=identity&&close(bx,vx)&&close(by,vy)&&close(bw,vw)&&close(bh,vh);
      if(placed&&!rootAttributesSet){copyRootAttributes(content,root);rootAttributesSet=true;}
      const children=[...content.children];
      for(const node of children.filter(n=>n.getAttribute(SHARED_MARK)==='true')){
        node.removeAttribute(SHARED_MARK);
        // A re-placed layer keeps its own copy (ids are namespaced below).
        if(!placed)continue;
        node.remove();
        const key=serializeSvg(node);if(sharedSeen.has(key))continue;
        sharedSeen.add(key);sharedSlot.append(document.importNode(node,true));
      }
      // The server supplies bare children, a content wrapper for group
      // attributes, or (older results) the original semantic group.
      const rest=[...content.children],paint=topLevelContent(content);
      const inner=paint.length===1&&paint[0].localName==='g'&&
        (paint[0].getAttribute(CONTENT)==='true'||paint[0].hasAttribute(LAYER_ATTR))?paint[0]:null;
      if(placed&&inner&&inner.getAttribute(LOOSE)==='true'&&meta.tuyanLoose){
        for(const child of [...inner.childNodes])root.append(document.importNode(child,true));
        return;
      }
      if(inner){for(const attr of [...inner.attributes])if(![CONTENT,LOOSE,LAYER_ATTR].includes(attr.name))group.setAttributeNS(attr.namespaceURI,attr.name,attr.value);}
      const nodes=rest.flatMap(n=>n===inner?[...inner.childNodes]:[n]);
      if(placed)nodes.forEach(n=>group.append(document.importNode(n,true)));
      else{
        const holder=document.createElementNS(SVG_NS,'g'),x=vx+layer.x*kx,y=vy+layer.y*ky,w=layer.width*kx,h=layer.height*ky;
        holder.setAttribute('transform',`translate(${round(x)} ${round(y)})${layer.rotation?` rotate(${round(layer.rotation)} ${round(w/2)} ${round(h/2)})`:''} scale(${round(w/bw)} ${round(h/bh)}) translate(${round(-bx)} ${round(-by)})`);
        // Placement is a coordinate system, never a selectable object.
        holder.setAttribute('data-tuyan-wrapper','true');
        if(group.hasAttribute('transform')){
          holder.setAttribute('transform',holder.getAttribute('transform')+' '+group.getAttribute('transform'));
          group.removeAttribute('transform');
        }
        for(const n of nodes)holder.append(document.importNode(n,true));
        prefixIds(holder,`l${index+1}-`,renamed);
        group.append(holder);
      }
    }
    group.setAttribute('data-tuyan-id',layerId);
    group.setAttribute(LAYER_ATTR,layer.semanticRole&&ROLES.has(layer.semanticRole)?layer.semanticRole:'custom');
    if(layer.kind==='raster'){group.removeAttribute(LAYER_KIND);group.setAttribute(LAYER_KIND,'raster');}
    if(meta.tuyanDefaultName!==layer.name)group.setAttribute(LAYER_NAME,String(layer.name||'图层').slice(0,64)||'图层');
    if(layer.opacity<1){if(meta.tuyanOpacityStyle)group.style.setProperty('opacity',String(layer.opacity));group.setAttribute('opacity',String(layer.opacity));}
    if(layer.locked)group.setAttribute('data-tuyan-locked','true');
    if(!layer.visible)hide.push(layerId);
    root.append(group);
  });
  for(const node of [...sharedSlot.childNodes])sharedSlot.before(node);
  sharedSlot.remove();
  // An unambiguous target in a re-placed layer can also be referenced by
  // another layer. Keep a still-present, unprefixed target authoritative.
  for(const [id,to] of renamed)if(!to||document.getElementById(id))renamed.delete(id);
  rewriteReferences(root,renamed);
  root.setAttribute('viewBox',box.map(v=>round(v)).join(' '));
  const [width,height]=size||[];
  if(width!==undefined||height!==undefined){if(width)root.setAttribute('width',width);if(height)root.setAttribute('height',height);}
  else if(unit==='mm'){root.setAttribute('width',`${round(W)}mm`);root.setAttribute('height',`${round(H)}mm`);}
  for(const id of hide)setSvgHidden(root,id,true,{restoring:true});
  return parseSvg(serializeSvg(root)).svg;
}
