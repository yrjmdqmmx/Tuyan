// Pure 2D affine helpers for SVG transform lists. Layout-free, so they run in
// tests and workers; the live editor still measures rendered geometry itself.
/** @typedef {[number,number,number,number,number,number]} Matrix */

/** @type {Matrix} */
export const IDENTITY = [1,0,0,1,0,0];
/** @param {Matrix} m @param {Matrix} n @returns {Matrix} */
export const multiply = (m,n) => [m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]];
/** @param {Matrix} m @returns {Matrix} */
export function invert(m) {
  const det=m[0]*m[3]-m[1]*m[2];
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new Error('变换不可逆，无法换算坐标。');
  return [m[3]/det,-m[1]/det,-m[2]/det,m[0]/det,(m[2]*m[5]-m[3]*m[4])/det,(m[1]*m[4]-m[0]*m[5])/det];
}
/** @param {Matrix} m @param {number} x @param {number} y */
export const apply = (m,x,y) => ({x:m[0]*x+m[2]*y+m[4],y:m[1]*x+m[3]*y+m[5]});
export const isIdentity = (m,epsilon=1e-9) => m.every((v,i)=>Math.abs(v-IDENTITY[i])<=epsilon);
export const translate = (x,y=0) => /** @type {Matrix} */([1,0,0,1,x,y]);
export const scale = (x,y=x) => /** @type {Matrix} */([x,0,0,y,0,0]);
export function rotate(degrees,cx=0,cy=0) {
  const r=degrees*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
  return multiply(multiply(translate(cx,cy),/** @type {Matrix} */([c,s,-s,c,0,0])),translate(-cx,-cy));
}
/** Parses an SVG transform attribute into one matrix (unknown syntax throws). */
export function parseTransform(value='') {
  let result=IDENTITY;const text=String(value||'').trim();if(!text)return result;
  const pattern=/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)\s*,?\s*/gy;let consumed=0,match;
  while((match=pattern.exec(text))){
    consumed=pattern.lastIndex;
    const n=match[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if(n.some(v=>!Number.isFinite(v)))throw new Error('变换参数无效。');
    const [a=0,b,c]=n;let m;
    if(match[1]==='matrix'){if(n.length!==6)throw new Error('matrix 需要 6 个参数。');m=/** @type {Matrix} */(n);}
    else if(match[1]==='translate')m=translate(a,b??0);
    else if(match[1]==='scale')m=scale(a,b??a);
    else if(match[1]==='rotate')m=rotate(a,b??0,c??0);
    else{const t=Math.tan(a*Math.PI/180);m=match[1]==='skewX'?/** @type {Matrix} */([1,0,t,1,0,0]):/** @type {Matrix} */([1,t,0,1,0,0]);}
    result=multiply(result,m);
  }
  if(consumed!==text.length)throw new Error('暂不支持此变换写法。');
  return result;
}
export const round = (value,digits=6) => { const v=Number(value.toFixed(digits)); return Object.is(v,-0)?0:v; };
export const matrixAttribute = m => isIdentity([m[0],m[1],m[2],m[3],0,0])?`translate(${round(m[4])} ${round(m[5])})`:`matrix(${m.map(v=>round(v)).join(' ')})`;
/** Translation, rotation and axis scales, or null when the matrix skews or mirrors. */
export function decompose(m) {
  const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]),det=m[0]*m[3]-m[1]*m[2];
  if(sx<1e-12||sy<1e-12||det<=0)return null;
  if(Math.abs((m[0]*m[2]+m[1]*m[3])/(sx*sy))>1e-6)return null;
  return {sx,sy,rotation:Math.atan2(m[1],m[0])*180/Math.PI,tx:m[4],ty:m[5]};
}

// Compose a detached SVG element into its document coordinate system.
export function documentMatrix(node,root){
  let m=IDENTITY;
  for(let n=node;n&&n!==root;n=n.parentElement)m=multiply(parseTransform(n.getAttribute('transform')),m);
  return m;
}
