import {SVG_NS} from './svgDocument.js';

const INLINE='data-tuyan-inline',LINE='data-tuyan-line',SCRIPT='data-tuyan-script';
const span=node=>node.ownerDocument.createElementNS(SVG_NS,'tspan');
const formula=/([_^])(?:\{([^{}\n]+)\}|([0-9]))/g;
const isOurs=node=>node?.getAttribute(INLINE)==='true'&&
  [...node.querySelectorAll('*')].every(child=>child.localName==='tspan'&&(child.hasAttribute(LINE)||child.hasAttribute(SCRIPT)));

/** A hand-authored rich tree may be edited one leaf at a time. Never replace
 * its containing text, nested runs or a textPath with flattened content. */
export function inlineOwner(node){
  if(!node||node.closest('textPath'))return null;
  const owner=node.closest('[data-tuyan-inline="true"]');
  if(isOurs(owner))return owner;
  return node.matches('text,tspan')&&!node.children.length?node:null;
}
function readLine(node){
  if(node.hasAttribute('data-tuyan-empty-line'))return '';
  return [...node.childNodes].map(run=>{
    if(run.nodeType===3)return run.nodeValue;
    const token=run.getAttribute?.(SCRIPT);
    if(!token)return run.textContent;
    const op=run.getAttribute('baseline-shift')==='sub'?'_':'^';
    return op+(token==='braced'?'{'+run.textContent+'}':run.textContent);
  }).join('');
}
export function inlineTextValue(node){
  if(!isOurs(node))return node.textContent;
  if(node.firstElementChild?.hasAttribute(LINE))return [...node.children].map(readLine).join('\n');
  return readLine(node);
}
function appendRuns(node,value){
  let cursor=0;
  for(const [token,op,braced,single] of value.matchAll(formula)){
    const start=value.indexOf(token,cursor);
    if(start>cursor)node.append(value.slice(cursor,start));
    const run=span(node);
    run.setAttribute(SCRIPT,braced?'braced':'digit');
    run.setAttribute('baseline-shift',op==='_'?'sub':'super');
    run.setAttribute('font-size','70%');
    run.textContent=braced||single;
    node.append(run);
    cursor=start+token.length;
  }
  if(cursor<value.length)node.append(value.slice(cursor));
}
export function writeInlineText(node,input){
  if(!node||inlineOwner(node)!==node)throw new Error('请双击一个独立文字片段。路径文字与混合排版会保留。');
  const value=String(input).replace(/\r\n?/g,'\n');
  if(inlineTextValue(node)===value)return;
  const lines=value.split('\n');
  node.replaceChildren();
  node.removeAttribute(INLINE);
  if(lines.length===1)appendRuns(node,value);
  else {
    const x=node.getAttribute('x')||node.closest('text')?.getAttribute('x')||'0';
    for(const [i,line] of lines.entries()){
      const row=span(node);
      row.setAttribute(LINE,'true');row.setAttribute('x',x);
      row.setAttribute('dy',i?'1.25em':'0');
      if(line)appendRuns(row,line);
      else {row.setAttribute('data-tuyan-empty-line','true');row.textContent='\u200b';}
      node.append(row);
    }
  }
  if(node.children.length)node.setAttribute(INLINE,'true');
}

export function insertScript(value,start,end,kind){
  const op=kind==='sub'?'_':'^',run=value.slice(start,end);
  return {value:value.slice(0,start)+op+'{'+run+'}'+value.slice(end),start:start+2,end:end+2};
}
