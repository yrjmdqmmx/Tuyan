// A connector is an open, native SVG line. No layout engine is needed for
// updating its two ends. Keep arbitrary curves as paths, including their C/Q
// control handles, unless the user explicitly chooses a different route.
import {SVG_NS,arrowPoints,setArrowPoints} from './svgDocument.js';
import {edgeId,nodeId} from './svgIndex.js';
import {parseEditablePath,pathPointAt,serializeEditablePath} from './svgPath.js';
import {round} from './svgMatrix.js';

const near=(a,b)=>Math.abs(a-b)<1e-5;
const shift=(p,delta)=>({x:p.x+delta.x,y:p.y+delta.y});
export const difference=(a,b)=>({x:a.x-b.x,y:a.y-b.y});
const horizontal=(a,b)=>near(a.y,b.y);
const isElbow=points=>points.length>2&&points.slice(1).every((p,i)=>horizontal(p,points[i])||near(p.x,points[i].x));

export function readConnector(node) {
  if(!node||nodeId(node))return null;
  const type=node.localName;
  let points,model;
  if(type==='path'){
    if(!edgeId(node)&&!node.hasAttribute('marker-start')&&!node.hasAttribute('marker-end')&&
      (node.style?.fill||node.getAttribute('fill'))!=='none'&&!arrowPoints(node))return null;
    try{
      model=parseEditablePath(node.getAttribute('d'));
      const [path]=model.subpaths;
      if(!path||path.closed||model.subpaths.length!==1)return null;
      points=path.nodes;
      if(path.segments.every(s=>s.type==='L'))model=null;
    }catch{return null;}
  }else if(type==='polyline'){
    const coords=(node.getAttribute('points')||'').trim().split(/[\s,]+/).map(Number);
    if(coords.length%2)return null;
    points=Array.from({length:coords.length/2},(_,i)=>({x:coords[i*2],y:coords[i*2+1]}));
  }else if(type==='line'||type==='polygon'){
    const values=arrowPoints(node);
    if(!values)return null;
    points=[{x:values[0],y:values[1]},{x:values[2],y:values[3]}];
  }else return null;
  if(points.length<2||!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))return null;
  const route=node.getAttribute('data-tuyan-route');
  return {points,model,orthogonal:!model&&(route==='orthogonal'||(!route&&isElbow(points))),
    fromSide:node.getAttribute('data-tuyan-from-side'),toSide:node.getAttribute('data-tuyan-to-side')};
}

export function connectorEnds(route){
  if(!route)return null;
  const a=route.points[0],b=route.points.at(-1);
  return [a.x,a.y,b.x,b.y];
}

const alongX=side=>['left','right'].includes(side);
export function orthogonalRoute(start,end,fromSide,toSide) {
  if(near(start.x,end.x)||near(start.y,end.y))return [start,end];
  const firstHorizontal=fromSide?alongX(fromSide):toSide?alongX(toSide):Math.abs(start.x-end.x)>=Math.abs(start.y-end.y);
  if(fromSide&&toSide&&alongX(fromSide)!==alongX(toSide)){
    return [start,firstHorizontal?{x:end.x,y:start.y}:{x:start.x,y:end.y},end];
  }
  const x=(start.x+end.x)/2,y=(start.y+end.y)/2;
  return firstHorizontal?[start,{x,y:start.y},{x,y:end.y},end]:[start,{x:start.x,y},{x:end.x,y},end];
}

// Re-use a manually positioned trunk. Only its first and last elbows have to
// slide when one node moves. A joint translation moves all bends together.
export function reroute(route,start,end){
  const {points,orthogonal,fromSide,toSide}=route;
  const first=difference(start,points[0]),last=difference(end,points.at(-1));
  if(near(first.x,last.x)&&near(first.y,last.y))return points.map(p=>shift(p,first));
  if(orthogonal&&points.length===2)return orthogonalRoute(start,end,fromSide,toSide);
  const next=points.map(p=>({...p}));
  next[0]=start;next[next.length-1]=end;
  if(orthogonal&&points.length>2){
    const a=horizontal(points[0],points[1])?'y':'x',b=horizontal(points.at(-2),points.at(-1))?'y':'x';
    if(points.length===3&&a===b)return orthogonalRoute(start,end,fromSide,toSide);
    next[1][a]=start[a];
    next.at(-2)[b]=end[b];
  }
  return next;
}

export function routeMidpoint(points,route=null){
  if(route?.model){
    // Sample the curve, not the chord between anchors. Reuse exact line
    // segments and only subdivide curves in a labelled, incident edge.
    const part=adjustedPath(route,points);
    const samples=[points[0]];
    for(const [index,segment] of part.segments.entries()){
      if(segment.type!=='L')for(let step=1;step<12;step++)samples.push(pathPointAt(part,index,step/12));
      samples.push(points[index+1]);
    }
    points=samples;
  }
  const spans=points.slice(1).map((p,i)=>Math.hypot(p.x-points[i].x,p.y-points[i].y));
  let left=spans.reduce((s,v)=>s+v,0)/2;
  for(let i=0;i<spans.length;i++){
    if(left<=spans[i]&&spans[i]){
      const t=left/spans[i],a=points[i],b=points[i+1];
      return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
    }
    left-=spans[i];
  }
  return points[0];
}

function adjustedPath(route,points) {
  const part=route.model.subpaths[0];
  const segments=part.segments.map((segment,i)=>{
    const start=difference(points[i],part.nodes[i]),end=difference(points[i+1],part.nodes[i+1]);
    if(segment.type==='C')return {...segment,c1:shift(segment.c1,start),c2:shift(segment.c2,end)};
    if(segment.type==='Q')return {...segment,q:shift(segment.q,{x:(start.x+end.x)/2,y:(start.y+end.y)/2})};
    return segment;
  });
  return {...part,nodes:points,segments};
}
function pathWithPoints(route,points) {
  if(!route.model)return points.map(({x,y},i)=>(i?'L':'M')+' '+round(x)+' '+round(y)).join(' ');
  return serializeEditablePath({subpaths:[adjustedPath(route,points)]});
}

/** Explicit route switches can turn a line into a path. Pointer previews
 * only update geometry; they never replace a live element. */
export function asConnectorPath(node) {
  if(node.localName==='path')return node;
  const path=node.ownerDocument.createElementNS(SVG_NS,'path');
  for(const attr of node.attributes)if(!['points','x1','y1','x2','y2'].includes(attr.name))path.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
  for(const child of [...node.childNodes])path.append(child);
  path.setAttribute('fill','none');
  node.replaceWith(path);
  return path;
}

export function writeRoute(node,route,points) {
  if(!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))throw new Error('连接线端点超出可编辑范围。');
  if(node.localName==='path')node.setAttribute('d',pathWithPoints(route,points));
  else if(node.localName==='polyline')node.setAttribute('points',points.map(p=>round(p.x)+','+round(p.y)).join(' '));
  else setArrowPoints(node,connectorEnds({points}).map(v=>round(v)));
}

// A reversed, parallel harpoon. For an orthogonal corner the two adjacent
// normals intersect at their sum, keeping both segments axis-aligned.
export function returnRoute(points,gap) {
  const normals=points.slice(1).map((p,i)=>{
    const d=difference(p,points[i]),length=Math.hypot(d.x,d.y)||1;
    return {x:-d.y/length,y:d.x/length};
  });
  return points.map((p,i)=>{
    const a=normals[i-1]||normals[i],b=normals[i]||a;
    const factor=gap/Math.max(.5,1+a.x*b.x+a.y*b.y);
    return {x:p.x+(a.x+b.x)*factor,y:p.y+(a.y+b.y)*factor};
  }).reverse();
}

// A reversed cubic swaps its two handles. An arc keeps its radii and
// large-arc flag, but traverses its ellipse in the opposite sweep direction.
export function writeReturnRoute(back,route,gap){
  const points=returnRoute(route.points,gap);
  if(!route.model)return writeRoute(back,{},points);
  const part=route.model.subpaths[0];
  const nodes=[...part.nodes].reverse();
  const segments=[...part.segments].reverse().map(s=>{
    if(s.type==='C')return {...s,c1:s.c2,c2:s.c1};
    if(s.type==='A')return {...s,sweep:1-s.sweep};
    return s;
  });
  writeRoute(back,{model:{subpaths:[{...part,nodes,segments}]}},points);
}
