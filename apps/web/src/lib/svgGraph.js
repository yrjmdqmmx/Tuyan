// Gesture snapshots contain only the selected transforms and incident edges.
// The same write closure is applied to the display tree for RAF previews and
// once to the untouched source for commit, never to the previous frame.
import {edgeId,mainShaft,nodeId,objectId,outermost,partOf,svgIndex} from './svgIndex.js';
import {topSelection} from './svgDocument.js';
import {assertSvgEditable} from './svgLayers.js';
import {IDENTITY,apply,documentMatrix,invert,multiply,round,translate} from './svgMatrix.js';
import {edgeGroup} from './svgConnectors.js';
import {difference,readConnector,reroute,routeMidpoint,writeRoute} from './svgConnectorGeometry.js';

export function logicalTarget(root,node) {
  if(!node)return node;
  const index=svgIndex(root);
  const owner=node.closest('[data-tuyan-node],[data-tuyan-edge]')||node;
  const shape=index.nodeParts.get(nodeId(owner))?.shapes[0];
  if(shape)return shape;
  if(partOf(owner)==='return')return mainShaft(index.edgeParts.get(edgeId(owner)))||node;
  return node;
}

// Only a shape (not an independently selected label) owns a whole node.
// Taking a containing group also accounts for the shapes inside that group.
export function logicalSelection(root,ids,{copyEdges=false}={}){
  const index=svgIndex(root),selected=topSelection(root,ids);
  const owners=new Map(),nodes=new Map(),edges=new Map();
  for(const el of selected){
    owners.set(el,el);
    const members=el.childElementCount?[el,...el.querySelectorAll('[data-tuyan-node],[data-tuyan-edge]')]:[el];
    for(const n of members){
      const node=nodeId(n),edge=edgeId(n);
      if(node&&!nodes.has(node)&&index.nodeParts.get(node)?.shapes.includes(n))nodes.set(node,el);
      if(edge&&!edges.has(edge)&&index.edgeParts.get(edge)?.shafts.includes(n))edges.set(edge,el);
    }
  }
  for(const [id,owner] of nodes){
    for(const el of index.nodeParts.get(id).all)owners.set(el,owner);
    if(copyEdges)for(const shaft of index.incidentEdges.get(id)||[])edges.set(edgeId(shaft),shaft);
  }
  for(const [id,owner] of edges)for(const el of index.edgeParts.get(id).all)owners.set(el,owner);
  const elements=outermost(owners.keys());
  return {elements,owners,nodes,edges};
}

export function unbindRemovedNodes(root,removed){
  const index=svgIndex(root),changes=[];
  // Only the last shape disappearing makes a logical node cease to exist.
  for(const [key,parts] of index.nodeParts)if(parts.shapes.length&&parts.shapes.every(n=>removed.has(n))){
    for(const label of parts.labels)if(!removed.has(label))changes.push([label,'node']);
    for(const shaft of index.incidentEdges.get(key)||[]){
      for(const part of index.edgeParts.get(edgeId(shaft)).all)if(!removed.has(part)){
        for(const name of ['from','to'])if(part.getAttribute('data-tuyan-'+name)===key)changes.push([part,name]);
      }
    }
  }
  for(const parts of index.edgeParts.values())if(parts.shafts.length&&parts.shafts.every(n=>removed.has(n))){
    for(const label of parts.labels)if(!removed.has(label))changes.push([label,'edge']);
  }
  assertSvgEditable(root,[...new Set(changes.map(([n])=>objectId(n)))]);
  for(const [n,key] of changes){
    n.removeAttribute('data-tuyan-'+key);
    if(key==='node'||key==='edge')n.removeAttribute('data-tuyan-part');
    else n.removeAttribute('data-tuyan-'+key+'-side');
  }
}

/** @returns {import('./svgMatrix.js').Matrix} */
const matrix=m=>Array.isArray(m)?[m[0],m[1],m[2],m[3],m[4],m[5]]:[m.a,m.b,m.c,m.d,m.e,m.f];
const at=(m,p)=>apply(m,p.x,p.y);
const transformText=m=>'matrix('+m.map(v=>round(v)).join(' ')+')';
export {documentMatrix} from './svgMatrix.js';
function captureObject(element,root,measure){
  return {id:objectId(element),world:matrix(measure(element,root)),parentInverse:invert(matrix(measure(element.parentElement,root)))};
}
function moveObject(index,item,delta){
  const next=multiply(multiply(item.parentInverse,delta),item.world);
  index.byId.get(item.id).setAttribute('transform',transformText(next));
}
function captureEdge(root,element,measure,container=(_node)=>null){
  const parts=edgeGroup(root,element),shaft=mainShaft(parts);
  assertSvgEditable(root,parts.all.map(objectId));
  const paths=parts.shafts.map(el=>{
    const route=readConnector(el);
    if(!route)throw new Error('关联线包含复合路径，请先解除绑定。');
    const world=matrix(measure(el,root));
    return {id:objectId(el),el,route,world,inverse:invert(world),container:container(el),reverse:partOf(el)==='return'};
  });
  return {paths,shaft,from:shaft.getAttribute('data-tuyan-from'),to:shaft.getAttribute('data-tuyan-to'),
    labels:parts.labels.map(el=>({...captureObject(el,root,measure),container:container(el)}))};
}
function redrawEdge(index,edge,from,to,forOwner=(_owner)=>null){
  for(const path of edge.paths){
    const {id,route,world,inverse,reverse}=path;
    // A panel can contain a connector AND its endpoints. Convert world
    // positions back through the new parent so its motion is counted once.
    const parent=forOwner(path.container);
    const undoParent=parent?invert(parent):null;
    const start=from||(!edge.from&&parent),end=to||(!edge.to&&parent);
    const a=reverse?end:start,b=reverse?start:end;
    const point=(p,delta)=>{
      if(!delta&&!undoParent)return p;
      const initial=at(world,p),next=delta?at(delta,initial):initial;
      return at(inverse,undoParent?at(undoParent,next):next);
    };
    const points=reroute(route,point(route.points[0],a),point(route.points.at(-1),b));
    writeRoute(index.byId.get(id),route,points);
    if(path.el===edge.shaft&&edge.labels.length){
      const current=at(world,routeMidpoint(points,route));
      const delta=difference(parent?at(parent,current):current,at(world,routeMidpoint(route.points,route)));
      const shift=translate(delta.x,delta.y);
      for(const label of edge.labels){
        const carrier=forOwner(label.container);
        moveObject(index,label,carrier?multiply(invert(carrier),shift):shift);
      }
    }
  }
}

export function captureEndpoint(root,element,end,measure=documentMatrix) {
  const edge=captureEdge(root,element,measure);
  const path=edge.paths.find(p=>p.el===element);
  const start=at(path.world,path.route.points[end?path.route.points.length-1:0]);
  return {start,ids:[...edge.paths,...edge.labels].map(p=>p.id),write(point){
    const delta=translate(point.x-start.x,point.y-start.y);
    return target=>{
      const index=svgIndex(target);
      redrawEdge(index,edge,...(Boolean(end)!==path.reverse?[null,delta]:[delta,null]));
      index.worldBounds.clear();
    };
  }};
}

export function captureTransforms(root,ids,measure=documentMatrix) {
  const index=svgIndex(root);
  const {elements,owners,nodes,edges}=logicalSelection(root,ids);
  const linked=new Set(),routed=new Set();
  for(const id of nodes.keys())for(const shaft of index.incidentEdges.get(id)||[])linked.add(shaft);
  for(const shaft of linked)for(const part of index.edgeParts.get(edgeId(shaft)).all)routed.add(part);
  for(const key of edges.keys()){
    const shaft=mainShaft(index.edgeParts.get(key));
    if(!linked.has(shaft)&&(shaft.hasAttribute('data-tuyan-from')||shaft.hasAttribute('data-tuyan-to'))){
      throw new Error('此连线已绑定。请拖动端点或先解除绑定。');
    }
  }
  const objects=elements.filter(el=>!routed.has(el));
  const touched=[...objects,...routed].map(objectId);
  assertSvgEditable(root,touched);
  const items=objects.map(el=>({...captureObject(el,root,measure),owner:owners.get(el)}));
  const moving=new Set(objects);
  const container=el=>{
    for(let parent=el.parentElement;parent&&parent!==root;parent=parent.parentElement){
      if(moving.has(parent))return owners.get(parent);
    }
    return null;
  };
  const links=[...linked].map(shaft=>captureEdge(root,shaft,measure,container)).filter(edge=>{
    const owner=edge.paths[0]?.container;
    return !owner||(edge.from&&nodes.get(edge.from)!==owner)||(edge.to&&nodes.get(edge.to)!==owner)||
      [...edge.paths,...edge.labels].some(item=>item.container!==owner);
  });
  const representatives=[...new Set(items.map(item=>item.owner))];
  return {ids:touched,representatives,write(delta){
    // Alignment and distribution pass one delta per representative.
    const forOwner=el=>el&&matrix(delta instanceof Map?delta.get(el)||IDENTITY:delta);
    return target=>{
      const output=svgIndex(target);
      for(const item of items)moveObject(output,item,forOwner(item.owner));
      for(const edge of links)redrawEdge(output,edge,forOwner(nodes.get(edge.from)),forOwner(nodes.get(edge.to)),forOwner);
      output.worldBounds.clear();
    };
  }};
}
