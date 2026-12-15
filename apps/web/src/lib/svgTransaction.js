import {useLayoutEffect,useMemo,useRef} from 'react';
import {parseSvg} from './svgDocument.js';
import {assertSvgEditable} from './svgLayers.js';

const LOCKS='[data-tuyan-locked="true"],[data-tuyan-hidden="true"]';
const WARNING='修改数据编码几何、结构或数值标签可能导致图中数值失真，原始数据不会同步改变。允许在当前画布上修改吗？';
const STALE='画布已变化，本次结果未应用。请根据最新画布重试。';
const cosmetic=/^(?:fill|stroke|color|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|font-family|font-size|font-weight|font-style|letter-spacing|word-spacing|text-anchor|text-decoration|stop-color)$/i;

// Untrusted XML, AI and preflight output must be checked against the original
// document. Do not trust a list of claimed targets, IDs or changed attributes.
function attrs(node,geometry=false){
  const result=[];
  for(const {name,value} of node.attributes){
    if(geometry){
      if(cosmetic.test(name)||/^data-tuyan-(?:guides(?:-hidden)?|layer-name|locked)$/.test(name))continue;
      if(name==='style'){
        const rules=value.split(';').map(s=>s.trim()).filter(s=>s&&!cosmetic.test(s.split(':')[0].trim()));
        if(rules.length)result.push([name,rules]);
        continue;
      }
    }
    result.push([name,value]);
  }
  return result.sort(([a],[b])=>a.localeCompare(b));
}
function signature(node,geometry=false){
  return [node.nodeName,node.childElementCount,attrs(node,geometry),
    [...node.childNodes].map(n=>n.nodeType===1?null:n.nodeValue).filter(v=>v===null||v.trim()||node.matches('text,tspan,textPath'))];
}
function geometrySignature(root){
  return JSON.stringify([root,...root.querySelectorAll('*')].map(node=>signature(node,true)));
}
function lockSnapshot(root){
  // Include each locked subtree, the ancestors affecting its appearance and
  // any referenced resources. Visit a shared definition or ancestor just once.
  const nodes=[root,...root.querySelectorAll('*')];
  const byId=new Map(nodes.filter(n=>n.id).map(n=>[n.id,n]));
  const complete=new Set(nodes.filter(n=>n.matches(LOCKS+',style'))),included=new Set();
  function references(value){
    for(const [,id] of value.matchAll(/url\(\s*['"]?#([^\s'")]+)/gi))if(byId.has(id))complete.add(byId.get(id));
  }
  for(const node of complete){
    for(const child of node.children)complete.add(child);
    for(let p=node;p&&!included.has(p);p=p.parentElement){
      included.add(p);
      if(p.localName==='style')references(p.textContent);
      for(const attr of p.attributes){
        if(attr.localName==='href'&&attr.value.startsWith('#')){
          const source=byId.get(attr.value.slice(1));
          if(source)complete.add(source);
        }else references(attr.value);
      }
    }
  }
  const parents=new Map(),positions=new Map(),result=[];
  for(const node of nodes){
    if(!included.has(node))continue;
    parents.set(node,result.length);
    let i=0;
    for(const child of node.children)positions.set(child,i++);
    result.push([parents.get(node.parentElement),positions.get(node),
      complete.has(node)?signature(node):[node.nodeName,attrs(node)]]);
  }
  return JSON.stringify(result);
}

export function inspectSvgWrite(svg,next,ids=[],protectGeometry=true){
  const before=parseSvg(svg).root,after=parseSvg(next);
  assertSvgEditable(before,ids);
  if((before.matches(LOCKS)||before.querySelector(LOCKS))&&lockSnapshot(before)!==lockSnapshot(after.root)){
    throw Error('修改涉及已锁定或隐藏的对象，请先在图层中解锁或显示。');
  }
  const geometry=protectGeometry&&geometrySignature(before)!==geometrySignature(after.root);
  return {svg:after.svg,geometry};
}

// A fresh token even on A → B → undo to A. Long-running tools retain the
// token captured at open; the live permission check always runs at write time.
export function useSvgTransaction({svg,version,readOnly,dataProtected,geometryAllowed,onAllowGeometry,onChange}){
  const revision=useMemo(()=>({svg}),[svg,version]);
  const live=useRef(null);
  useLayoutEffect(()=>{
    live.current={revision,readOnly,dataProtected,geometryAllowed,onAllowGeometry,onChange};
    return ()=>{live.current=null;};
  });
  function check({base=revision,ids=[],geometry=false}={}){
    const state=live.current;
    if(!state||state.revision!==base)throw Error(STALE);
    if(state.readOnly)throw Error('当前画布只读，修改未应用。');
    if(ids.length)assertSvgEditable(parseSvg(base.svg).root,ids);
    if(geometry&&state.dataProtected&&!state.geometryAllowed){
      if(!state.onAllowGeometry||!window.confirm(WARNING))throw Error('数据编码几何受保护，未应用修改。');
      state.onAllowGeometry(true);
      state.geometryAllowed=true;
    }
    return state;
  }
  function commit(next,{base=revision,ids=[],geometry=false,external=false,mergeKey}={}){
    const state=check({base});
    if(next===base.svg)return next;
    if(external){
      const inspected=inspectSvgWrite(base.svg,next,ids,state.dataProtected&&!state.geometryAllowed);
      next=inspected.svg;
      geometry ||= inspected.geometry;
    }
    check({base,ids:external?[]:ids,geometry});
    if(next===base.svg)return next;
    state.onChange(next,state.geometryAllowed,{mergeKey,now:Date.now()});
    // React can batch a toolbar command and an async result in the same turn.
    // Invalidate the old token immediately, before the next layout effect.
    state.revision=null;
    return next;
  }
  return {revision,check,commit};
}
