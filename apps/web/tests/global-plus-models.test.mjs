import './global-origin.mjs';
import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import React from 'react';
import {act,cleanup,render,renderHook,screen,fireEvent,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlusPanel,{PlusSimulationTasks} from '../src/components/PlusPanel.jsx';
import {usePlusAvailability,usePlusManaged} from '../src/plus/usePlusAvailability.js';
import {plusCatalogFixture,domesticOnly} from './plus-catalog-fixture.mjs';
afterEach(cleanup);
test('drill model overrides follow the tier pool: locked models are disabled and sizes follow the image model',async()=>{
 const calls=[];const request=async(path,body)=>{calls.push({path,body});return {token:'drill',credits:300};};
 const catalog=plusCatalogFixture({available:entry=>entry.modelId!=='ideogram:4.6@0'});
 const {unmount}=render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog,tier:'plus',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 const option=(label,value)=>[...screen.getByLabelText(label).options].find(o=>o.value===value);
 assert.equal(screen.getByLabelText('文本模型').value,'');assert.match(option('文本模型','').textContent,/按模式自动 · Qwen3.8 Flash/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-opus-5.6').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-opus-5.6').textContent,/需 Pro/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-fable-5.2').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-fable-5.2').textContent,/需 Max/);
 assert.deepEqual([...screen.getByLabelText('文本模型').querySelectorAll('optgroup')].map(g=>g.label),['阿里云百炼','Anthropic','OpenAI','Google','xAI']);
 fireEvent.change(screen.getByLabelText('绘图模型'),{target:{value:'bailian:wan2.7-image-pro'}});
 assert.deepEqual([...screen.getByLabelText('清晰度').options].map(o=>o.value),['1K','2K','4K']);
 assert.equal(option('清晰度','4K').disabled,true);
 assert.match(option('清晰度','4K').textContent,/Pro/);
 fireEvent.change(screen.getByLabelText('清晰度'),{target:{value:'1K'}});
 fireEvent.change(screen.getByLabelText('文本模型'),{target:{value:'bailian:qwen4-max'}});
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 300 积分（模拟）');
 assert.deepEqual(calls.at(-1).body,{tier:'plus',path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'1K',aspectRatio:'landscape',mainModel:'bailian:qwen4-max',imageModel:'bailian:wan2.7-image-pro'});
 unmount();
 // A Pro drill may pick overseas models; Kling keeps 2K / 4K and an unavailable model is never quoted.
 calls.length=0;
 render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog,tier:'pro',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 assert.match(option('绘图模型','').textContent,/按模式自动 · GPT Image 2.6 Flare/);
 assert.equal(option('绘图模型','runware:ideogram:4.6@0').disabled,true);assert.match(option('绘图模型','runware:ideogram:4.6@0').textContent,/暂不可用/);
 fireEvent.change(screen.getByLabelText('绘图模型'),{target:{value:'runware:klingai:kling-image@4.0'}});
 assert.deepEqual([...screen.getByLabelText('清晰度').options].map(o=>o.value),['2K','4K']);
 fireEvent.change(screen.getByLabelText('文本模型'),{target:{value:'zenmux:anthropic/claude-opus-5.6'}});
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 300 积分（模拟）');
 assert.deepEqual(calls.at(-1).body,{tier:'pro',path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'2K',aspectRatio:'landscape',mainModel:'zenmux:anthropic/claude-opus-5.6',imageModel:'runware:klingai:kling-image@4.0'});
});

test('drill blocks a preset model the service has not enabled before any quote',async()=>{
 const calls=[];
 render(React.createElement(PlusSimulationTasks,{request:async path=>{calls.push(path);return {token:'x',credits:1};},member:{status:'active'},catalog:plusCatalogFixture({available:domesticOnly}),tier:'pro',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));
 assert.match((await screen.findByRole('alert')).textContent,/Gemini Helium 暂不可用/);assert.deepEqual(calls,[]);
});
