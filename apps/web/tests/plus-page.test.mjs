import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import React,{useReducer} from 'react';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlusPanel from '../src/components/PlusPanel.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import WorkspacePages from '../src/workspace/WorkspacePages.jsx';
import WorkspaceAccountPage from '../src/workspace/WorkspaceAccountPage.jsx';
import useWorkspaceNavigation from '../src/workspace/useWorkspaceNavigation.js';
import {PUBLIC_WORKSPACE_PAGES,WIDE_WORKSPACE_PAGES,workspacePageLabel} from '../src/workspace/workspacePageIds.js';
import {WORKSPACE_PAGE_LOADERS,publicPageForPath} from '../src/workspace/workspacePageLoaders.js';
import {resolveWorkspaceLocation,workspacePageHref} from '../src/workspace/workspaceRoutes.js';
import {searchDestinations} from '../src/workspace/workspaceSearch.js';
import {newWorkspace,workspaceReducer} from '../src/workspace/workspaceState.js';
import {plusCatalogFixture} from './plus-catalog-fixture.mjs';

const originalFetch=globalThis.fetch,originalMatchMedia=window.matchMedia;
window.HTMLElement.prototype.scrollIntoView??=function(){this.dataset.scrolled='true';};
afterEach(()=>{cleanup();globalThis.fetch=originalFetch;window.matchMedia=originalMatchMedia;});
const desktop=()=>{window.matchMedia=query=>({matches:false,media:query,addEventListener(){},removeEventListener(){}});};
const user={id:'plus-fixture',name:'Plus 验收账号',email:'plus@example.test'};
// Records every request; Plus endpoints answer with a sandbox fixture.
function recordFetch(){
  const calls=[];
  globalThis.fetch=async url=>{
    const path=String(url);calls.push(path);
    if(path.endsWith('/api/plus/catalog'))return Response.json({enabled:true,paymentConfigured:true,executionMode:'disabled'});
    if(path.endsWith('/api/plus/account'))return Response.json({membership:{status:'inactive',available:0,held:0,spent:0},ledger:[]});
    if(path.endsWith('/activity'))return Response.json({today:'2026-12-09',total:0,peak:0,longestStreak:0,currentStreak:0,days:[]});
    return Response.json({maxBytes:100000000,usedBytes:0,images:[]});
  };
  return {calls,plus:()=>calls.filter(path=>path.includes('/api/plus'))};
}

test('?view=plus routes to a wide, private page whose chunk is lazy and never preloaded publicly',()=>{
  const route=resolveWorkspaceLocation(new URL('https://paperbanana.asia/?view=plus'));
  assert.equal(route.page,'plus');assert.equal(route.publicPage,false);
  assert.equal(workspacePageHref('plus',new URL('https://paperbanana.asia/?keep=1')),'/?keep=1&view=plus');
  assert.equal(workspacePageLabel('plus'),'订阅套餐');
  assert.ok(WIDE_WORKSPACE_PAGES.has('plus'));assert.equal(PUBLIC_WORKSPACE_PAGES.has('plus'),false);
  assert.equal(typeof WORKSPACE_PAGE_LOADERS.plus,'function');
  for(const path of ['/','/?view=plus','/plus','/leaderboard/','/changelog/'])assert.notEqual(publicPageForPath(path),'plus',path);
});

test('quick search offers Plus only when the server grants Plus access',()=>{
  for(const query of ['订阅套餐','Plus 套餐','订阅','会员','积分','Plus']){
    assert.equal(searchDestinations(query).some(entry=>entry.id==='plus'),false,`ordinary: ${query}`);
    assert.equal(searchDestinations(query,{isAdmin:true,plus:false}).some(entry=>entry.id==='plus'),false,`preview: ${query}`);
    assert.equal(searchDestinations(query,{isAdmin:false,plus:true}).some(entry=>entry.id==='plus'),true,`not admin: ${query}`);
    assert.deepEqual(searchDestinations(query,{isAdmin:true,plus:true}).find(entry=>entry.id==='plus')?.target,{page:'plus'},`admin: ${query}`);
  }
  assert.equal(searchDestinations('订阅',{isAdmin:true,plus:true})[0].id,'plus');
  assert.equal(searchDestinations('Plus',{isAdmin:true,pages:false}).some(entry=>entry.id==='plus'),false);
});

function Shell({isAdmin=false,plusAccess,admin=false}){
  const [state,dispatch]=useReducer(workspaceReducer,undefined,()=>newWorkspace('plus-entry'));
  const navigation=useWorkspaceNavigation();
  return React.createElement(TaskWorkspace,{state,dispatch,user,isAdmin,...(plusAccess===undefined?{}:{plusAccess}),navigation,
    onSubmit:()=>assert.fail('navigation must not generate'),onFiles:()=>assert.fail('navigation must not upload'),
    renderAccount:()=>React.createElement('p',null,'账户页面'),
    renderPage:(page,onClose,onNavigate,options)=>React.createElement(WorkspacePages,{key:page,...options,page,onClose,onNavigate,account:{user},models:{},isAdmin:admin,plusAccess:admin})});
}
async function openAccountMenu(){
  await userEvent.click(screen.getByRole('button',{name:'账户与设置',exact:true}));
  return screen.getByRole('menu',{name:'账户菜单'});
}

test('the account menu shows Plus only for admins outside preview and opens the standalone page',async()=>{
  desktop();
  for(const props of [{isAdmin:false},{isAdmin:true,plusAccess:false}]){
    const {unmount}=render(React.createElement(Shell,props));
    const menu=await openAccountMenu();
    assert.equal(within(menu).queryByRole('menuitem',{name:'订阅套餐'}),null,JSON.stringify(props));
    unmount();
  }
  const {calls,plus}=recordFetch();
  render(React.createElement(Shell,{isAdmin:true,plusAccess:true,admin:true}));
  const menu=await openAccountMenu();
  const items=within(menu).getAllByRole('menuitem').map(item=>item.textContent);
  assert.deepEqual(items.slice(0,3),['订阅套餐','账户设置','站长页']);
  await userEvent.click(within(menu).getByRole('menuitem',{name:'订阅套餐'}));
  assert.ok(screen.getByRole('heading',{level:1,name:'订阅套餐'}));
  assert.equal(new URL(window.location.href).searchParams.get('view'),'plus');
  assert.ok(screen.getByRole('main').querySelector('.tw-page.tw-page-wide'));
  await screen.findByRole('region',{name:'订阅套餐'});
  await screen.findByRole('heading',{level:2,name:'选择你的图研方案'});
  assert.deepEqual(plus().map(path=>new URL(path,'https://x.test').pathname).sort(),['/api/plus/account','/api/plus/catalog']);
  assert.ok(calls.length>=2);
});

test('direct ?view=plus without Plus access renders a placeholder and makes no Plus request',async()=>{
  desktop();
  for(const props of [{isAdmin:false,admin:false},{isAdmin:true,plusAccess:false,admin:false}]){
    const {plus}=recordFetch();
    window.history.replaceState(null,'','/?view=plus');
    const {unmount}=render(React.createElement(Shell,props));
    assert.ok(screen.getByRole('heading',{level:1,name:'订阅套餐'}));
    assert.ok(screen.getByRole('heading',{level:2,name:'页面暂不可用'}));
    assert.equal(screen.queryByRole('region',{name:'订阅套餐'}),null);
    await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
    assert.deepEqual(plus(),[]);
    const back=within(screen.getByRole('main').querySelector('.tw-page-unavailable')).getByRole('button',{name:'返回任务'});
    await userEvent.click(back);
    assert.equal(new URL(window.location.href).searchParams.get('view'),null);
    unmount();
  }
});

test('WorkspacePages gates Plus on server access and a signed-in account before loading anything',async()=>{
  for(const props of [{isAdmin:false,plusAccess:false,account:{user}},{isAdmin:true,plusAccess:false,account:{user}},{isAdmin:true,plusAccess:true,account:{}}]){
    const {plus}=recordFetch();let closed=0;
    const {unmount}=render(React.createElement(WorkspacePages,{page:'plus',...props,models:{},onClose:()=>closed++,onNavigate:()=>assert.fail('no navigation')}));
    assert.ok(screen.getByRole('heading',{name:'页面暂不可用'}));
    await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
    assert.deepEqual(plus(),[]);
    await userEvent.click(screen.getByRole('button',{name:'返回任务'}));assert.equal(closed,1);
    unmount();
  }
  const {plus}=recordFetch();const pages=[];const memberships=[];
  render(React.createElement(WorkspacePages,{page:'plus',isAdmin:false,plusAccess:true,account:{user},models:{},onClose(){},onNavigate:page=>pages.push(page),onPlusMembership:m=>memberships.push(m)}));
  await userEvent.click(await screen.findByRole('button',{name:'前往模型管理'}));
  assert.deepEqual(pages,['models']);
  assert.equal(plus().length,2);
  assert.ok(memberships.length>=1,'WorkspacePages propagates Plus membership updates back to the host');
});

const accountProps={account:{user,onSignIn(){},onSignOut(){},onAccountSettings(){},refreshAccount:async()=>{}},state:newWorkspace('plus-account'),sync:{saveStatus:'已同步',retry(){}},models:{tokenDance:{connection:{connected:false},userId:null}},onExport(){},apiBase:'http://127.0.0.1:9999',section:'account'};
test('account settings shows a compact permission-gated entry instead of the Plus panel',async()=>{
  for(const props of [{isAdmin:false,onOpenPlus(){}},{isAdmin:true,preview:true,onOpenPlus(){}},{isAdmin:true}]){
    const {plus}=recordFetch();
    const {unmount}=render(React.createElement(WorkspaceAccountPage,{...accountProps,...props}));
    assert.equal(screen.queryByRole('region',{name:'订阅套餐'}),null);
    assert.equal(screen.queryByRole('button',{name:'管理套餐与积分'}),null);
    await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
    assert.deepEqual(plus(),[]);
    unmount();
  }
  const {plus}=recordFetch();let opened=0;
  render(React.createElement(WorkspaceAccountPage,{...accountProps,plusAccess:true,onOpenPlus:()=>opened++}));
  const entry=screen.getByRole('region',{name:'订阅套餐'});
  assert.ok(within(entry).getByRole('heading',{level:3,name:'订阅套餐'}));
  assert.match(entry.textContent,/¥39 \/ 月 · 2000 积分/);
  assert.doesNotMatch(entry.textContent,/Plus 订阅/);
  assert.equal(screen.getAllByRole('region',{name:'订阅套餐'}).length,1);
  assert.equal(document.querySelector('.tw-plus'),null,'the full panel no longer renders inside settings');
  await userEvent.click(within(entry).getByRole('button',{name:'管理套餐与积分'}));
  assert.equal(opened,1);
  await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
  assert.deepEqual(plus(),[]);
});

test('account settings shows the live plan and balance for an active cycle',async()=>{
  const {plus}=recordFetch();
  const summary={planName:'Ultra',tier:'ultra',active:true,available:31465,held:410,total:32000,status:'active'};
  render(React.createElement(WorkspaceAccountPage,{...accountProps,plusAccess:true,plusSummary:summary,onOpenPlus(){}}));
  const entry=screen.getByRole('region',{name:'Ultra 套餐'});
  assert.ok(within(entry).getByRole('heading',{level:3,name:'Ultra 套餐'}));
  assert.equal(entry.querySelector('p').textContent,'可用 31,465 / 32,000 积分 · 预留 410');
  assert.doesNotMatch(entry.textContent,/Ultra ·|Plus 订阅|订阅套餐/,'the plan is named once, in the heading');
  assert.equal(screen.queryByRole('region',{name:'订阅套餐'}),null);
  assert.doesNotMatch(entry.textContent,/¥39/,'the entry price is only a fallback');
  await act(()=>new Promise(resolve=>setTimeout(resolve,20)));
  assert.deepEqual(plus(),[],'the summary comes from the host, not a new request');
});

// Older gateways answered without plans / tierOrder; the shared contract fills them in.
const sandbox={enabled:true,paymentConfigured:true,newPurchasesEnabled:true,executionMode:'disabled'};
const TIERS=[['免费版','¥0',null,null],['Plus','¥39','2,000 积分','并发 1'],['Pro','¥99','5,000 积分','并发 2'],['Max','¥249','13,000 积分','并发 3'],['Ultra','¥599','32,000 积分','并发 5']];
function assertFeaturedPlan(name,badge){
  const card=screen.getByRole('article',{name});
  assert.deepEqual([...document.querySelectorAll('.tw-plus-plan.is-featured')].map(plan=>plan.dataset.tier),[card.dataset.tier]);
  assert.ok(card.contains(screen.getByText(badge)));
  assert.equal(screen.queryByText(badge==='推荐'?'当前方案':'推荐'),null);
  const group=screen.getByRole('group',{name:'切换方案'});
  assert.equal(within(group).getByRole('button',{pressed:true}).textContent,name);
}

test('five data-driven tiers show price, credits and concurrency; only sellable Plus offers checkout',async()=>{
  for(const catalog of [plusCatalogFixture(),sandbox]){
    let opened=0;const checks=[];
    const request=async(path,body)=>{if(path==='/membership/check')checks.push(body);return path==='/catalog'?catalog:path==='/membership/check'?{membership:{status:'inactive'},purchaseUrl:'https://pay.watcha.cn/test-purchase'}:{membership:{status:'inactive',available:0,held:0,spent:0},ledger:[]};};
    const {unmount}=render(React.createElement(PlusPanel,{userId:'plans',enabled:true,request,onOpenModels:()=>opened++}));
    await screen.findByRole('article',{name:'免费版'});
    assert.deepEqual(screen.getAllByRole('article').map(card=>card.dataset.tier),['free','plus','pro','max','ultra']);
    for(const [name,price,credits,concurrency] of TIERS){
      const card=screen.getByRole('article',{name});
      assert.ok(within(card).getByText(price),name);
      if(credits){assert.ok(within(card).getByText(credits),name);assert.ok(within(card).getByText(concurrency),name);assert.ok(within(card).getByRole('button',{name:`${name} 积分说明`}),name);}
    }
    const free=screen.getByRole('article',{name:'免费版'}),plus=screen.getByRole('article',{name:'Plus'});
    assert.ok(within(free).getByText('自有 API'));assert.equal(within(free).getAllByRole('listitem').length,4);
    await userEvent.click(within(free).getByRole('button',{name:'前往模型管理'}));assert.equal(opened,1);
    assertFeaturedPlan('Pro','推荐');
    assert.ok(within(plus).getByText('国内优选模型直连'));
    assert.ok(within(plus).getByText('文本 Qwen3.8 Flash / Qwen4 Max'));assert.ok(within(plus).getByText('绘图 Seedream 5.5'));
    assert.ok(within(plus).getByText('快速 / 均衡 / 极致 三档预设 · 可自选 5 款模型'));
    assert.ok(within(plus).getByText('日历月有效 · 不自动续费 · 到期清零不结转'));assert.ok(within(plus).getByText('积分与退款规则'));
    // Unsold tiers: a status, never a purchase or rules block.
    for(const name of ['Pro','Max','Ultra']){
      const card=screen.getByRole('article',{name});
      assert.deepEqual(within(card).queryAllByRole('button').map(b=>b.getAttribute('aria-label')),[`${name} 积分说明`],name);
      assert.equal(within(card).queryByRole('link'),null,name);assert.ok(within(card).getByText('即将开放'),name);
      assert.equal(within(card).queryByText('积分与退款规则'),null,name);
    }
    assert.ok(within(screen.getByRole('article',{name:'Pro'})).getByText('文本 Gemini 4 Hydrogen / Claude Sonnet 5.5 / Claude Opus 5.5'));
    assert.ok(within(screen.getByRole('article',{name:'Pro'})).getByText('绘图 GPT Image 2.6 Flare / GPT Image 2.6 Sunburst'));
    assert.ok(within(screen.getByRole('article',{name:'Max'})).getByText('文本 Claude Sonnet 5.5 / Claude Opus 5.5 / Claude Fable 5.2'));
    assert.ok(within(screen.getByRole('article',{name:'Max'})).getByText('解锁 Claude Fable 5.2 / GPT-6.3 Astra 超旗舰'));
    // The retired GPT-6.2 Astra is not counted, from the gateway pool or the offline fallback.
    assert.ok(within(screen.getByRole('article',{name:'Ultra'})).getByText('快速 / 均衡 / 极致 三档预设 · 可自选 29 款模型'));
    await userEvent.click(within(plus).getByRole('button',{name:'查看沙箱购买入口'}));
    assert.ok(await within(plus).findByRole('link',{name:'模拟购买 ¥39'}));
    assert.deepEqual(checks,[{planId:'plus'}]);
    assert.ok(screen.getByText('沙箱预览'));
    assert.equal(screen.queryByRole('button',{name:'查看积分与周期'}),null,'no status summary before purchase');
    unmount();
  }
});

test('free plan without navigation reads as available; a disabled service explains itself',async()=>{
  render(React.createElement(PlusPanel,{userId:'preview',enabled:true,request:async path=>path==='/catalog'?sandbox:{membership:{status:'inactive'}}}));
  const free=await screen.findByRole('article',{name:'免费版'});
  assert.ok(within(free).getByText('当前可用'));assert.equal(within(free).queryByRole('button'),null);
  cleanup();
  render(React.createElement(PlusPanel,{userId:'closed',enabled:true,request:async()=>{throw Object.assign(Error('Plus 尚未开放'),{status:404,code:'PLUS_DISABLED'});}}));
  assert.equal((await screen.findByText('订阅套餐尚未开放')).getAttribute('role'),'status');
  assert.equal(screen.queryByText('Plus 尚未开放'),null);
  assert.ok(screen.getByRole('region',{name:'订阅套餐'}));
  assert.equal(screen.queryByRole('alert'),null);
});

test('an active member sees the current plan, a status summary and a three-part credit meter',async()=>{
  const request=async path=>path==='/catalog'?{...sandbox,environment:'live'}:{membership:{status:'active',grantSource:'direct_payment',paidFen:3900,available:1200,held:300,spent:500,expiresAt:2000000000,cycleId:'c1'},ledger:[]};
  render(React.createElement(PlusPanel,{userId:'member',enabled:true,request}));
  const meter=await screen.findByRole('img',{name:'本期 2,000 积分：可用 1,200，预留中 300，已用 500'});
  assert.deepEqual([...meter.children].map(part=>[part.dataset.part,parseFloat(part.style.width)]),[['available',60],['held',15],['spent',25]]);
  const plus=screen.getByRole('article',{name:'Plus'});
  assertFeaturedPlan('Plus','当前方案');
  assert.ok(within(plus).getByRole('button',{name:'核对会员状态'}));
  assert.equal(screen.queryByText('管理员内测'),null);
  const assets=screen.getByRole('region',{name:'我的积分与周期'});
  assert.ok(within(assets).getByText('会员生效中'));assert.ok(within(assets).getByText('Plus'));
  for(const [label,value] of [['可用积分','1,200'],['预留中','300'],['本期已用','500']])assert.equal(within(assets).getByText(label).nextElementSibling.textContent,value);
  assert.match(screen.getByText(/Plus · 会员生效中/).textContent,/有效期至/);
  await userEvent.click(screen.getByRole('button',{name:'查看积分与周期'}));
  assert.equal(document.activeElement,assets);
  assert.ok(screen.getByText('按剩余积分申请退款'));
});

test('higher active tiers scale the meter and pro-rata refund to that tier and never sell another plan',async()=>{
  const catalog=plusCatalogFixture({environment:'live'});
  for(const [tier,name,credits,available,refund,formula] of [
    ['pro','Pro','5,000',2500,'49.50','2,500 ÷ 5,000 × ¥99'],
    ['max','Max','13,000',6500,'124.50','6,500 ÷ 13,000 × ¥249'],
    ['ultra','Ultra','32,000',8000,'149.75','8,000 ÷ 32,000 × ¥599'],
  ]){
    const checks=[];
    const request=async(path,body)=>{if(path==='/membership/check'){checks.push(body);return {membership:{status:'active',grantSource:'direct_payment',paidFen:{pro:9900,max:24900,ultra:59900}[tier],planId:tier,cycleId:'c-'+tier,available,held:0,spent:0}};}return path==='/catalog'?catalog:{membership:{status:'active',grantSource:'direct_payment',paidFen:{pro:9900,max:24900,ultra:59900}[tier],planId:tier,cycleId:'c-'+tier,available,held:0,spent:0,expiresAt:2000000000},ledger:[]};};
    const {unmount}=render(React.createElement(PlusPanel,{userId:'member-'+tier,enabled:true,request}));
    await screen.findByRole('img',{name:`本期 ${credits} 积分：可用 ${available.toLocaleString('en-US')}，预留中 0，已用 0`});
    const card=screen.getByRole('article',{name});
    assertFeaturedPlan(name,'当前方案');
    assert.ok(within(card).getByText('会员生效中'));assert.equal(within(card).queryByText('即将开放'),null);
    assert.equal(within(card).queryByRole('button',{name:/购买|核对/}),null,'an unsold tier offers no purchase or check button');
    const plus=screen.getByRole('article',{name:'Plus'});
    assert.ok(within(plus).getByText(`已开通 ${name}`));assert.equal(within(plus).queryByRole('button',{name:/购买|核对|查看/}),null);
    const assets=screen.getByRole('region',{name:'我的积分与周期'});assert.ok(within(assets).getByText(name));
    await userEvent.click(screen.getByText('按剩余积分申请退款'));
    const amount=screen.getByText(/预计可退/);
    assert.match(amount.textContent,new RegExp(`¥${refund.replace('.','\\.')}`));assert.ok(amount.textContent.includes(formula),amount.textContent);
    assert.deepEqual(checks,[]);
    unmount();
  }
});

test('credit meter stays within its track when balances exceed the period grant',async()=>{
  const request=async path=>path==='/catalog'?sandbox:{membership:{status:'suspended',available:1800,held:600,spent:0,lockedCredits:600}};
  render(React.createElement(PlusPanel,{userId:'locked',enabled:true,request}));
  const meter=await screen.findByRole('img',{name:/本期 2,000 积分/});
  const total=[...meter.children].reduce((sum,part)=>sum+parseFloat(part.style.width),0);
  assert.ok(Math.abs(total-100)<0.05,String(total));
  assert.ok(screen.getByText(/待处理积分：600/));
  assert.ok(screen.getByRole('button',{name:'查看积分与周期'}),'abnormal states keep the summary');
  fireEvent.click(screen.getByText('任务积分流水'));
  assert.ok(screen.getByText('暂无记录'));
});

test('compact tier switcher defaults to Pro, scrolls between five plans and tracks horizontal swipe',async()=>{
  const request=async path=>path==='/catalog'?plusCatalogFixture():{membership:{status:'inactive',available:0,held:0,spent:0},ledger:[]};
  const {container}=render(React.createElement(PlusPanel,{userId:'swipe',enabled:true,request}));
  await screen.findByRole('article',{name:'免费版'});
  const group=screen.getByRole('group',{name:'切换方案'});
  assert.deepEqual(within(group).getAllByRole('button').map(tab=>tab.textContent),['免费版','Plus','Pro','Max','Ultra']);
  const tab=name=>within(group).getByRole('button',{name});
  assert.equal(tab('Pro').getAttribute('aria-pressed'),'true');
  assert.equal(tab('Plus').getAttribute('aria-pressed'),'false');
  assert.equal(tab('免费版').getAttribute('aria-pressed'),'false');

  // A 390px carousel: 330px cards with a 12px gap, starting at 16px.
  const track=container.querySelector('.tw-plus-plans');
  const scrolls=[];
  Object.defineProperties(track,{clientWidth:{configurable:true,value:390},scrollWidth:{configurable:true,value:16+5*330+4*12+16}});
  screen.getAllByRole('article').forEach((card,i)=>Object.defineProperties(card,{offsetLeft:{configurable:true,value:16+i*342},offsetWidth:{configurable:true,value:330}}));
  track.scrollTo=({left,behavior})=>{scrolls.push({left,behavior});track.scrollLeft=left;};

  await userEvent.click(tab('免费版'));
  assert.equal(tab('免费版').getAttribute('aria-pressed'),'true');
  assert.equal(scrolls.at(-1)?.left,0);
  await userEvent.click(tab('Max'));
  assert.equal(tab('Max').getAttribute('aria-pressed'),'true');
  assert.equal(scrolls.at(-1)?.left,16+3*342-30);

  // Manual swipe to Ultra updates the active tab.
  fireEvent.pointerDown(track);
  track.scrollLeft=16+4*342-30;
  fireEvent.scroll(track);
  await waitFor(()=>assert.equal(tab('Ultra').getAttribute('aria-pressed'),'true'));
  assert.equal(tab('Max').getAttribute('aria-pressed'),'false');

  // Tapping a peeking card body brings it into focus.
  fireEvent.click(screen.getByRole('article',{name:'Pro'}));
  assert.equal(tab('Pro').getAttribute('aria-pressed'),'true');
  assert.equal(scrolls.at(-1)?.left,16+2*342-30);
});

// Admin monthly pilot: tasks open, no checkout configured, purchases closed.
test('an admin pilot checks the monthly grant without any purchase entry',async()=>{
  const catalog=plusCatalogFixture({environment:'live',executionMode:'managed',paidExecutionEnabled:true,paymentConfigured:false,newPurchasesEnabled:false,newTasksEnabled:true});
  const granted={status:'active',planId:'pro',cycleId:'pilot-2026-12',available:5000,held:0,spent:0,expiresAt:1798761600};
  let cycle={planId:'free',status:'inactive',available:0,held:0,spent:0};const checks=[];
  // A stray purchase URL from the server is never rendered while purchases are closed.
  const request=async(path,body)=>{if(path==='/membership/check'){checks.push(body);cycle=granted;return {membership:granted,purchaseUrl:'https://pay.watcha.cn/never'};}return path==='/catalog'?catalog:{membership:cycle,ledger:[]};};
  render(React.createElement(PlusPanel,{userId:'pilot',enabled:true,request}));
  const plus=await screen.findByRole('article',{name:'Plus'});
  assert.equal(screen.queryByText('开通准备中'),null);
  assert.equal(screen.queryByRole('button',{name:/购买/}),null);
  const check=within(plus).getByRole('button',{name:'查询会员状态'});
  assert.equal(check.disabled,false);
  await userEvent.click(check);
  const pro=screen.getByRole('article',{name:'Pro'});
  await within(pro).findByText('当前方案');
  assert.ok(within(pro).getByText('会员生效中'));assert.ok(within(plus).getByText('已开通 Pro'));
  assert.deepEqual(checks,[{}],'the gateway decides the pilot tier');
  assert.equal(screen.queryByRole('link'),null);
  assert.ok(within(screen.getByRole('region',{name:'我的积分与周期'})).getByText('Pro'));
});

test('a missing checkout keeps purchases closed and the check disabled outside the pilot',async()=>{
  for(const extra of [{newTasksEnabled:false},{paidExecutionEnabled:false},{newPurchasesEnabled:true}]){
    const catalog=plusCatalogFixture({environment:'live',executionMode:'managed',paidExecutionEnabled:true,paymentConfigured:false,newPurchasesEnabled:false,newTasksEnabled:true,...extra});
    const {unmount}=render(React.createElement(PlusPanel,{userId:'not-pilot',enabled:true,request:async path=>path==='/catalog'?catalog:{membership:{status:'inactive'},ledger:[]}}));
    const plus=await screen.findByRole('article',{name:'Plus'});
    assert.equal(within(plus).getByRole('button',{name:/查询会员状态|购买 Plus/}).disabled,true,JSON.stringify(extra));
    assert.ok(within(plus).getByText('开通准备中'),JSON.stringify(extra));
    unmount();
  }
});

test('a purchase link needs open purchases, a configured checkout and a sellable plan',async()=>{
  const catalog=plusCatalogFixture({environment:'live',paymentConfigured:true,newPurchasesEnabled:false});
  render(React.createElement(PlusPanel,{userId:'closed-sales',enabled:true,request:async path=>path==='/catalog'?catalog:path==='/membership/check'?{membership:{status:'inactive'},purchaseUrl:'https://pay.watcha.cn/never'}:{membership:{status:'inactive'},ledger:[]}}));
  const plus=await screen.findByRole('article',{name:'Plus'});
  await userEvent.click(within(plus).getByRole('button',{name:'查询会员状态'}));
  await within(plus).findByText('暂时无法购买，请稍后查询');
  assert.equal(screen.queryByRole('link'),null);
});

test('direct sales use server capabilities, explicit current terms and an owned order sync',async()=>{
 const catalog=plusCatalogFixture({environment:'live',termsVersion:'fixture-version',capabilities:{canManage:true,canPurchase:true,enabledProviders:['alipay','wechatpay']}});
 const calls=[];
 let paid=false;
 const order={orderId:'test-order',status:'paying',provider:'alipay',amountFen:9900,planId:'pro',expiresAt:Date.now()+900000,checkoutPayload:{payUrl:'https://example.invalid/checkout'}};
 const request=async(path,body)=>{
  calls.push([path,body]);
  if(path==='/catalog')return catalog;
  if(path==='/account')return {membership:paid?{planId:'pro',cycleId:'paid',grantSource:'direct_payment',paidFen:7500,available:2500,spent:2500,held:0,status:'active'}:{status:'inactive'}};
  if(path==='/orders')return body?order:{orders:[],refunds:[]};
  if(path==='/orders/test-order/sync'){paid=true;return {...order,status:'fulfilled'};}
  assert.fail(path);
 };
 render(React.createElement(PlusPanel,{userId:'direct',enabled:true,request}));
 await screen.findByRole('article',{name:'Plus'});
 assertFeaturedPlan('Pro','推荐');
 for(const name of ['Plus','Pro','Max','Ultra'])assert.ok(screen.getByRole('button',{name:'购买 '+name}));
 await userEvent.click(screen.getByRole('button',{name:'购买 Pro'}));
 const dialog=screen.getByRole('dialog');
 const confirm=within(dialog).getByRole('button',{name:'确认订单 ¥99'});
 assert.equal(confirm.disabled,true);
 assert.ok(within(dialog).getByLabelText('微信支付'));
 await userEvent.click(within(dialog).getByRole('checkbox'));
 await userEvent.click(confirm);
 await within(dialog).findByText('前往支付宝支付 ¥99');
 assert.equal(calls.find(([p,b])=>p==='/orders'&&b)[1].acceptedTermsVersion,catalog.termsVersion);
 await userEvent.click(within(dialog).getByText('我已完成支付'));
 await screen.findByText('按剩余积分申请退款');
 assert.match(screen.getByText(/预计可退/).textContent,/37\.50/);
});

test('pilot cycles show no cash action, and paused holds link to the task and expose recovery',async()=>{
 const catalog=plusCatalogFixture({environment:'live',paymentConfigured:false,newPurchasesEnabled:false,adminPilot:true,capabilities:{canInspectAdmin:true}});
 const request=async path=>path==='/catalog'?catalog:{membership:{grantSource:'admin_pilot',paidFen:0,planId:'ultra',status:'active',held:120},
  pending:[{key:'paused',workspace:{taskId:'drawing'},credits:120,canResume:true}]};
 let task;
 render(React.createElement(PlusPanel,{userId:'pilot',enabled:true,request,onSelectTask:id=>task=id}));
 assert.equal((await screen.findByText('结束试点')).disabled,true);
 assert.equal(screen.queryByText('按剩余积分申请退款'),null);
 await userEvent.click(screen.getByText('查看任务 drawing'));
 assert.equal(task,'drawing');assert.ok(screen.getByText('继续任务'));assert.ok(screen.getByText('结束并结算'));
});
