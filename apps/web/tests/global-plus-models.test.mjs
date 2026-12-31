import './global-origin.mjs';
import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import React from 'react';
import {act,cleanup,render,renderHook,screen,fireEvent,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HostedModels from '../src/plus/HostedModels.jsx';
import PlusPanel,{PlusSimulationTasks} from '../src/components/PlusPanel.jsx';
import {usePlusAvailability,usePlusManaged} from '../src/plus/usePlusAvailability.js';
import {plusCatalogFixture,domesticOnly} from './plus-catalog-fixture.mjs';
afterEach(cleanup);
test('Global subscription lists each available hosted model once under its first paid tier',()=>{
 const catalog=plusCatalogFixture({pricingVersion:'plus-20261231-v7'});
 const view=render(React.createElement(HostedModels,{catalog}));
 assert.ok(screen.getByText('Hosted models (32)'));
 const labels=[...view.container.querySelectorAll('dd span')].map(el=>el.textContent);
 assert.equal(labels.length,32);
 assert.equal(new Set(labels).size,32);
 const plus=view.container.querySelector('dd');
 assert.equal(plus.children.length,8);
 assert.ok(plus.contains(screen.getByText('Qwen Image 3.5')));
 assert.ok(plus.contains(screen.getByText('Seedream 5.5')));
 assert.ok(plus.contains(screen.getByText('Wan 2.7 Image Pro')));
 catalog.modelPool.image['bailian:qwen-image-3.5'].available=false;
 view.rerender(React.createElement(HostedModels,{catalog}));
 assert.ok(screen.getByText('Hosted models (31)'));
 assert.equal(screen.queryByText('Qwen Image 3.5'),null);
});
test('drill model overrides follow the tier pool: locked models are disabled and sizes follow the image model',async()=>{
 const calls=[];const request=async(path,body)=>{calls.push({path,body});return {token:'drill',credits:300};};
 const catalog=plusCatalogFixture({pricingVersion:'plus-20261231-v7',available:entry=>!entry.retired&&entry.modelId!=='ideogram:4.6@0'});
 const {unmount}=render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog,tier:'plus',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 const option=(label,value)=>[...screen.getByLabelText(label).options].find(o=>o.value===value);
 assert.equal(screen.getByLabelText('文本模型').value,'');assert.match(option('文本模型','').textContent,/按模式自动 · Qwen3.8 Flash/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-opus-5.6').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-opus-5.6').textContent,/需 Pro/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-fable-5.2').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-fable-5.2').textContent,/需 Max/);
 assert.deepEqual([...screen.getByLabelText('文本模型').querySelectorAll('optgroup')].map(g=>g.label),['阿里云百炼','火山方舟','Anthropic','OpenAI','Google','xAI']);
 for(const key of ['bailian:deepseek-v4.1-flash','ark:kimi-k3-2-flash-261221','ark:doubao-seed-2-2-turbo-261215']){
  assert.equal(option('文本模型',key).disabled,false);
 }
 assert.equal(option('绘图模型','').textContent,'按模式自动 · Qwen Image 3.5');
 assert.equal(option('绘图模型','ark:doubao-seedream-5-5-261028').disabled,false);
 assert.equal(option('绘图模型','bailian:wan2.7-image-pro').disabled,false);
 assert.equal(option('绘图模型','bailian:qwen-image-3.5').disabled,false);
 assert.equal(option('绘图模型','bailian:qwen-image-3.0-pro'),undefined);
 assert.equal(option('绘图模型','runware:alibaba:qwen-image@3.5'),undefined);
 assert.equal(screen.getByLabelText('文本模型').options.length,18);
 assert.equal(screen.getByLabelText('绘图模型').options.length,16);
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

test('Global English auto labels and fallback presets follow the gateway tariff and paid tier',async()=>{
 const {loadLocaleMessages}=await import('../src/components/benchmarkLocale.js');
 await loadLocaleMessages('en');
 const {resolveManagedModels}=await import('../src/plus/plusCatalog.js');
 for(const tier of ['plus','pro','max','ultra'])for(const mode of ['fast','balanced','extreme']){
  const catalog={pricingVersion:'plus-20261231-v7'};
  const expected=tier==='plus'?'Qwen Image 3.5':mode==='fast'||(tier==='pro'&&mode==='balanced')?'GPT Image 2.6 Flare':'GPT Image 2.6 Sunburst';
  assert.equal(resolveManagedModels({catalog,tier,mode}).presetImage.label,expected);
  assert.equal(resolveManagedModels({catalog:{pricingVersion:'plus-20261225-v6'},tier,mode}).presetImage.label,tier==='plus'?'Seedream 5.5':expected);
 }
 render(React.createElement(PlusSimulationTasks,{member:{status:'active'},catalog:plusCatalogFixture(),tier:'plus'}));
 fireEvent.click(document.querySelector('.tw-plus-simulation summary'));
 assert.ok(screen.getByRole('option',{name:'Auto by mode · Qwen Image 3.5',selected:true}));
});
