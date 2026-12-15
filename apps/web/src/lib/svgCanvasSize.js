// Canvas size, journal width presets and multi-panel figure helpers. Pure
// functions: the editor measures rendered bounds and passes boxes in.
import {SVG_NS} from './svgDocument.js';

import { validWidth, widthOptions, widthLabel, WIDTH_ERROR } from './publicationWidths.js';

export function canvasPresets(specs) {
  return [
    ...widthOptions(specs).map(p => ({id: `width-${p.widthMm}`, label: widthLabel(p), widthMm: p.widthMm})),
    {id:'16:9',label:'16:9',ratio:16/9},
    {id:'4:3',label:'4:3',ratio:4/3},
    {id:'1:1',label:'1:1',ratio:1},
  ];
}
export const CANVAS_PRESETS = Object.freeze(canvasPresets());
const fail=message=>{throw new Error(message);};
const r=(v,d=3)=>Number(Number(v).toFixed(d));
export function readViewBox(root) {
  const box=(root.getAttribute('viewBox')||'').trim().split(/[ ,]+/).map(Number);
  if(box.length!==4||box.some(v=>!Number.isFinite(v))||box[2]<=0||box[3]<=0)fail('画布缺少有效 viewBox。');
  return box;
}
export function validViewBox(box) {
  if(!Array.isArray(box)||box.length!==4||box.some(v=>!Number.isFinite(v)))fail('请填写有效的画布坐标。');
  if(box[2]<=0||box[3]<=0)fail('画布宽高必须大于 0。');
  if(box.some(v=>Math.abs(v)>1000000))fail('画布坐标超出编辑范围。');
  return box.map(v=>r(v));
}
/** Sets the viewBox; a physical mm size keeps its width and follows the new aspect. */
export function setCanvasViewBox(root,box) {
  const next=validViewBox(box);
  root.setAttribute('viewBox',next.join(' '));
  const width=root.getAttribute('width')||'',mm=width.match(/^\s*(\d+(?:\.\d+)?)\s*mm\s*$/i);
  if(mm)root.setAttribute('height',`${r(Number(mm[1])*next[3]/next[2],2)}mm`);
  else if(/^\s*\d+(?:\.\d+)?\s*(px)?\s*$/.test(width)&&root.hasAttribute('height'))root.setAttribute('height',String(r(Number.parseFloat(width)*next[3]/next[2],2)));
  return next;
}
/** Smallest box with the given aspect that contains `box`, centred on it. */
export function expandToRatio(box,ratio) {
  if(!(ratio>0))fail('比例无效。');
  const [x,y,w,h]=box;
  if(Math.abs(w/h-ratio)<1e-9)return [x,y,w,h].map(v=>r(v));
  if(w/h>ratio){const nh=w/ratio;return [x,y-(nh-h)/2,w,nh].map(v=>r(v));}
  const nw=h*ratio;return [x-(nw-w)/2,y,nw,h].map(v=>r(v));
}
/** Content bounds plus padding (in canvas units). */
export function fitToContent(bounds,padding=0) {
  if(!bounds||!(bounds.width>0)||!(bounds.height>0))fail('画布中没有可见内容。');
  return [bounds.x-padding,bounds.y-padding,bounds.width+padding*2,bounds.height+padding*2].map(v=>r(v));
}
/** Physical print width; the height follows the viewBox aspect. */
export function setPhysicalWidth(root,widthMm) {
  if(!validWidth(widthMm))fail(WIDTH_ERROR);
  const [,,w,h]=readViewBox(root);
  root.setAttribute('width',`${r(widthMm,2)}mm`);root.setAttribute('height',`${r(widthMm*h/w,2)}mm`);
}
export function clearPhysicalSize(root){root.removeAttribute('width');root.removeAttribute('height');}
export function physicalSize(root) {
  const w=(root.getAttribute('width')||'').match(/^\s*(\d+(?:\.\d+)?)\s*mm\s*$/i),h=(root.getAttribute('height')||'').match(/^\s*(\d+(?:\.\d+)?)\s*mm\s*$/i);
  return w&&h?{widthMm:Number(w[1]),heightMm:Number(h[1])}:null;
}

// ---- multi-panel figures --------------------------------------------------
export const PANEL_LAYOUTS=Object.freeze([
  {id:'1x2',label:'1 行 2 列',rows:1,cols:2},
  {id:'2x1',label:'2 行 1 列',rows:2,cols:1},
  {id:'2x2',label:'2 × 2',rows:2,cols:2},
]);
/** Equal cells inside the canvas, row-major.
 * @param {{gap?:number,margin?:number}} [options]
 */
export function panelCells(box,layoutId,options={}) {
  const {gap,margin}=options;
  const layout=PANEL_LAYOUTS.find(item=>item.id===layoutId);if(!layout)fail('未知的拼版布局。');
  const [x,y,w,h]=box,g=gap??Math.min(w,h)*.04,m=margin??Math.min(w,h)*.04;
  const cw=(w-m*2-g*(layout.cols-1))/layout.cols,ch=(h-m*2-g*(layout.rows-1))/layout.rows;
  if(cw<=0||ch<=0)fail('画布过小，无法拼版。');
  const cells=[];
  for(let row=0;row<layout.rows;row++)for(let col=0;col<layout.cols;col++)cells.push({x:x+m+col*(cw+g),y:y+m+row*(ch+g),width:cw,height:ch});
  return cells;
}
/** Reading order (top-to-bottom, then left-to-right) for panel placement. */
export function readingOrder(items,tolerance=.25) {
  return [...items].sort((a,b)=>{
    const rowGap=Math.min(a.box.height,b.box.height)*tolerance;
    if(Math.abs(a.box.y-b.box.y)>rowGap)return a.box.y-b.box.y;
    return a.box.x-b.box.x;
  });
}
/** Uniform scale + translation fitting `bounds` centred in `cell` (inner padding ratio). */
export function fitIntoCell(bounds,cell,padding=.04) {
  if(!(bounds.width>0&&bounds.height>0))fail('对象没有可见尺寸，无法放入面板。');
  const pw=cell.width*(1-padding*2),ph=cell.height*(1-padding*2),scale=Math.min(pw/bounds.width,ph/bounds.height);
  const cx=cell.x+cell.width/2,cy=cell.y+cell.height/2,bx=bounds.x+bounds.width/2,by=bounds.y+bounds.height/2;
  return {scale,tx:cx-bx*scale,ty:cy-by*scale};
}
export const PANEL_LABEL_ATTR='data-tuyan-panel-label';
export const PANEL_LABEL_STYLES=Object.freeze([{id:'lower',label:'a b c'},{id:'upper',label:'A B C'},{id:'paren',label:'(a) (b)'}]);
const letter=(index,upper)=>{let n=index,s='';do{s=String.fromCharCode((upper?65:97)+n%26)+s;n=Math.floor(n/26)-1;}while(n>=0);return s;};
export function panelLabelText(index,style='lower') {
  const base=letter(index,style==='upper');
  return style==='paren'?`(${base})`:base;
}
/** Next unused label index given labels already on the canvas. */
export function nextPanelIndex(existing) {
  const used=new Set(existing.map(text=>String(text).replace(/[()]/g,'').toLowerCase()));
  let i=0;while(used.has(letter(i,false)))i++;
  return i;
}
/** Adds a bold panel label (a/b/c…) with its top-left near (x, y). */
export function addPanelLabel(root,{x,y,text,fontSize,fontFamily='Arial, Helvetica, sans-serif',parent}) {
  const [vx,vy,vw,vh]=readViewBox(root);
  const size=fontSize||Math.max(12,r(Math.min(vw,vh)*.045,1));
  const node=root.ownerDocument.createElementNS(SVG_NS,'text');
  for(const [k,v] of Object.entries({x:r(x??vx+size*.6),y:r((y??vy+size*.4)+size*.82),'font-size':size,'font-weight':'700','font-family':fontFamily,fill:'#111111','text-anchor':'start',[PANEL_LABEL_ATTR]:text}))node.setAttribute(k,String(v));
  node.textContent=text;
  (parent||root).append(node);
  return node;
}
