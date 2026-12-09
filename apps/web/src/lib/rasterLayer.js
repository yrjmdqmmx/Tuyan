// Bitmap layers: one inert data: URL <image> inside a semantic layer group.
// parseSvg already accepts embedded PNG/JPEG/WebP, so no new loader is opened.
import {SVG_NS,MAX_SVG_BYTES} from './svgDocument.js';
import {LAYER_KIND,LAYER_NAME,createSvgLayer,topLevelContent} from './svgSemanticLayers.js';
import {findSvgNode} from './svgDocument.js';

export const RASTER_TYPES=Object.freeze(['image/png','image/jpeg','image/webp']);
// The whole SVG stays under the editor's 2 MB limit with room for vectors.
export const MAX_RASTER_DATA_URL=Math.floor(MAX_SVG_BYTES*.7);
export const RASTER_PATTERN=/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i;

const u16=(b,i,little=false)=>little?b[i]|b[i+1]<<8:b[i]<<8|b[i+1];
const u32=(b,i)=>((b[i]<<24)>>>0)+(b[i+1]<<16|b[i+2]<<8|b[i+3]);
/** Pixel size from PNG / JPEG / WebP headers, without decoding the image. */
export function rasterSize(bytes) {
  const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
  if(b.length>24&&b[0]===0x89&&b[1]===0x50&&b[2]===0x4e&&b[3]===0x47)return {type:'image/png',width:u32(b,16),height:u32(b,20)};
  if(b.length>4&&b[0]===0xff&&b[1]===0xd8){
    let i=2;
    while(i+9<b.length){
      if(b[i]!==0xff){i++;continue;}
      const marker=b[i+1];
      if(marker===0xd8||marker===0x01||(marker>=0xd0&&marker<=0xd7)){i+=2;continue;}
      const length=u16(b,i+2);
      if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return {type:'image/jpeg',width:u16(b,i+7),height:u16(b,i+5)};
      i+=2+length;
    }
    return null;
  }
  const tag=(i,text)=>[...text].every((c,k)=>b[i+k]===c.charCodeAt(0));
  if(b.length>30&&tag(0,'RIFF')&&tag(8,'WEBP')){
    if(tag(12,'VP8 '))return {type:'image/webp',width:u16(b,26,true)&0x3fff,height:u16(b,28,true)&0x3fff};
    if(tag(12,'VP8L')){const [b0,b1,b2,b3]=[b[21],b[22],b[23],b[24]];return {type:'image/webp',width:1+(((b1&0x3f)<<8)|b0),height:1+(((b3&0xf)<<10)|(b2<<2)|((b1&0xc0)>>6))};}
    if(tag(12,'VP8X'))return {type:'image/webp',width:1+(b[24]|b[25]<<8|b[26]<<16),height:1+(b[27]|b[28]<<8|b[29]<<16)};
  }
  return null;
}
export function dataUrlBytes(dataUrl) {
  const base64=String(dataUrl).split(',')[1]||'';
  // Enough for JPEG files whose frame header follows large EXIF blocks.
  return Uint8Array.from(atob(base64.slice(0,262144)),c=>c.charCodeAt(0));
}
const blobToDataUrl=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error||new Error('图片读取失败。'));reader.readAsDataURL(blob);});
async function downscale(dataUrl,width,height,maxEdge,type) {
  if(typeof document==='undefined')throw new Error('图片过大，请压缩后再导入。');
  const image=new Image();image.decoding='async';image.src=dataUrl;
  await image.decode();
  let ratio=Math.min(1,maxEdge/Math.max(width,height));
  for(let attempt=0;attempt<6;attempt++){
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*ratio));canvas.height=Math.max(1,Math.round(height*ratio));
    const context=canvas.getContext('2d');if(!context)throw new Error('浏览器无法压缩图片，请压缩后再导入。');
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const next=canvas.toDataURL(type==='image/png'?'image/png':'image/webp',.86);
    if(next.length<=MAX_RASTER_DATA_URL&&RASTER_PATTERN.test(next))return {href:next,width:canvas.width,height:canvas.height};
    ratio*=.75;
  }
  throw new Error('图片压缩后仍超过画布上限，请先裁剪或降低分辨率。');
}
/** Reads a local image into an embeddable data URL, scaling it down when needed. */
export async function readRasterFile(file,{maxEdge=2400,shrink=downscale}={}) {
  if(!RASTER_TYPES.includes(file?.type))throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
  if(file.size>40*1024*1024)throw new Error('图片超过 40 MB，请先压缩。');
  const dataUrl=await blobToDataUrl(file);
  const size=rasterSize(dataUrlBytes(dataUrl));
  if(!size?.width||!size?.height)throw new Error('无法识别图片尺寸，文件可能已损坏。');
  const name=String(file.name||'图片').replace(/\.[a-z0-9]+$/i,'').slice(0,40)||'图片';
  if(dataUrl.length<=MAX_RASTER_DATA_URL&&Math.max(size.width,size.height)<=maxEdge&&RASTER_PATTERN.test(dataUrl))return {href:dataUrl,width:size.width,height:size.height,name};
  return {...await shrink(dataUrl,size.width,size.height,maxEdge,size.type),name};
}
const fmt=v=>String(Number(v.toFixed(3)));
/** Adds a bitmap as its own layer, fitted inside the canvas; returns the layer and image ids. */
export function insertRasterLayer(root,{href,width,height,name='图片',role='background',position='back',fit=.92}) {
  if(!RASTER_PATTERN.test(String(href).replace(/\s+/g,'')))throw new Error('仅支持内嵌 PNG、JPEG 或 WebP 图片。');
  if(!(width>0&&height>0))throw new Error('图片尺寸无效。');
  let [x,y,w,h]=root.getAttribute('viewBox').split(/[ ,]+/).map(Number);
  const blank=!topLevelContent(root).some(n=>n.querySelector?.('[data-tuyan-id]')||n.hasAttribute('data-tuyan-id'));
  if(blank){h=Number((w*height/width).toFixed(3));root.setAttribute('viewBox',[x,y,w,h].join(' '));fit=1;}
  const scale=Math.min(w*fit/width,h*fit/height),iw=width*scale,ih=height*scale;
  const layerId=createSvgLayer(root,{role,name,kind:'raster',position});
  const layer=findSvgNode(root,layerId);
  layer.setAttribute(LAYER_KIND,'raster');layer.setAttribute(LAYER_NAME,name.slice(0,64));
  const image=root.ownerDocument.createElementNS(SVG_NS,'image');
  let n=1;const used=new Set([...root.querySelectorAll('[data-tuyan-id]')].map(node=>node.getAttribute('data-tuyan-id')));while(used.has(`ty-image-${n}`))n++;
  const imageId=`ty-image-${n}`;
  for(const [key,value] of Object.entries({'data-tuyan-id':imageId,x:fmt(x+(w-iw)/2),y:fmt(y+(h-ih)/2),width:fmt(iw),height:fmt(ih),preserveAspectRatio:'none',href:String(href).replace(/\s+/g,'')}))image.setAttribute(key,value);
  layer.append(image);
  return {layerId,imageId};
}
