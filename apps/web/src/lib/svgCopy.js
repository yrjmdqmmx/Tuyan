// XML resources, editor selections and logical graph identities live in
// separate namespaces. Reserve source and destination names before assigning
// any, so a paste into a blank canvas cannot accidentally retain source ids.
import {edgeId,nodeId,objectId,partOf,svgIndex} from './svgIndex.js';

export const subtree=node=>[node,...node.querySelectorAll('*')];
export const rewriteUrls=(value,map)=>value.replace(/url\(\s*(['"]?)#([^\s)'";]+)\1\s*\)/gi,(match,quote,id)=>map.has(id)?'url(#'+map.get(id)+')':match);
function allocate(names,prefix,donors){
  const taken=new Set([...names,...donors]);
  const result=new Map();
  let index=1;
  for(const key of donors)if(key&&!result.has(key)){
    while(taken.has(prefix+index))index++;
    result.set(key,prefix+index++);
  }
  return result;
}

export function remapCopies(root,copies){
  const index=svgIndex(root),all=copies.flatMap(subtree);
  const reserved=new Set(index.xmlIds.keys());
  for(const style of index.styles)for(const [,id] of style.textContent.matchAll(/#([-\w\u0080-\uFFFF]+)/g))reserved.add(id);
  const xml=allocate(reserved,'ty-copy-',all.map(n=>n.id));
  const editor=allocate(index.byId.keys(),'ty-object-',all.map(objectId));
  const shapes=all.filter(n=>partOf(n)!=='label'&&!n.matches('text,tspan'));
  const nodes=allocate(index.nodeParts.keys(),'ty-node-',shapes.map(nodeId));
  const edges=allocate(index.edgeParts.keys(),'ty-edge-',shapes.map(edgeId));
  for(const el of all){
    if(el.id)el.id=xml.get(el.id);
    if(objectId(el))el.setAttribute('data-tuyan-id',editor.get(objectId(el)));
    for(const [key,map] of Object.entries({node:nodes,edge:edges,from:nodes,to:nodes})){
      const name='data-tuyan-'+key,old=el.getAttribute(name);
      if(!old)continue;
      if(map.has(old))el.setAttribute(name,map.get(old));
      else {
        el.removeAttribute(name);
        el.removeAttribute(name+'-side');
        if(key==='node'||key==='edge')el.removeAttribute('data-tuyan-part');
      }
    }
    for(const attr of [...el.attributes]){
      const value=attr.localName==='href'&&attr.value.startsWith('#')&&xml.has(attr.value.slice(1))
        ?'#'+xml.get(attr.value.slice(1)):rewriteUrls(attr.value,xml);
      if(value!==attr.value)el.setAttributeNS(attr.namespaceURI,attr.name,value);
    }
  }
  return {xml,editor,nodes,edges};
}
