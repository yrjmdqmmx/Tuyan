import './global-origin.mjs';
import {recommendedVisualProfileForJournal} from '@paperbanana/api/semantic-palettes';
import {indexedDB} from 'fake-indexeddb';
import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GLOBAL_PLANS} from '../../../packages/api/src/plus-global.mjs';
import {loadLocaleMessages} from '../src/components/benchmarkLocale.js';
import {createElement as h, useReducer} from 'react';
import {act, cleanup, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react';
import {AppLocaleProvider} from '../src/components/BenchmarkLocale.jsx';
import {STATIC_MODEL_REGISTRY} from '../src/lib/staticModelCatalog.js';
import {ui} from '../src/lib/siteText.js';
import {checkSession} from '../src/lib/sessionExpired.js';
import useBackendHealth from '../src/hooks/useBackendHealth.js';
import {plusCatalogFixture} from './plus-catalog-fixture.mjs';
import {usePlusManaged} from '../src/plus/usePlusAvailability.js';
import {hostedTrialSettings} from '../src/plus/plusWorkspace.js';
import PlusTaskConfirm from '../src/plus/PlusTaskConfirm.jsx';
import PlanPreview from '../src/plus/PlanPreview.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import WorkspaceAccount from '../src/workspace/WorkspaceAccount.jsx';
import {WorkspaceModelManager, WorkspaceModelConfig, recommendedPair} from '../src/workspace/WorkspaceModelPanels.jsx';
import {currentDraft, currentTask, newWorkspace, newTask, workspaceReducer, submissionReadiness} from '../src/workspace/workspaceState.js';
import {workspaceIntent, matchesIntent, quotaProblem} from '../src/workspace/workspaceIntent.js';
import useWorkspaceExecution from '../src/workspace/useWorkspaceExecution.js';

await loadLocaleMessages('en');
Object.defineProperty(globalThis,"localStorage",{configurable:true,value:window.localStorage});
window.indexedDB=globalThis.indexedDB=indexedDB;
const {default:WorkspaceHost}=await import('../src/workspace/WorkspaceHost.jsx');
window.matchMedia = media=>({media,matches:false,addEventListener(){}, removeEventListener(){}});
afterEach(()=>{cleanup(); window.localStorage.clear(); delete navigator.onLine;});
const library={connections:[],models:[]};
const user={id:'author',name:'Author'};
const health={code:0,ok:true,runtime:'gateway',workspaceExecutionContractVersion:1};
const membership={status:'active',planId:'pro',cycleId:'cycle',available:2000,held:0,spent:0};
const catalog=plusCatalogFixture({executionMode:'managed',paidExecutionEnabled:true,
  capabilities:{canView:true,canManage:true,canExecute:true}});
const query=selector=>document.querySelector(selector);
const pressEscape=()=>fireEvent.keyDown(document,{key:'Escape'});
const show=node=>render(h(AppLocaleProvider,null,node));
const button=name=>screen.getByRole('button',{name});
function seeded(managed=false) {
  const state=newWorkspace('taskA'), draft=currentDraft(state);
  draft.text='Illustrate protein folding';
  if (managed) Object.assign(draft.settings.simple,{plusMode:'balanced',figureTypeId:'workflow'});
  return state;
}
function Workspace({initial=seeded(), ...props}) {
  const [state,dispatch]=useReducer(workspaceReducer,initial);
  return h(TaskWorkspace,{state,dispatch,user,library,onSubmit:()=>assert.fail('unexpected submit'),...props});
}

test('P1-7 / F04 / F18 / F24: both paths share one direct picker and only the top layer handles shortcuts',async()=>{
  show(h(Workspace,{renderModels:({focusRole})=>h('span',null,focusRole)}));
  assert.deepEqual([...document.querySelectorAll('.tw-paths button')].map(e=>ui(e.textContent)),['Image','Vector']);
  assert.ok(screen.getByText('Continue draft'));
  assert.equal(screen.queryByText('Recent tasks'),null);
  const chip=query('.tw-composer-summary .tw-type-chip'), input=screen.getByLabelText('Figure instructions');
  assert.match(chip.textContent,/Figure type/);
  assert.equal(query('.tw-send').textContent,'Choose figure type');
  fireEvent.click(chip);
  await screen.findByRole('searchbox',{name:'Search figure types'});
  assert.equal(screen.getAllByRole('dialog').length,1);
  const zoom=query('.figure-type-zoom');
  zoom.focus();fireEvent.click(zoom);
  fireEvent.keyDown(document,{key:'k',metaKey:true});
  assert.equal(screen.getAllByRole('dialog').length,2);
  pressEscape();
  assert.equal(screen.getAllByRole('dialog').length,1);
  assert.ok(document.activeElement===zoom);
  pressEscape();
  assert.ok(document.activeElement===chip);
  fireEvent.keyDown(input,{key:'Enter',ctrlKey:true});
  await screen.findByRole('searchbox');
  fireEvent.click(query('.figure-type-preview'));
  assert.equal(screen.queryByRole('dialog'),null);
  assert.equal(query('.tw-send').textContent,'Choose main model');
  fireEvent.click(query('.tw-send'));
  assert.equal(screen.getByRole('dialog').textContent.includes('main'),true);
});

test('F04: long drafts survive, optional prompts collapse, PNG refinements alone bypass type selection',()=>{
  const state=seeded(), draft=currentDraft(state);
  draft.text='x'.repeat(12001);
  show(h(Workspace,{initial:state}));
  const input=screen.getByLabelText('Figure instructions');
  assert.equal(input.value.length,12001);
  assert.ok(query('.tw-send').disabled);
  fireEvent.change(input,{target:{value:'x'.repeat(11000)}});
  assert.match(query('.tw-length[data-warning]').textContent,/11,000.*12,000/);
  assert.equal(query('.tw-send').disabled,false);
  fireEvent.click(query('.tw-extra-toggle'));
  assert.equal(query('.tw-supplements').querySelectorAll('input').length,2);
  fireEvent.change(screen.getByLabelText('Exclude'),{target:{value:'no shadows'}});
  fireEvent.click(query('.tw-extra-toggle'));
  assert.equal(query('.tw-supplements'),null);
  fireEvent.click(query('.tw-extra-toggle'));
  assert.equal(screen.getByLabelText('Exclude').value,'no shadows');
  draft.text='edit';draft.settings.simple.plusMode='fast';
  assert.deepEqual(submissionReadiness(draft,'png',true,library),{});
  assert.equal(submissionReadiness(draft,'svg',false,library).action,'figure');
});

test('P0-4: Global guest Generate and account button open the real login directly without losing the prompt',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json(health));
  const client={getSession:async()=>({data:null})},beforeExit={current:null};
  show(h(WorkspaceAccount,{client,enabled:true,productionPreview:true,requireLogin:false},
    account=>h(WorkspaceHost,{account,beforeExit,preview:false})));
  const input=await screen.findByLabelText('Figure instructions');
  await screen.findByRole('button',{name:'Sign in'});
  fireEvent.change(input,{target:{value:'My saved guest draft'}});
  fireEvent.click(query('.tw-send'));
  await screen.findByRole('dialog',{name:'Sign in'});
  pressEscape();
  assert.equal(input.value,'My saved guest draft');
  fireEvent.click(button('Sign in'));
  assert.ok(screen.getByRole('dialog',{name:'Sign in'}));
  assert.equal(screen.queryByRole('menu'),null);
});
test('P0-4: public plans only request the catalog',async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{calls.push([url,init.method]);return Response.json({...catalog,plans:GLOBAL_PLANS});});
  show(h(PlanPreview,{onSignIn(){}}));
  await screen.findByRole('heading',{name:'Pro'});
  assert.equal(calls.length,1);
  assert.match(calls[0][0],/\/catalog$/);
  assert.equal(calls[0][1],'GET');
  assert.equal(document.querySelectorAll('button').length,1);
});

const models={library,userId:user.id,registry:{providers:{bailian:STATIC_MODEL_REGISTRY.bailian}},registryStatus:'ready',ready:true};
test('P1-8: connect persists a verified pair atomically and binds it only after success',async()=>{
  let saved, bound, ok=false;
  const save=async(next,credential)=>{saved=next;assert.ok(credential.value);return ok;};
  show(h(WorkspaceModelManager,{initialView:'connect',models:{...models,save},onBind:refs=>{bound=refs;}}));
  const pair=await screen.findByRole('checkbox',{name:/Auto-add & bind/});
  assert.ok(pair.checked && !pair.disabled);
  fireEvent.change(screen.getByLabelText('API key'),{target:{value:'test-input'}});
  await act(async()=>fireEvent.click(button('Save connection')));
  assert.equal(saved.models.length,2);
  assert.equal(bound,undefined);
  ok=true;
  await act(async()=>fireEvent.click(button('Save connection')));
  assert.deepEqual(Object.keys(bound),['main','image']);
  assert.ok(!JSON.stringify([bound,saved]).includes('test-input'));
  const connection={...saved.connections[0],hasCredential:true};
  for (const ref of Object.values(bound)) {
    assert.ok(saved.models.some(m=>m.id===ref.libraryModelId&&m.modelId===ref.modelId&&m.connectionId===connection.id));
    assert.equal(STATIC_MODEL_REGISTRY.bailian.models.find(m=>m.id===ref.modelId).verified,true);
  }
  const restored={...models,library:{...saved,connections:[connection]}};
  assert.equal(recommendedPair(connection,restored).additions.length,0);
  assert.equal(recommendedPair(connection,{...models,registryStatus:'loading'}),null);
  const unverified=structuredClone(models);
  for(const model of unverified.registry.providers.bailian.models)model.verified=false;
  assert.equal(recommendedPair(connection,unverified),null);
  cleanup();
  const draft=currentDraft(seeded());
  draft.settings.simple.models=bound;
  show(h(WorkspaceModelConfig,{models:restored,draft,path:'png'}));
  assert.ok(query('.tw-preset-group').textContent.includes(connection.label));
});
for(const mode of ['simple','advanced'])test('P1-8: empty model choices and return preserve role in '+mode,()=>{
  const initial=seeded(),draft=currentDraft(initial);
  draft.mode=mode;draft.settings[mode].figureTypeId='workflow';
  let intent,role;
  show(h(Workspace,{initial,renderModels:args=>{
    if (args.management) {intent=args.intent;return null;}
    role=args.focusRole;
    return h(WorkspaceModelConfig,{...args,draft,models,path:'png'});
  }}));
  fireEvent.click(query('.tw-send'));
  assert.equal(query('.tw-model-choices').querySelectorAll('button').length,2);
  assert.equal(query('.model-picker-trigger'),null);
  fireEvent.click(button('Connect my API key'));
  assert.equal(intent.mode,mode);
  assert.equal(intent.role,'main');
  role=null;
  fireEvent.click(button('Back to task'));
  assert.equal(role,'main');
  assert.ok(button('Use hosted models'));
});
test('P1-8: responsive catalog and eligible leaderboard trial retain the exact hosted route',()=>{
  const css=readFileSync(new URL('../src/workspace/workspaceModels.css',import.meta.url),'utf8');
  assert.match(css,/\.tw-catalog-grid\s*\{[^}]*repeat\(auto-fill,\s*minmax\(260px,\s*1fr\)\)/);
  const model={lifecycle:'active',route:{provider:'runware',modelId:'openai:gpt-image@2.6-flare'}};
  assert.equal(hostedTrialSettings(model,catalog,membership)?.plusImageModel,'runware:openai:gpt-image@2.6-flare');
  assert.equal(hostedTrialSettings(model,catalog,{...membership,status:'expired'}),null);
  assert.equal(hostedTrialSettings({...model,lifecycle:'retired'},catalog,membership),null);
});

async function execution(t,quote) {
  const stateRef={current:seeded(true)},calls=[],actions=[];
  stateRef.current.tasks.push(newTask('taskB'));
  const dispatch=action=>{actions.push(action.type);stateRef.current=workspaceReducer(stateRef.current,action);};
  t.mock.method(globalThis,'fetch',async url=>{
    const route=new URL(url).pathname;
    if(!route.startsWith('/api/plus/'))return Response.json(health);
    calls.push(route);
    if(route.endsWith('/account'))return Response.json({membership});
    if(route.endsWith('/catalog'))return Response.json(catalog);
    if(route.endsWith('/quote'))return quote();
    throw Error('unexpected request '+route);
  });
  const refresh=t.mock.fn();
  const view=renderHook(()=>useWorkspaceExecution({dispatch,stateRef,userId:user.id,models:{},
    base:'https://wave.test',sync:{async ensureSynced(){}},onPlusRefresh:refresh}));
  await waitFor(()=>assert.ok(view.result.current.health));
  const select=id=>{dispatch({type:'SELECT_TASK',id});view.rerender();};
  return {...view,stateRef,calls,actions,select,refresh};
}
const quoteResponse=()=>Response.json({token:'fixture',credits:49,expiresAt:Date.now()+60000});
test('F03 / F07: delayed quote stays on A, switching back and Esc withdraws without a failed run',async t=>{
  const response=Promise.withResolvers();
  const {result,select,stateRef,calls,actions}=await execution(t,()=>response.promise);
  const original=workspaceIntent(stateRef.current,user.id);
  let operation;
  act(()=>{operation=result.current.submit();});
  await waitFor(()=>assert.ok(calls.includes('/api/plus/quote'),result.current.error));
  select('taskB');
  await act(async()=>response.resolve(quoteResponse()));
  await waitFor(()=>assert.ok(result.current.pendingQuotes.taskA));
  assert.equal(result.current.plusConfirmation,null);
  assert.equal(result.current.busy,false);
  assert.equal(result.current.error,'');
  const sidebar=show(h(Workspace,{initial:stateRef.current,pendingQuotes:result.current.pendingQuotes}));
  assert.equal(query('.tw-run-tag').textContent,'Confirm quote');
  assert.equal(screen.queryByRole('dialog'),null);
  sidebar.unmount();
  select('taskA');
  const value=result.current.plusConfirmation;
  for (const [key,expected] of Object.entries(original))assert.equal(value[key],expected,key);
  assert.equal(matchesIntent(value,stateRef.current,'other'),false);
  assert.equal(matchesIntent({...value,draftRevision:value.draftRevision+1},stateRef.current,user.id),false);
  assert.equal(matchesIntent({...value,targetVersion:'other'},stateRef.current,user.id),false);
  show(h(PlusTaskConfirm,{value,onCancel:()=>result.current.answerPlus(false)}));
  assert.ok(screen.getByRole('dialog').textContent.includes('Illustrate protein folding'));
  await act(async()=>{pressEscape();await operation;});
  assert.equal(currentTask(stateRef.current).activeRunId,null);
  assert.equal(currentTask(stateRef.current).runs.length,0);
  assert.equal(currentDraft(stateRef.current).text,'Illustrate protein folding');
  assert.ok(actions.includes('WITHDRAW_QUOTE'));
  assert.ok(!actions.includes('FINISH'));
  select('taskB');
  assert.equal(result.current.error,'');
  assert.ok(!calls.some(path=>path.includes('/jobs')));
});

test('F03: a draft edit while quoting invalidates the old confirmation',async t=>{
  const {result,stateRef,calls,rerender}=await execution(t,quoteResponse);
  let operation;
  act(()=>{operation=result.current.submit();});
  await waitFor(()=>assert.ok(result.current.plusConfirmation));
  const stale=result.current.answerPlus;
  stateRef.current=workspaceReducer(stateRef.current,{type:'EDIT_DRAFT',patch:{text:'Changed'}});
  rerender();
  await act(async()=>{stale(true);await operation;});
  assert.equal(result.current.plusConfirmation,null);
  assert.equal(currentDraft(stateRef.current).text,'Changed');
  assert.ok(!calls.some(path=>path.includes('/jobs')));
});
test('F08: slow catalog, 503, retry, and real denial are distinct in the composer',async t=>{
  const slow=Promise.withResolvers();
  let response=slow.promise;
  t.mock.method(globalThis,'fetch',async url=>url.endsWith('/account')?Response.json({membership}):response);
  const {result,rerender}=renderHook(id=>usePlusManaged(id,!!id,'https://availability.test'));
  assert.equal(result.current.status,'unknown');
  rerender(user.id);
  assert.equal(result.current.status,'loading');
  const composer=()=>h(AppLocaleProvider,null,h(Workspace,{initial:seeded(true),availability:result.current,plusEnabled:result.current.enabled}));
  const shell=render(composer());
  assert.ok(query('.tw-source'));
  assert.equal(query('.tw-recovery'),null);
  await act(async()=>slow.resolve(Response.json({},{status:503})));
  assert.equal(result.current.status,'error');
  shell.rerender(composer());
  assert.ok(query('.tw-source'));
  response=Response.json(catalog);
  fireEvent.click(button('Retry'));
  await waitFor(()=>assert.equal(result.current.status,'ready'));
  response=Response.json({},{status:403});
  act(()=>result.current.retry());
  await waitFor(()=>assert.equal(result.current.status,'unavailable'));
});
test('F09: credit, plan and concurrency errors have reversible recovery with no job or repeat quote',async t=>{
  for (const code of ['PLUS_MEMBERSHIP_REQUIRED','PLUS_MEMBERSHIP_EXPIRED','PLUS_CONCURRENCY_LIMIT'])
    assert.ok(quotaProblem({status:409,code}));
  const {result,stateRef,calls,refresh}=await execution(t,()=>Response.json({code:'PLUS_INSUFFICIENT_CREDITS'},{status:402}));
  await act(()=>result.current.submit());
  const {recovery}=result.current;
  assert.equal(recovery.code,'PLUS_INSUFFICIENT_CREDITS');
  assert.equal(currentTask(stateRef.current).activeRunId,null);
  show(h(Workspace,{initial:stateRef.current,recovery,plusEnabled:true,plusAccess:true,renderPage:(_label,_close,_navigate,{pageId})=>h('p',null,pageId)}));
  fireEvent.click(button('Refresh balance'));
  assert.equal(refresh.mock.callCount(),1);
  fireEvent.click(button('View plans'));
  assert.ok(screen.getByText('plus'));
  fireEvent.click(query('.tw-topbar .tw-text-button'));
  fireEvent.click(button('Use my models'));
  assert.equal(query('.tw-send').textContent,'Choose main model');
  assert.equal(screen.getByLabelText('Figure instructions').value,'Illustrate protein folding');
  assert.equal(calls.filter(path=>path.endsWith('/quote')).length,1);
  assert.ok(!calls.some(path=>path.includes('/jobs')));
});

test('F10: a stale 401 cannot sign out a successor, re-auth verifies the session owner',async()=>{
  let owner=user.id,account;
  const client={getSession:async()=>({data:{user:{id:owner}}})};
  show(h(WorkspaceAccount,{client,enabled:true,productionPreview:true,requireLogin:false},value=>{
    account=value;return h('span',null,value.user?.id || 'guest');
  }));
  await screen.findByText(owner);
  act(()=>checkSession(401,'old'));
  assert.equal(account.user.id,owner);
  for(const id of [user.id,'other']) {
    act(()=>checkSession(401,user.id));
    assert.equal(account.user,null);
    assert.ok(screen.getByRole('dialog',{name:'Sign in'}));
    owner=id;
    await act(()=>account.refreshAccount());
    assert.equal(account.user.id,id);
    assert.equal(screen.queryByRole('dialog'),null);
    assert.equal(!!screen.queryByRole('alert'),id!==user.id);
  }
  act(()=>checkSession(401,user.id));
  assert.equal(account.user.id,'other');
});
test('F10: offline retains the last verification, reconnect clears the error using health reads only',async t=>{
  const readHealth=t.mock.fn(async()=>health);
  const {result}=renderHook(()=>useBackendHealth('https://health.test',{readHealth}));
  await waitFor(()=>assert.equal(result.current.healthStatus,'ready'));
  const verified=result.current.lastVerified;
  assert.ok(verified);
  function connect(online){
    Object.defineProperty(navigator,'onLine',{value:online,configurable:true});
    act(()=>window.dispatchEvent(new Event(online?'online':'offline')));
  }
  connect(false);
  assert.equal(result.current.healthStatus,'paused');
  assert.ok(result.current.healthError);
  assert.equal(result.current.lastVerified,verified);
  connect(true);
  await waitFor(()=>assert.equal(result.current.healthStatus,'ready'));
  assert.equal(result.current.healthError,'');
  assert.equal(readHealth.mock.callCount(),2);
});

test('F10: session expiration while a quote is open leaves an editable draft with no send or retry',async t=>{
  const {result,stateRef,calls}=await execution(t,quoteResponse);
  let operation;
  act(()=>{operation=result.current.submit();});
  await waitFor(()=>assert.ok(result.current.plusConfirmation));
  await act(async()=>{checkSession(401,user.id);await operation;});
  assert.equal(currentTask(stateRef.current).activeRunId,null);
  assert.equal(currentDraft(stateRef.current).text,'Illustrate protein folding');
  assert.equal(result.current.plusConfirmation,null);
  assert.ok(!calls.some(path=>path.includes('/jobs')));
});

test('F03: a vector price updated while away is the only quote shown on return',async t=>{
  let count=0;
  const next=Promise.withResolvers();
  const {result,stateRef,select,calls}=await execution(t,()=>++count===1 ? quoteResponse() : next.promise);
  stateRef.current=workspaceReducer(stateRef.current,{type:'SET_PATH',path:'svg'});
  const draft=currentDraft(stateRef.current);
  draft.text='Diagram';
  Object.assign(draft.settings.simple,{figureTypeId:'method_framework',plusMode:'balanced'});
  let operation;
  act(()=>{operation=result.current.submit();});
  await waitFor(()=>assert.ok(result.current.plusConfirmation,result.current.error));
  const first=result.current.plusConfirmation;
  const revision=first.vector.requote({...first.vector.settings,vectorEngine:'elk'});
  select('taskB');
  await act(async()=>{next.resolve(Response.json({token:'revised',credits:85}));await revision;});
  assert.equal(result.current.plusConfirmation,null);
  select('taskA');
  assert.equal(result.current.plusConfirmation.quote.credits,85);
  assert.equal(result.current.plusConfirmation.vector.settings.vectorEngine,'elk');
  await act(async()=>{result.current.answerPlus(true,first);await operation;});
  assert.ok(!calls.some(path=>path.includes('/jobs')));
});

test('F19: the displayed project lock follows this figure and the effective entitlement',()=>{
  for (const [entitled,custom,label] of [[true,false,'Project style'],[false,false,'Style lock paused'],[true,true,'Custom style']]) {
    const initial=seeded();
    initial.projects=[{id:'project',title:'My paper',visualProfile:recommendedVisualProfileForJournal('nature'),taskOrder:['taskA']}];
    Object.assign(currentTask(initial),{projectId:'project',customVisualProfile:custom});
    const view=show(h(Workspace,{initial,projectLock:entitled}));
    assert.equal(query('.tw-composer-summary .tw-style-state').textContent,label);
    view.unmount();
  }
});
