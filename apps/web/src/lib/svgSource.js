// Readable SVG source for the source drawer. Indentation is only added between
// element-only children; text content and <text> subtrees are kept verbatim so
// formatting never changes what renders.
import {parseSvg,serializeSvg} from './svgDocument.js';

const VERBATIM=new Set(['text','tspan','textPath','style','title','desc','metadata']);
const significant=node=>[...node.childNodes].some(n=>(n.nodeType===3||n.nodeType===4)&&n.nodeValue.trim());
export function formatSvgSource(svg) {
  const {root}=parseSvg(svg,{assignIds:false}),doc=root.ownerDocument;
  (function indent(node,depth) {
    if(VERBATIM.has(node.localName)||significant(node))return;
    const elements=[...node.childNodes].filter(n=>n.nodeType===1);
    if(!elements.length)return;
    for(const child of [...node.childNodes])if(child.nodeType===3)child.remove();
    for(const child of elements){node.insertBefore(doc.createTextNode(`\n${'  '.repeat(depth+1)}`),child);indent(child,depth+1);}
    node.append(doc.createTextNode(`\n${'  '.repeat(depth)}`));
  })(root,0);
  return serializeSvg(root);
}
/** Validates edited source with the canvas safety parser; returns normalised SVG. */
export function applySvgSource(text) {
  if(!String(text||'').trim())throw new Error('源码为空。');
  return parseSvg(compact(String(text))).svg;
}
// Indentation between elements is insignificant outside text; drop it so an
// unchanged, formatted source applies as the same document.
function compact(svg) {
  const {root}=parseSvg(svg,{assignIds:false});
  (function strip(node) {
    if(VERBATIM.has(node.localName))return;
    for(const child of [...node.childNodes]){
      if(child.nodeType===3&&!child.nodeValue.trim()&&!significant(node))child.remove();
      else if(child.nodeType===1)strip(child);
    }
  })(root);
  return serializeSvg(root);
}
