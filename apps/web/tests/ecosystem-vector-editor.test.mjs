import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import React from 'react';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import ResearchEcosystem from '../src/ecosystem/ResearchEcosystem.jsx';

afterEach(cleanup);
window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
const chart='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><g class="plot"><rect x="20" y="40" width="30" height="140" fill="#4e79a7"/><rect x="70" y="80" width="30" height="100" fill="#f28e2b"/></g><text x="10" y="20">Semiotic 柱状图</text></svg>';
const svgResult={tool:'semiotic',format:'svg',base64:Buffer.from(chart).toString('base64'),engineVersion:'3.12.1'};
const pngResult={tool:'viznoir',format:'png',base64:'iVBORw0KGgo=',summary:{}};

test('a Semiotic SVG opens in the vector canvas and returns to the kept result',async t=>{
  let leave=false;
  const confirm=t.mock.method(window,'confirm',()=>leave);
  render(React.createElement(ResearchEcosystem,{account:{user:{id:'A'}},request:async()=>svgResult}));
  fireEvent.click(screen.getByRole('button',{name:'打开交互图表与关系图'}));
  fireEvent.click(screen.getByRole('button',{name:'载入示例'}));
  const data=screen.getByRole('textbox',{name:'表格数据'}).value;
  fireEvent.click(screen.getByRole('button',{name:'生成可视化'}));
  await screen.findByRole('img',{name:'semiotic 可视化结果'});
  fireEvent.click(screen.getByRole('button',{name:'在矢量画布中编辑'}));
  await screen.findByLabelText('SVG 直接编辑画布',{},{timeout:5000});
  assert.ok(screen.getByRole('region',{name:'矢量画布 · Semiotic'}));
  const rendered=screen.getByTestId('svg-document-host').shadowRoot.querySelector('svg');
  assert.equal(rendered.querySelectorAll('rect').length,2);
  assert.ok(document.querySelector('.te-workbench').hidden,'the workbench stays mounted while editing');
  // Data figures keep geometry protection on by default.
  assert.ok(screen.getByRole('checkbox',{name:/允许修改数据图几何/}));
  // An edit through the source drawer is kept as the draft for this result.
  fireEvent.click(screen.getByRole('button',{name:'SVG 源码'}));
  const source=screen.getByRole('textbox',{name:'SVG 源码内容'});
  fireEvent.change(source,{target:{value:source.value.replace('Semiotic 柱状图','实验组对比')}});
  leave=true;
  fireEvent.click(screen.getByRole('checkbox',{name:/允许修改数据图几何/}));
  fireEvent.click(screen.getByRole('button',{name:'应用源码'}));
  leave=false;
  assert.equal(screen.queryByRole('button',{name:'保存为工作区新任务'}),null);
  fireEvent.click(screen.getByRole('button',{name:'返回结果'}));
  assert.match(confirm.mock.calls.at(-1).arguments[0],/离开可能丢失/);
  assert.ok(screen.getByLabelText('SVG 直接编辑画布'));
  leave=true;
  fireEvent.click(screen.getByRole('button',{name:'返回结果'}));
  assert.equal(document.querySelector('.te-workbench').hidden,false);
  assert.equal(screen.queryByLabelText('SVG 直接编辑画布'),null);
  assert.equal(screen.getByRole('textbox',{name:'表格数据'}).value,data,'input data survives the round trip');
  assert.ok(screen.getByRole('img',{name:'semiotic 可视化结果'}),'the result is still shown');
  fireEvent.click(screen.getByRole('button',{name:'在矢量画布中编辑'}));
  await screen.findByLabelText('SVG 直接编辑画布');
  assert.match(screen.getByTestId('svg-document-host').shadowRoot.querySelector('text').textContent,/实验组对比/,'reopening continues the draft');
  await act(async()=>{});
});

test('only SVG results offer the vector canvas',async()=>{
  render(React.createElement(ResearchEcosystem,{account:{user:{id:'A'}},request:async()=>pngResult,initialTool:'viznoir'}));
  fireEvent.click(screen.getByRole('button',{name:'载入示例'}));
  fireEvent.click(screen.getByRole('button',{name:'开始渲染'}));
  await screen.findByRole('img',{name:'viznoir 可视化结果'});
  assert.equal(screen.queryByRole('button',{name:'在矢量画布中编辑'}),null);
});

test('a connected ecosystem canvas saves edited SVG as an independent workspace task',async()=>{
  const saves=[];
  render(React.createElement(ResearchEcosystem,{account:{user:{id:'B'}},request:async()=>svgResult,initialTool:'semiotic',onSaveSvg:async(svg,options)=>{saves.push({svg,options});}}));
  const click=name=>fireEvent.click(screen.getByRole('button',{name}));
  click('载入示例');click('生成可视化');
  await screen.findByRole('img',{name:'semiotic 可视化结果'});
  click('在矢量画布中编辑');await screen.findByLabelText('SVG 直接编辑画布');
  click('SVG 源码');
  const source=screen.getByRole('textbox',{name:'SVG 源码内容'});
  fireEvent.change(source,{target:{value:source.value.replace('#4e79a7','#0000ff')}});
  click('应用源码');
  await act(async()=>{click('保存为工作区新任务');});
  assert.equal(saves.length,1);
  assert.match(saves[0].svg,/#0000ff/);
  assert.equal(saves[0].options.origin,'生态画布');
  assert.match(saves[0].options.newTaskTitle,/Semiotic/);
  assert.ok(saves[0].options.taskId);assert.ok(saves[0].options.versionId);
  assert.equal(saves[0].options.parentId,null);
});
