import {physicalSize,readViewBox} from './svgCanvasSize.js';
import {documentMatrix} from './svgGraph.js';

export function printScale(root,node,widthMm,property='font-size'){
  if(!root)return null;
  const width=physicalSize(root)?.widthMm||Number(root.getAttribute('width')?.match(/^\s*([.\d]+)\s*mm\s*$/i)?.[1])||Number(widthMm);
  if(!(width>0&&Number.isFinite(width)))return null;
  let scale=1;
  if(node){
    try{
      // Use root-relative transforms: pan, zoom and display DPI must cancel.
      const parent=root.getScreenCTM?.(),local=node.getScreenCTM?.();
      const m=parent&&local?parent.inverse().multiply(local):null;
      const [a,b,c,d]=m?[m.a,m.b,m.c,m.d]:documentMatrix(node,root);
      scale=property==='font-size'?Math.hypot(c,d):Math.sqrt(Math.abs(a*d-b*c));
      if(property==='stroke-width'&&node.getAttribute('vector-effect')==='non-scaling-stroke')scale=1;
    }catch{return null;}
  }
  return width*72*scale/(25.4*readViewBox(root)[2]);
}

export function printMeasurement(value,scale,property){
  if(value==null||String(value).trim()===''||!scale)return null;
  const pt=Number(value)*scale,minimum=property==='font-size'?6:.25;
  if(!Number.isFinite(pt)||pt<0)return null;
  return {pt,minimum,low:pt+1e-8<minimum};
}
