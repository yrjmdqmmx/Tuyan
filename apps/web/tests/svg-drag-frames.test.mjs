import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import SvgEditorCanvas from '../src/components/SvgEditorCanvas.jsx';
import { layeredDocumentToSvg } from '../src/lib/layeredDocument.js';
import { parseSvg } from '../src/lib/svgDocument.js';
import { chooseMenuOption, menuOptions } from './menu-helpers.mjs';

// jsdom has no SVG geometry. A minimal 2D DOMMatrix / DOMPoint plus CTMs read
// from `transform="matrix(...)"` let the real drag code run end to end.
class Matrix {
  constructor(init = [1, 0, 0, 1, 0, 0]) { [this.a, this.b, this.c, this.d, this.e, this.f] = Array.isArray(init) ? init : [init.a, init.b, init.c, init.d, init.e, init.f]; }
  multiply(o) { return new Matrix([this.a * o.a + this.c * o.b, this.b * o.a + this.d * o.b, this.a * o.c + this.c * o.d, this.b * o.c + this.d * o.d, this.a * o.e + this.c * o.f + this.e, this.b * o.e + this.d * o.f + this.f]); }
  inverse() { const det = this.a * this.d - this.b * this.c; return new Matrix([this.d / det, -this.b / det, -this.c / det, this.a / det, (this.c * this.f - this.d * this.e) / det, (this.b * this.e - this.a * this.f) / det]); }
  translate(x = 0, y = 0) { return this.multiply(new Matrix([1, 0, 0, 1, x, y])); }
  scale(sx = 1, sy = sx) { return this.multiply(new Matrix([sx, 0, 0, sy, 0, 0])); }
  rotate(deg = 0) { const r = deg * Math.PI / 180; return this.multiply(new Matrix([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0])); }
}
class Point { constructor(x = 0, y = 0) { this.x = x; this.y = y; } matrixTransform(m) { return new Point(m.a * this.x + m.c * this.y + m.e, m.b * this.x + m.d * this.y + m.f); } }
const ownMatrix = node => { const values = node.getAttribute?.('transform')?.match(/^matrix\(([^)]+)\)$/)?.[1].split(/[ ,]+/).map(Number); return values?.length === 6 ? new Matrix(values) : new Matrix(); };
const patched = [];
function patch(target, key, value) { patched.push([target, key, Object.getOwnPropertyDescriptor(target, key)]); Object.defineProperty(target, key, { configurable: true, writable: true, value }); }
let parses = 0;
beforeEach(() => {
  parses = 0;
  patch(globalThis, 'DOMMatrix', Matrix); patch(globalThis, 'DOMPoint', Point);
  patch(window, 'DOMMatrix', Matrix); patch(window, 'DOMPoint', Point);
  patch(window.SVGElement.prototype, 'getScreenCTM', function () { let m = new Matrix(), node = this; const chain = []; while (node && node.localName !== undefined && node.nodeType === 1) { chain.unshift(node); if (node.localName === 'svg') break; node = node.parentNode; } for (const item of chain) m = m.multiply(ownMatrix(item)); return m; });
  patch(window.SVGElement.prototype, 'getBBox', function () { const n = name => Number(this.getAttribute(name) || 0); return { x: n('x'), y: n('y'), width: n('width'), height: n('height') }; });
  const captured = new Set();
  patch(window.HTMLElement.prototype, 'setPointerCapture', id => captured.add(id));
  patch(window.HTMLElement.prototype, 'hasPointerCapture', id => captured.has(id));
  patch(window.HTMLElement.prototype, 'releasePointerCapture', id => captured.delete(id));
  const parse = window.DOMParser.prototype.parseFromString;
  patch(window.DOMParser.prototype, 'parseFromString', function (...args) { parses++; return parse.apply(this, args); });
});
afterEach(() => {
  cleanup();
  for (const [target, key, descriptor] of patched.reverse()) { if (descriptor) Object.defineProperty(target, key, descriptor); else delete target[key]; }
  patched.length = 0;
});

const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="10" y="10" width="40" height="20" fill="#315f51"/></svg>';
const frame = () => act(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
function mount({ readOnly = false, initial=source, ...props } = {}) {
  const commits = [], errors = [];
  function Harness() {
    const [svg, setSvg] = React.useState(initial);
    return React.createElement(SvgEditorCanvas, { svg, readOnly, ...props, onChange: next => { commits.push(next); setSvg(next); }, onError: message => errors.push(message) });
  }
  render(React.createElement(Harness));
  const rect = () => screen.getByTestId('svg-document-host').shadowRoot.querySelector('rect');
  return { commits, errors, rect, viewport: screen.getByLabelText('SVG 直接编辑画布') };
}
const move = (viewport, x, y) => fireEvent.pointerMove(viewport, { clientX: x, clientY: y, pointerId: 1, altKey: true });

test('dragging writes the live node once per frame and commits one clean draft on release', async () => {
  const { commits, errors, rect, viewport } = mount();
  fireEvent.pointerDown(rect(), { clientX: 20, clientY: 20, button: 0, pointerId: 1 });
  parses = 0;
  for (const x of [24, 28, 32, 36]) move(viewport, x, 25);
  assert.equal(parses, 0, 'pointermove never parses or serializes the document');
  assert.equal(rect().hasAttribute('transform'), false, 'writes wait for the next animation frame');
  await frame();
  assert.equal(rect().getAttribute('transform'), 'matrix(1 0 0 1 16 5)', 'one frame applies only the latest pointer');
  assert.equal(parses, 0, 'live preview writes attributes directly');
  assert.equal(commits.length, 0, 'nothing is committed while dragging');
  // A move still waiting for its frame is flushed by the release.
  move(viewport, 47, 29);
  fireEvent.pointerUp(viewport, { clientX: 47, clientY: 29, pointerId: 1 });
  assert.equal(commits.length, 1, 'release commits exactly once');
  assert.equal(parseSvg(commits[0]).root.querySelector('rect').getAttribute('transform'), 'matrix(1 0 0 1 27 9)');
  await frame();
  assert.equal(commits.length, 1, 'no frame runs after release');
  assert.deepEqual(errors.filter(message => !/getBBox|fonts/.test(message)), []);
});

test('cancelling a drag restores the committed geometry without a draft', async () => {
  const { commits, rect, viewport } = mount();
  fireEvent.pointerDown(rect(), { clientX: 20, clientY: 20, button: 0, pointerId: 1 });
  move(viewport, 40, 30);
  await frame();
  assert.equal(rect().getAttribute('transform'), 'matrix(1 0 0 1 20 10)');
  move(viewport, 60, 30);
  fireEvent.pointerCancel(viewport, { pointerId: 1 });
  await frame();
  assert.equal(rect().hasAttribute('transform'), false, 'the live node returns to the committed SVG');
  assert.equal(commits.length, 0);
});

test('read-only canvases never start a geometry drag', async () => {
  const { commits, rect, viewport } = mount({ readOnly: true });
  fireEvent.pointerDown(rect(), { clientX: 20, clientY: 20, button: 0, pointerId: 1 });
  move(viewport, 60, 40);
  await frame();
  fireEvent.pointerUp(viewport, { clientX: 60, clientY: 40, pointerId: 1 });
  assert.equal(rect().hasAttribute('transform'), false);
  assert.equal(commits.length, 0);
});

test('path clicks move or delete the whole object, double click and Enter edit nodes, Esc leaves one mode at a time',async()=>{
  const d='M10 10L40 25L80 50';
  const {viewport,commits}=mount({initial:parseSvg(source.replace(/<rect[^>]+\/>/,'<path d="'+d+'"/>')).svg});
  const path=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('path');
  const key=key=>fireEvent.keyDown(viewport,{key});
  const editing=()=>screen.getByRole('button',{name:'节点'}).getAttribute('aria-pressed')==='true';
  const click=()=>{fireEvent.pointerDown(path(),{button:0,pointerId:1});fireEvent.pointerUp(viewport,{pointerId:1});};
  click();
  assert.equal(editing(),false);
  key('ArrowRight');
  assert.equal(path().getAttribute('d'),d);
  assert.equal(path().getAttribute('transform'),'matrix(1 0 0 1 1 0)');
  fireEvent.doubleClick(path());
  assert.equal(editing(),true);
  key('ArrowDown');
  assert.notEqual(path().getAttribute('d'),d);
  assert.equal(path().getAttribute('transform'),'matrix(1 0 0 1 1 0)');
  key('Escape');assert.equal(editing(),false);
  key('Enter');assert.equal(editing(),true);
  key('Escape');key('Escape');
  assert.equal(screen.queryByRole('button',{name:'节点'}),null);
  click();await act(async()=>{key('Delete');});
  assert.equal(path(),null);
  assert.equal(commits.length,3);
});

test('rebuilt diagram layers allow object selection and Shift multi-selection without losing a sibling use',async()=>{
  const layer=(id,inside,zIndex)=>({id,name:id,kind:'svg',visible:true,locked:false,opacity:1,x:0,y:0,width:200,height:100,zIndex,
    svgContent:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">'+inside+'</svg>'});
  const initial=layeredDocumentToSvg({schemaVersion:1,width:200,height:100,layers:[
    layer('data','<g data-tuyan-layer="data"><rect id="a" x="4" y="2" width="50" height="30"/><rect id="b" x="60" y="2" width="40" height="30"/></g>',0),
    layer('annotations','<use href="#b"/>',1),
  ]});
  const {viewport,commits}=mount({initial});
  const root=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('svg');
  const click=(selector,shiftKey=false)=>{fireEvent.pointerDown(root().querySelector(selector),{button:0,pointerId:1,shiftKey});fireEvent.pointerUp(viewport,{pointerId:1});};
  click('#a');fireEvent.keyDown(viewport,{key:'ArrowRight'});
  assert.ok(root().querySelector('#a').hasAttribute('transform'));
  assert.equal(root().querySelector('#b').hasAttribute('transform'),false);
  click('#b',true);
  assert.equal(screen.getByRole('button',{name:'排列与分组'}).getAttribute('aria-pressed'),'true');
  await act(async()=>{fireEvent.keyDown(viewport,{key:'ArrowDown'});});
  assert.equal(root().querySelector('#b').getAttribute('transform'),'matrix(1 0 0 1 0 1)');
  assert.equal(root().querySelector('#a').getAttribute('transform'),'matrix(1 0 0 1 1 1)');
  assert.equal(root().querySelector('use').getAttribute('href'),'#b');
  assert.equal(commits.length,2);
});

test('declining a first data-geometry drag rolls back the live preview and never commits',async t=>{
  const confirm=t.mock.method(window,'confirm',()=>false);
  const {rect,viewport,commits,errors}=mount({dataProtected:true,geometryAllowed:false,onAllowGeometry:assert.fail});
  fireEvent.pointerDown(rect(),{clientX:20,clientY:20,button:0,pointerId:1});
  move(viewport,40,30);await frame();
  assert.equal(confirm.mock.callCount(),0);
  assert.equal(rect().hasAttribute('transform'),true);
  fireEvent.pointerUp(viewport,{clientX:40,clientY:30,pointerId:1});
  assert.equal(confirm.mock.callCount(),1);
  assert.match(confirm.mock.calls[0].arguments[0],/失真.*原始数据不会同步/);
  assert.equal(rect().hasAttribute('transform'),false);
  assert.equal(commits.length,0);
  assert.match(errors.at(-1),/数据编码几何/);
});

const editedRoot=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('svg');
const physicalDiagram=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="85mm" height="42.5mm">
  <g data-tuyan-layer="shapes"><rect x="10" y="10" width="40" height="20" fill="#336699" stroke="#243047" stroke-width="0.1" data-tuyan-node="a" data-tuyan-part="shape"/>
    <rect id="second" x="150" y="30" width="35" height="25" fill="#abcdef"/></g>
  <g data-tuyan-layer="connectors"><path data-tuyan-part="shaft" data-tuyan-edge="e" data-tuyan-from="a" d="M 50 20 L 100 20 L 100 40 L 120 40" fill="none" stroke="#112233"/></g>
  <g data-tuyan-layer="labels"><text x="14" y="20" font-size="4" data-tuyan-node="a" data-tuyan-part="label">A</text>
    <text x="95" y="32" data-tuyan-edge="e" data-tuyan-part="label">量</text></g>
</svg>`;
const down=(el,x,y,extra={})=>fireEvent.pointerDown(el,{button:0,clientX:x,clientY:y,pointerId:1,...extra});
const up=viewport=>fireEvent.pointerUp(viewport,{pointerId:1});

test('drag previews linked shape, label and connector without parsing; cancelling rolls all back; Alt nudges only the label',async()=>{
  const {viewport,rect,commits,errors}=mount({initial:physicalDiagram});
  down(rect(),20,20);
  assert.equal(document.querySelectorAll('.svg-connector-anchor').length,4);
  parses=0;
  move(viewport,40,28);await frame();
  const root=editedRoot(),label=root.querySelector('text');
  assert.equal(parses,0);
  assert.equal(label.getAttribute('transform'),'matrix(1 0 0 1 20 8)');
  assert.equal(root.querySelector('path').getAttribute('d'),'M 70 28 L 100 28 L 100 40 L 120 40');
  assert.ok(root.querySelector('text[data-tuyan-edge]').hasAttribute('transform'));
  fireEvent.pointerCancel(viewport,{pointerId:1});
  assert.equal(commits.length,0);
  assert.equal(label.hasAttribute('transform'),false);
  assert.equal(root.querySelector('path').getAttribute('d'),'M 50 20 L 100 20 L 100 40 L 120 40');
  down(label,20,20,{altKey:true});move(viewport,25,25);up(viewport);
  assert.equal(commits.length,1);assert.equal(rect().hasAttribute('transform'),false);
  assert.equal(editedRoot().querySelector('text').getAttribute('data-tuyan-node'),'a');
  assert.equal(editedRoot().querySelector('text').getAttribute('transform'),'matrix(1 0 0 1 5 5)');
  assert.deepEqual(errors,[]);
});

test('endpoint pointer snap, anchor feedback, semantic buttons and later keyboard motion share one SVG graph',async()=>{
  const {viewport,commits,errors}=mount({initial:physicalDiagram});
  const wire=()=>editedRoot().querySelector('[data-tuyan-part="shaft"]');
  down(wire(),100,30);up(viewport);
  down(screen.getByRole('button',{name:'箭头终点'}),120,40);
  parses=0;
  fireEvent.pointerMove(viewport,{clientX:148,clientY:42,pointerId:1});await frame();
  assert.equal(parses,0);
  assert.equal(document.querySelectorAll('.svg-connector-anchor').length,4);
  assert.ok(document.querySelector('.svg-connector-anchor.is-snapped'));
  assert.equal(wire().hasAttribute('data-tuyan-to'),false);
  up(viewport);
  const key=editedRoot().querySelector('#second').getAttribute('data-tuyan-node');
  assert.ok(key);assert.equal(wire().getAttribute('data-tuyan-to'),key);
  assert.equal(wire().getAttribute('data-tuyan-to-side'),'left');
  assert.match(wire().getAttribute('d'),/150 42.5$/);
  fireEvent.click(screen.getByRole('button',{name:'可逆反应箭头'}));
  assert.equal(editedRoot().querySelectorAll('[data-tuyan-part="return"]').length,1);
  fireEvent.click(screen.getByRole('button',{name:'抑制箭头'}));
  assert.equal(wire().getAttribute('data-tuyan-arrow-kind'),'inhibition');
  assert.equal(editedRoot().querySelectorAll('[data-tuyan-part="return"]').length,0);
  down(editedRoot().querySelector('#second'),160,40);up(viewport);
  fireEvent.keyDown(viewport,{key:'ArrowRight'});
  assert.match(wire().getAttribute('d'),/151 42.5$/);
  down(wire(),100,30);up(viewport);
  fireEvent.click(screen.getByRole('button',{name:'解除绑定'}));
  assert.equal(wire().hasAttribute('data-tuyan-to'),false);
  assert.equal(wire().hasAttribute('data-tuyan-from'),false);
  assert.equal(commits.length,5);assert.deepEqual(errors,[]);
});

test('Ctrl/Cmd clipboard survives an editor remount, and the brush changes paint without moving the target',async()=>{
  const first=mount({initial:physicalDiagram,clipboardScope:'same-user'});
  down(first.rect(),20,20);up(first.viewport);
  fireEvent.keyDown(first.viewport,{key:'c',ctrlKey:true});
  assert.equal(first.commits.length,0);
  cleanup();
  const {viewport,rect,errors,commits}=mount({initial:source,clipboardScope:'same-user'});
  fireEvent.keyDown(viewport,{key:'v',metaKey:true});
  assert.equal(commits.length,1);assert.equal(editedRoot().querySelectorAll('rect').length,2);
  assert.ok(editedRoot().querySelector('text[data-tuyan-node]'));
  down(rect(),12,14);up(viewport);
  fireEvent.click(screen.getByRole('button',{name:'格式刷'}));
  down(editedRoot().querySelector('rect[data-tuyan-node]'),30,30);up(viewport);
  const target=editedRoot().querySelector('rect[data-tuyan-node]');
  assert.equal(target.getAttribute('fill'),'#315f51');assert.equal(target.getAttribute('x'),'10');
  assert.equal(commits.length,2);assert.deepEqual(errors,[]);
});

test('inline typing, script controls, real line breaks, bold and italic preserve a logical text part',async()=>{
  const {viewport,commits,errors}=mount({initial:physicalDiagram});
  const label=()=>editedRoot().querySelector('text[data-tuyan-node]');
  fireEvent.doubleClick(label());
  const input=screen.getByLabelText('直接修改文字');
  fireEvent.change(input,{target:{value:'H_2O\nCa2+'}});
  input.setSelectionRange(7,9);
  fireEvent.click(screen.getByRole('button',{name:'上标'}));
  assert.equal(input.value,'H_2O\nCa^{2+}');
  fireEvent.keyDown(input,{key:'Enter',ctrlKey:true});
  assert.equal(label().children.length,2);
  assert.equal(label().querySelector('[baseline-shift="super"]').textContent,'2+');
  assert.equal(label().querySelector('[baseline-shift="sub"]').textContent,'2');
  fireEvent.click(screen.getByRole('button',{name:'粗体'}));
  fireEvent.click(screen.getByRole('button',{name:'斜体'}));
  assert.equal(label().getAttribute('font-weight'),'700');
  assert.equal(label().getAttribute('font-style'),'italic');
  assert.equal(label().getAttribute('data-tuyan-node'),'a');
  fireEvent.doubleClick(label().querySelector('[baseline-shift="sub"]'));
  const reopened=screen.getByLabelText('直接修改文字');
  assert.equal(reopened.value,'H_2O\nCa^{2+}');
  fireEvent.keyDown(reopened,{key:'Escape'});
  assert.equal(commits.length,3);assert.deepEqual(errors,[]);
});

test('print readability hints update on input before a commit, ignore display zoom, and prefer SVG millimeters',()=>{
  const {viewport,rect,commits}=mount({initial:physicalDiagram,defaultWidthMm:175});
  down(rect(),20,20);up(viewport);
  const stroke=screen.getByLabelText('线宽');
  const hint=input=>document.getElementById(input.getAttribute('aria-describedby'));
  assert.match(hint(stroke).textContent,/0.12 pt.*低于 0.25 pt/);
  fireEvent.change(stroke,{target:{value:'1'}});
  assert.equal(hint(stroke).textContent,'1.20 pt');assert.equal(commits.length,0);
  fireEvent.click(screen.getByRole('button',{name:'放大画布'}));
  assert.equal(hint(stroke).textContent,'1.20 pt');
  down(editedRoot().querySelector('text'),20,20,{altKey:true});up(viewport);
  const font=screen.getByLabelText('字号');
  assert.match(hint(font).textContent,/4.82 pt.*低于 6 pt/);
  fireEvent.change(font,{target:{value:'10'}});
  assert.equal(hint(font).textContent,'12.05 pt');
});

test('font presets, a custom family and select-same-size edit the matching text only',async()=>{
  const initial='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><text id="a" x="0" y="20" font-size="12">A</text><text id="b" x="24" y="20" font-size="12px">B</text><text id="c" x="48" y="20" font-size="14">C</text></svg>';
  const {viewport,errors}=mount({initial});
  const a=()=>editedRoot().querySelector('#a');
  down(a(),2,10);up(viewport);
  const presets=screen.getByRole('combobox',{name:'常用字体'});
  assert.deepEqual(menuOptions(presets).filter(o=>!o.disabled).map(o=>o.value),['Noto Sans','Arial','Times New Roman','DejaVu Sans']);
  chooseMenuOption(presets,'Times New Roman');
  assert.equal(a().getAttribute('font-family'),'Times New Roman');
  const family=screen.getByLabelText('字体');
  fireEvent.change(family,{target:{value:'Custom Sans, Arial'}});fireEvent.blur(family);
  assert.equal(a().getAttribute('font-family'),'Custom Sans, Arial');
  chooseMenuOption(screen.getByRole('combobox',{name:'选择同类'}),'font-size');
  const size=screen.getByLabelText('字号');
  fireEvent.change(size,{target:{value:'15'}});fireEvent.blur(size);
  assert.deepEqual([...editedRoot().querySelectorAll('text')].map(t=>t.getAttribute('font-size')),['15','15','14']);
  assert.deepEqual(errors,[]);await frame();
});

test('live marquee moves perform no additional document scans or bbox measurements after the first sample',async()=>{
  const initial='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 200">'+
    Array.from({length:64},(_,i)=>`<rect x="${5+i*6}" y="5" width="5" height="20"/>`).join('')+'</svg>';
  const {viewport,errors}=mount({initial});await frame();
  const root=editedRoot(),scan=root.querySelectorAll.bind(root),bbox=window.SVGElement.prototype.getBBox;
  let scans=0,boxes=0;
  patch(root,'querySelectorAll',function(...args){scans++;return scan(...args);});
  patch(window.SVGElement.prototype,'getBBox',function(){boxes++;return bbox.call(this);});
  down(viewport,0,0);move(viewport,50,30);
  const first={scans,boxes};assert.equal(first.boxes,64);
  for(let i=100;i<=450;i+=25)move(viewport,i,30);
  assert.deepEqual({scans,boxes},first);
  up(viewport);
  assert.equal(boxes,64);assert.deepEqual(errors,[]);
  assert.ok(screen.getAllByText('64 个对象').length);
});
