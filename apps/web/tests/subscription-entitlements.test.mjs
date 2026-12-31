import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import {
  assertByokJobEntitlement, assertWorkspaceWriteEntitlement, ENTITLEMENT_TIERS, isScientificIconUnlocked, resolveEntitlements,
} from '@paperbanana/api/entitlements';
import { defaultJournalSelection } from '@paperbanana/api/journal-rules';
import { recommendedVisualProfileForJournal } from '@paperbanana/api/semantic-palettes';
import { CN_PLANS } from '../../../packages/api/src/plus.mjs';
import { chooseMenuOption, menuOptions } from './menu-helpers.mjs';
import { plusCatalogFixture } from './plus-catalog-fixture.mjs';
import { EntitlementProvider, quotaUpgrade } from '../src/plus/EntitlementContext.jsx';
import { managedTaskIssue, memberTier } from '../src/plus/plusCatalog.js';
import { hasAdminTier } from '../src/plus/plusGate.js';
import { plusRunSpec } from '../src/plus/plusWorkspace.js';
import PlusPanel from '../src/components/PlusPanel.jsx';
import PublicationExportDialog from '../src/components/PublicationExportDialog.jsx';
import JournalRulePicker from '../src/components/JournalRulePicker.jsx';
import JournalStyleGallery from '../src/components/JournalStyleGallery.jsx';
import SvgIconLibrary from '../src/components/SvgIconLibrary.jsx';
import { SCIENTIFIC_ICONS, SCIENTIFIC_ICON_CATEGORIES } from '../src/lib/scientificIcons.js';
import InfographicStudio from '../src/infographic/InfographicStudio.jsx';
import InfographicGallery from '../src/infographic/InfographicGallery.jsx';
import { templates } from '../src/infographic/templates.js';
import { renderInfographic } from '../src/infographic/render.js';
import PaperProjectDialog from '../src/workspace/PaperProjectDialog.jsx';
import TaskProjectFolders, { ProjectMenuItems } from '../src/workspace/TaskProjectFolders.jsx';
import WorkspaceVectorSettings from '../src/workspace/WorkspaceVectorSettings.jsx';
import WorkspaceDrawingSettings from '../src/workspace/WorkspaceDrawingSettings.jsx';
import { reduceWorkspaceWithTier, taskQuotaReached, useWorkspaceTier } from '../src/workspace/WorkspaceHost.jsx';
import { buildWorkspaceRequest } from '../src/workspace/workspaceExecution.js';
import { newDraft, newTask, newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

window.matchMedia = media => ({ matches:false, media, addEventListener(){}, removeEventListener(){} });
afterEach(cleanup);
const get = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const menu = name => screen.getByRole('combobox', {name});
const badge = node => node.querySelector('.tw-tier-badge')?.textContent;
const click = name => fireEvent.click(screen.getByRole('button',{name}));
const cycle = planId => ({ status:'active', planId, available:0, expiresAt:Math.floor(Date.now()/1000)+3600 });
const catalog = plusCatalogFixture({ plans:CN_PLANS, entitlements:ENTITLEMENT_TIERS });
const guest = (child, onUpgrade) => render(h(EntitlementProvider, {onUpgrade}, child));

test('CN highlights Pro ¥79 by default, and only the current plan during an active cycle', async () => {
  for (const membership of [{status:'inactive'}, cycle('plus'), cycle('max'), {...cycle('plus'), expiresAt:1}]) {
    const current = membership.expiresAt > 1;
    const plan = current ? membership.planId : 'pro';
    const request = async path => path === '/catalog' ? catalog : {membership,ledger:[]};
    render(h(PlusPanel,{userId:'fixture',enabled:true,request}));
    await waitFor(() => assert.equal(get('.tw-plus-plan-tab[aria-pressed=true]')?.dataset.plan,plan));
    assert.deepEqual(all('.tw-plus-plan.is-featured').map(el=>el.dataset.tier),[plan]);
    assert.equal(get('.tw-plus-plan-badge').textContent,current?'当前方案':'推荐');
    assert.equal(get('[data-tier=pro] .tw-plus-plan-price strong').textContent,'¥79');
    for (const [tier,count] of [['free',31],['plus',86],['pro',162]])
      assert.ok(get('[data-tier='+tier+']').textContent.includes(count+' 枚科研图标'));
    cleanup();
  }
});

test('workspace starts Free, scopes the response to the account and follows active zero-credit and expired cycles', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async (_url, options) =>
    Response.json({code:0,contractVersion:1,tier:options.headers['X-Workspace-Account']==='first'?'plus':'unknown'}));
  const {result,rerender} = renderHook(({owner,member})=>useWorkspaceTier(owner,member), {initialProps:{}});
  assert.equal(result.current,'free');
  assert.equal(fetch.mock.callCount(),0);
  rerender({owner:'first'});
  assert.equal(result.current,'free');
  await waitFor(()=>assert.equal(result.current,'plus'));
  const [url,options] = fetch.mock.calls[0].arguments;
  assert.match(url,/\/api\/entitlements$/);
  assert.equal(options.credentials,'include');
  rerender({owner:'first',member:cycle('pro')});
  assert.equal(result.current,'pro');
  rerender({owner:'first',member:{...cycle('pro'),expiresAt:1}});
  assert.equal(result.current,'free');
  rerender({owner:'first',member:{...cycle('pro'),status:'refund_requested'}});
  assert.equal(result.current,'free');
  rerender({owner:'second'});
  assert.equal(result.current,'free');
  rerender({member:cycle('max')});
  assert.equal(result.current,'free');
});

test('Free export formats and DPI remain inspectable, with upgrade actions instead of a transport call', () => {
  const upgrades=[];
  const props = {target:{layeredDocument:{}},initialFormat:'tiff',onClose(){},transport:assert.fail};
  guest(h(PublicationExportDialog,props),tier=>upgrades.push(tier));
  assert.deepEqual(Object.fromEntries(all('.tw-format-grid button').map(el=>[el.querySelector('strong').firstChild.textContent.trim(),badge(el)])),
    {PNG:undefined,SVG:undefined,PDF:'Plus',EPS:'Plus',TIFF:'Plus',PPTX:'Pro'});
  assert.ok(menuOptions(menu('DPI')).some(option=>option.textContent==='600 · Pro'));
  chooseMenuOption(menu('DPI'),'600');
  assert.equal(menu('DPI').value,'300');
  click(/升级 Plus 解锁 TIFF/);
  click(/^PPTX/);
  click(/升级 Pro 解锁 可编辑 PPTX/);
  assert.deepEqual(upgrades,['pro','plus','pro']);
  cleanup();
  render(h(EntitlementProvider,{tier:'pro'},h(PublicationExportDialog,props)));
  assert.equal(all('.tw-tier-badge').length,0);
  chooseMenuOption(menu('DPI'),'600');
  assert.equal(menu('DPI').value,'600');
});

test('all journal books are open for inspection, only adopting a locked rule upgrades', async () => {
  for (const [id,required] of [['nature','Pro'],['elsevier-general','Plus'],['plos-one'],['preprint-arxiv']]) {
    const events=[];
    guest(h(JournalRulePicker,{value:null,figureTypeId:'workflow',onClose(){},onChange:item=>events.push(item.journalId)}),
      tier=>events.push(tier));
    const book=get('[data-journal="'+id+'"]');
    assert.equal(all('[data-journal]').filter(b=>b.dataset.journal).length,60);
    assert.equal(badge(book),required);
    fireEvent.click(book);
    await waitFor(()=>assert.ok(get('.journal-confirm') && !get('.journal-confirm').disabled));
    if (required) assert.ok(get('.journal-confirm').textContent.includes(required));
    fireEvent.click(get('.journal-confirm'));
    assert.deepEqual(events,[required?.toLowerCase() || id]);
    cleanup();
  }
});

test('all 12 journal style cards stay browsable on Plus, applying requires Pro', () => {
  const events=[];
  render(h(JournalStyleGallery,{tier:'plus',onApplyJournalStyle:assert.fail,onUpgrade:tier=>events.push(tier)}));
  assert.equal(screen.getAllByRole('article').length,12);
  for (const button of all('.jsg-apply')) fireEvent.click(button);
  assert.deepEqual(events,Array(12).fill('pro'));
});

test('first Free project is editable, second requires Plus, grandfathered profiles survive edits and can be disabled', () => {
  const upgrades=[], actions=[];
  const onUpgrade = tier=>upgrades.push(tier);
  const edit = project => guest(h(PaperProjectDialog,{project,onClose(){},dispatch:action=>actions.push(action)}),onUpgrade);
  edit();
  fireEvent.change(screen.getByLabelText('项目名称'),{target:{value:'Paper'}});
  fireEvent.click(get('.pv-disclosure'));
  assert.equal(badge(get('.pv-start')),'Pro');
  fireEvent.click(get('.pv-start'));
  click('创建项目');
  assert.equal(actions[0].type,'CREATE_PROJECT');
  cleanup();
  const profile=recommendedVisualProfileForJournal('nature');
  const projects=[1,2,3].map(n=>({id:'p'+n,title:'Paper '+n,visualProfile:profile}));
  guest(h(ProjectMenuItems,{task:{id:'t'},projects:projects.slice(0,1),dispatch:assert.fail,act:fn=>fn(),onNewProject:assert.fail}),onUpgrade);
  fireEvent.click(screen.getByRole('menuitem',{name:/新建并移入/}));
  assert.deepEqual(upgrades,['pro','plus']);
  cleanup();
  edit(projects[0]);
  click('修改对象锁需 Pro');
  fireEvent.change(screen.getByLabelText('项目名称'),{target:{value:'Edited'}});
  click('保存');
  assert.equal(actions.at(-1).patch.title,'Edited');
  assert.deepEqual(actions.at(-1).patch.visualProfile,profile);
  cleanup();
  edit(projects[1]);
  click('停用');
  click('保存');
  assert.equal(actions.at(-1).patch.visualProfile,null);
  cleanup();
  edit(projects[2]);
  click('删除项目');
  click('删除项目');
  assert.deepEqual(actions.at(-1),{type:'DELETE_PROJECT',id:'p3'});
});

test('cloud quota blocks growth only, including above-limit accounts and draft reuse', () => {
  const state=newWorkspace('first'), access=resolveEntitlements('free');
  state.tasks=Array.from({length:20},(_,i)=>({...newTask('t'+i),done:true}));
  state.selectedTaskId='t0';
  const action={type:'CREATE_TASK',id:'next'};
  assert.equal(taskQuotaReached(state,action,access),true);
  state.tasks.push(newTask('blank'));
  assert.equal(taskQuotaReached(state,{type:'APPLY_TEMPLATE',template:{title:'Example'}},access),true);
  assert.equal(taskQuotaReached(state,action,access),false);
  assert.equal(quotaUpgrade(access,'maxSyncedTasks',100),'pro');
  assert.equal(quotaUpgrade(access,'maxProjects',25),'max');
  assert.equal(quotaUpgrade(access,'maxProjects',100),null);
});

test('a grandfathered journal stays on its project without blocking a new Free figure at sync', () => {
  const state=newWorkspace('blank');
  const journalSelection=defaultJournalSelection('nature');
  state.projects=[{id:'paper',title:'Existing',journalSelection}];
  const action={type:'CREATE_TASK',id:'new',projectId:'paper'};
  for (const tier of ['free','plus','pro']) {
    const next=reduceWorkspaceWithTier(state,action,tier);
    const task=next.tasks.find(row=>row.id===next.selectedTaskId);
    assert.equal(task.projectId,'paper');
    assert.deepEqual(next.projects[0].journalSelection,journalSelection);
    assert.equal(task.journalSelection?.journalId,tier==='pro'?'nature':undefined);
    assertWorkspaceWriteEntitlement(tier,state,next);
  }
});

test('template access changes from 2 to 6 to 12 without removing any preview or renderer', () => {
  for (const [tier,count] of [[undefined,2],['plus',6],['pro',12]]) {
    const opened=[],locked=[];
    guest(h(InfographicGallery,{tier,onOpen:id=>opened.push(id)}),required=>locked.push(required));
    const cards=all('.tw-home-template');
    assert.equal(cards.length,12);
    for (const [i,card] of cards.entries()) {
      assert.match(renderInfographic(templates[i].spec),/<svg/);
      if (!tier && templates[i].id==='control') assert.equal(badge(card),'Plus');
      if (!tier && templates[i].id==='validation') assert.equal(badge(card),'Pro');
      fireEvent.click(card);
    }
    if (!tier) assert.deepEqual(opened.sort(),['discovery','protocol']);
    assert.equal(opened.length,count);
    assert.equal(locked.length,12-count);
    cleanup();
  }
});

test('real catalog unlocks 31 / 86 / 162 icons and search never changes the category rank', () => {
  assert.equal(SCIENTIFIC_ICONS.length,162);
  for (const [tier,count] of [['free',31],['plus',86],['pro',162]]) {
    const expected=[], inserted=[], locked=[];
    for (const {id} of SCIENTIFIC_ICON_CATEGORIES) {
      const group=SCIENTIFIC_ICONS.filter(icon=>icon.category===id);
      group.forEach((icon,index)=>{
        if (isScientificIconUnlocked(tier,icon.id,index,group.length)) expected.push(icon.id);
      });
    }
    assert.equal(expected.length,count);
    guest(h(SvgIconLibrary,{tier:tier==='free'?undefined:tier,onInsert:icon=>inserted.push(icon.id),onClose(){}}),
      required=>locked.push(required));
    const buttons=all('.svg-icon-grid button');
    assert.equal(buttons.length,162);
    for (const button of buttons) fireEvent.click(button);
    assert.deepEqual(inserted.sort(),expected.sort());
    assert.equal(locked.length,162-count);
    if (tier!=='pro') {
      const last=buttons.findLast(button=>badge(button)==='Pro');
      fireEvent.change(screen.getByRole('searchbox'),{target:{value:last.title.split(' · ')[0]}});
      fireEvent.click(all('.svg-icon-grid button').find(button=>button.title===last.title));
      assert.equal(locked.at(-1),'pro');
      assert.equal(inserted.length,count);
    }
    cleanup();
  }
});

test('panel composition requires Plus, and infographic PPTX and caption checks require Pro', () => {
  const events=[];
  const props={projects:[{id:'paper',title:'Example'}],tasks:[],actions:{},onCompose:id=>events.push(id)};
  guest(h(TaskProjectFolders,props),tier=>events.push(tier));
  click(/论文拼版/);
  cleanup();
  render(h(TaskProjectFolders,{...props,tier:'plus'}));
  click(/论文拼版/);
  cleanup();
  render(h(InfographicStudio,{templateId:'protocol',drafts:new Map(),tier:'plus',onClose(){},onBack(){},
    onUpgrade:tier=>events.push(tier)}));
  click(/导出 PPTX.*Pro/);
  click(/图注与核对.*Pro/);
  assert.deepEqual(events,['plus','paper','pro','pro']);
});

test('Free vector settings leave locked publication palettes and 600 DPI unchanged', () => {
  const events=[];
  const settings={...newDraft().settings.advanced,vectorEngine:'plot',figureTypeId:'bar'};
  guest(h(WorkspaceVectorSettings,{settings,text:'',onChange:assert.fail}),tier=>events.push(tier));
  const palette=menu('出版色板');
  chooseMenuOption(palette,menuOptions(palette).find(option=>option.textContent.includes('Plus')).value);
  fireEvent.click(screen.getByText('统计图选项'));
  chooseMenuOption(menu('DPI'),'600');
  assert.deepEqual(events,['plus','pro']);
});

test('locked BYOK settings never patch a draft, Pro can select every limit', () => {
  const draft=newDraft();
  draft.mode='advanced';
  draft.settings.advanced.models={image:{accessProvider:'tokendance',modelId:'fixture'}};
  const models={registry:{providers:{tokendance:{models:[{id:'fixture',capabilities:{resolutions:['1K','2K','4K']}}]}}}};
  for (const tier of [undefined,'plus','pro']) {
    const upgrades=[],changes=[];
    guest(h(WorkspaceDrawingSettings,{tier,draft,path:'png',models,onChange:value=>changes.push(value)}),
      required=>upgrades.push(required));
    for (const [label,value] of [['候选数量',2],['评审轮数',2],['候选数量',6],['评审轮数',5],['清晰度','4K']])
      chooseMenuOption(menu(label),value);
    assert.deepEqual(upgrades,!tier?['plus','plus','pro','pro','pro']:tier==='plus'?['pro','pro','pro']:[]);
    assert.equal(changes.length,5-upgrades.length);
    cleanup();
  }
});

test('only authenticated CN and Global admin catalogs unlock model settings before a monthly grant', () => {
  const staff = {...catalog,capabilities:{canInspectAdmin:true},tier:'ultra'};
  const pending = {status:'inactive',planId:'free'};
  for(const globalSite of [false,true]){
    assert.equal(hasAdminTier(staff,globalSite),true);
    assert.equal(hasAdminTier({...staff,tier:'max'},globalSite),false);
    assert.equal(hasAdminTier({...staff,capabilities:{canInspectAdmin:false}},globalSite),false);
    assert.equal(hasAdminTier({...staff,capabilities:{canInspectAdmin:'true'}},globalSite),false);
    assert.equal(hasAdminTier({isAdmin:true,tier:'ultra'},globalSite),false);
    assert.equal(hasAdminTier(null,globalSite),false);
  }
  assert.equal(memberTier(pending,staff),'ultra');
  assert.equal(memberTier(pending,{...staff,capabilities:{}}),'plus');
  assert.equal(memberTier(pending,{...staff,tier:'free'}),'plus');
});

test('managed preflight validates the selected tier before a quote, independent of remaining balance', () => {
  const run={input:{settings:{simple:{plusMode:'extreme'}},mode:'simple',attachments:[]},path:'png',kind:'generate'};
  const body={numCandidates:6,maxCriticRounds:5,aspectRatio:'16:9',imageSize:'2K'};
  assert.throws(()=>plusRunSpec({run,body,catalog,membership:cycle('plus')}),/快速.*均衡.*Pro/);
  for (const [input,issue] of [[{candidates:3},/候选/],[{reviews:3},/评审/],[{imageSize:'4K'},/4K/]]) {
    assert.match(managedTaskIssue({catalog,tier:'plus',mode:'balanced',...input}),issue);
  }
  const spec=plusRunSpec({run,body,catalog,membership:cycle('pro')});
  assert.equal(spec.mode,'extreme');
  assert.equal(spec.candidates,6);
  assert.equal(spec.reviews,5);
  assert.equal(plusRunSpec({run,body,catalog,membership:cycle('ultra')}).tier,'ultra');
});

test('downgrade pauses project locks only in the outgoing BYOK request, never in stored data', () => {
  const ref=(role,id)=>({libraryModelId:role,connectionId:'c',accessProvider:'openai',modelId:id});
  const models={
    registryStatus:'ready',summary:{},
    registry:{routeContractVersion:1,providers:{openai:{models:[
      {id:'text',roles:['main','vision'],capabilities:{referenceImages:true},selectable:true},
      {id:'image',roles:['image'],capabilities:{outputFormats:['png'],imageEditing:true},selectable:true},
    ]}}},
    library:{revision:1,connections:[{id:'c',provider:'openai',scope:'account',hasCredential:true}],
      models:[{id:'main',connectionId:'c',modelId:'text'},{id:'image',connectionId:'c',modelId:'image'}]},
  };
  const state=newWorkspace('task');
  const draft=state.tasks[0].branches.png.draft;
  draft.text='绘制研究流程图';
  const project={id:'paper',visualProfile:recommendedVisualProfileForJournal('nature')};
  Object.assign(draft.settings.simple,{figureTypeId:'method_framework',models:{main:ref('main','text'),image:ref('image','image')}});
  const task=workspaceReducer(state,{type:'BEGIN',runId:'run',execution:{version:1,simulation:true}}).tasks[0];
  const run=task.runs[0];
  for (const inherited of [true,false]) {
    if (!inherited) run.input.settings.simple.projectVisualProfile=project.visualProfile;
    const before=structuredClone({project,run});
    for (const tier of ['free','plus','pro']) {
      const body=buildWorkspaceRequest({task,run,models,project,entitlements:resolveEntitlements(tier)});
      assert.equal('projectVisualProfile' in body,tier==='pro');
      assertByokJobEntitlement(tier,body);
    }
    assert.deepEqual({project,run},before);
  }
});
