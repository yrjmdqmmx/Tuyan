import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,changeSvg,svgHistory,historyChange,historyStep} from '../src/lib/svgDocument.js';
import {formatSvgSource,applySvgSource} from '../src/lib/svgSource.js';
import {CANVAS_PRESETS,readViewBox,setCanvasViewBox,expandToRatio,fitToContent,setPhysicalWidth,clearPhysicalSize,physicalSize,PANEL_LAYOUTS,panelCells,readingOrder,fitIntoCell,PANEL_LABEL_ATTR,panelLabelText,nextPanelIndex,addPanelLabel} from '../src/lib/svgCanvasSize.js';
import {rasterSize,dataUrlBytes,insertRasterLayer,readRasterFile,RASTER_PATTERN} from '../src/lib/rasterLayer.js';

const source=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><g id="panel"><rect width="10" height="10"/><text x="1" y="9">  两个  空格 <tspan dy="-2">2</tspan></text></g><style>.a{fill:red}</style></svg>').svg;

test('formatted source is readable and applies back to the identical document',()=>{
  const formatted=formatSvgSource(source);
  assert.match(formatted,/\n  <g id="panel"/);
  assert.match(formatted,/<text [^>]*>  两个  空格 <tspan [^>]*>2<\/tspan><\/text>/,'text whitespace is verbatim');
  assert.equal(applySvgSource(formatted),source);
  assert.equal(formatSvgSource(applySvgSource(formatted)),formatted,'formatting is stable');
});

test('edited source is validated by the safety parser and joins the undo stack',()=>{
  const edited=formatSvgSource(source).replace('width="10"','width="40"');
  const next=applySvgSource(edited);
  assert.equal(parseSvg(next).root.querySelector('rect').getAttribute('width'),'40');
  let history=historyChange(svgHistory(source),next);
  assert.equal(historyStep(history,'undo').present,source);
  assert.equal(historyStep(historyStep(history,'undo'),'redo').present,next);
  for(const bad of ['','<svg xmlns="http://www.w3.org/2000/svg"><g>','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect onclick="x()"/></svg>','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><image href="https://example.test/a.png"/></svg>'])assert.throws(()=>applySvgSource(bad),undefined,bad);
});

test('journal width presets, viewBox edits and fit-to-content crop',()=>{
  assert.deepEqual(CANVAS_PRESETS.filter(p=>p.widthMm).map(p=>p.widthMm),[89,183]);
  let svg=changeSvg(source,root=>setPhysicalWidth(root,89));
  let root=parseSvg(svg).root;
  assert.deepEqual(physicalSize(root),{widthMm:89,heightMm:66.75});
  svg=changeSvg(svg,root=>setCanvasViewBox(root,fitToContent({x:20,y:30,width:100,height:50},5)));
  root=parseSvg(svg).root;
  assert.deepEqual(readViewBox(root),[15,25,110,60]);
  assert.equal(root.getAttribute('height'),'48.55mm','physical height follows the new aspect');
  assert.deepEqual(expandToRatio([0,0,100,50],1),[0,-25,100,100]);
  assert.deepEqual(expandToRatio([0,0,100,50],4),[-50,0,200,50]);
  assert.throws(()=>fitToContent(null),/没有可见内容/);
  assert.throws(()=>changeSvg(svg,root=>setCanvasViewBox(root,[0,0,0,10])),/大于 0/);
  svg=changeSvg(svg,root=>clearPhysicalSize(root));
  assert.equal(physicalSize(parseSvg(svg).root),null);
});

test('multi-panel grids, reading order, cell fitting and auto-incrementing labels',()=>{
  assert.deepEqual(PANEL_LAYOUTS.map(l=>l.id),['1x2','2x1','2x2']);
  const cells=panelCells([0,0,200,100],'1x2',{gap:10,margin:0});
  assert.deepEqual(cells,[{x:0,y:0,width:95,height:100},{x:105,y:0,width:95,height:100}]);
  assert.equal(panelCells([0,0,100,100],'2x2').length,4);
  const items=[{id:'d',box:{x:60,y:60,width:30,height:30}},{id:'b',box:{x:60,y:2,width:30,height:30}},{id:'a',box:{x:0,y:0,width:30,height:30}},{id:'c',box:{x:0,y:61,width:30,height:30}}];
  assert.deepEqual(readingOrder(items).map(i=>i.id),['a','b','c','d']);
  const fit=fitIntoCell({x:0,y:0,width:50,height:25},{x:100,y:0,width:100,height:100},0);
  assert.deepEqual(fit,{scale:2,tx:100,ty:25});
  assert.deepEqual([0,1,2,26].map(i=>panelLabelText(i)),['a','b','c','aa']);
  assert.equal(panelLabelText(1,'upper'),'B');assert.equal(panelLabelText(2,'paren'),'(c)');
  assert.equal(nextPanelIndex(['a','(b)','D']),2);
  const svg=changeSvg(source,root=>{addPanelLabel(root,{text:'a'});addPanelLabel(root,{x:200,y:10,text:'b'});});
  const labels=[...parseSvg(svg).root.querySelectorAll(`[${PANEL_LABEL_ATTR}]`)];
  assert.deepEqual(labels.map(n=>n.textContent),['a','b']);
  assert.equal(labels[0].getAttribute('font-weight'),'700');
});

const PNG_1x1='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngHeader=(w,h)=>{const b=new Uint8Array(33);b.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52]);new DataView(b.buffer).setUint32(16,w);new DataView(b.buffer).setUint32(20,h);return b;};

test('bitmap sizes are read from PNG, JPEG and WebP headers',()=>{
  assert.deepEqual(rasterSize(pngHeader(640,480)),{type:'image/png',width:640,height:480});
  assert.deepEqual(rasterSize(dataUrlBytes(PNG_1x1)),{type:'image/png',width:1,height:1});
  const jpeg=new Uint8Array([0xff,0xd8,0xff,0xe0,0,4,0,0,0xff,0xc0,0,17,8,0x01,0xe0,0x02,0x80,3,0,0,0,0,0,0]);
  assert.deepEqual(rasterSize(jpeg),{type:'image/jpeg',width:640,height:480});
  const webp=new Uint8Array(40);[...'RIFF'].forEach((c,i)=>webp[i]=c.charCodeAt(0));[...'WEBPVP8X'].forEach((c,i)=>webp[8+i]=c.charCodeAt(0));webp.set([0x7f,0x02,0x00,0xdf,0x01,0x00],24);
  assert.deepEqual(rasterSize(webp),{type:'image/webp',width:640,height:480});
  assert.equal(rasterSize(new Uint8Array([1,2,3])),null);
});

test('imported bitmaps become their own background layer without warnings',async()=>{
  const blank=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"><rect width="10" height="10"/></svg>').svg;
  let ids;
  const svg=changeSvg(blank,root=>{ids=insertRasterLayer(root,{href:PNG_1x1,width:400,height:200,name:'电镜照片'});});
  const root=parseSvg(svg).root,layer=root.querySelector('[data-tuyan-layer-kind="raster"]');
  assert.equal(layer.getAttribute('data-tuyan-layer'),'background');
  assert.equal(layer.getAttribute('data-tuyan-layer-name'),'电镜照片');
  assert.equal(root.firstElementChild,layer,'bitmap goes behind existing vectors');
  const image=layer.querySelector('image');
  assert.equal(image.getAttribute('data-tuyan-id'),ids.imageId);
  assert.equal(Number(image.getAttribute('width'))/Number(image.getAttribute('height')),2);
  // A blank canvas adopts the image's aspect ratio.
  const empty=changeSvg(parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"/>').svg,root=>insertRasterLayer(root,{href:PNG_1x1,width:400,height:200}));
  assert.equal(parseSvg(empty).root.getAttribute('viewBox'),'0 0 1200 600');
  assert.throws(()=>changeSvg(blank,root=>insertRasterLayer(root,{href:'https://example.test/a.png',width:1,height:1})),/仅支持内嵌/);
  globalThis.FileReader=window.FileReader;
  const file=new window.File([Uint8Array.from(atob(PNG_1x1.split(',')[1]),c=>c.charCodeAt(0))],'cells.png',{type:'image/png'});
  const read=await readRasterFile(file);
  assert.equal(read.name,'cells');assert.equal(read.width,1);assert.ok(RASTER_PATTERN.test(read.href));
  await assert.rejects(readRasterFile(new window.File(['x'],'a.gif',{type:'image/gif'})),/PNG、JPEG 或 WebP/);
  const big=await readRasterFile(file,{maxEdge:0.5,shrink:async(url,w,h,edge,type)=>({href:url,width:7,height:7,type})});
  assert.equal(big.width,7,'oversized images go through the downscaler');
});
