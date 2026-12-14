// Scientific semantic layers: top-level <g data-tuyan-layer="role"> groups.
// They remain ordinary SVG groups, so exports, other editors and older drafts
// keep working; the attributes only add names, roles and layer-level state.
import {SVG_NS,findSvgNode,isLayerWrapper,setSvgAttribute,topSelection} from './svgDocument.js';
import {assertSvgEditable,svgEditBlockReason,svgLayerState} from './svgLayers.js';
import {unbindRemovedNodes} from './svgGraph.js';
import {setTextSizes} from './svgTypography.js';
import {IDENTITY,invert,isIdentity,matrixAttribute,multiply,parseTransform} from './svgMatrix.js';

export const LAYER_ATTR='data-tuyan-layer',LAYER_NAME='data-tuyan-layer-name',LAYER_KIND='data-tuyan-layer-kind';
export const DOCUMENT_BACKGROUND='data-tuyan-document-background';
export const LAYER_ROLES=Object.freeze([
  {id:'background',label:'背景'},{id:'axes',label:'坐标轴'},{id:'data',label:'数据'},{id:'shapes',label:'图形'},{id:'connectors',label:'连线'},
  {id:'labels',label:'文字'},{id:'annotations',label:'标注'},{id:'panel',label:'子图面板'},{id:'custom',label:'自定义'},
]);
const ROLE_IDS=new Set(LAYER_ROLES.map(role=>role.id));
export const roleLabel=role=>LAYER_ROLES.find(item=>item.id===role)?.label||'自定义';
const NON_CONTENT=new Set(['defs','style','metadata','title','desc']);
const fail=message=>{throw new Error(message);};

/** Top-level children that paint (or may paint) content, in document order. */
export function topLevelContent(root) {
  return [...root.children].filter(node=>!NON_CONTENT.has(node.localName)&&!node.hasAttribute(DOCUMENT_BACKGROUND));
}
export const isSemanticLayer=node=>!!node&&node.localName==='g'&&node.hasAttribute(LAYER_ATTR)&&node.parentElement?.localName==='svg'&&!node.parentElement.parentElement?.closest?.('svg');
export function semanticLayerOf(node) {
  for(let n=node;n;n=n.parentElement)if(isSemanticLayer(n))return n;
  return null;
}
const ownOpacity=node=>{const v=node.style?.getPropertyValue('opacity')||node.getAttribute('opacity');const n=v===null||v===''?1:Number(v);return Number.isFinite(n)?Math.min(1,Math.max(0,n)):1;};
function defaultName(root,node) {
  const role=node.getAttribute(LAYER_ATTR)||'custom';
  const same=topLevelContent(root).filter(n=>isSemanticLayer(n)&&(n.getAttribute(LAYER_ATTR)||'custom')===role);
  return same.length>1?`${roleLabel(role)} ${same.indexOf(node)+1}`:roleLabel(role);
}
export function svgLayerInfo(root,node) {
  const role=ROLE_IDS.has(node.getAttribute(LAYER_ATTR))?node.getAttribute(LAYER_ATTR):'custom';
  const state=svgLayerState(node);
  return {id:node.getAttribute('data-tuyan-id'),role,name:node.getAttribute(LAYER_NAME)||defaultName(root,node),kind:node.getAttribute(LAYER_KIND)==='raster'?'raster':'vector',
    opacity:ownOpacity(node),hidden:state.ownHidden,locked:state.ownLocked,count:node.querySelectorAll('[data-tuyan-id]').length};
}
/** Semantic layers, front (last painted) first. */
export function listSvgLayers(root) {
  return topLevelContent(root).filter(isSemanticLayer).reverse().map(node=>svgLayerInfo(root,node));
}
function layerNode(root,id) {
  const node=findSvgNode(root,id);
  if(!isSemanticLayer(node))fail('图层已不在当前版本中。');
  return node;
}
function uniqueId(root,prefix) {
  const used=new Set([...root.querySelectorAll('[data-tuyan-id]')].map(n=>n.getAttribute('data-tuyan-id')));
  let i=1;while(used.has(`${prefix}-${i}`))i++;
  return `${prefix}-${i}`;
}
function cleanName(name) {
  const value=String(name??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,64);
  if(!value)fail('图层名称不能为空。');
  return value;
}
function structuralSelectors(root) {
  return [...root.querySelectorAll('style')].flatMap(style=>[...style.textContent.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(m=>m[1].split(',').map(s=>s.trim())));
}
// Moving nodes between parents may change which stylesheet rules apply. Try
// the edit on a detached copy first; dynamic selectors are refused outright.
export function withStableStyles(root,edit) {
  const selectors=structuralSelectors(root);
  if(!selectors.length)return edit(root);
  if(selectors.some(s=>/[:+~\[\]]/.test(s)))fail('此 SVG 样式表使用位置、状态或属性选择器，调整图层可能改变外观，暂不执行。');
  const trial=/** @type {Element} */(root.cloneNode(true));let before;
  try{before=selectors.map(selector=>[...trial.querySelectorAll(selector)].map(n=>n.getAttribute('data-tuyan-id')||n.id).join('|'));}catch{fail('此样式表选择器暂不能核对，原图层保留。');}
  edit(trial);
  if(selectors.some((selector,i)=>[...trial.querySelectorAll(selector)].map(n=>n.getAttribute('data-tuyan-id')||n.id).join('|')!==before[i]))fail('此样式表的匹配对象会随图层变化，可能改变外观；原图层保留。');
  return edit(root);
}
function insertionPoint(root,position) {
  const content=topLevelContent(root);
  if(position==='back'){const first=content[0];if(first)return {parent:root,before:first};}
  return {parent:root,before:null};
}
/** @param {Element} root @param {{role?:string,name?:string,kind?:'vector'|'raster',position?:'front'|'back'}} [options] */
export function createSvgLayer(root,{role='custom',name,kind='vector',position='front'}={}) {
  if(!ROLE_IDS.has(role))fail('未知的图层类型。');
  const node=root.ownerDocument.createElementNS(SVG_NS,'g'),id=uniqueId(root,'ty-layer');
  node.setAttribute('data-tuyan-id',id);node.setAttribute(LAYER_ATTR,role);
  if(kind==='raster')node.setAttribute(LAYER_KIND,'raster');
  // An empty group only shifts sibling positions; refuse positional selectors.
  if(structuralSelectors(root).some(s=>/[:+~\[\]]/.test(s)))fail('此 SVG 样式表使用位置、状态或属性选择器，新建图层可能改变其他对象外观，暂不执行。');
  const at=insertionPoint(root,position);
  at.parent.insertBefore(node,at.before);
  node.setAttribute(LAYER_NAME,name?cleanName(name):defaultName(root,node));
  return id;
}
export function renameSvgLayer(root,id,name) {
  const node=layerNode(root,id);
  if(svgLayerState(node).locked)fail('图层已锁定，请先解锁再重命名。');
  node.setAttribute(LAYER_NAME,cleanName(name));
}
export function setSvgLayerRole(root,id,role) {
  const node=layerNode(root,id);
  if(!ROLE_IDS.has(role))fail('未知的图层类型。');
  if(svgLayerState(node).locked)fail('图层已锁定，请先解锁。');
  node.setAttribute(LAYER_ATTR,role);
}
export function setSvgLayerOpacity(root,id,value) {
  const node=layerNode(root,id),reason=svgEditBlockReason(node);
  if(reason&&!/包含锁定或隐藏/.test(reason))fail(reason);
  const opacity=Math.round(Math.min(1,Math.max(0,Number(value)))*100)/100;
  if(!Number.isFinite(opacity))fail('透明度需在 0%–100% 之间。');
  if(opacity>=1){
    node.removeAttribute('opacity');node.style.removeProperty('opacity');
    if(node.hasAttribute('style')&&!node.getAttribute('style').trim())node.removeAttribute('style');
  }else setSvgAttribute(node,'opacity',opacity);
}
export function deleteSvgLayer(root,id) {
  const node=layerNode(root,id);
  if(svgLayerState(node).locked||node.querySelector('[data-tuyan-locked="true"]'))fail('图层或其中对象已锁定，请先解锁再删除。');
  const removed=new Set([node,...node.querySelectorAll('*')].map(n=>n.id).filter(Boolean));
  for(const other of root.querySelectorAll('*')){
    if(node.contains(other))continue;
    for(const attr of other.attributes){
      const refs=[...attr.value.matchAll(/url\(\s*['"]?#([^\s)'";]+)['"]?\s*\)/gi)].map(m=>m[1]);
      if(attr.localName==='href'&&attr.value.startsWith('#'))refs.push(attr.value.slice(1));
      if(refs.some(ref=>removed.has(ref)))fail('图层中的对象仍被其他对象引用，未删除。');
    }
  }
  if(node.querySelector('style'))fail('图层包含全局样式表，暂不删除，以免改变其他对象外观。');
  // Removing a subtree never changes simple selector matches for the rest.
  if(structuralSelectors(root).some(s=>/[:+~\[\]]/.test(s)))fail('此 SVG 样式表使用位置、状态或属性选择器，删除图层可能改变其他对象外观，暂不执行。');
  unbindRemovedNodes(root,new Set([node,...node.querySelectorAll('*')]));
  node.remove();
}
/** direction: forward | backward | front | back (paint order). */
export function moveSvgLayer(root,id,direction) {
  const node=layerNode(root,id);
  if(svgLayerState(node).locked)fail('图层已锁定，请先解锁。');
  const content=topLevelContent(root),index=content.indexOf(node);
  const move=target=>{
    const live=target===root?node:findSvgNode(target,id),list=topLevelContent(target);
    if(direction==='forward'&&list[index+1])list[index+1].after(live);
    else if(direction==='backward'&&index>0)list[index-1].before(live);
    else if(direction==='front'&&index<list.length-1)list.at(-1).after(live);
    else if(direction==='back'&&index>0)list[0].before(live);
  };
  if(!['forward','backward','front','back'].includes(direction))fail('无效图层顺序。');
  withStableStyles(root,move);
  return topLevelContent(root).indexOf(node)!==index;
}
/** Editable direct members (the layer's own objects), in paint order. */
export function svgLayerMemberIds(root,id) {
  const node=layerNode(root,id);
  const members=parent=>[...parent.children].flatMap(n=>isLayerWrapper(n)?members(n):
    n.hasAttribute('data-tuyan-id')&&!svgEditBlockReason(n)?[n.getAttribute('data-tuyan-id')]:[]);
  return members(node);
}

// Presentation properties that children inherit from groups.
const INHERITED=['fill','fill-opacity','fill-rule','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','font-family','font-size','font-style','font-weight','text-anchor','dominant-baseline','letter-spacing','word-spacing','color','visibility'];
const INITIAL={fill:'#000000','fill-opacity':'1','fill-rule':'nonzero',stroke:'none','stroke-width':'1','stroke-opacity':'1','stroke-dasharray':'none','stroke-dashoffset':'0','stroke-linecap':'butt','stroke-linejoin':'miter','stroke-miterlimit':'4','font-style':'normal','font-weight':'normal','text-anchor':'start','dominant-baseline':'auto','letter-spacing':'normal','word-spacing':'normal',visibility:'visible'};
const own=(node,name)=>node.style?.getPropertyValue(name)||node.getAttribute(name)||'';
function resolved(node,name,stop) {
  for(let n=node;n&&n!==stop;n=n.parentElement){const v=own(n,name);if(v&&v!=='inherit')return v;}
  return '';
}
function matrixBetween(root,parent) {
  const chain=[];
  for(let n=parent;n&&n!==root;n=n.parentElement)chain.unshift(n);
  return chain.reduce((m,n)=>multiply(m,parseTransform(n.getAttribute('transform'))),IDENTITY);
}
const SVG_PARENT_EFFECTS=['clip-path','mask','filter'];
/** Moves objects into a semantic layer, keeping their painted position and inherited style. */
export function moveObjectsToLayer(root,ids,layerId) {
  const layer=layerNode(root,layerId);
  const reason=svgEditBlockReason(layer);if(reason)fail(reason.replace('对象或父组','目标图层'));
  if(layer.getAttribute(LAYER_KIND)==='raster')fail('位图层只放置图片，请把对象移到矢量图层。');
  assertSvgEditable(root,ids);
  const nodes=topSelection(root,ids).filter(n=>n.parentElement!==layer);
  if(!nodes.length)return [];
  for(const node of nodes){
    if(node===layer||node.contains(layer))fail('不能把图层移入自身。');
    if(isSemanticLayer(node))fail('图层不能嵌套；请移动图层内的对象。');
    if(node.matches('tspan,textPath')||node.parentElement?.matches('text,tspan,textPath'))fail('请选择完整文字对象，文字片段不能单独换层。');
    for(let p=node.parentElement;p&&p!==root;p=p.parentElement){
      if(p.localName==='svg')fail('嵌套画布中的对象暂不能跨图层移动。');
      if(SVG_PARENT_EFFECTS.some(name=>own(p,name)&&own(p,name)!=='none'))fail('源分组带裁剪、蒙版或滤镜，换层会改变外观；原位置保留。');
    }
  }
  const target=matrixBetween(root,layer);
  const plans=nodes.map(node=>{
    const source=matrixBetween(root,node.parentElement);
    const bake={};
    for(const name of INHERITED){
      if(own(node,name))continue;
      const from=resolved(node.parentElement,name,null),to=resolved(layer,name,null);
      if(from!==to){const value=from||INITIAL[name];if(value)bake[name]=value;}
    }
    let opacity=1;
    for(let p=node.parentElement;p&&p!==root;p=p.parentElement)if(!isSemanticLayer(p))opacity*=ownOpacity(p);
    return {id:node.getAttribute('data-tuyan-id'),same:isIdentity(multiply(invert(target),source))?null:multiply(invert(target),source),bake,opacity};
  });
  const order=[...root.querySelectorAll('[data-tuyan-id]')];
  plans.sort((a,b)=>order.indexOf(findSvgNode(root,a.id))-order.indexOf(findSvgNode(root,b.id)));
  withStableStyles(root,doc=>{
    const destination=doc===root?layer:findSvgNode(doc,layerId);
    for(const plan of plans){
      const node=findSvgNode(doc,plan.id);
      if(plan.same)node.setAttribute('transform',matrixAttribute(multiply(plan.same,parseTransform(node.getAttribute('transform')))));
      for(const [name,value] of Object.entries(plan.bake))node.setAttribute(name,value);
      if(plan.opacity<1)setSvgAttribute(node,'opacity',Math.round(ownOpacity(node)*plan.opacity*1000)/1000);
      destination.append(node);
    }
  });
  return plans.map(plan=>plan.id);
}

const PAINTABLE='rect,circle,ellipse,line,path,polygon,polyline,text,use';
const paintOf=(node,name,layer)=>resolved(node,name,layer.parentElement)||(name==='fill'?'#000000':'none');
const usable=value=>value&&value!=='none'&&value!=='transparent'&&!/^url\(/i.test(value);
function leaves(node) {
  return [...node.querySelectorAll(PAINTABLE)].filter(n=>!n.closest('defs,clipPath,mask,marker,pattern,symbol'));
}
function assertLayerEditable(node) {
  const reason=svgEditBlockReason(node);
  if(reason)fail(reason.replace('对象或父组','图层'));
}
/** Replaces painted (non-none, non-gradient) fills and/or strokes in a layer.
 * @param {{fill?:string,stroke?:string}} [options]
 */
export function recolorSvgLayer(root,id,options={}) {
  const {fill,stroke}=options;
  const layer=layerNode(root,id);assertLayerEditable(layer);
  let changed=0;
  for(const node of leaves(layer)){
    if(fill&&node.localName!=='line'&&usable(paintOf(node,'fill',layer))){setSvgAttribute(node,'fill',fill);changed++;}
    if(stroke&&usable(paintOf(node,'stroke',layer))){setSvgAttribute(node,'stroke',stroke);changed++;}
  }
  return changed;
}
/** Colours each series (direct child) of a layer with the next palette colour. */
export function applyPaletteToLayer(root,id,colors) {
  const layer=layerNode(root,id);assertLayerEditable(layer);
  if(!Array.isArray(colors)||!colors.length)fail('配色盘为空。');
  let scope=layer;
  while(scope.children.length===1&&scope.firstElementChild.localName==='g')scope=scope.firstElementChild;
  const series=[...scope.children].filter(n=>!NON_CONTENT.has(n.localName)&&n.localName!=='image');
  series.forEach((item,index)=>{
    const color=colors[index%colors.length],all=item.matches(PAINTABLE)?[item]:leaves(item);
    const textOnly=all.every(n=>n.localName==='text');
    for(const node of all){
      if(node.localName==='text'&&!textOnly)continue;
      if(node.localName!=='line'&&usable(paintOf(node,'fill',layer)))setSvgAttribute(node,'fill',color);
      else if(usable(paintOf(node,'stroke',layer)))setSvgAttribute(node,'stroke',color);
    }
  });
  return series.length;
}
/** Unifies text size and/or family across a layer, keeping relative tspan sizes.
 * @param {{fontSize?:number|string,fontFamily?:string}} [options]
 */
export function setSvgLayerTypography(root,id,options={}) {
  const {fontSize,fontFamily}=options;
  const layer=layerNode(root,id);assertLayerEditable(layer);
  if(fontSize!==undefined&&!(Number(fontSize)>0&&Number(fontSize)<=500))fail('字号需在 1–500 之间。');
  if(fontSize!==undefined)setTextSizes(layer.querySelectorAll('text'),Number(fontSize));
  const texts=[...layer.querySelectorAll('text')];
  for(const text of texts){
    if(fontFamily){
      setSvgAttribute(text,'font-family',fontFamily);
      for(const span of text.querySelectorAll('tspan'))if(own(span,'font-family'))setSvgAttribute(span,'font-family',fontFamily);
    }
  }
  return texts.length;
}

/** @type {Array<[string, RegExp]>} */
const ROLE_HINTS=[
  ['background',/(^|[-_\s])(bg|background|backdrop|patch_1|canvas)([-_\s\d]|$)/i],
  ['axes',/axis|axes|tick|grid|spine|xlabel|ylabel/i],
  ['annotations',/annot|callout|highlight|note|legend|scale-?bar|significan/i],
  ['labels',/label|title|caption|text/i],
  ['connectors',/connector|edge|link|arrow|flow/i],
  ['panel',/panel|subplot|facet|inset/i],
  ['data',/data|series|bar|point|scatter|line2d|marker|plot|area|curve|heat/i],
  ['shapes',/shape|node|box|icon/i],
];
/** Best-effort semantic role for an unannotated group or loose objects. */
export function inferSvgLayerRole(nodes) {
  const list=Array.isArray(nodes)?nodes:[nodes];
  const hint=list.map(n=>[n.id,n.getAttribute('class'),n.getAttribute('aria-label'),n.getAttribute('data-name')].filter(Boolean).join(' ')).join(' ');
  for(const [role,pattern] of ROLE_HINTS)if(hint&&pattern.test(hint))return role;
  const painted=list.flatMap(n=>n.matches(PAINTABLE)?[n]:leaves(n));
  if(list.some(n=>n.localName==='image'||n.querySelector?.('image')))return 'background';
  if(painted.length&&painted.every(n=>n.localName==='text'))return 'labels';
  if(painted.length&&painted.every(n=>['line','polyline','path'].includes(n.localName)&&(own(n,'marker-end')||own(n,'marker-start'))))return 'connectors';
  return painted.length?'shapes':'custom';
}
/** Turns top-level groups and runs of loose objects into semantic layers. */
export function organizeSvgLayers(root) {
  const runs=[];let run=null;
  for(const node of topLevelContent(root)){
    if(isSemanticLayer(node)){run=null;continue;}
    if(node.localName==='g'&&node.hasAttribute('data-tuyan-id')&&!node.hasAttribute('data-tuyan-wrapper')){runs.push({group:node});run=null;continue;}
    if(!run){run={nodes:[]};runs.push(run);}run.nodes.push(node);
  }
  if(!runs.length)return 0;
  const doc=root.ownerDocument,plans=runs.map(item=>({...item,role:inferSvgLayerRole(item.group||item.nodes)}));
  withStableStyles(root,target=>{
    for(const plan of plans){
      if(plan.group){
        const node=target===root?plan.group:findSvgNode(target,plan.group.getAttribute('data-tuyan-id'));
        node.setAttribute(LAYER_ATTR,plan.role);
        if(plan.group.id)node.setAttribute(LAYER_NAME,plan.group.id.slice(0,64));
        continue;
      }
      const members=target===root?plan.nodes:plan.nodes.map(n=>n.getAttribute('data-tuyan-id')?findSvgNode(target,n.getAttribute('data-tuyan-id')):null);
      if(members.some(n=>!n))continue;
      const group=doc.createElementNS(SVG_NS,'g');group.setAttribute('data-tuyan-id',uniqueId(target,'ty-layer'));group.setAttribute(LAYER_ATTR,plan.role);
      members[0].before(group);members.forEach(n=>group.append(n));
    }
  });
  for(const node of topLevelContent(root))if(isSemanticLayer(node)&&!node.hasAttribute(LAYER_NAME))node.setAttribute(LAYER_NAME,defaultName(root,node));
  return plans.length;
}
/**
 * Layer that new objects join: the selection's layer, else the active one.
 * @param {{selectedId?:string,activeLayerId?:string}} [options]
 */
export function insertionLayer(root,options={}) {
  const {selectedId,activeLayerId}=options;
  const fromSelection=selectedId?semanticLayerOf(findSvgNode(root,selectedId)):null;
  const candidate=fromSelection||(activeLayerId?findSvgNode(root,activeLayerId):null);
  if(!isSemanticLayer(candidate)||candidate.getAttribute(LAYER_KIND)==='raster'||svgEditBlockReason(candidate))return null;
  return candidate;
}
/** Appends an already-created top-level object into a layer (new objects have no transform yet). */
export function placeInLayer(root,objectId,layer) {
  if(!layer)return;
  const node=findSvgNode(root,objectId);if(!node)return;
  const live=findSvgNode(root,layer.getAttribute('data-tuyan-id'));
  const inverse=invert(matrixBetween(root,live));
  if(!isIdentity(inverse))node.setAttribute('transform',matrixAttribute(multiply(inverse,parseTransform(node.getAttribute('transform')))));
  live.append(node);
}
