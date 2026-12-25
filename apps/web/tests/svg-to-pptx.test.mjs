import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { exportSvgToPptx } from '../src/lib/svgToPptx.js';
import { renderInfographic } from '../src/infographic/render.js';
import { templates } from '../src/infographic/templates.js';

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const wrap = body => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 400 200" width="101.6mm">'+body+'</svg>';
const notes='图 1 处理组与对照组。\nFigure 1. Treatment & control.';
async function unzip(result) {
  assert.equal(result.blob.size,result.bytes.byteLength);
  const zip=await JSZip.loadAsync(await result.blob.arrayBuffer());
  async function xml(path) {
    const contents=await zip.file('ppt/'+path+'.xml').async('string');
    assert.doesNotMatch(contents,/NaN|Infinity/);
    assert.equal(new window.DOMParser().parseFromString(contents,'application/xml').querySelector('parsererror'),null);
    return contents;
  }
  return {slide:await xml('slides/slide1'),notes:await xml('notesSlides/notesSlide1'),presentation:await xml('presentation')};
}

test('vector shapes, arrows, runs, paths and notes are native, only the shadow layer becomes a picture in paint order',async()=>{
  const svg=wrap('<defs><filter id="shadow"><feGaussianBlur stdDeviation="1"/></filter></defs>'+
    '<g data-tuyan-layer-name="样本" transform="translate(10,20)" color="#a2c" opacity=".5">'+
    '<rect width="90" height="40" rx="10" fill="currentColor"/><circle cx="130" cy="40" r="12" fill="navy"/>'+
    '<line x1="80" x2="170" y1="45" y2="45" data-tuyan-arrow-kind="arrow" style="stroke:rgb(1,2,3);stroke-width:2;stroke-dasharray:5 3"/>'+
    '<text x="8" y="24" font-size="16">中文标签<tspan baseline-shift="super" font-weight="bold">2</tspan></text>'+
    '<g filter="url(#shadow)"><rect x="200" y="25" width="40" height="20" fill="orange"/></g>'+
    '<text x="10" y="100">English label</text><path d="M0 30h20v5Q60 90 100 45C120 80 130 80 140 40" fill="none" stroke="blue"/></g>');
  const calls=[];
  const result=await exportSvgToPptx(svg,{speakerNotes:notes,rasterizeSubtree:entry=>{calls.push(entry);return png;}});
  assert.deepEqual(result.stats,{nativeShapes:2,editableTexts:2,connectors:1,customPaths:1,embeddedImages:0,rasterFallbacks:1});
  assert.equal(result.widthMm,101.6);
  assert.equal(result.heightMm,50.8);
  assert.match(result.warnings[0],/样本.*300 DPI/);
  assert.equal(calls.length,1);
  assert.equal(calls[0].dpi,300);
  assert.equal(calls[0].width,144);
  assert.match(calls[0].svg,/id="shadow"/);
  assert.match(calls[0].svg,/orange/);
  assert.doesNotMatch(calls[0].svg,/中文标签|English label|<circle/);
  const xml=await unzip(result);
  assert.match(xml.slide,/<a:prstGeom prst="roundRect"/);
  assert.match(xml.slide,/<a:prstGeom prst="ellipse"/);
  assert.match(xml.slide,/<a:tailEnd type="triangle"\/>/);
  assert.match(xml.slide,/<a:t>中文标签<\/a:t>.*<p:pic>.*<a:t>English label<\/a:t>/s);
  assert.match(xml.slide,/baseline="30000"/);
  assert.match(xml.slide,/sz="1152"/);
  assert.match(xml.slide,/AA22CC.*alpha val="50000"/s);
  assert.match(xml.slide,/000080/);
  assert.match(xml.slide,/010203.*prstDash val="dash"/s);
  assert.match(xml.slide,/<a:custGeom>.*<a:quadBezTo>.*<a:cubicBezTo>/s);
  assert.equal(xml.slide.match(/<p:pic>/g).length,1);
  assert.match(xml.notes,/图 1 处理组与对照组。/);
  assert.match(xml.notes,/Figure 1\. Treatment &amp; control\./);
});

test('actual AntV cards, heading and icon vertices remain editable in PowerPoint',async()=>{
  const spec=templates[0].spec;
  const result=await exportSvgToPptx(renderInfographic(spec),{speakerNotes:notes});
  const xml=await unzip(result);
  assert.equal(result.stats.rasterFallbacks,0);
  assert.ok(result.stats.nativeShapes>=8 && result.stats.editableTexts>=6 && result.stats.customPaths>0);
  assert.match(xml.slide,/prst="roundRect"/);
  assert.match(xml.slide,/prst="ellipse"/);
  assert.match(xml.slide,/<a:custGeom>/);
  assert.doesNotMatch(xml.slide,/<p:pic>/);
  for (const label of [spec.title,...spec.items.map(item=>item.label)]) {
    assert.ok(xml.slide.includes('<a:t>'+label+'</a:t>'),label);
    assert.ok(xml.slide.includes('name="'+label) || xml.slide.includes(' · '+label+'"'),label);
  }
  assert.match(xml.notes,/Figure 1/);
});

test('mirrors, rotations, skew, arcs, local markers, bitmap and aspect ratios survive conversion', async()=>{
  const svg=wrap('<defs><marker id="triangle"><path d="M0 0L5 3L0 6Z"/></marker></defs>'+
    '<ellipse cx="30" cy="30" rx="14" ry="5" transform="rotate(30 30 30)"/>'+
    '<rect width="40" height="20" transform="skewX(20)"/>'+
    '<polyline stroke="red" points="70,60 20,15" data-tuyan-arrow-kind="bidirectional"/>'+
    '<path d="M10 40a8 6 0 0 0 40 20" transform="matrix(1 0 0 1 4 7)" stroke="green" marker-end="url(#triangle)"/>'+
    '<image width="20" height="20" href="'+png+'"/><text y="60">Ca<tspan dy="3">2</tspan></text>');
  const result=await exportSvgToPptx(svg,{slideLayout:'16:9'});
  assert.equal(result.stats.embeddedImages,1);
  assert.equal(result.stats.customPaths,2);
  const xml=await unzip(result);
  assert.match(xml.presentation,/<p:sldSz cx="3657600" cy="2057400"/);
  assert.match(xml.slide,/rot="1800000"/);
  assert.match(xml.slide,/flipH="1"/);
  assert.match(xml.slide,/baseline="-40000"/);
  assert.match(xml.slide,/<a:headEnd type="triangle"/);
  assert.equal(xml.slide.match(/<a:tailEnd type="triangle"/g).length,2);
});

test('rejects malformed or active SVG and external resources before rasterization',async()=>{
  for (const unsafe of ['<script/>','<g onclick="x()"/>','<image href="https://example.org/x.png"/>','<path fill="url(https://example.org/)"/>','<text>','<foreignObject><script/></foreignObject>'])
    await assert.rejects(exportSvgToPptx(wrap(unsafe)));
});

test('isolates masks, patterns, complex gradients, HTML and non-rectangular clips, keeping chart marks editable',async()=>{
  const svg=wrap('<defs><mask id="mask"><rect width="50" height="50" fill="white"/></mask>'+
    '<pattern id="hatch" width="5" height="5"><circle r="2"/></pattern>'+
    '<linearGradient id="gradient"><stop stop-color="red"/><stop offset=".5" stop-color="green"/><stop offset="1" stop-color="blue"/></linearGradient>'+
    '<clipPath id="round"><circle cx="5" cy="5" r="5"/></clipPath><clipPath id="plot"><rect width="80" height="80"/></clipPath></defs>'+
    '<g clip-path="url(#plot)"><rect x="10" y="10" width="20" height="20"/></g>'+
    '<text y="30">Native</text><rect width="20" height="20" mask="url(#mask)"/>'+
    '<rect width="20" height="20" fill="url(#hatch)"/><rect width="20" height="20" fill="url(#gradient)"/>'+
    '<rect width="20" height="20" clip-path="url(#round)"/>'+
    '<foreignObject width="40" height="20"><div xmlns="http://www.w3.org/1999/xhtml">HTML</div></foreignObject>'+
    '<path stroke-linecap="round" stroke="#abc" stroke-width="2" d="M3 4v.01"/>');
  const result=await exportSvgToPptx(svg,{rasterizeSubtree:({svg})=>{
    assert.doesNotMatch(svg,/Native/);
    return png;
  }});
  assert.equal(result.stats.rasterFallbacks,5);
  assert.equal(result.stats.nativeShapes,2);
  assert.equal(result.stats.editableTexts,1);
  const {slide}=await unzip(result);
  assert.match(slide,/prst="ellipse"/);
  assert.match(slide,/<a:t>Native<\/a:t>/);
});
