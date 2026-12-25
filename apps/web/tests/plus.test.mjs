import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import React from 'react';
import {act,cleanup,render,renderHook,screen,fireEvent,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlusPanel,{PlusSimulationTasks} from '../src/components/PlusPanel.jsx';
import {usePlusAvailability,usePlusManaged} from '../src/plus/usePlusAvailability.js';
import {plusCatalogFixture,domesticOnly} from './plus-catalog-fixture.mjs';
afterEach(cleanup);
test('a payment query timeout removes the purchase link and keeps a query action',async()=>{
 let checks=0;const request=async path=>path==='/catalog'?{enabled:true,paymentConfigured:true,newPurchasesEnabled:true,executionMode:'disabled'}:path==='/account'?{membership:{status:'inactive'}}:++checks===1?{membership:{status:'inactive'},purchaseUrl:'https://pay.watcha.cn/test-purchase'}:Promise.reject(Error('查询超时'));
 render(React.createElement(PlusPanel,{userId:'payment-unknown',enabled:true,request}));await userEvent.click(await screen.findByRole('button',{name:'查看沙箱购买入口'}));
 await screen.findByRole('link',{name:'模拟购买 ¥39'});await userEvent.click(screen.getByRole('button',{name:'查询购买结果'}));await screen.findByText('查询超时');
 assert.ok(screen.queryByRole('link',{name:'模拟购买 ¥39'})===null);assert.ok(screen.getByRole('button',{name:'查询购买结果'}));
});
test('refund shows the unused-credit amount and never claims money was returned',async()=>{
 let requested=false;const request=async path=>path==='/catalog'?{enabled:true,paymentConfigured:true,executionMode:'disabled'}:path==='/refund/request'?(requested=true,{moneyRefunded:false}):{membership:{grantSource:'direct_payment',paidFen:3900,status:requested?'refund_requested':'active',available:requested?0:1000,held:0,spent:1000,refundFen:1950}};
 render(React.createElement(PlusPanel,{userId:'refund-preview',enabled:true,request}));await userEvent.click(await screen.findByText('按剩余积分申请退款'));
 assert.match(screen.getByText(/预计可退/).textContent,/19.50/);await userEvent.click(screen.getByRole('button',{name:'确认提交退款申请'}));await screen.findByText(/尚未退款，本期暂停新任务/);assert.equal(requested,true);
});
test('refund waits for unresolved tasks from previous cycles even when current held balance is zero',async()=>{
 let refunds=0;
 const request=async path=>path==='/catalog'?{enabled:true,paymentConfigured:true,executionMode:'simulation',newTasksEnabled:true}:path==='/refund/request'?(refunds++,{}):{membership:{status:'active',grantSource:'direct_payment',paidFen:3900,available:2000,held:0,spent:0},pending:[{key:'old-cycle-task',status:'unknown'}]};
 render(React.createElement(PlusPanel,{userId:'new-cycle',enabled:true,request}));await userEvent.click(await screen.findByText('按剩余积分申请退款'));
 const button=screen.getByRole('button',{name:'确认提交退款申请'});assert.equal(button.disabled,true);await userEvent.click(button);assert.equal(refunds,0);
 await userEvent.click(screen.getByText('积分流程演练'));assert.ok(screen.getByRole('button',{name:'查询原任务并结算'}));
});
const catalog={enabled:true,paymentConfigured:true,newPurchasesEnabled:true,executionMode:'disabled'},inactive={membership:{status:'inactive',available:0,held:0,spent:0},ledger:[]};
test('account refresh after reserving keeps one task panel and allows the original task to settle',async()=>{
 let operation=null,submits=0,polls=0;
 const request=async(path,body)=>{
  if(path==='/catalog')return {...catalog,executionMode:'simulation',newTasksEnabled:true};
  if(path==='/quote')return {token:'quote',credits:60};
  if(path==='/jobs'){submits++;return operation={key:body.key,status:'running'};}
  if(path.startsWith('/jobs/')){polls++;operation={...operation,status:'settled'};return {operation};}
  return {membership:{status:'active',available:operation?1940:2000,held:operation?.status==='running'?60:0,spent:operation?.status==='settled'?60:0},pending:operation?.status==='running'?[operation]:[],ledger:[]};
 };
 render(React.createElement(PlusPanel,{userId:'refresh-task',enabled:true,request}));
 await userEvent.click(await screen.findByText('积分流程演练'));
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));
 await userEvent.click(await screen.findByRole('button',{name:'确认并开始演练'}));
 await waitFor(()=>assert.equal(screen.getByRole('button',{name:'查询原任务并结算'}).disabled,false));
 assert.equal(screen.getAllByText('积分流程演练').length,1);
 assert.equal(screen.getAllByText('任务积分流水').length,1);
 await userEvent.click(screen.getByRole('button',{name:'查询原任务并结算'}));
 await screen.findByText('任务已结算');
 assert.equal(screen.getAllByText('积分流程演练').length,1);
 assert.equal(submits,1);assert.equal(polls,1);
});
test('reload retains pending payment and blocked rights never show a new purchase link',async()=>{
 const request=async path=>path==='/catalog'?catalog:path==='/account'?{...inactive,checkoutPending:true}:{membership:{status:'suspended'},purchaseBlocked:true};
 render(React.createElement(PlusPanel,{userId:'pending',enabled:true,request}));
 await userEvent.click(await screen.findByRole('button',{name:'查询购买结果'}));await screen.findByText('上期权益仍需核对，暂不提供再次购买入口。');assert.equal(screen.queryByRole('link',{name:'模拟购买 ¥39'}),null);
});
test('credit history loads subsequent pages and resets after switching accounts',async()=>{
 const request=async path=>path==='/catalog'?catalog:path.startsWith('/ledger?')?{entries:[{entryId:'older',kind:'settle',charged:17,at:1}],nextCursor:null}:{...inactive,ledger:[{entryId:'recent',kind:'grant',availableDelta:2000,at:2}],ledgerNextCursor:'next-page'};
 const {rerender}=render(React.createElement(PlusPanel,{userId:'history',enabled:true,request}));await userEvent.click(await screen.findByText('任务积分流水'));await userEvent.click(screen.getByRole('button',{name:'加载更多记录'}));await screen.findByText('消耗 17');assert.equal(screen.queryByRole('button',{name:'加载更多记录'}),null);
 rerender(React.createElement(PlusPanel,{userId:'other',enabled:true,request:async p=>p==='/catalog'?catalog:inactive}));await screen.findByText('暂无记录');assert.equal(screen.queryByText('消耗 17'),null);
});
test('switching to an expired account resets focus to Pro even with a past cycle',async()=>{
 const request=async path=>path==='/catalog'?catalog:{membership:{status:'active',cycleId:'active',planId:'max'}};
 const {rerender}=render(React.createElement(PlusPanel,{userId:'active',enabled:true,request}));
 await screen.findByRole('button',{name:'Max',pressed:true});
 const expired=async path=>path==='/catalog'?catalog:{membership:{status:'expired',cycleId:'past',planId:'plus'}};
 rerender(React.createElement(PlusPanel,{userId:'expired',enabled:true,request:expired}));
 await screen.findByText(/Plus · 会员已到期/);
 assert.ok(screen.getByRole('button',{name:'Pro',pressed:true}));
 assert.ok(screen.getByRole('article',{name:'Pro'}).contains(screen.getByText('推荐')));
});
test('Plus is invisible and makes no requests while disabled',()=>{
 let calls=0;render(React.createElement(PlusPanel,{userId:'u',enabled:false,request:async()=>{calls++;}}));assert.equal(calls,0);assert.equal(screen.queryByRole('region',{name:'订阅套餐'}),null);
});
test('return URL cannot grant rights; only server confirmation shows membership',async()=>{
 window.history.replaceState({},'','/?paid=1');let paid=false;
 const request=async path=>path==='/catalog'?catalog:path==='/account'?paid?{membership:{status:'active',available:2000,held:0,spent:0,expiresAt:2000000000},ledger:[]}:inactive:{membership:inactive.membership,purchaseUrl:'https://pay.watcha.cn/test-purchase'};
 const {rerender}=render(React.createElement(PlusPanel,{userId:'u',enabled:true,request}));await screen.findByText('尚未开通');assert.equal(screen.queryByText('会员生效中'),null);
 await userEvent.click(screen.getByRole('button',{name:'查看沙箱购买入口'}));assert.equal((await screen.findByRole('link',{name:'模拟购买 ¥39'})).href,'https://pay.watcha.cn/test-purchase');assert.equal(screen.queryByText('会员生效中'),null);
 paid=true;const confirmed=async path=>path==='/membership/check'?{membership:{status:'active',available:2000}}:request(path);
 rerender(React.createElement(PlusPanel,{userId:'u',enabled:true,request:confirmed}));await screen.findByText('会员生效中');
});
test('a stale response after switching accounts cannot expose previous account rights',async()=>{
 let resolveOld;const old=async path=>path==='/catalog'?catalog:new Promise(r=>{resolveOld=r;});
 const {rerender}=render(React.createElement(PlusPanel,{userId:'old',enabled:true,request:old}));await waitFor(()=>assert.ok(resolveOld));
 const fresh=async path=>path==='/catalog'?catalog:inactive;rerender(React.createElement(PlusPanel,{userId:'new',enabled:true,request:fresh}));await screen.findByText('尚未开通');
 resolveOld({membership:{status:'active',available:1999},ledger:[]});await new Promise(r=>setTimeout(r,0));assert.equal(screen.queryByText('1999'),null);
});
test('task requires quote confirmation; uncertainty queries original key without resubmission',async()=>{
 const calls=[],request=async(path,body)=>{calls.push({path,body});if(path==='/quote')return {token:'signed-quote',credits:80};if(path==='/jobs')throw Object.assign(Error('结果待确认'),{status:503});return {operation:{key:calls.find(x=>x.path==='/jobs').body.key,status:'settled'}};};
 render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 80 积分（模拟）');assert.equal(calls.filter(c=>c.path==='/jobs').length,0);
 await userEvent.click(screen.getByRole('button',{name:'确认并开始演练'}));await screen.findByText('结果待核对；不会重复提交');assert.equal(screen.queryByRole('button',{name:'确认并开始演练'}),null);
 await userEvent.click(screen.getByRole('button',{name:'查询原任务并结算'}));await screen.findByText('任务已结算');assert.equal(calls.filter(c=>c.path==='/jobs').length,1);assert.equal(calls.at(-1).path,'/jobs/'+calls.find(c=>c.path==='/jobs').body.key);
});
test('reload restores a pending operation from the backend and expired membership blocks new quotes',async()=>{
 const calls=[];render(React.createElement(PlusSimulationTasks,{request:async path=>{calls.push(path);return {operation:{key:'existing',status:'unknown'}};},member:{status:'expired'},pending:{key:'existing',status:'unknown',spec:{path:'svg',mode:'extreme',candidates:2,reviews:3,imageSize:'1K'}},onChange:async()=>{}}));
 fireEvent.click(screen.getByText('积分流程演练'));await screen.findByText('结果待核对；不会重复提交');assert.equal(screen.getByLabelText('格式').value,'svg');assert.equal(screen.getByLabelText('模式').value,'extreme');await userEvent.click(screen.getByRole('button',{name:'查询原任务并结算'}));assert.deepEqual(calls,['/jobs/existing']);assert.equal(screen.queryByRole('button',{name:'查看本次预留积分'}),null);
});

test('Plus is hidden and makes no request unless explicitly enabled',()=>{
 let calls=0;render(React.createElement(PlusPanel,{userId:'ordinary',request:async()=>{calls++;}}));
 assert.equal(calls,0);assert.equal(screen.queryByRole('region',{name:'订阅套餐'}),null);
});
test('live admin purchase text distinguishes actual payment from sandbox simulation',async()=>{
 const request=async p=>p==='/catalog'?{environment:'live',enabled:true,paymentConfigured:true,newPurchasesEnabled:true,executionMode:'disabled'}:p==='/account'?{membership:{status:'inactive'}}:{membership:{status:'inactive'},purchaseUrl:'https://pay.watcha.cn/live-purchase'};
 render(React.createElement(PlusPanel,{userId:'admin',enabled:true,request}));
 await userEvent.click(await screen.findByRole('button',{name:'购买 Plus'}));
 assert.ok(await screen.findByRole('link',{name:'支付 ¥39'}));
 assert.equal(screen.queryByText('沙箱预览'),null);assert.ok(screen.getByText(/本次支付 ¥39/));
});
const openCatalog={capabilities:{canManage:true,canExecute:true},enabled:true,newTasksEnabled:true,executionMode:'managed',paidExecutionEnabled:true,paymentConfigured:false,newPurchasesEnabled:false};
test('Plus mode availability requires an eligible workspace and a current server capability',async()=>{
 const original=globalThis.fetch;const pending=[],paths=[];
 globalThis.fetch=url=>{paths.push(new URL(String(url)).pathname);return new Promise(r=>pending.push({url:String(url),resolve:r}))};
 const answer=async(path,body)=>{await waitFor(()=>assert.ok(pending.some(p=>p.url.endsWith(path))));const i=pending.findIndex(p=>p.url.endsWith(path));pending.splice(i,1)[0].resolve(Response.json(body));};
 try{
  const {result,rerender}=renderHook(({id,admin,base})=>usePlusManaged(id,admin,base),{initialProps:{id:'ordinary',admin:false,base:'https://api.invalid'}});
  const view=({enabled,catalog,membership})=>({enabled,catalog,membership});
  assert.deepEqual(view(result.current),{enabled:false,catalog:null,membership:null});assert.equal(paths.length,0,'ordinary accounts make no request');
  rerender({id:'admin',admin:true,base:'https://api.invalid'});
  await answer('/api/plus/catalog',{...openCatalog,tierOrder:['free','plus','pro']});
  await waitFor(()=>assert.equal(result.current.enabled,true));
  // The cycle (tier) is read only after managed tasks are confirmed open.
  await answer('/api/plus/account',{membership:{status:'active',planId:'pro'}});
  await waitFor(()=>assert.equal(result.current.membership?.planId,'pro'));
  assert.deepEqual(result.current.catalog.tierOrder,['free','plus','pro']);
  rerender({id:'admin',admin:true,base:'https://other.invalid'});assert.equal(result.current.enabled,false);assert.equal(result.current.membership,null);
  rerender({id:'ordinary',admin:false,base:'https://other.invalid'});
  await answer('/api/plus/catalog',openCatalog);
  await new Promise(r=>setTimeout(r,10));
  assert.equal(result.current.enabled,false);
  assert.deepEqual(paths,['/api/plus/catalog','/api/plus/account','/api/plus/catalog']);
 }finally{globalThis.fetch=original;}
});
test('a closed managed service reads the catalog once and never the member cycle',async()=>{
 const original=globalThis.fetch;
 try{
  // Paused tasks, a disabled executor, or managed mode without paid models keep the composer toggle hidden.
  for(const catalog of [{...openCatalog,newTasksEnabled:false},{...openCatalog,executionMode:'disabled'},{...openCatalog,paidExecutionEnabled:false},{...openCatalog,enabled:false}]){
   const paths=[];globalThis.fetch=async url=>{paths.push(new URL(String(url)).pathname);return Response.json(catalog);};
   const {result,unmount}=renderHook(()=>usePlusAvailability('admin',true,'https://api.invalid'));
   await waitFor(()=>assert.deepEqual(paths,['/api/plus/catalog']));await new Promise(r=>setTimeout(r,10));
   assert.equal(result.current,false,JSON.stringify(catalog));assert.deepEqual(paths,['/api/plus/catalog']);unmount();
  }
  // Simulation needs no paid models.
  const paths=[];globalThis.fetch=async url=>{const path=new URL(String(url)).pathname;paths.push(path);return Response.json(path.endsWith('/catalog')?{...openCatalog,executionMode:'simulation',paidExecutionEnabled:false}:{membership:{status:'active'}});};
  const {result}=renderHook(()=>usePlusAvailability('admin',true,'https://api.invalid'));
  await waitFor(()=>assert.equal(result.current,true));await waitFor(()=>assert.deepEqual(paths,['/api/plus/catalog','/api/plus/account']));
 }finally{globalThis.fetch=original;}
});
test('a reconciled cycle updates the managed tier only for the same account',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async url=>Response.json(String(url).endsWith('/catalog')?openCatalog:{membership:{planId:'free',status:'inactive'}});
 try{
  const {result}=renderHook(()=>usePlusManaged('admin',true,'https://api.invalid'));
  await waitFor(()=>assert.equal(result.current.membership?.status,'inactive'));
  act(()=>result.current.setMembership('someone-else',{status:'active',planId:'max'}));assert.equal(result.current.membership.status,'inactive');
  act(()=>result.current.setMembership('admin',{status:'active',planId:'pro'}));assert.deepEqual(result.current.membership,{status:'active',planId:'pro'});
 }finally{globalThis.fetch=original;}
});

test('drill quotes normalized preset keys and reserves the server-normalized spec',async()=>{
 const calls=[];const request=async(path,body)=>{calls.push({path,body});if(path==='/quote')return {token:'drill',credits:80,spec:{...body,serverNormalized:true}};if(path==='/jobs')return {key:body.key,status:'running'};return {};};
 render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog:plusCatalogFixture(),tier:'plus',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 80 积分（模拟）');
 const quote=calls.find(c=>c.path==='/quote').body;
 assert.deepEqual(quote,{tier:'plus',path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'2K',aspectRatio:'landscape',mainModel:'bailian:qwen3.8-flash',imageModel:'ark:doubao-seedream-5-5-261028'});
 await userEvent.click(screen.getByRole('button',{name:'确认并开始演练'}));
 await waitFor(()=>assert.ok(calls.some(c=>c.path==='/jobs')));
 assert.deepEqual(calls.find(c=>c.path==='/jobs').body.spec,{...quote,serverNormalized:true});
});

test('drill model overrides follow the tier pool: locked models are disabled and sizes follow the image model',async()=>{
 const calls=[];const request=async(path,body)=>{calls.push({path,body});return {token:'drill',credits:300};};
 const catalog=plusCatalogFixture({available:entry=>entry.modelId!=='ideogram:4.6@0'});
 const {unmount}=render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog,tier:'plus',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 const option=(label,value)=>[...screen.getByLabelText(label).options].find(o=>o.value===value);
 assert.equal(screen.getByLabelText('文本模型').value,'');assert.match(option('文本模型','').textContent,/按模式自动 · Qwen3.8 Flash/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-opus-5.5').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-opus-5.5').textContent,/需 Pro/);
 assert.equal(option('文本模型','zenmux:anthropic/claude-fable-5.2').disabled,true);assert.match(option('文本模型','zenmux:anthropic/claude-fable-5.2').textContent,/需 Max/);
 assert.deepEqual([...screen.getByLabelText('文本模型').querySelectorAll('optgroup')].map(g=>g.label),['阿里云百炼','Anthropic','OpenAI','Google','xAI']);
 fireEvent.change(screen.getByLabelText('绘图模型'),{target:{value:'bailian:wan2.7-image-pro'}});
 assert.deepEqual([...screen.getByLabelText('清晰度').options].map(o=>o.value),['1K','2K','4K']);
 fireEvent.change(screen.getByLabelText('清晰度'),{target:{value:'4K'}});
 fireEvent.change(screen.getByLabelText('文本模型'),{target:{value:'bailian:qwen4-max'}});
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 300 积分（模拟）');
 assert.deepEqual(calls.at(-1).body,{tier:'plus',path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'4K',aspectRatio:'landscape',mainModel:'bailian:qwen4-max',imageModel:'bailian:wan2.7-image-pro'});
 unmount();
 // A Pro drill may pick overseas models; Kling keeps 2K / 4K and an unavailable model is never quoted.
 calls.length=0;
 render(React.createElement(PlusSimulationTasks,{request,member:{status:'active'},catalog,tier:'pro',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 assert.match(option('绘图模型','').textContent,/按模式自动 · GPT Image 2.6 Flare/);
 assert.equal(option('绘图模型','runware:ideogram:4.6@0').disabled,true);assert.match(option('绘图模型','runware:ideogram:4.6@0').textContent,/暂不可用/);
 fireEvent.change(screen.getByLabelText('绘图模型'),{target:{value:'runware:klingai:kling-image@4.0'}});
 assert.deepEqual([...screen.getByLabelText('清晰度').options].map(o=>o.value),['2K','4K']);
 fireEvent.change(screen.getByLabelText('文本模型'),{target:{value:'zenmux:anthropic/claude-opus-5.5'}});
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));await screen.findByText('本次预留 300 积分（模拟）');
 assert.deepEqual(calls.at(-1).body,{tier:'pro',path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'2K',aspectRatio:'landscape',mainModel:'zenmux:anthropic/claude-opus-5.5',imageModel:'runware:klingai:kling-image@4.0'});
});

test('drill blocks a preset model the service has not enabled before any quote',async()=>{
 const calls=[];
 render(React.createElement(PlusSimulationTasks,{request:async path=>{calls.push(path);return {token:'x',credits:1};},member:{status:'active'},catalog:plusCatalogFixture({available:domesticOnly}),tier:'pro',onChange:async()=>{}}));fireEvent.click(screen.getByText('积分流程演练'));
 await userEvent.click(screen.getByRole('button',{name:'查看本次预留积分'}));
 assert.match((await screen.findByRole('alert')).textContent,/Gemini 4 Hydrogen 暂不可用/);assert.deepEqual(calls,[]);
});
