import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import SvgEditorCanvas from '../src/components/SvgEditorCanvas.jsx';
import { layeredDocumentToSvg } from '../src/lib/layeredDocument.js';
import { parseSvg } from '../src/lib/svgDocument.js';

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
