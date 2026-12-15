import test from 'node:test';
import assert from 'node:assert/strict';
import {findSvgNode,parseSvg,serializeSvg} from '../src/lib/svgDocument.js';
import {cachedBounds,objectId,svgIndex} from '../src/lib/svgIndex.js';
import {captureTransforms,captureEndpoint,logicalTarget} from '../src/lib/svgGraph.js';
import {anchorTargets,bindEndpoint,detachConnector,nearestAnchor,nodeAnchors,setArrowKind,setConnectorPaint,switchRoute} from '../src/lib/svgConnectors.js';
import {connectorEnds,orthogonalRoute,readConnector,reroute} from '../src/lib/svgConnectorGeometry.js';
import {translate,scale} from '../src/lib/svgMatrix.js';
import {deleteSvgObjects,duplicateSvgObjects} from '../src/lib/svgObjects.js';
import {deleteSvgLayer} from '../src/lib/svgSemanticLayers.js';
import {marqueeCandidates,selectMarquee,snapReferences} from '../src/lib/svgSelection.js';
import {applyAppearance,sampleAppearance,similarObjects} from '../src/lib/svgAppearance.js';
import {copiedObjects,copyObjects,pasteSelection,serializeSelection} from '../src/lib/svgClipboard.js';

const svg=body=>parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160">'+body+'</svg>').root;
const diagram=()=>svg(`
  <defs><marker id="tip"><path d="M0 0L9 5L0 10Z"/></marker>
    <linearGradient id="base"><stop offset="0" stop-color="#acf"/></linearGradient>
    <linearGradient id="shade" href="#base"/><clipPath id="unused"><rect width="50" height="20"/></clipPath></defs>
  <g data-tuyan-layer="shapes" data-tuyan-id="shapes">
    <rect data-tuyan-id="box" data-tuyan-node="A" data-tuyan-part="shape" x="5" y="10" width="40" height="20" id="alpha" fill="url(#shade)"/>
    <circle data-tuyan-id="dot" data-tuyan-node="A" data-tuyan-part="shape" r="3" cx="12" cy="20"/>
    <rect data-tuyan-id="next" data-tuyan-node="B" data-tuyan-part="shape" x="125" y="50" width="40" height="20"/>
  </g>
  <g data-tuyan-layer="connectors" data-tuyan-id="edges">
    <path data-tuyan-edge="E" data-tuyan-id="wire" data-tuyan-from="A" data-tuyan-to="B" data-tuyan-arrow-kind="reversible" data-tuyan-part="shaft" marker-end="url(#tip)" d="M45 20H76V60H125"/>
    <path data-tuyan-edge="E" data-tuyan-id="return" data-tuyan-from="B" data-tuyan-to="A" data-tuyan-arrow-kind="reversible" data-tuyan-part="return" marker-end="url(#tip)" d="M125 64H72V24H45"/>
  </g>
  <g data-tuyan-layer="labels" data-tuyan-id="text-layer" transform="scale(2)">
    <text data-tuyan-id="title" data-tuyan-node="A" data-tuyan-part="label">ATP</text>
    <text data-tuyan-id="end" data-tuyan-node="B" data-tuyan-part="label">ADP</text>
    <text data-tuyan-id="caption" data-tuyan-edge="E" data-tuyan-part="label">转化</text>
  </g>`);
const attr=(root,id,key)=>findSvgNode(root,id).getAttribute(key);
const ends=(root,id)=>connectorEnds(readConnector(findSvgNode(root,id)));

test('derived index walks a version once, indexes only editable objects and refreshes after structural writes',()=>{
  const root=diagram();
  let scans=0;
  const query=root.querySelectorAll.bind(root);
  root.querySelectorAll=s=>{scans++;return query(s);};
  const index=svgIndex(root);
  for(let i=0;i<500;i++)assert.equal(findSvgNode(root,'title'),index.byId.get('title'));
  assert.equal(scans,1);
  assert.equal(index.parentById.get('dot'),'shapes');
  assert.equal(index.layerById.get('title'),'text-layer');
  assert.deepEqual(index.nodeParts.get('A').shapes.map(objectId),['box','dot']);
  assert.deepEqual(index.nodeParts.get('A').labels.map(objectId),['title']);
  assert.deepEqual(index.edgeParts.get('E').shafts.map(objectId),['wire','return']);
  assert.deepEqual(index.edgeParts.get('E').labels.map(objectId),['caption']);
  assert.deepEqual(index.incidentEdges.get('B').map(objectId),['wire']);
  assert.equal(index.byId.size,11);
  assert.equal(index.xmlIds.get('base').localName,'linearGradient');
  index.byId.get('dot').remove();
  assert.equal(findSvgNode(root,'dot'),undefined);
  assert.equal(svgIndex(root).nodeParts.get('A').shapes.length,1);
  assert.equal(scans,2);
});

test('marquee snapshots and snap references reuse world boxes until geometry changes',()=>{
  const root=diagram();let measured=0;
  const measure=()=>{measured++;return {x:1,y:2,width:2,height:3};};
  const candidates=marqueeCandidates(root,measure,()=>true),count=measured;
  for(let i=0;i<50;i++)selectMarquee(candidates,{x:0,y:0,width:i,height:10});
  snapReferences(root,['box'],measure,()=>true);
  assert.equal(measured,count);
  captureTransforms(root,['box']).write(translate(1,1))(root);
  cachedBounds(svgIndex(root),findSvgNode(root,'box'),measure);
  assert.equal(measured,count+1);
});

test('cross-layer logical transforms include decoration and label, preserve a manual trunk and keep return paths attached',()=>{
  const root=diagram();
  assert.equal(logicalTarget(root,findSvgNode(root,'title')),findSvgNode(root,'box'));
  assert.equal(logicalTarget(root,findSvgNode(root,'return')),findSvgNode(root,'wire'));
  const plan=captureTransforms(root,['box','title','dot']);
  assert.equal(plan.representatives.length,1);
  plan.write(translate(40,5))(root);
  plan.write(translate(7,10))(root);
  assert.equal(attr(root,'box','transform'),'matrix(1 0 0 1 7 10)');
  assert.equal(attr(root,'dot','transform'),attr(root,'box','transform'));
  assert.equal(attr(root,'title','transform'),'matrix(1 0 0 1 3.5 5)');
  assert.equal(attr(root,'end','transform'),null);
  assert.equal(attr(root,'wire','d'),'M 52 30 L 76 30 L 76 60 L 125 60');
  assert.equal(attr(root,'return','d'),'M 125 64 L 72 64 L 72 34 L 52 34');
  assert.notEqual(attr(root,'caption','transform'),null);
  assert.deepEqual([...root.children].slice(1).map(n=>n.getAttribute('data-tuyan-layer')),['shapes','connectors','labels']);
  assert.equal(attr(root,'wire','marker-end'),'url(#tip)');
});

test('scaling and aligning two logical representatives recomputes each link once, while a label-only nudge is independent',()=>{
  const root=diagram();
  captureTransforms(root,['box']).write(scale(1.5))(root);
  assert.deepEqual(ends(root,'wire'),[67.5,30,125,60]);
  const plan=captureTransforms(root,['box','next','wire','return']);
  assert.deepEqual(plan.representatives.map(objectId),['box','next']);
  plan.write(new Map(plan.representatives.map((el,i)=>[el,translate(i?10:4,i?-30:0)])))(root);
  assert.deepEqual(ends(root,'wire'),[71.5,30,135,30]);
  assert.deepEqual(ends(root,'return'),[135,34,71.5,36]);
  const prior=attr(root,'box','transform');
  captureTransforms(root,['title']).write(translate(3,5))(root);
  assert.equal(attr(root,'box','transform'),prior);
  assert.equal(attr(root,'title','data-tuyan-node'),'A');
});

test('locked or hidden linked parts cannot be bypassed by moving or deleting an unlocked shape',()=>{
  const root=diagram();
  findSvgNode(root,'caption').setAttribute('data-tuyan-locked','true');
  assert.throws(()=>captureTransforms(root,['box']),/锁定/);
  findSvgNode(root,'text-layer').setAttribute('data-tuyan-hidden','true');
  assert.throws(()=>deleteSvgObjects(root,['box']),/隐藏/);
  assert.ok(findSvgNode(root,'box'));
});

test('four midpoint targets bind a plain shape on release, snap in screen pixels and can detach',()=>{
  const root=svg('<rect x="15" y="20" width="65" height="40"/><line x1="2" y1="30" x2="70" y2="15"/>');
  const wire=root.querySelector('line'),target=root.querySelector('rect');
  const targets=anchorTargets(root,()=>({x:15,y:20,width:65,height:40}));
  assert.deepEqual(targets[0].anchors,nodeAnchors({x:15,y:20,width:65,height:40}));
  assert.equal(targets[0].anchors.length,4);
  const near=nearestAnchor(targets,{x:82,y:38},{x:3,y:3});
  assert.equal(near.anchor.side,'right');assert.equal(near.snap,true);
  assert.equal(nearestAnchor(targets,{x:82,y:38},{x:9,y:9}).snap,false);
  captureEndpoint(root,wire,1).write(near.anchor)(root);
  assert.equal(wire.hasAttribute('data-tuyan-to'),false);
  bindEndpoint(root,wire,1,near);
  assert.equal(wire.getAttribute('data-tuyan-to'),target.getAttribute('data-tuyan-node'));
  assert.equal(wire.getAttribute('data-tuyan-to-side'),'right');
  assert.deepEqual(ends(root,objectId(wire)),[2,30,80,40]);
  detachConnector(root,wire);
  assert.equal(wire.hasAttribute('data-tuyan-to'),false);assert.equal(svgIndex(root).incidentEdges.size,0);
  assert.ok(wire.hasAttribute('data-tuyan-edge'));
});

test('orthogonal routes use one or two elbows and retain hand placed points on joint motion',()=>{
  const a={x:0,y:20},b={x:80,y:100};
  assert.deepEqual(orthogonalRoute(a,b,'bottom','left'),[a,{x:0,y:100},b]);
  assert.deepEqual(orthogonalRoute(a,b,'right','left'),[a,{x:40,y:20},{x:40,y:100},b]);
  const route={points:[a,{x:32,y:20},{x:32,y:100},b],orthogonal:true};
  assert.deepEqual(reroute(route,{x:5,y:15},{x:85,y:95}),route.points.map(p=>({x:p.x+5,y:p.y-5})));
  const root=diagram();
  switchRoute(root,findSvgNode(root,'wire'),'straight');
  assert.equal(attr(root,'wire','d'),'M 45 20 L 125 60');
  switchRoute(root,findSvgNode(root,'wire'),'orthogonal');
  assert.equal(readConnector(findSvgNode(root,'wire')).points.length,4);
});

test('all four semantic kinds survive save and re-open with local markers, dash, and a true reversible pair',()=>{
  let root=svg('<line x1="10" y1="20" x2="150" y2="20" stroke="#123456" stroke-width="2"/>');
  for(const kind of ['arrow','bidirectional','inhibition','reversible','arrow']){
    setArrowKind(root,root.querySelector('line'),kind);
    setConnectorPaint(root,root.querySelector('line'),'stroke-dasharray','8 5');
    root=parseSvg(serializeSvg(root)).root;
    const group=[...svgIndex(root).edgeParts.values()][0];
    assert.equal(group.shafts.length,kind==='reversible'?2:1);
    for(const part of group.shafts){
      assert.equal(part.getAttribute('data-tuyan-arrow-kind'),kind);
      assert.equal(part.getAttribute('stroke-dasharray'),'8 5');
      assert.equal(part.hasAttribute('marker-start'),kind==='bidirectional');
      const marker=svgIndex(root).xmlIds.get(part.getAttribute('marker-end').slice(5,-1));
      assert.equal(marker?.localName,'marker');
      assert.equal(marker.firstElementChild.getAttribute('fill'),'#123456');
      assert.equal(marker.getAttribute('data-tuyan-symbol'),kind==='bidirectional'?'arrow':kind);
    }
    if(kind==='reversible'){
      const [x1,y1,x2,y2]=connectorEnds(readConnector(group.shafts[1]));
      assert.equal(x1,150);assert.equal(x2,10);assert.notEqual(y1,20);assert.equal(y1,y2);
    }
  }
});

test('moving a single endpoint updates reversed bound references and leaves the other node untouched',()=>{
  const root=diagram(),wire=findSvgNode(root,'wire');
  captureEndpoint(root,wire,1).write({x:150,y:90})(root);
  bindEndpoint(root,wire,1,null);
  assert.deepEqual(ends(root,'wire'),[45,20,150,90]);
  assert.deepEqual(ends(root,'return'),[150,94,45,24]);
  assert.equal(attr(root,'return','data-tuyan-from'),null);
  assert.equal(attr(root,'return','data-tuyan-to'),'A');
  assert.equal(attr(root,'wire','data-tuyan-from'),'A');
  assert.equal(svgIndex(root).incidentEdges.has('B'),false);
});

test('duplicating nodes includes connected edge labels, regenerates logical ids and unbinds external ends',()=>{
  const root=diagram(),ids=duplicateSvgObjects(root,['box']);
  const graph=svgIndex(root);
  assert.equal(ids.length,6);
  const node=[...graph.nodeParts.keys()].find(k=>!['A','B'].includes(k));
  assert.equal(graph.nodeParts.get(node).all.length,3);
  assert.equal(graph.edgeParts.size,2);
  const [wire]=graph.incidentEdges.get(node);
  assert.equal(wire.getAttribute('data-tuyan-from'),node);
  assert.equal(wire.hasAttribute('data-tuyan-to'),false);
  assert.equal(graph.incidentEdges.get('B').length,1);
  assert.equal(graph.edgeParts.get(wire.getAttribute('data-tuyan-edge')).labels.length,1);
  assert.equal(graph.nodeParts.get(node).labels[0].getAttribute('transform'),'translate(6 6)');
});

test('deleting a node or an entire shape layer detaches survivors without crossing a lock',()=>{
  const root=diagram();
  deleteSvgObjects(root,['box']);
  assert.equal(findSvgNode(root,'title'),undefined);
  assert.equal(attr(root,'wire','data-tuyan-from'),null);
  assert.equal(attr(root,'wire','data-tuyan-to'),'B');
  assert.equal(attr(root,'return','data-tuyan-to'),null);
  assert.equal(attr(root,'return','data-tuyan-from'),'B');
  deleteSvgObjects(root,['wire']);
  assert.equal(svgIndex(root).edgeParts.size,0);
  const other=diagram();
  findSvgNode(other,'wire').setAttribute('data-tuyan-locked','true');
  const before=serializeSvg(other);
  assert.throws(()=>deleteSvgLayer(other,'shapes'),/锁定/);
  assert.equal(serializeSvg(other),before);
  findSvgNode(other,'wire').removeAttribute('data-tuyan-locked');
  deleteSvgLayer(other,'shapes');
  assert.equal(svgIndex(other).incidentEdges.size,0);
  assert.equal(attr(other,'title','data-tuyan-node'),null);
});

test('cross-canvas paste scopes its in-memory clipboard and imports only referenced resources with fresh XML, graph and editor ids',()=>{
  const source=diagram();
  copyObjects(source,['box','next'],'alpha');
  assert.equal(copiedObjects('beta'),null);
  const fragment=copiedObjects('alpha');
  assert.doesNotMatch(fragment,/unused|metadata/);assert.match(fragment,/id="base"/);
  const target=diagram(),before=svgIndex(target);
  const ids=pasteSelection(target,fragment);
  assert.equal(ids.length,8);
  assert.ok(ids.every(id=>!before.byId.has(id)));
  const index=svgIndex(parseSvg(serializeSvg(target)).root);
  assert.equal(index.edgeParts.size,2);
  assert.equal(index.nodeParts.size,4);
  assert.equal(index.xmlIds.size,before.xmlIds.size+4);
  const wire=index.byId.get(ids[3]);
  assert.ok(wire.matches('path'));
  assert.notEqual(wire.getAttribute('marker-end'),'url(#tip)');
  assert.ok(index.xmlIds.get(wire.getAttribute('marker-end').slice(5,-1)));
  for(const end of ['from','to']){
    const key=wire.getAttribute('data-tuyan-'+end);
    assert.ok(!['A','B'].includes(key)&&index.nodeParts.has(key));
  }
  const shape=index.byId.get(ids[0]);
  const gradient=index.xmlIds.get(shape.getAttribute('fill').slice(5,-1));
  assert.notEqual(gradient.id,'shade');
  assert.equal(index.xmlIds.get(gradient.getAttribute('href').slice(1)).localName,'linearGradient');
  assert.equal(index.layerById.get(ids[0]),'shapes');
  assert.equal(index.layerById.get(ids.at(-1)),'text-layer');
});

test('copy freezes pertinent stylesheet rules without injecting selectors or leaking unselected content',()=>{
  const source=svg('<style>.hero{stroke:#ddd} #one{fill:#abc}</style><rect class="hero" id="one"/><text>private material</text>');
  const fragment=serializeSelection(source,[objectId(source.querySelector('rect'))]);
  assert.doesNotMatch(fragment,/private material|<style/);
  const target=svg('<rect class="hero" fill="#123"/>');
  const [id]=pasteSelection(target,fragment);
  const copy=findSvgNode(target,id);
  assert.match(copy.getAttribute('style'),/fill:#abc/);
  assert.equal(target.querySelector('rect').getAttribute('fill'),'#123');
  assert.throws(()=>pasteSelection(target,fragment.replace('<rect','<rect onclick="void(0)"')),/阻止/);
});

test('format brush accepts only compatible presentation properties, keeps coordinates, links and identity, and selects like editable objects',()=>{
  const root=svg('<rect data-tuyan-id="source" x="12" fill="#abc" stroke="#111" stroke-width="3"/><circle data-tuyan-id="dest" cx="23" data-tuyan-node="B" fill="#aabbcc"/><rect data-tuyan-locked="true" fill="#abc"/><text font-size="12">x</text><text font-size="12px">y</text>');
  const src=findSvgNode(root,'source'),dest=findSvgNode(root,'dest'),before=sampleAppearance(src);
  assert.deepEqual(similarObjects(root,src,'fill'),['source','dest']);
  applyAppearance(root,dest,{...before,x:'11',cx:'5','data-tuyan-node':'C','data-tuyan-id':'new','font-family':'Arial',transform:'scale(2)'});
  assert.equal(dest.getAttribute('stroke-width'),'3');assert.equal(dest.getAttribute('fill'),'#abc');
  assert.equal(dest.getAttribute('cx'),'23');assert.equal(objectId(dest),'dest');assert.equal(dest.getAttribute('data-tuyan-node'),'B');
  assert.equal(dest.hasAttribute('font-family'),false);assert.equal(dest.hasAttribute('transform'),false);
  assert.deepEqual(similarObjects(root,src,'stroke'),['source','dest']);
  assert.equal(similarObjects(root,root.querySelector('text'),'font-size').length,2);
});

test('a selected composite panel moves its internal edge once while preserving a stationary external endpoint',()=>{
  const root=svg(`<g data-tuyan-id="panel">
    <rect data-tuyan-node="a" data-tuyan-part="shape" width="10" height="10"/>
    <rect data-tuyan-node="b" data-tuyan-part="shape" x="30" width="10" height="10"/>
    <path id="internal" data-tuyan-edge="ab" data-tuyan-from="a" data-tuyan-to="b" d="M10 5 L30 5"/>
    <text id="internal-label" data-tuyan-edge="ab" data-tuyan-part="label" x="18" y="3">internal</text>
    <line id="external" data-tuyan-edge="bc" data-tuyan-from="b" data-tuyan-to="c" x1="40" y1="5" x2="90" y2="5"/>
    <text id="external-label" data-tuyan-edge="bc" data-tuyan-part="label" x="62" y="3">external</text>
  </g><rect data-tuyan-node="c" data-tuyan-part="shape" x="90" width="10" height="10"/>`);
  captureTransforms(root,['panel']).write(translate(12,4))(root);
  assert.equal(findSvgNode(root,'panel').getAttribute('transform'),'matrix(1 0 0 1 12 4)');
  assert.equal(root.querySelector('#internal').getAttribute('d'),'M10 5 L30 5');
  assert.equal(root.querySelector('#internal-label').getAttribute('transform'),null);
  assert.deepEqual(connectorEnds(readConnector(root.querySelector('#external'))),[40,5,78,1]);
  assert.equal(root.querySelector('#external-label').getAttribute('transform'),'matrix(1 0 0 1 -6 -2)');
});

test('reversible curves preserve their cubic handles, quadratic controls and opposite arc sweep',()=>{
  const root=svg('<path id="c" stroke="#234" fill="none" d="M 0 0 C 5 10 15 10 20 0 Q 30 20 40 0 A 12 12 0 0 1 60 0"/>');
  const curve=root.querySelector('#c');
  setArrowKind(root,curve,'reversible');
  assert.equal(curve.getAttribute('d'),'M 0 0 C 5 10 15 10 20 0 Q 30 20 40 0 A 12 12 0 0 1 60 0');
  const back=root.querySelector('[data-tuyan-part="return"]');
  const {model}=readConnector(back);
  const [arc,quad,cubic]=model.subpaths[0].segments;
  assert.equal(arc.type,'A');assert.equal(arc.sweep,0);
  assert.deepEqual(quad.q,{x:30,y:23});
  assert.deepEqual(cubic.c1,{x:15,y:13});assert.deepEqual(cubic.c2,{x:5,y:13});
  captureEndpoint(root,curve,1).write({x:70,y:0})(root);
  assert.equal(readConnector(back).points[0].x,70);
  assert.equal(readConnector(curve).model.subpaths[0].segments[2].sweep,1);
  parseSvg(serializeSvg(root));
});

test('switching a curved line to straight shifts the edge label by the new midpoint in its own layer',()=>{
  const root=svg(`<g transform="translate(3 9)"><path id="curve" data-tuyan-edge="e" fill="none" d="M0 0 Q50 80 100 0"/></g>
    <g transform="scale(2)"><text id="tag" data-tuyan-edge="e" data-tuyan-part="label" x="25" y="20">annotation</text></g>`);
  switchRoute(root,root.querySelector('#curve'),'straight');
  assert.equal(root.querySelector('#tag').getAttribute('transform'),'translate(0 -20)');
  assert.equal(root.querySelector('#curve').getAttribute('d'),'M 0 0 L 100 0');
});
