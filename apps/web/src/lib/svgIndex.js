// One derived view per SVG root. This is deliberately not a second document
// model. All edits (including source, undo and paste) still round-trip XML.
const indexed = new WeakMap();
const identity = ['id','data-tuyan-id','data-tuyan-node','data-tuyan-part','data-tuyan-edge',
  'data-tuyan-from','data-tuyan-to','data-tuyan-layer'];
const definitions = new Set(['defs','clipPath','marker','symbol','mask','pattern','metadata']);
export const objectId = element => element?.getAttribute('data-tuyan-id');
export const nodeId = element => element?.getAttribute('data-tuyan-node');
export const edgeId = element => element?.getAttribute('data-tuyan-edge');
export const partOf = element => element?.getAttribute('data-tuyan-part');

export function buildSvgIndex(root) {
  const byId=new Map(), parentById=new Map(), layerById=new Map(), xmlIds=new Map();
  const nodeParts=new Map(), incidentEdges=new Map(), edgeParts=new Map(), worldBounds=new Map();
  const gradients=[], objects=[], styles=[];
  // Descendants of a marker / symbol are resources even if an importer
  // supplied editor metadata. Walk once in paint order, without a DOM query per id.
  const parents=new WeakMap(), layers=new WeakMap(), resources=new WeakSet();
  if(root.id)xmlIds.set(root.id,root);
  for(const element of root.querySelectorAll('*')){
    const parent=element.parentElement, type=element.localName;
    if(element.id)xmlIds.set(element.id,element);
    if(type==='linearGradient'||type==='radialGradient')gradients.push(element);
    if(type==='style')styles.push(element);
    if(resources.has(parent)||definitions.has(type)){resources.add(element);continue;}
    const id=objectId(element), parentId=parents.get(parent)??null;
    const layerId=parent===root&&element.hasAttribute('data-tuyan-layer')?id:layers.get(parent)??null;
    parents.set(element,id||parentId);
    layers.set(element,layerId);
    if(!id)continue;
    byId.set(id,element);
    parentById.set(id,parentId);
    layerById.set(id,layerId);
    if(type!=='tspan'&&layerId!==id)objects.push(element);
    const node=nodeId(element), edge=edgeId(element), part=partOf(element);
    if(node){
      if(!nodeParts.has(node))nodeParts.set(node,{shapes:[],labels:[],all:[]});
      const parts=nodeParts.get(node);
      parts.all.push(element);
      (part==='label'||type==='text'||type==='tspan'?parts.labels:parts.shapes).push(element);
    }
    if(edge){
      if(!edgeParts.has(edge))edgeParts.set(edge,{shafts:[],labels:[],all:[]});
      const parts=edgeParts.get(edge);
      parts.all.push(element);
      if(part==='label'||type==='text'||type==='tspan')parts.labels.push(element);
      else if(['line','polyline','path'].includes(type))parts.shafts.push(element);
    }
  }
  // One representative per edge, including self-loops and reversible pairs.
  for(const parts of edgeParts.values()){
    const shaft=mainShaft(parts);
    if(!shaft)continue;
    const ends=new Set(parts.shafts.flatMap(n=>[n.getAttribute('data-tuyan-from'),n.getAttribute('data-tuyan-to')]));
    for(const key of ends)if(key){
      if(!incidentEdges.has(key))incidentEdges.set(key,[]);
      incidentEdges.get(key).push(shaft);
    }
  }
  return {byId,parentById,layerById,nodeParts,incidentEdges,edgeParts,worldBounds,objects,gradients,xmlIds,styles};
}

export const mainShaft = parts => parts?.shafts.find(e=>partOf(e)!=='return') || parts?.shafts[0];

export function svgIndex(root) {
  let entry=indexed.get(root);
  // Detached transactions can insert, remove, regroup and then immediately
  // look up another object. Drain synchronous records before using a cached map.
  if(entry && !entry.observer.takeRecords().length)return entry.index;
  entry?.observer.disconnect();
  const Observer=root.ownerDocument?.defaultView?.MutationObserver || globalThis.window?.MutationObserver;
  if(!Observer)return buildSvgIndex(root);
  const observer=new Observer(()=>{
    observer.disconnect();
    if(indexed.get(root)?.observer===observer)indexed.delete(root);
  });
  observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:identity});
  const index=buildSvgIndex(root);
  indexed.set(root,{index,observer});
  return index;
}

export function cachedBounds(index,node,measure) {
  const id=objectId(node);
  if(!id)return measure(node);
  if(!index.worldBounds.has(id))index.worldBounds.set(id,measure(node));
  return index.worldBounds.get(id);
}

export function outermost(nodes) {
  const unique=new Set(nodes);
  return [...unique].filter(node=>{
    for(let parent=node.parentElement;parent;parent=parent.parentElement)if(unique.has(parent))return false;
    return true;
  });
}
