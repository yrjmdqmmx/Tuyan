import {SVG_NS,parseSvg,serializeSvg} from './svgDocument.js';
import {objectId,svgIndex} from './svgIndex.js';
import {assertSvgEditable,svgLayerState} from './svgLayers.js';
import {LAYER_ROLES,semanticLayerOf} from './svgSemanticLayers.js';
import {structuralEditAllowed} from './svgObjects.js';
import {remapCopies,subtree} from './svgCopy.js';
import {documentMatrix,logicalSelection} from './svgGraph.js';
import {invert,matrixAttribute,multiply,scale,translate} from './svgMatrix.js';

// Deliberately in-memory, per signed-in workspace, never the OS clipboard,
// localStorage or an HTML paste event. The payload is validated SVG, no DOM refs.
let clipboard;
const make=(root,name)=>root.ownerDocument.createElementNS(SVG_NS,name);
const ROLE='data-tuyan-clipboard-role';
const ORDER=['background','axes','data','shapes','connectors','labels','annotations','panel','custom'];
const inherited=/^(?:fill(?:-opacity|-rule)?|stroke(?:-[\w-]+)?|color|font-[\w-]+|text-anchor|letter-spacing|word-spacing|dominant-baseline|visibility)$/;

function styleRules(index){
  // Freeze matched document rules on the copied objects. Never insert a
  // stylesheet into the destination, where it could restyle existing art.
  return index.styles.flatMap(style=>[...style.textContent.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([,selectors,body])=>
    selectors.split(',').map(selector=>({selector:selector.trim(),body,
      rank:(selector.match(/#/g)||[]).length*10000+(selector.match(/[.:\[]/g)||[]).length*100+(selector.match(/(?:^|\s)[a-z]+/gi)||[]).length}))
  )).sort((a,b)=>a.rank-b.rank);
}
function freezeStyles(source,copy,rules){
  const matched=rules.filter(rule=>source.matches(rule.selector));
  if(matched.length)copy.setAttribute('style',[...matched.map(r=>r.body),source.getAttribute('style')].filter(Boolean).join(';'));
}
function cleanClone(source,rules,resource=false){
  const copy=source.cloneNode(true);
  const original=subtree(source);
  for(const [i,el] of subtree(copy).entries()){
    if(el.matches('metadata,style')){el.remove();continue;}
    if(resource)for(const attr of [...el.attributes])if(/^data-tuyan-(id|node|edge|part|from|to|layer)$/.test(attr.name))el.removeAttribute(attr.name);
    if(rules.length)freezeStyles(original[i],el,rules);
  }
  return copy;
}

function wrapObject(root,node,rules){
  const outer=make(root,'g'),role=semanticLayerOf(node)?.getAttribute('data-tuyan-layer');
  outer.setAttribute('data-tuyan-wrapper','paste');
  if(role)outer.setAttribute(ROLE,role);
  for(const a of root.attributes)if(inherited.test(a.name))outer.setAttribute(a.name,a.value);
  for(let i=0;i<root.style?.length;i++){
    const name=root.style.item(i);
    if(inherited.test(name))outer.style.setProperty(name,root.style.getPropertyValue(name));
  }
  let child=cleanClone(node,rules);
  for(let parent=node.parentElement;parent&&parent!==root;parent=parent.parentElement){
    const shell=parent.cloneNode(false);
    for(const a of [...shell.attributes])if(a.name==='id'||a.name.startsWith('data-tuyan-'))shell.removeAttribute(a.name);
    shell.setAttribute('data-tuyan-wrapper','paste');
    freezeStyles(parent,shell,rules);
    shell.append(child);child=shell;
  }
  outer.append(child);
  return outer;
}

function appendResources(fragment,index,rules){
  const queue=new Set(),provided=new Set();
  function collect(tree){
    for(const n of subtree(tree)){
      if(n.id)provided.add(n.id);
      for(const a of n.attributes){
        if(a.localName==='href'&&a.value.startsWith('#'))queue.add(a.value.slice(1));
        for(const [,id] of a.value.matchAll(/url\(\s*['"]?#([^\s)'";]+)['"]?\s*\)/gi))queue.add(id);
      }
    }
  }
  collect(fragment);
  const defs=make(fragment,'defs');
  for(const id of queue){
    if(provided.has(id))continue;
    const source=index.xmlIds.get(id);
    if(!source)throw new Error('所选对象的资源引用不完整。');
    const resource=cleanClone(source,rules,true);
    collect(resource);defs.append(resource);
  }
  if(defs.children.length)fragment.prepend(defs);
}

export function serializeSelection(root,ids){
  const {elements}=logicalSelection(root,ids,{copyEdges:true});
  if(!elements.length)throw new Error('请先选择要复制的对象。');
  assertSvgEditable(root,elements.map(objectId));
  if(elements.some(n=>n.localName==='tspan'))throw new Error('请先选择完整文字。');
  const index=svgIndex(root),rules=styleRules(index),fragment=make(root,'svg');
  fragment.setAttribute('viewBox',root.getAttribute('viewBox'));
  const selected=new Set(elements);
  for(const n of index.byId.values())if(selected.has(n))fragment.append(wrapObject(root,n,rules));
  appendResources(fragment,index,rules);
  return parseSvg(serializeSvg(fragment)).svg;
}

function destination(root,role){
  if(!LAYER_ROLES.some(r=>r.id===role))return root;
  const layers=[...root.children].filter(el=>el.hasAttribute('data-tuyan-layer'));
  const layer=layers.find(el=>el.getAttribute('data-tuyan-layer')===role&&!svgLayerState(el).locked&&!svgLayerState(el).hidden&&el.getAttribute('data-tuyan-layer-kind')!=='raster');
  if(layer)return layer;
  const added=make(root,'g');
  added.setAttribute('data-tuyan-layer',role);
  const above=layers.find(el=>ORDER.indexOf(el.getAttribute('data-tuyan-layer'))>ORDER.indexOf(role));
  root.insertBefore(added,above||null);
  return added;
}

export function pasteSelection(root,source,{offset=12}={}){
  structuralEditAllowed(root);
  const {root:fragment,box}=parseSvg(source);
  if(fragment.querySelector('style,metadata'))throw new Error('剪贴板中包含全局样式或元数据，未粘贴。');
  const copies=[...fragment.children].map(n=>root.ownerDocument.importNode(n,true));
  const groups=copies.filter(n=>n.getAttribute('data-tuyan-wrapper')==='paste');
  if(!groups.length)throw new Error('剪贴板里没有可粘贴的 SVG 对象。');
  remapCopies(root,copies);
  const [x,y,w,h]=root.getAttribute('viewBox').trim().split(/[ ,]+/).map(Number);
  const ratio=Math.min(1,w/box[2],h/box[3]);
  const margin=Math.min(offset,w*.04,h*.04);
  const move=multiply(translate(x-box[0]*ratio+margin,y-box[1]*ratio+margin),scale(ratio));
  for(const copy of copies)if(copy.localName==='defs')root.prepend(copy);
  const ids=[];
  for(const group of groups){
    const target=destination(root,group.getAttribute(ROLE));
    group.removeAttribute(ROLE);
    group.setAttribute('transform',matrixAttribute(multiply(invert(documentMatrix(target,root)),move)));
    const object=group.querySelector('[data-tuyan-id]');
    if(object)ids.push(objectId(object));
    target.append(group);
  }
  return ids;
}

export function copyObjects(root,ids,scope) {
  clipboard={scope,svg:serializeSelection(root,ids)};
}
export const copiedObjects=scope=>clipboard?.scope===scope?clipboard?.svg:null;
