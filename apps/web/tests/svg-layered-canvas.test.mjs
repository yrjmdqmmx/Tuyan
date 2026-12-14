import {defaultJournalSelection} from '@paperbanana/api/journal-rules';
import test,{afterEach} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {render,screen,cleanup,fireEvent,act,within,waitFor} from '@testing-library/react';
import {parseSvg,svgHistory,historyChange,historyStep} from '../src/lib/svgDocument.js';
import SvgEditorCanvas from '../src/components/SvgEditorCanvas.jsx';

afterEach(cleanup);
const wrap=content=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">${content}</svg>`;
const layered=wrap('<g data-tuyan-layer="axes"><line x1="0" y1="290" x2="400" y2="290" stroke="#000"/></g><g data-tuyan-layer="data"><rect id="bar" x="40" y="100" width="30" height="160" fill="#3366aa"/><circle cx="200" cy="80" r="6" fill="#aa3333"/></g>');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// jsdom has no SVG layout; geometry overlays are verified in a real browser.
const ignorable=message=>message==='node.getBBox is not a function';

function mount(source,props={}) {
  const state={svg:parseSvg(source).svg,errors:[]};
  function Harness() {
    const [history,setHistory]=React.useState(()=>svgHistory(state.svg));
    state.svg=history.present;
    return React.createElement(SvgEditorCanvas,{svg:history.present,onChange:next=>setHistory(h=>historyChange(h,next)),onError:message=>{if(!ignorable(message))state.errors.push(message);},
      onUndo:()=>setHistory(h=>historyStep(h,'undo')),onRedo:()=>setHistory(h=>historyStep(h,'redo')),canUndo:!!history.past.length,canRedo:!!history.future.length,dataProtected:false,geometryAllowed:true,onAllowGeometry(){},...props});
  }
  render(React.createElement(Harness));
  return state;
}
const root=state=>parseSvg(state.svg).root;
const layerNamed=(state,role)=>root(state).querySelector(`[data-tuyan-layer="${role}"]`);

test('layer panel: activate, opacity, visibility, lock and a confirmed, undoable delete',async()=>{
  const state=mount(layered);
  fireEvent.click(screen.getByRole('button',{name:'图层 / 对象'}));
  assert.ok(screen.getByRole('button',{name:'图层：坐标轴'}));
  fireEvent.click(screen.getByRole('button',{name:'图层：数据'}));
  const slider=screen.getByRole('slider',{name:'图层透明度：数据'});
  fireEvent.change(slider,{target:{value:'40'}});fireEvent.pointerUp(slider);
  assert.equal(layerNamed(state,'data').getAttribute('opacity'),'0.4');
  fireEvent.click(screen.getByRole('button',{name:'隐藏图层：数据'}));
  assert.equal(layerNamed(state,'data').getAttribute('data-tuyan-hidden'),'true');
  fireEvent.click(screen.getByRole('button',{name:'显示图层：数据'}));
  fireEvent.click(screen.getByRole('button',{name:'锁定图层：坐标轴'}));
  assert.equal(layerNamed(state,'axes').getAttribute('data-tuyan-locked'),'true');
  fireEvent.click(screen.getByRole('button',{name:'删除图层：数据'}));
  const confirm=screen.getByRole('alertdialog',{name:'确认删除图层'});
  assert.match(confirm.textContent,/2 个对象/);
  fireEvent.click(within(confirm).getByRole('button',{name:'删除'}));
  assert.equal(layerNamed(state,'data'),null);
  fireEvent.click(screen.getByRole('button',{name:'撤销'}));
  assert.ok(root(state).querySelector('#bar'),'undo restores the deleted layer');
  assert.deepEqual(state.errors,[]);
  await act(async()=>{});
});

test('layer panel: create, rename, retype, whole-layer colour and organise loose objects',async()=>{
  const state=mount(wrap('<rect width="10" height="10" fill="#111"/><text x="5" y="5">a</text><g data-tuyan-layer="data"><rect x="20" width="10" height="10" fill="#222"/></g>'));
  fireEvent.click(screen.getByRole('button',{name:'图层 / 对象'}));
  fireEvent.click(screen.getByRole('button',{name:'新建图层'}));
  assert.ok(screen.getByRole('button',{name:'图层：自定义'}));
  fireEvent.click(screen.getByRole('button',{name:'重命名图层：自定义'}));
  const name=screen.getByRole('textbox',{name:'图层名称'});
  fireEvent.change(name,{target:{value:'显著性标注'}});fireEvent.blur(name);
  assert.equal(root(state).querySelector('[data-tuyan-layer="custom"]').getAttribute('data-tuyan-layer-name'),'显著性标注');
  fireEvent.click(screen.getByRole('button',{name:'图层：数据'}));
  fireEvent.click(screen.getByText('整层样式'));
  const fill=screen.getByLabelText('整层填充');
  fireEvent.change(fill,{target:{value:'#e64b35'}});fireEvent.blur(fill);
  assert.equal(layerNamed(state,'data').querySelector('rect').getAttribute('fill'),'#e64b35');
  fireEvent.click(screen.getByRole('button',{name:'整理为语义图层'}));
  const top=[...root(state).children].filter(n=>!['defs','style'].includes(n.localName));
  assert.ok(top.every(n=>n.hasAttribute('data-tuyan-layer')),'loose objects are wrapped in layers');
  assert.equal(screen.queryByRole('button',{name:'整理为语义图层'}),null);
  assert.deepEqual(state.errors,[]);
  await act(async()=>{});
});

test('formula: insert from LaTeX, then double-click to re-edit in place',async()=>{
  const state=mount(layered);
  fireEvent.click(screen.getByRole('button',{name:'公式'}));
  fireEvent.change(screen.getByRole('textbox',{name:'LaTeX 公式'}),{target:{value:'E = mc^{2}'}});
  assert.ok(screen.getByRole('img',{name:'公式预览'}));
  fireEvent.click(screen.getByRole('button',{name:'插入公式'}));
  let formula=root(state).querySelector('[data-tuyan-formula]');
  assert.equal(formula.getAttribute('data-tuyan-formula'),'E = mc^{2}');
  const shadow=screen.getByTestId('svg-document-host').shadowRoot;
  fireEvent.doubleClick(shadow.querySelector('[data-tuyan-formula] text'));
  const editor=screen.getByRole('dialog',{name:'编辑公式'});
  const field=within(editor).getByRole('textbox',{name:'LaTeX 公式'});
  assert.equal(field.value,'E = mc^{2}');
  fireEvent.change(field,{target:{value:'\\frac{a}{b}'}});
  fireEvent.click(within(editor).getByRole('button',{name:'更新公式'}));
  formula=root(state).querySelectorAll('[data-tuyan-formula]');
  assert.equal(formula.length,1);assert.equal(formula[0].getAttribute('data-tuyan-formula'),'\\frac{a}{b}');
  fireEvent.click(screen.getByRole('button',{name:'公式'}));
  fireEvent.change(screen.getByRole('textbox',{name:'LaTeX 公式'}),{target:{value:'\\frac{a}'}});
  assert.ok(screen.getByRole('alert').textContent.includes('命令缺少参数'));
  assert.equal(screen.getByRole('button',{name:'插入公式'}).disabled,true);
  assert.deepEqual(state.errors,[]);
  await act(async()=>{});
});

test('icon library inserts an editable group into the active layer',async()=>{
  const state=mount(layered);
  fireEvent.click(screen.getByRole('button',{name:'图层 / 对象'}));
  fireEvent.click(screen.getByRole('button',{name:'图层：坐标轴'}));
  fireEvent.click(screen.getByRole('button',{name:'科研素材'}));
  fireEvent.change(screen.getByRole('searchbox',{name:'搜索素材'}),{target:{value:'细胞'}});
  const items=screen.getAllByRole('button',{name:/^插入素材：/});
  assert.ok(items.length>0);
  fireEvent.click(items[0]);
  const icon=root(state).querySelector('[data-tuyan-icon]');
  assert.equal(icon.parentElement.getAttribute('data-tuyan-layer'),'axes');
  assert.deepEqual(state.errors,[]);
  await act(async()=>{});
});

test('source drawer validates edits and every applied edit is undoable',async()=>{
  const state=mount(layered);
  const before=state.svg;
  fireEvent.click(screen.getByRole('button',{name:'SVG 源码'}));
  const text=screen.getByRole('textbox',{name:'SVG 源码内容'});
  assert.match(text.value,/\n  <g data-tuyan-layer="axes"/);
  fireEvent.change(text,{target:{value:text.value.replace('<script','').replace('width="30"','width="60"')}});
  fireEvent.click(screen.getByRole('button',{name:'应用源码'}));
  assert.equal(root(state).querySelector('#bar').getAttribute('width'),'60');
  fireEvent.change(screen.getByRole('textbox',{name:'SVG 源码内容'}),{target:{value:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>'}});
  fireEvent.click(screen.getByRole('button',{name:'应用源码'}));
  assert.ok(screen.getByRole('alert'));
  assert.equal(root(state).querySelector('#bar').getAttribute('width'),'60','rejected source leaves the canvas unchanged');
  fireEvent.click(screen.getByRole('button',{name:'放弃源码修改'}));
  fireEvent.click(screen.getByRole('button',{name:'撤销'}));
  assert.equal(state.svg,before);
  assert.match(screen.getByRole('textbox',{name:'SVG 源码内容'}).value,/width="30"/,'drawer follows undo');
  await act(async()=>{});
});

test('canvas panel applies journal width presets and multi-panel labels',async()=>{
  const state=mount(layered,{journalSelection: defaultJournalSelection('nature')});
  fireEvent.click(screen.getByRole('button',{name:'画布与拼版'}));
  fireEvent.click(await screen.findByRole('button',{name:'单栏 89 mm'}));
  assert.equal(root(state).getAttribute('width'),'89mm');
  assert.equal(root(state).getAttribute('height'),'66.75mm');
  fireEvent.click(screen.getByRole('button',{name:'添加面板标号'}));
  fireEvent.click(screen.getByRole('button',{name:'添加面板标号'}));
  assert.deepEqual([...root(state).querySelectorAll('[data-tuyan-panel-label]')].map(n=>n.textContent),['a','b']);
  const width=screen.getByRole('spinbutton',{name:'画布宽度'});
  fireEvent.change(width,{target:{value:'800'}});fireEvent.blur(width);
  assert.equal(root(state).getAttribute('viewBox'),'0 0 800 300');
  assert.equal(screen.getByRole('button',{name:'网格布局 2 × 2'}).disabled,true,'grid layout needs a selection');
  assert.deepEqual(state.errors,[]);
  await act(async()=>{});
});

test('PNG / JPEG / WebP import adds a background bitmap layer without warnings',async()=>{
  globalThis.FileReader=window.FileReader;
  const state=mount(layered);
  const file=new window.File([Uint8Array.from(atob(PNG),c=>c.charCodeAt(0))],'显微镜.png',{type:'image/png'});
  await act(async()=>{fireEvent.change(screen.getByLabelText('选择图片文件'),{target:{files:[file]}});});
  await waitFor(()=>assert.ok(root(state).querySelector('[data-tuyan-layer-kind="raster"]')));
  const layer=root(state).querySelector('[data-tuyan-layer-kind="raster"]');
  assert.equal(layer.getAttribute('data-tuyan-layer'),'background');
  assert.equal(layer.getAttribute('data-tuyan-layer-name'),'显微镜');
  assert.ok(screen.getByRole('button',{name:'图层：显微镜'}),'layer panel opens on the new bitmap');
  assert.equal(screen.queryByRole('button',{name:'拆分位图层：显微镜'}),null,'no Phase 3B button without its callback');
  assert.deepEqual(state.errors,[]);
});

test('Phase 3B slots render only when their callbacks are provided',async()=>{
  const calls=[];
  const raster=wrap(`<g data-tuyan-layer="background" data-tuyan-layer-kind="raster" data-tuyan-layer-name="照片"><image width="40" height="40" href="data:image/png;base64,${PNG}"/></g><g data-tuyan-layer="data"><rect id="bar" width="10" height="10"/></g>`);
  mount(raster,{onAiPatchSelection:ids=>calls.push(['ai',ids]),onDecomposeRasterLayer:id=>calls.push(['decompose',id])});
  fireEvent.click(screen.getByRole('button',{name:'图层 / 对象'}));
  fireEvent.click(screen.getByRole('button',{name:'图层：照片'}));
  fireEvent.click(screen.getByRole('button',{name:'拆分位图层：照片'}));
  fireEvent.click(screen.getByRole('button',{name:'图层：数据'}));
  fireEvent.click(screen.getByRole('button',{name:'选中整层：数据'}));
  fireEvent.click(screen.getByRole('button',{name:'AI 修改所选'}));
  assert.equal(calls[0][0],'decompose');
  assert.equal(calls[1][0],'ai');assert.equal(calls[1][1].length,1);
  cleanup();
  mount(raster);
  fireEvent.click(screen.getByRole('button',{name:'图层 / 对象'}));
  fireEvent.click(screen.getByRole('button',{name:'图层：数据'}));
  fireEvent.click(screen.getByRole('button',{name:'选中整层：数据'}));
  assert.equal(screen.queryByRole('button',{name:'AI 修改所选'}),null);
  await act(async()=>{});
});
