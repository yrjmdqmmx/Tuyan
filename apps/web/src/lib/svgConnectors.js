import {FIGURE_ARROW_KINDS} from '../../../../packages/figure-taxonomy/src/figure-style.js';
import {SVG_NS,setArrowDirection,setSvgAttribute} from './svgDocument.js';
import {cachedBounds,edgeId,mainShaft,nodeId,objectId,partOf,svgIndex} from './svgIndex.js';
import {assertSvgEditable,svgEditBlockReason} from './svgLayers.js';
import {apply,documentMatrix,invert,matrixAttribute,multiply,translate} from './svgMatrix.js';
import {asConnectorPath,difference,orthogonalRoute,readConnector,routeMidpoint,writeReturnRoute,writeRoute} from './svgConnectorGeometry.js';

export {FIGURE_ARROW_KINDS};
const kindAttr='data-tuyan-arrow-kind', sideKeys=['from','to'];
const create=(node,name)=>node.ownerDocument.createElementNS(SVG_NS,name);
function freshId(map,prefix) {
  let n=1;
  while(map.has(prefix+'-'+n))n++;
  return prefix+'-'+n;
}
const attr=(n,key)=>n.style?.getPropertyValue(key)||n.getAttribute(key);
function setAttrs(node,values){
  for(const [key,value] of Object.entries(values)){
    if(value==null)node.removeAttribute(key);
    else node.setAttribute(key,String(value));
  }
}

export function nodeAnchors(box){
  const {x,y,width,height}=box;
  return [['left',x,y+height/2],['top',x+width/2,y],['right',x+width,y+height/2],['bottom',x+width/2,y+height]]
    .map(([side,x,y])=>({side,x,y}));
}

export function nodeBox(index,node,measure){
  const parts=index.nodeParts.get(nodeId(node));
  if(parts?!parts.shapes.includes(node):!node.matches('rect,circle,ellipse,polygon,image,use'))return null;
  const shapes=parts?.shapes||[node];
  const boxes=shapes.map(shape=>cachedBounds(index,shape,measure)).filter(Boolean);
  if(!boxes.length)return null;
  const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
  const width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
  return width>0&&height>0?{x,y,width,height}:null;
}

export function anchorTargets(root,measure,visible=(_node)=>true){
  const index=svgIndex(root),targets=[];
  for(const node of index.objects){
    const parts=index.nodeParts.get(nodeId(node));
    if(edgeId(node)||node.hasAttribute('data-tuyan-document-background'))continue;
    if(parts&&parts.shapes[0]!==node)continue;
    if(!parts&&node.closest('[data-tuyan-node],[data-tuyan-layer="background"]'))continue;
    if((parts?.all||[node]).some(n=>svgEditBlockReason(n))||!visible(node))continue;
    const box=nodeBox(index,node,measure);
    if(box)targets.push({id:objectId(node),anchors:nodeAnchors(box)});
  }
  return targets;
}

/** Both thresholds are in screen pixels regardless of viewBox and zoom. */
export function nearestAnchor(targets,point,scale){
  let distance=26,best=null;
  for(const target of targets)for(const anchor of target.anchors){
    const dx=(anchor.x-point.x)*scale.x,dy=(anchor.y-point.y)*scale.y;
    if(Math.abs(dx)>distance||Math.abs(dy)>distance)continue;
    const d=Math.hypot(dx,dy);
    if(d<=distance){distance=d;best={...target,anchor,snap:d<=11};}
  }
  return best;
}

export function edgeGroup(root,node) {
  const parts=svgIndex(root).edgeParts.get(edgeId(node));
  return parts?.shafts.includes(node)?parts:{shafts:[node],labels:[],all:[node]};
}

function editableEdge(root,node) {
  const group=edgeGroup(root,node);
  assertSvgEditable(root,group.all.map(objectId));
  return group;
}

function identifyEdge(root,node){
  if(!edgeId(node))node.setAttribute('data-tuyan-edge',freshId(svgIndex(root).edgeParts,'edge'));
  node.setAttribute('data-tuyan-part','shaft');
  if(!node.hasAttribute(kindAttr)&&(attr(node,'marker-end')||'none')!=='none'){
    node.setAttribute(kindAttr,(attr(node,'marker-start')||'none')!=='none'?'bidirectional':'arrow');
  }
}

// Both backend variants are understood: the return can carry the same
// semantic refs, or refs in drawing order (to -> from). Keep that convention.
export function bindEndpoint(root,node,end,target=null){
  const index=svgIndex(root),group=editableEdge(root,node),shaft=mainShaft(group);
  const key=sideKeys[end];
  if(!key)throw new Error('无效的连接端点。');
  let newId=null;
  const from=shaft.getAttribute('data-tuyan-from'),to=shaft.getAttribute('data-tuyan-to');
  if(target){
    const shape=index.byId.get(target.id);
    if(!shape||shape===shaft||edgeId(shape)||partOf(shape)==='label')throw new Error('连接目标已变化，请重新选择。');
    assertSvgEditable(root,[target.id]);
    newId=nodeId(shape)||freshId(index.nodeParts,'node');
    setAttrs(shape,{'data-tuyan-node':newId,'data-tuyan-part':'shape'});
    identifyEdge(root,shaft);
  }
  for(const part of group.all){
    if(part!==shaft&&!group.shafts.includes(part)&&!part.hasAttribute('data-tuyan-'+key))continue;
    const reversed=partOf(part)==='return'&&from!==to&&
      part.getAttribute('data-tuyan-from')===to&&part.getAttribute('data-tuyan-to')===from;
    const prefix='data-tuyan-'+(reversed?sideKeys[1-end]:key);
    setAttrs(part,{[prefix]:newId,[prefix+'-side']:target?.anchor?.side});
  }
}

export function detachConnector(root,node){
  for(const part of editableEdge(root,node).all)for(const key of sideKeys){
    part.removeAttribute('data-tuyan-'+key);part.removeAttribute('data-tuyan-'+key+'-side');
  }
}

export function switchRoute(root,node,value) {
  if(!['straight','orthogonal'].includes(value))throw new Error('未知的连线路径。');
  const group=editableEdge(root,node),shaft=mainShaft(group);
  identifyEdge(root,shaft);
  for(const part of group.shafts){
    const route=readConnector(part);
    if(!route)throw new Error('请先选择开放的连线。');
    const first=route.points[0],last=route.points.at(-1);
    const reverse=partOf(part)==='return';
    const points=value==='straight'?[first,last]:orthogonalRoute(first,last,
      reverse?route.toSide:route.fromSide,reverse?route.fromSide:route.toSide);
    if(part===shaft&&group.labels.length){
      const world=documentMatrix(shaft,root);
      const project=p=>apply(world,p.x,p.y);
      const d=difference(project(routeMidpoint(points)),project(routeMidpoint(route.points,route)));
      if(d.x||d.y)for(const label of group.labels){
        const inverse=invert(documentMatrix(label.parentElement,root));
        label.setAttribute('transform',matrixAttribute(multiply(inverse,multiply(translate(d.x,d.y),documentMatrix(label,root)))));
      }
    }
    const target=value==='orthogonal'?asConnectorPath(part):part;
    target.setAttribute('data-tuyan-route',value);
    writeRoute(target,{},points);
  }
}

const markerPaths={
  arrow:'M 0 0 L 10 5 L 0 10 Z',
  start:'M 10 0 L 0 5 L 10 10 Z',
  inhibition:'M 7 0 L 9 0 L 9 10 L 7 10 Z',
  reversible:'M 0 0 L 10 5 L 0 5 Z',
};
function localMarker(root,shape,color) {
  let defs=[...root.children].find(n=>n.localName==='defs');
  if(!defs){defs=create(root,'defs');root.prepend(defs);}
  // Do not edit a shared imported marker. Use only our own matching resource.
  for(const marker of defs.children)if(marker.localName==='marker'&&marker.id&&marker.getAttribute('data-tuyan-symbol')===shape&&marker.firstElementChild?.getAttribute('fill')===color)return marker.id;
  const marker=create(root,'marker'),path=create(root,'path');
  setAttrs(marker,{id:freshId(svgIndex(root).xmlIds,'ty-tip'),viewBox:'0 0 10 10',refX:shape==='start'?0:shape==='inhibition'?8:10,
    refY:5,markerWidth:6,markerHeight:6,orient:'auto',markerUnits:'strokeWidth','data-tuyan-symbol':shape});
  setAttrs(path,{d:markerPaths[shape],fill:color,stroke:'none'});
  marker.append(path);defs.append(marker);
  return marker.id;
}

function applyMarker(root,node,kind) {
  const color=attr(node,'stroke')||attr(node.closest('[stroke]')||node,'stroke')||'#334155';
  const shape=kind==='bidirectional'?'arrow':kind;
  setArrowDirection(root,node,'none');
  if(kind==='bidirectional')setSvgAttribute(node,'marker-start','url(#'+localMarker(root,'start',color)+')');
  setSvgAttribute(node,'marker-end','url(#'+localMarker(root,shape,color)+')');
}

function removeReturn(root,part) {
  // A use, clip or stylesheet may reference a path in an imported document.
  if(part.id&&[...root.querySelectorAll('*')].some(other=>other!==part&&
    ([...other.attributes].some(a=>a.value.includes('#'+part.id))||other.localName==='style'&&other.textContent.includes('#'+part.id)))){
    throw new Error('返回路径仍被引用，请先解除引用。');
  }
  part.remove();
}

export function setArrowKind(root,node,kind) {
  if(!FIGURE_ARROW_KINDS.includes(kind))throw new Error('未知的箭头类型。');
  const group=editableEdge(root,node),shaft=mainShaft(group);
  identifyEdge(root,shaft);
  const parts=[...group.all],shafts=new Set(group.shafts);
  if(kind!=='reversible'){
    for(const part of group.shafts)if(partOf(part)==='return')removeReturn(root,part);
  }else if(!group.shafts.some(p=>partOf(p)==='return')){
    const route=readConnector(shaft);
    if(!route)throw new Error('请选择开放的连线。');
    const back=shaft.cloneNode(false);
    back.removeAttribute('id');
    setAttrs(back,{'data-tuyan-id':freshId(svgIndex(root).byId,'ty-return'),'data-tuyan-part':'return'});
    writeReturnRoute(back,route,Math.max(3,2.8*(parseFloat(attr(shaft,'stroke-width'))||1)));
    shaft.after(back);parts.push(back);shafts.add(back);
  }
  for(const part of parts)if(root.contains(part)){
    part.setAttribute(kindAttr,kind);
    if(shafts.has(part))applyMarker(root,part,kind);
  }
}

export function legacyArrowDirection(root,node,direction) {
  if(direction==='end'||direction==='both')return setArrowKind(root,node,direction==='end'?'arrow':'bidirectional');
  const group=editableEdge(root,node),shaft=mainShaft(group);
  for(const part of group.all){
    if(partOf(part)==='return')removeReturn(root,part);
    else part.removeAttribute(kindAttr);
  }
  setArrowDirection(root,shaft,direction);
}

export function setConnectorPaint(root,node,name,value) {
  const group=editableEdge(root,node);
  for(const shaft of group.shafts){
    setSvgAttribute(shaft,name,value);
    const kind=shaft.getAttribute(kindAttr);
    if(name==='stroke'&&FIGURE_ARROW_KINDS.includes(kind))applyMarker(root,shaft,kind);
  }
}
