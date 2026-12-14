import {setSvgAttribute} from './svgDocument.js';
import {edgeId,objectId,partOf,svgIndex} from './svgIndex.js';
import {svgEditBlockReason} from './svgLayers.js';
import {setConnectorPaint} from './svgConnectors.js';

const paint=['fill','fill-opacity','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-linecap','stroke-linejoin','opacity'];
const textStyle=['font-size','font-family','font-weight','font-style','letter-spacing','word-spacing'];
const text=node=>node.matches('text,tspan');
const line=node=>node.matches('line,polyline')||edgeId(node)&&node.localName==='path';
const usable=node=>node.matches('text,tspan,rect,circle,ellipse,polygon,line,polyline,path,use')&&partOf(node)!=='return';
export function presentationValue(node,key,style){
  const computed=style?.getPropertyValue(key);
  // In a plain SVG use the authored value, even if the host returns a CSS
  // initial value for a presentation attribute. Respect a document cascade.
  if(computed&&node.ownerSVGElement&&svgIndex(node.ownerSVGElement).styles.length)return computed;
  for(let n=node;n;n=n.parentElement){
    const own=n.style?.getPropertyValue(key)||n.getAttribute(key);
    if(own)return own;
    if(key==='opacity')break;
  }
  return computed||'';
}

export function sampleAppearance(node){
  if(!node||!usable(node))throw new Error('请选择单个图形、连线或文字。');
  const style=node.ownerDocument.defaultView?.getComputedStyle(node);
  const values={};
  for(const key of [...paint,...(text(node)?textStyle:[])]){
    if(line(node)&&key.startsWith('fill'))continue;
    const value=presentationValue(node,key,style);
    if(value&&!/url\(|var\(/i.test(value))values[key]=value;
  }
  return values;
}

export function applyAppearance(root,node,values){
  const reason=svgEditBlockReason(node);
  if(reason)throw new Error(reason);
  if(!usable(node))throw new Error('请点选可应用格式的图形、连线或文字。');
  for(const name of [...paint,...(text(node)?textStyle:[])]){
    const value=values[name];
    if(typeof value!=='string'||!value||/url\(|var\(/i.test(value))continue;
    if(line(node)&&name.startsWith('fill'))continue;
    if(edgeId(node)&&line(node))setConnectorPaint(root,node,name,value);
    else setSvgAttribute(node,name,value);
  }
}

function comparable(value,key){
  if(key==='font-size')return value.replace(/px$/i,'');
  const color=value.toLowerCase().replace(/\s/g,'');
  if(/^#[\da-f]{3}$/.test(color))return '#'+[...color.slice(1)].map(c=>c+c).join('');
  const rgb=color.match(/^rgba?\((\d+),(\d+),(\d+)(?:,1)?\)$/);
  if(rgb)return '#'+rgb.slice(1).map(c=>Number(c).toString(16).padStart(2,'0')).join('');
  return color;
}
export function similarObjects(root,source,key){
  if(!['fill','stroke','font-size'].includes(key))throw new Error('请选择填充、描边或字号。');
  const value=node=>comparable(presentationValue(node,key,node.ownerDocument.defaultView?.getComputedStyle(node)),key);
  const wanted=value(source);
  if(!wanted||['none','transparent'].includes(wanted))return [];
  return svgIndex(root).objects.filter(node=>usable(node)&&
    (key!=='font-size'||text(node))&&(key!=='fill'||!line(node))&&!svgEditBlockReason(node)&&value(node)===wanted).map(objectId);
}
