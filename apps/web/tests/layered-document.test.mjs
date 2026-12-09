import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,changeSvg} from '../src/lib/svgDocument.js';
import {setSvgHidden,setSvgLocked} from '../src/lib/svgLayers.js';
import {LAYERED_SCHEMA_VERSION,validateLayeredDocument,assertLayeredDocument,svgToLayeredDocument,layeredDocumentToSvg} from '../src/lib/layeredDocument.js';
import {insertRasterLayer} from '../src/lib/rasterLayer.js';

const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPEG='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z';
const toPng=async href=>href.startsWith('data:image/png')?href.split(',')[1]:PNG.split(',')[1];
const figure=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 400" width="89mm" height="59.33mm">
<defs><linearGradient id="g1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#36a"/></linearGradient></defs>
<style>.lbl{font-family:Arial}</style>
<rect data-tuyan-document-background="true" width="600" height="400" fill="#ffffff"/>
<g data-tuyan-layer="background" data-tuyan-layer-kind="raster" data-tuyan-layer-name="显微图"><image x="20" y="30" width="200" height="120" preserveAspectRatio="none" href="${PNG}"/></g>
<g data-tuyan-layer="data" data-tuyan-layer-name="柱" transform="translate(5 6)" opacity="0.8"><rect id="bar" x="300" y="100" width="40" height="200" fill="url(#g1)"/></g>
<g data-tuyan-layer="labels" style="font-size:12px"><text class="lbl" x="300" y="40">标签 α<tspan dy="-4">2</tspan></text></g>
<line x1="0" y1="390" x2="600" y2="390" stroke="#000"/>
</svg>`;

// Attribute order and namespace declarations are not content; compare sorted attributes and style declarations.
function canonical(svg) {
  const {root}=parseSvg(svg,{assignIds:false});
  const walk=node=>{
    if(node.nodeType===3)return node.nodeValue.trim()||['text','tspan'].includes(node.parentElement?.localName)?node.nodeValue:'';
    const attrs=[...node.attributes].filter(a=>!a.name.startsWith('xmlns')).map(a=>[a.name,a.name==='style'?a.value.split(';').map(s=>s.trim()).filter(Boolean).sort().join(';'):a.value]).sort((a,b)=>a[0].localeCompare(b[0]));
    return `<${node.localName} ${attrs.map(([k,v])=>`${k}="${v}"`).join(' ')}>${[...node.childNodes].map(walk).join('')}</${node.localName}>`;
  };
  return walk(root);
}

test('the canvas serialises to a contract-valid LayeredFigureDocument and back without loss',async()=>{
  const source=parseSvg(figure).svg;
  const doc=await svgToLayeredDocument(source,{toPng});
  assert.equal(doc.schemaVersion,LAYERED_SCHEMA_VERSION);
  assert.equal(doc.unit,'mm');assert.equal(doc.width,89);assert.equal(doc.height,59.33);assert.equal(doc.background,'#ffffff');
  assert.deepEqual(validateLayeredDocument(doc),[]);
  assert.deepEqual(doc.layers.map(l=>[l.kind,l.semanticRole,l.zIndex]),[['raster','background',0],['svg','data',1],['text','labels',2],['svg','custom',3]]);
  const [raster,data]=doc.layers;
  assert.equal(raster.imageMimeType,'image/png');assert.equal(raster.svgContent,undefined);
  assert.ok(Math.abs(raster.width-200*89/600)<1e-6&&Math.abs(raster.x-20*89/600)<1e-6);
  assert.equal(data.opacity,.8);assert.equal(data.imageBase64,undefined);
  for(const layer of doc.layers.filter(l=>l.kind!=='raster')){
    assert.equal(layer.x,0);assert.equal(layer.width,doc.width);
    assert.ok(parseSvg(layer.svgContent,{assignIds:false}).root,'every vector layer is a standalone safe SVG');
  }
  assert.match(data.svgContent,/linearGradient/,'shared defs travel with each layer');
  const back=layeredDocumentToSvg(doc);
  assert.equal(canonical(back),canonical(source));
  // A second trip is stable.
  assert.equal(canonical(layeredDocumentToSvg(await svgToLayeredDocument(back,{toPng}))),canonical(source));
});

test('visibility, locks and layer opacity map to the contract fields and restore',async()=>{
  const p=parseSvg(figure),data=p.root.querySelector('[data-tuyan-layer="data"]').getAttribute('data-tuyan-id'),labels=p.root.querySelector('[data-tuyan-layer="labels"]').getAttribute('data-tuyan-id');
  let svg=changeSvg(p.svg,root=>setSvgHidden(root,labels,true));
  svg=changeSvg(svg,root=>setSvgLocked(root,data,true));
  const doc=await svgToLayeredDocument(svg,{toPng});
  const byRole=Object.fromEntries(doc.layers.map(l=>[l.semanticRole,l]));
  assert.equal(byRole.labels.visible,false);assert.equal(byRole.data.locked,true);
  assert.doesNotMatch(byRole.labels.svgContent,/display:\s*none/,'hidden state is a contract flag, not baked into content');
  const back=parseSvg(layeredDocumentToSvg(doc)).root;
  assert.equal(back.querySelector('[data-tuyan-layer="labels"]').getAttribute('data-tuyan-hidden'),'true');
  assert.equal(back.querySelector('[data-tuyan-layer="data"]').getAttribute('data-tuyan-locked'),'true');
  assert.equal(canonical(layeredDocumentToSvg(doc)),canonical(svg));
});

test('JPEG / WebP bitmap layers are converted to PNG for the contract',async()=>{
  const blank=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"/>').svg;
  const svg=changeSvg(blank,root=>insertRasterLayer(root,{href:JPEG,width:1,height:1,name:'照片'}));
  const seen=[];
  const doc=await svgToLayeredDocument(svg,{toPng:async href=>{seen.push(href.slice(0,15));return PNG.split(',')[1];}});
  assert.deepEqual(seen,['data:image/jpeg']);
  assert.equal(doc.layers[0].imageMimeType,'image/png');assert.equal(doc.layers[0].metadata.tuyanImageType,'image/jpeg');
  assert.deepEqual(validateLayeredDocument(doc),[]);
});

test('contract violations are reported before anything is sent',()=>{
  const layer={id:'a',name:'A',kind:'svg',visible:true,locked:false,opacity:1,x:0,y:0,width:10,height:10,zIndex:0,svgContent:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'};
  const doc={schemaVersion:1,width:10,height:10,layers:[layer]};
  assert.deepEqual(validateLayeredDocument(doc),[]);
  const bad=[
    {...doc,schemaVersion:2},
    {...doc,background:'url(#x)'},
    {...doc,layers:[{...layer,semanticRole:'chart'}]},
    {...doc,layers:[{...layer,kind:'raster',svgContent:undefined,imageBase64:'AAAA',imageMimeType:'image/jpeg'}]},
    {...doc,layers:[{...layer,imageBase64:'AAAA'}]},
    {...doc,layers:[{...layer,opacity:1.5}]},
    {...doc,layers:[layer,{...layer}]},
    {...doc,layers:Array.from({length:257},(_,i)=>({...layer,id:`l${i}`}))},
  ];
  for(const value of bad)assert.ok(validateLayeredDocument(value).length>0,JSON.stringify(value).slice(0,120));
  assert.throws(()=>assertLayeredDocument(bad[0]),/不符合契约/);
});

test('documents from other producers load through their placed geometry',()=>{
  const doc={schemaVersion:1,width:200,height:100,layers:[
    {id:'chart',name:'图表',kind:'svg',semanticRole:'data',visible:true,locked:false,opacity:.5,x:100,y:0,width:100,height:100,rotation:0,zIndex:1,svgContent:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50 50"><defs><clipPath id="c"><rect width="50" height="50"/></clipPath></defs><circle cx="25" cy="25" r="20" clip-path="url(#c)"/></svg>'},
    {id:'photo',name:'照片',kind:'raster',semanticRole:'background',visible:false,locked:false,opacity:1,x:10,y:10,width:50,height:40,rotation:15,zIndex:0,imageBase64:PNG.split(',')[1],imageMimeType:'image/png'},
  ]};
  const {root}=parseSvg(layeredDocumentToSvg(doc));
  assert.equal(root.getAttribute('viewBox'),'0 0 200 100');
  const layers=[...root.querySelectorAll('[data-tuyan-layer]')];
  assert.deepEqual(layers.map(n=>n.getAttribute('data-tuyan-layer')),['background','data'],'zIndex order');
  assert.equal(layers[0].getAttribute('data-tuyan-layer-kind'),'raster');
  assert.equal(layers[0].getAttribute('data-tuyan-hidden'),'true');
  assert.match(layers[0].querySelector('image').getAttribute('transform'),/rotate\(15/);
  assert.equal(layers[1].getAttribute('opacity'),'0.5');
  const holder=layers[1].firstElementChild;
  assert.match(holder.getAttribute('transform'),/translate\(100 0\).*scale\(2 2\)/);
  assert.equal(root.querySelector('clipPath').id,'l2-c','foreign ids are namespaced');
  assert.equal(root.querySelector('circle').getAttribute('clip-path'),'url(#l2-c)');
});
