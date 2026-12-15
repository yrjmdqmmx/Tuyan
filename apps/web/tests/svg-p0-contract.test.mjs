import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MAX_SVG_BYTES,changeSvg,findSvgNode,parseSvg,selectionOwner,setSvgAttribute} from '../src/lib/svgDocument.js';
import {addSvgObject} from '../src/lib/svgObjects.js';
import {insertFormula,FORMULA_SIZE} from '../src/lib/latexToSvg.js';
import {setSvgLayerTypography,svgLayerMemberIds} from '../src/lib/svgSemanticLayers.js';
import {setTextSizes} from '../src/lib/svgTypography.js';
import {inspectSvgWrite} from '../src/lib/svgTransaction.js';
import {layeredDocumentToSvg,svgToLayeredDocument} from '../src/lib/layeredDocument.js';
import {patchTargets,rasterLayerPng,replaceRasterLayer} from '../src/workspace/workspaceFigureTools.js';

const wrap=(inside,extra='')=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" '+extra+'>'+inside+'</svg>';
const id=node=>node.getAttribute('data-tuyan-id');
const layer=(key,content,extra={})=>({id:key,name:key,kind:'svg',semanticRole:'data',visible:true,locked:false,
  x:0,y:0,width:200,height:100,zIndex:0,opacity:1,svgContent:wrap(content),...extra});
const doc=layers=>({schemaVersion:1,width:200,height:100,unit:'px',layers});

test('all nine native objects use clean paint attributes, with one real end marker on an arrow',()=>{
  const {root}=parseSvg(wrap(''));
  for(const kind of ['text','rect','roundrect','ellipse','circle','line','arrow','curve','arc']){
    const node=findSvgNode(root,addSvgObject(root,kind));
    for(const name of ['clip-path','mask','opacity','fill-opacity','stroke-opacity','marker-start','marker-mid','marker-end']){
      if(kind==='arrow'&&name==='marker-end')assert.match(node.getAttribute(name),/^url\(#/);
      else assert.equal(node.hasAttribute(name),false,kind+' '+name);
    }
    assert.doesNotMatch(node.getAttribute('style')||'',/!important|marker-|mask|opacity|clip-path/);
  }
});

test('presentation attributes only override matching style rules, retaining priority where required',()=>{
  const {root}=parseSvg(wrap('<style>.hot { fill:red !important } rect {stroke:orange}</style><rect class="hot"/><circle/><path style="opacity:0.3 !important; fill:yellow"/>'));
  const [rect,circle,path]=root.querySelectorAll('rect,circle,path');
  for(const node of [rect,circle,path])setSvgAttribute(node,'fill','#005577');
  assert.equal(rect.style.getPropertyPriority('fill'),'important');
  setSvgAttribute(rect,'stroke','blue');
  assert.equal(rect.style.stroke,'blue');
  assert.equal(rect.style.getPropertyPriority('stroke'),'');
  assert.equal(circle.hasAttribute('style'),false);
  assert.equal(circle.getAttribute('fill'),'#005577');
  assert.equal(path.style.fill,'rgb(0, 85, 119)');
  setSvgAttribute(path,'opacity',.8);
  assert.equal(path.style.opacity,'0.8');
  assert.equal(path.style.getPropertyPriority('opacity'),'important');
});

test('inline font and marker shorthands keep their priority across an edit and reload',()=>{
  const svg=wrap('<defs><marker id="arrow"/></defs><path style="marker:url(#arrow) !important"/><text style="font:italic 18px serif !important">x</text>');
  const edited=changeSvg(svg,root=>{
    setSvgAttribute(root.querySelector('path'),'marker-start','none');
    setSvgAttribute(root.querySelector('text'),'font-size',24);
  });
  const {root}=parseSvg(edited),text=root.querySelector('text'),path=root.querySelector('path');
  assert.equal(text.style.fontSize,'24px');
  assert.equal(text.style.fontStyle,'italic');
  assert.equal(text.style.getPropertyPriority('font-size'),'important');
  assert.equal(path.style.getPropertyValue('marker-start'),'none');
  assert.equal(path.style.getPropertyPriority('marker-start'),'important');
  assert.match(path.style.getPropertyValue('marker'),/#arrow/);
});

test('the UTF-8 editing ceiling covers generated IDs and the returned document always reparses',()=>{
  const head=wrap('<desc>图</desc><rect/>');
  const bytes=new TextEncoder().encode(head).length;
  const near=head.replace('图','图'+'a'.repeat(MAX_SVG_BYTES-bytes));
  assert.throws(()=>parseSvg(near),/补齐对象标识.*2 MiB.*5 MiB/);
  const accepted=parseSvg(near.replace('a'.repeat(64),'')).svg;
  assert.equal(parseSvg(accepted).svg,accepted);
  assert.throws(()=>parseSvg(near+' '),/2 MiB.*5 MiB/);
});

test('semantic layers accept bare and legacy fragments, preserve cross-layer use references and reject broken ones',async()=>{
  const groups=[layer('objects','<g id="marks" data-tuyan-layer="data" transform="translate(3 4)"><rect id="bar"/><circle id="point"/></g>'),
    layer('refs','<use href="#bar"/><use href="#point"/>',{zIndex:1})];
  for(const width of [200,150]){
    const svg=layeredDocumentToSvg(doc([{...groups[0],width},groups[1]]));
    const root=parseSvg(svg).root,first=root.firstElementChild;
    assert.equal(root.querySelectorAll('[data-tuyan-layer]').length,2);
    assert.equal(first.querySelector('[data-tuyan-layer]'),null);
    const nodes=[...first.querySelectorAll('rect,circle')];
    assert.deepEqual(svgLayerMemberIds(root,id(first)),nodes.map(id));
    nodes.forEach((n,i)=>{
      assert.equal(selectionOwner(root,n),n);
      assert.equal(root.querySelectorAll('use')[i].getAttribute('href'),'#'+n.id);
    });
    const again=parseSvg(layeredDocumentToSvg(await svgToLayeredDocument(svg))).root;
    assert.equal(selectionOwner(again,again.querySelector('circle')).localName,'circle');
  }
  assert.throws(()=>layeredDocumentToSvg(doc([groups[1]])),/引用/);
  assert.throws(()=>layeredDocumentToSvg(doc([layer('one','<use id="foo" href="#bar"/>'),layer('two','<use id="bar" href="#foo"/>')])),/引用循环/);
  const locked=parseSvg(layeredDocumentToSvg(doc([{...groups[0],visible:false,locked:true}]))).root.firstElementChild;
  assert.equal(locked.getAttribute('data-tuyan-hidden'),'true');
  assert.equal(locked.getAttribute('data-tuyan-locked'),'true');
});

test('bulk typography reflows a formula once and preserves its anchor, identity and index proportions',()=>{
  const source=parseSvg(wrap('<g data-tuyan-layer="labels"><text font-size="11">reference</text></g>'));
  const lid=id(source.root.firstElementChild);
  const svg=changeSvg(source.svg,root=>{const n=insertFormula(root,'x_i^2',{size:20,parent:root.firstElementChild});n.id='math';});
  const formula=root=>root.querySelector('#math'),before=formula(parseSvg(svg).root);
  const next=changeSvg(svg,root=>setSvgLayerTypography(root,lid,{fontSize:40}));
  const root=parseSvg(next).root,after=formula(root);
  assert.equal(id(after),id(before));assert.equal(after.getAttribute('transform'),before.getAttribute('transform'));
  assert.equal(after.getAttribute(FORMULA_SIZE),'40');
  const sizes=node=>[...node.querySelectorAll('text')].map(n=>Number(n.getAttribute('font-size')));
  assert.ok(new Set(sizes(after)).size>1);
  assert.deepEqual(sizes(after),sizes(before).map(n=>n*2));
  assert.deepEqual([...after.children].map(id),[...before.children].map(id));
  assert.equal(root.querySelector('text').getAttribute('font-size'),'40');
});

test('deep glyph selection respects sibling locks and preserves glyph styling during reflow',()=>{
  const {root}=parseSvg(wrap('<style>.base {font-size:10px !important}</style>'));
  const formula=insertFormula(root,'x_i',{size:20});
  const [base,index]=formula.querySelectorAll('text');
  base.setAttribute('class','base');
  base.setAttribute('fill','#902010');
  index.setAttribute('data-tuyan-locked','true');
  assert.throws(()=>setTextSizes([base],30),/锁定/);
  assert.equal(formula.getAttribute(FORMULA_SIZE),'20');
  index.removeAttribute('data-tuyan-locked');
  setTextSizes([base],30);
  assert.equal(formula.firstElementChild.style.fontSize,'30px');
  assert.equal(formula.firstElementChild.getAttribute('fill'),'#902010');
  assert.ok(Number(formula.lastElementChild.getAttribute('font-size'))<30);
});

test('external writes distinguish paint from path, transform, structure, numerical content and CSS changes',()=>{
  const original=parseSvg(wrap('<g><path d="M0 0L10 10" fill="red"/><text>42</text></g>')).svg;
  assert.equal(inspectSvgWrite(original,original.replace('red','blue')).geometry,false);
  for(const [from,to] of [['L10','L12'],['<g ','<g transform="rotate(3)" '],['</g>','<rect/></g>'],['42','43'],['fill="red"','style="display:none"']]){
    assert.equal(inspectSvgWrite(original,original.replace(from,to)).geometry,true,from);
  }
  const svg=parseSvg(wrap('<defs><rect id="outside" width="4"/></defs><g><use data-tuyan-locked="true" href="#outside"/></g><circle fill="red"/>')).svg;
  assert.doesNotThrow(()=>inspectSvgWrite(svg,svg.replace('red','blue')));
  for(const [from,to] of [['width="4"','width="5"'],['locked="true"','locked="false"'],['<g ','<g opacity=".4" ']]){
    assert.throws(()=>inspectSvgWrite(svg,svg.replace(from,to)),/锁定/);
  }
});

test('a locked bitmap cannot be submitted for decomposition, patched or replaced',async()=>{
  const svg=parseSvg(wrap('<g data-tuyan-layer="background" data-tuyan-locked="true" data-tuyan-layer-kind="raster"><image href="data:image/png;base64,AA==" width="5" height="5"/></g>'));
  const layerId=id(svg.root.firstElementChild),imageId=id(svg.root.querySelector('image'));
  assert.throws(()=>rasterLayerPng(svg.svg,layerId),/锁定/);
  assert.throws(()=>patchTargets(svg.svg,[imageId]),/锁定/);
  await assert.rejects(replaceRasterLayer(svg.svg,layerId,doc([])),/锁定/);
});

test('existing double shells are transparent without ungrouping genuine user groups',()=>{
  const {root}=parseSvg(wrap('<g data-tuyan-layer="data"><g data-tuyan-layer="data"><g data-tuyan-layer-content="true"><circle/><g id="user-group"><rect/><rect/></g></g></g></g>'));
  const first=root.firstElementChild,circle=root.querySelector('circle'),group=root.querySelector('#user-group');
  assert.deepEqual(svgLayerMemberIds(root,id(first)),[id(circle),id(group)]);
  assert.equal(selectionOwner(root,circle),circle);
  assert.equal(selectionOwner(root,group.firstElementChild),group);
});

test('protected resources include inherited paint, multiple local references, stylesheets and root locks',()=>{
  const defs='<defs><linearGradient id="a"><stop stop-color="red"/></linearGradient><linearGradient id="b"><stop stop-color="lime"/></linearGradient></defs>';
  for(const style of ['<style>.line{stroke:url(#b)}</style><g fill="url(#a)">','<g style="fill:url(#a);stroke:url(#b)">']){
    const svg=parseSvg(wrap(defs+style+'<rect class="line" data-tuyan-locked="true" width="4"/></g><circle fill="yellow"/>')).svg;
    for(const color of ['red','lime'])assert.throws(()=>inspectSvgWrite(svg,svg.replace(color,'blue')),/锁定/);
    assert.equal(inspectSvgWrite(svg,svg.replace('yellow','blue')).geometry,false);
  }
  const rootLock=parseSvg(wrap('<rect fill="red"/>','data-tuyan-locked="true"')).svg;
  assert.throws(()=>inspectSvgWrite(rootLock,rootLock.replace('red','blue')),/锁定/);
});
