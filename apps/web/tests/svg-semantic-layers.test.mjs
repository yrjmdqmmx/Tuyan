import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,changeSvg,findSvgNode,selectionOwner} from '../src/lib/svgDocument.js';
import {setSvgHidden,setSvgLocked} from '../src/lib/svgLayers.js';
import {LAYER_ROLES,listSvgLayers,createSvgLayer,renameSvgLayer,setSvgLayerRole,setSvgLayerOpacity,deleteSvgLayer,moveSvgLayer,svgLayerMemberIds,moveObjectsToLayer,recolorSvgLayer,applyPaletteToLayer,setSvgLayerTypography,organizeSvgLayers,inferSvgLayerRole,insertionLayer,placeInLayer,topLevelContent} from '../src/lib/svgSemanticLayers.js';
import {marqueeSelection} from '../src/lib/svgSelection.js';
import {parseTransform,apply} from '../src/lib/svgMatrix.js';

const wrap=content=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${content}</svg>`;
const layered=wrap(`<rect data-tuyan-document-background="true" width="400" height="300" fill="#fff"/>
<g data-tuyan-layer="axes" data-tuyan-layer-name="坐标轴"><line id="x-axis" x1="20" y1="280" x2="380" y2="280" stroke="#222"/></g>
<g data-tuyan-layer="data" transform="translate(10 20)" fill="#3366aa"><rect id="bar-a" x="40" y="100" width="30" height="160"/><rect id="bar-b" x="90" y="140" width="30" height="120" fill="#aa3333"/><circle id="dot" cx="200" cy="80" r="6" fill="none" stroke="#335"/></g>
<g data-tuyan-layer="labels"><text id="title" x="20" y="24" font-size="14">图题</text></g>`);
const idOf=(root,selector)=>root.querySelector(selector).getAttribute('data-tuyan-id');
const layerId=(root,role)=>root.querySelector(`[data-tuyan-layer="${role}"]`).getAttribute('data-tuyan-id');

test('the nine scientific roles are fixed and listed front-first with names, kind, state and counts',()=>{
  assert.deepEqual(LAYER_ROLES.map(r=>r.id),['background','axes','data','shapes','connectors','labels','annotations','panel','custom']);
  const {root}=parseSvg(layered);
  const layers=listSvgLayers(root);
  assert.deepEqual(layers.map(l=>l.role),['labels','data','axes']);
  assert.equal(layers.find(l=>l.role==='axes').name,'坐标轴');
  assert.equal(layers.find(l=>l.role==='data').name,'数据');
  assert.equal(layers.find(l=>l.role==='data').count,3);
  assert.equal(layers[0].kind,'vector');
  assert.ok(!topLevelContent(root).some(n=>n.hasAttribute('data-tuyan-document-background')));
});

test('create, rename, retype, opacity and z-order edits survive a parse round trip',()=>{
  let svg=parseSvg(layered).svg,created;
  svg=changeSvg(svg,root=>{created=createSvgLayer(root,{role:'annotations',position:'front'});});
  svg=changeSvg(svg,root=>renameSvgLayer(root,created,'显著性标注'));
  svg=changeSvg(svg,root=>setSvgLayerOpacity(root,created,.456));
  let root=parseSvg(svg).root,info=listSvgLayers(root)[0];
  assert.equal(info.id,created);assert.equal(info.name,'显著性标注');assert.equal(info.role,'annotations');assert.equal(info.opacity,.46);
  svg=changeSvg(svg,root=>setSvgLayerOpacity(root,created,1));
  assert.equal(findSvgNode(parseSvg(svg).root,created).hasAttribute('opacity'),false);
  svg=changeSvg(svg,root=>setSvgLayerRole(root,created,'panel'));
  assert.equal(listSvgLayers(parseSvg(svg).root)[0].role,'panel');
  assert.throws(()=>changeSvg(svg,root=>setSvgLayerRole(root,created,'unknown')));
  svg=changeSvg(svg,root=>moveSvgLayer(root,created,'back'));
  root=parseSvg(svg).root;assert.equal(listSvgLayers(root).at(-1).id,created);
  svg=changeSvg(svg,root=>moveSvgLayer(root,created,'forward'));
  assert.equal(listSvgLayers(parseSvg(svg).root).at(-2).id,created);
  assert.throws(()=>changeSvg(svg,root=>renameSvgLayer(root,'missing','x')),/图层已不在/);
});

test('hidden and locked layers keep their state, block edits and protect deletion',()=>{
  const p=parseSvg(layered),data=layerId(p.root,'data');
  let svg=changeSvg(p.svg,root=>setSvgHidden(root,data,true));
  let info=listSvgLayers(parseSvg(svg).root).find(l=>l.id===data);
  assert.equal(info.hidden,true);
  assert.throws(()=>changeSvg(svg,root=>recolorSvgLayer(root,data,{fill:'#000'})));
  svg=changeSvg(svg,root=>setSvgHidden(root,data,false));
  svg=changeSvg(svg,root=>setSvgLocked(root,data,true));
  info=listSvgLayers(parseSvg(svg).root).find(l=>l.id===data);
  assert.equal(info.locked,true);
  assert.throws(()=>changeSvg(svg,root=>deleteSvgLayer(root,data)),/锁定/);
  assert.throws(()=>changeSvg(svg,root=>setSvgLayerTypography(root,data,{fontSize:12})));
  svg=changeSvg(svg,root=>setSvgLocked(root,data,false));
  const removed=changeSvg(svg,root=>deleteSvgLayer(root,data));
  assert.equal(parseSvg(removed).root.querySelector('#bar-a'),null);
  // The undo stack restores the exact previous document.
  assert.ok(parseSvg(svg).root.querySelector('#bar-a'));
});

test('moving objects between layers keeps painted position and inherited paint',()=>{
  const p=parseSvg(layered),labels=layerId(p.root,'labels'),bar=idOf(p.root,'#bar-a');
  const next=changeSvg(p.svg,root=>moveObjectsToLayer(root,[bar],labels));
  const root=parseSvg(next).root,node=root.querySelector('#bar-a');
  assert.equal(node.parentElement.getAttribute('data-tuyan-layer'),'labels');
  // translate(10 20) from the old layer is baked into the object.
  const m=parseTransform(node.getAttribute('transform'));
  assert.deepEqual(apply(m,40,100),{x:50,y:120});
  assert.equal(node.getAttribute('fill')||node.style.getPropertyValue('fill'),'#3366aa');
  assert.throws(()=>changeSvg(p.svg,root=>moveObjectsToLayer(root,[bar],'missing')));
});

test('moving into raster, locked or hidden layers is refused',()=>{
  const raster=wrap(`<g data-tuyan-layer="background" data-tuyan-layer-kind="raster"><image width="10" height="10" href="data:image/png;base64,iVBORw0KGgo="/></g><g data-tuyan-layer="data"><rect id="r" width="5" height="5"/></g>`);
  const p=parseSvg(raster),bg=layerId(p.root,'background'),r=idOf(p.root,'#r');
  assert.throws(()=>changeSvg(p.svg,root=>moveObjectsToLayer(root,[r],bg)),/位图层/);
  const locked=changeSvg(p.svg,root=>{root.querySelector('[data-tuyan-layer="background"]').removeAttribute('data-tuyan-layer-kind');setSvgLocked(root,bg,true);});
  assert.throws(()=>changeSvg(locked,root=>moveObjectsToLayer(root,[r],bg)));
});

test('whole-layer recolour, journal palette per series and unified typography',()=>{
  const p=parseSvg(layered),data=layerId(p.root,'data'),labels=layerId(p.root,'labels');
  let svg=changeSvg(p.svg,root=>recolorSvgLayer(root,data,{fill:'#111111'}));
  let root=parseSvg(svg).root;
  assert.equal(root.querySelector('#bar-b').getAttribute('fill'),'#111111');
  assert.equal(root.querySelector('#dot').getAttribute('fill'),'none','none paint stays none');
  svg=changeSvg(p.svg,root=>applyPaletteToLayer(root,data,['#e64b35','#4dbbd5','#00a087']));
  root=parseSvg(svg).root;
  assert.equal(root.querySelector('#bar-a').getAttribute('fill'),'#e64b35');
  assert.equal(root.querySelector('#bar-b').getAttribute('fill'),'#4dbbd5');
  assert.equal(root.querySelector('#dot').getAttribute('stroke'),'#00a087','stroke-only series use the stroke');
  svg=changeSvg(p.svg,root=>setSvgLayerTypography(root,labels,{fontSize:9,fontFamily:'Arial'}));
  const title=parseSvg(svg).root.querySelector('#title');
  assert.equal(title.getAttribute('font-size')||title.style.getPropertyValue('font-size'),'9');
  assert.match(title.getAttribute('font-family')||title.style.getPropertyValue('font-family'),/Arial/);
  assert.throws(()=>changeSvg(p.svg,root=>setSvgLayerTypography(root,labels,{fontSize:0})));
  assert.deepEqual(svgLayerMemberIds(p.root,data),['bar-a','bar-b','dot'].map(id=>idOf(p.root,`#${id}`)));
});

test('unannotated groups and loose top-level objects organise into inferred layers',()=>{
  const plain=wrap(`<g id="axes_1"><line x1="0" y1="0" x2="10" y2="0" stroke="#000"/></g><g id="legend_1"><text x="1" y="1">图例</text></g><rect width="10" height="10"/><circle r="3"/><text x="5" y="5">a</text>`);
  const p=parseSvg(plain);
  assert.equal(listSvgLayers(p.root).length,0);
  let count;const svg=changeSvg(p.svg,root=>{count=organizeSvgLayers(root);});
  assert.equal(count,3);
  const root=parseSvg(svg).root,layers=listSvgLayers(root);
  assert.equal(layers.length,3);
  assert.equal(root.querySelector('#axes_1').getAttribute('data-tuyan-layer'),'axes');
  assert.equal(root.querySelector('#legend_1').getAttribute('data-tuyan-layer'),'annotations');
  assert.ok(topLevelContent(root).every(n=>n.hasAttribute('data-tuyan-layer')));
  assert.equal(inferSvgLayerRole([root.querySelector('text')]),'labels');
});

test('new objects join the selected or active layer, and selection stops at a layer',()=>{
  const p=parseSvg(layered),data=layerId(p.root,'data'),bar=idOf(p.root,'#bar-a');
  assert.equal(insertionLayer(p.root,{selectedId:bar}).getAttribute('data-tuyan-id'),data);
  assert.equal(insertionLayer(p.root,{activeLayerId:layerId(p.root,'labels')}).getAttribute('data-tuyan-layer'),'labels');
  assert.equal(insertionLayer(p.root,{}),null);
  const next=changeSvg(p.svg,root=>{const node=root.ownerDocument.createElementNS('http://www.w3.org/2000/svg','circle');node.setAttribute('data-tuyan-id','new-dot');node.setAttribute('cx','50');node.setAttribute('cy','50');node.setAttribute('r','2');root.append(node);placeInLayer(root,'new-dot',insertionLayer(root,{selectedId:bar}));});
  const placed=findSvgNode(parseSvg(next).root,'new-dot');
  assert.equal(placed.parentElement.getAttribute('data-tuyan-layer'),'data');
  assert.deepEqual(apply(parseTransform(placed.getAttribute('transform')),50,50),{x:40,y:30},'world position is unchanged');
  assert.equal(selectionOwner(p.root,p.root.querySelector('#bar-a')).getAttribute('id'),'bar-a');
  const all=marqueeSelection(p.root,{x:-1000,y:-1000,width:3000,height:3000},()=>({x:0,y:0,width:1,height:1}));
  assert.ok(!all.includes(data),'marquee never selects a whole layer group');
});
