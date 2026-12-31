import './global-origin.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GLOBAL_PLANS } from '../../../packages/api/src/plus-global.mjs';
import { plusCatalogFixture } from './plus-catalog-fixture.mjs';
import { loadLocaleMessages } from '../src/components/benchmarkLocale.js';

await loadLocaleMessages('en');
const { default: PlusPanel } = await import('../src/components/PlusPanel.jsx');
const { MODE_LABELS, managedModelGroups, memberTier, resolveManagedModels } = await import('../src/plus/plusCatalog.js');
const { withAdminGrant } = await import('../src/plus/plusGate.js');
const { default: DrawingSettings } = await import('../src/workspace/WorkspaceDrawingSettings.jsx');
const free = {planId:'free',status:'inactive',available:0,hasCreemCustomer:false};
const pro = {planId:'pro',status:'active',available:4260,hasCreemCustomer:true,expiresAt:Math.floor(Date.now()/1000)+86400};
const owner = 'billing-test';
const button = name => screen.getByRole('button',{name});
const card = name => within(screen.getByRole('article',{name}));
const assertEnglish = html => assert.doesNotMatch(html,/\p{Script=Han}|mps-beian|\b(?:icp|psb|cny)\b|[¥￥]|wechat|alipay/iu);

afterEach(()=>{
  cleanup();
  window.history.replaceState(null,'','/');
});

const staffCatalog=plusCatalogFixture({plans:GLOBAL_PLANS,adminPilot:true,tier:'ultra',newPurchasesEnabled:false,
  capabilities:{canManage:true,canInspectAdmin:true,canPurchase:false,creemCheckout:false,creemPortal:false}});

test('Global Ultra vector settings show three candidates, unlocked reviews and English reference controls',async()=>{
  const settings={plusMode:'extreme',candidates:3,reviews:1,ratio:'auto'};
  const draft={mode:'advanced',text:'Diagram',attachments:[],settings:{advanced:settings}};
  const {container}=render(React.createElement(DrawingSettings,{tier:'ultra',draft,path:'svg',models:{},
    plus:{catalog:staffCatalog,membership:free},onChange:()=>{},onUpgrade:assert.fail}));
  const candidates=await screen.findByRole('combobox',{name:'Candidates'});
  assert.equal(candidates.textContent.trim(),'3');
  assert.ok(screen.getByRole('heading',{name:'Reference preferences'}));
  assert.match(screen.getByRole('combobox',{name:'Text model'}).textContent,/Claude Fable/);
  assertEnglish(container.innerHTML);
});

test('Global staff receive the monthly grant and all model choices without any billing redirect',async()=>{
  const catalog=staffCatalog;
  const membership={...pro,planId:'ultra',available:GLOBAL_PLANS.ultra.credits,grantSource:'admin_pilot'};
  const reads=[];
  const request=async (path,body)=>{
    reads.push([path,body]);
    if(path==='/catalog')return catalog;
    if(path==='/account')return {membership:free,adminPilot:true,ledger:[]};
    if(path==='/membership/check')return {membership};
    throw Error('Unexpected request');
  };
  window.history.replaceState(null,'','/?view=plus&billing=success');
  const {container}=render(React.createElement(PlusPanel,{userId:owner,enabled:true,request}));
  await screen.findByText('32,000');
  assertEnglish(container.innerHTML);
  assert.ok(screen.getByText('Ultra'));
  assert.ok(screen.getByText('Hosted models (32)'));
  assert.doesNotMatch(container.textContent,/Subscribe|Opening soon|Creem|Compare plans|Manage billing/);
  assert.deepEqual(reads,[['/catalog',undefined],['/account',undefined],['/membership/check',{}]]);
  const tier=memberTier(free,catalog);
  assert.equal(tier,'ultra');
  assert.deepEqual(MODE_LABELS,{fast:'Fast',balanced:'Balanced',extreme:'Extreme'});
  const models=['text','image'].flatMap(role=>managedModelGroups(catalog,tier,role).flatMap(group=>group.models));
  assert.equal(models.length,32);
  assert.ok(models.every(model=>!model.disabled));
  for(const mode of ['fast','balanced','extreme']){
    const {text,image}=resolveManagedModels({catalog,tier,mode});
    assert.equal(text.key,catalog.presets.ultra[mode].mainModel);
    assert.equal(image.key,catalog.presets.ultra[mode].imageModel);
  }
  for(const account of [{membership:free},{membership,adminPilot:true}]){
    assert.equal(await withAdminGrant(assert.fail,catalog,account,true),account);
  }
});

async function mount(t,{member=free,checkout=true,reply,onOpenModels,plans=GLOBAL_PLANS}={}) {
  const catalog = {plans,capabilities:{canManage:true,creemCheckout:checkout,creemPortal:true,currency:'USD'}};
  const calls=[], redirects=[],read=[];
  const original=globalThis.fetch;
  const location=globalThis.location;
  Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:location.origin,assign:url=>redirects.push(url)}});
  globalThis.fetch=async(path,init)=>{
    if (path.startsWith('/api/plus/')) {
      read.push(path);
      return Response.json(path.endsWith('/catalog') ? catalog : {membership:typeof member==='function'?member():member,ledger:[]});
    }
    calls.push({path,init});
    if (reply) return reply(path,init);
    return Response.json(path.endsWith('/checkout') ? {checkout_url:'https://checkout.creem.io/example'} : {portal_url:'https://creem.io/portal'});
  };
  t.after(()=>{globalThis.fetch=original;Object.defineProperty(globalThis,'location',{configurable:true,value:location});});
  const view=render(React.createElement(PlusPanel,{userId:owner,enabled:true,onOpenModels}));
  await screen.findByText('My credits & billing');
  assertEnglish(view.container.innerHTML);
  return {...view,calls,redirects,read};
}

function assertPost(call,route,body) {
  assert.equal(call.path,'/api/creem/'+route);
  assert.equal(call.init.method,'POST');
  assert.equal(call.init.credentials,'include');
  assert.equal(call.init.redirect,'error');
  assert.equal(call.init.headers['X-Workspace-Account'],owner);
  assert.deepEqual(JSON.parse(call.init.body),body);
}

test('Free displays all five USD offers, feature limits and four session-bound hosted checkouts',async t=>{
  let opened=false;
  const {calls,redirects,container}=await mount(t,{onOpenModels:()=>{opened=true;}});
  assert.equal(screen.getAllByRole('article').length,5);
  assert.ok(card('Free').getByText('$0'));
  assert.ok(card('Pro').getByText('Recommended'));
  assert.ok(card('Pro').getByText('All workflow features'));
  assert.equal(screen.getAllByText('All Pro features').length,2);
  assert.match(container.textContent,/auto-renew monthly.*Cancel anytime.*14-day refunds.*zero credits/);
  assert.equal(screen.getByRole('link',{name:/14-day/}).getAttribute('href'),'/billing-refund-policy.html');
  fireEvent.click(button('Configure API keys'));
  assert.equal(opened,true);
  for (const [name,price,credits,jobs] of [['Plus',12,'2,000',1],['Pro',29,'5,500',2],['Max',69,'14,000',3],['Ultra',149,'32,000',5]]) {
    const plan=card(name);
    assert.ok(plan.getByText('$'+price));
    assert.ok(plan.getByText(credits+' credits'));
    assert.ok(plan.getByText(jobs+' concurrent '+(jobs===1?'job':'jobs')));
    const cta=plan.getByRole('button',{name:'Subscribe'});
    fireEvent.click(cta);
    await waitFor(()=>assert.equal(cta.disabled,false));
    assertPost(calls.at(-1),'checkout',{plan:name.toLowerCase()});
  }
  assert.deepEqual(redirects,Array(4).fill('https://checkout.creem.io/example'));
  assert.equal(calls.length,4);
});

test('active Pro with zero remaining credits, including scheduled cancellation, can only open the portal',async t=>{
  const {calls,redirects}=await mount(t,{member:{...pro,available:0,cancelAtPeriodEnd:true}});
  assert.ok(screen.getByText('Canceled'));
  assert.ok(screen.getByText('Access until'));
  assert.ok(card('Pro').getByText('Current plan'));
  assert.equal(screen.queryByText('Subscribe'),null);
  for (const action of [button('Manage billing'),button('Manage billing & cancel'),card('Ultra').getByRole('button',{name:'Billing portal'})]) {
    fireEvent.click(action);
    await waitFor(()=>assert.equal(action.disabled,false));
    assertPost(calls.at(-1),'portal',{});
  }
  assert.deepEqual(redirects,Array(3).fill('https://creem.io/portal'));
});

test('paused checkout still offers billing and invoices to a past customer',async t=>{
  const {calls}=await mount(t,{checkout:false,member:{...free,status:'expired',hasCreemCustomer:true}});
  const disabled=screen.getAllByRole('button',{name:'Opening soon'});
  assert.equal(disabled.length,4);
  for (const cta of disabled) assert.equal(cta.disabled,true);
  assert.equal(screen.getByRole('link',{name:'Compare plans'}).getAttribute('href'),'/pricing.html');
  fireEvent.click(button('Manage billing & cancel'));
  await waitFor(()=>assert.equal(calls.length,1));
  assertPost(calls[0],'portal',{});
});

for (const [name,member,cta,url] of [
  ['checkout',free,'Subscribe','https://creem.io.attacker.invalid'],
  ['portal',pro,'Manage billing','https://other@creem.io'],
  ['plain HTTP',pro,'Manage billing','http://creem.io'],
]) test(name+' rejects an unsafe redirect and unlocks the controls',async t=>{
  const {container,redirects}=await mount(t,{member,reply:()=>Response.json({portal_url:url,checkout_url:url})});
  const action=card('Pro').getByRole('button',{name:cta});
  fireEvent.click(action);
  await screen.findByRole('alert');
  assert.equal(action.disabled,false);
  assertEnglish(container.innerHTML);
  assert.deepEqual(redirects,[]);
});

test('checkout return drops only billing parameters and never grants access from the URL',async t=>{
  window.history.replaceState({keep:true},'','/?view=plus&billing=success&checkout_id=x&subscription_id=y&order_id=q&customer_id=z&product_id=p&signature=s&request_id=r&keep=1#anchor');
  let confirmed=false;
  const {calls,read}=await mount(t,{member:()=>confirmed?pro:free});
  assert.ok(screen.getByText(/Waiting for Creem/));
  assert.equal(screen.queryByText('Subscribe'),null);
  assert.equal(window.location.search,'?view=plus&keep=1');
  assert.equal(window.location.hash,'#anchor');
  assert.deepEqual(window.history.state,{keep:true});
  confirmed=true;
  fireEvent.click(button('Refresh status'));
  await screen.findByText('4,260');
  assert.ok(card('Pro').getByText('Current plan'));
  assert.equal(screen.queryByText(/Waiting for Creem/),null);
  assert.deepEqual(read,['/api/plus/catalog','/api/plus/account','/api/plus/account']);
  assert.deepEqual(calls,[]);
});

test('checkout cannot be repeated in flight or redirect after the panel closes',async t=>{
  let finish;
  const {unmount,calls,redirects}=await mount(t,{reply:()=>new Promise(resolve=>{finish=resolve;})});
  fireEvent.click(card('Max').getByRole('button',{name:'Subscribe'}));
  assert.ok(button('Opening…').disabled);
  assert.ok(card('Plus').getByRole('button',{name:'Subscribe'}).disabled);
  assert.equal(calls.length,1);
  unmount();
  assert.equal(calls[0].init.signal.aborted,true);
  finish(Response.json({checkout_url:'https://checkout.creem.io/test'}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(redirects,[]);
});
