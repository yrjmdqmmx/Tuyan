import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberSimpleModels, simpleModelDefaults, withSimpleModels } from '../src/workspace/simpleRouting.js';
import { newWorkspace, workspaceReducer, currentDraft, taskHasContent } from '../src/workspace/workspaceState.js';
import { workspaceProgress } from '../src/workspace/workspaceProgress.js';

function fixture() {
  const data = new Map(), storage = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  const roles = {main:{accessProvider:'tokendance',modelId:'qwen3.8-flash'},image:{accessProvider:'tokendance',modelId:'seedream-5.5'}};
  storage.setItem('tuyan.model-routing.v1',JSON.stringify({version:1,mode:'simple',roles}));
  const models = {userId:'one',ready:true,registryStatus:'ready',
    library:{connections:[{id:'conn',provider:'tokendance'}],
      models:Object.entries(roles).map(([id,r])=>({id,modelId:r.modelId,connectionId:'conn'}))},
    registry:{providers:{tokendance:{models:Object.entries(roles).map(([role,r])=>({id:r.modelId,roles:[role]}))}}}};
  const defaults = () => simpleModelDefaults('',models,storage);
  return {models,defaults,data,storage};
}

test('async library and catalog arrival restore unique exact role matches without auto-selecting another connection',()=>{
  const {models,defaults,data} = fixture();
  const state = newWorkspace('first');
  models.ready=false;
  assert.equal(defaults(),undefined);
  models.ready=true;models.registryStatus='loading';
  assert.equal(withSimpleModels(state,defaults()),state);
  models.registryStatus='ready';
  assert.equal(defaults().main.libraryModelId,'main');
  assert.equal(defaults().image.libraryModelId,'image');
  assert.equal(data.size,1);
  const selected = {main:null};
  currentDraft(state).settings.simple.models = selected;
  const partial = withSimpleModels(state,{...defaults(),vision:defaults().main});
  assert.deepEqual(currentDraft(partial).settings.simple.models,{main:null,image:defaults().image});
  assert.equal(currentDraft(state).settings.simple.models,selected);
  models.library.connections.push({id:'other',provider:'tokendance'});
  models.library.models.push({...models.library.models[0],id:'second',connectionId:'other'});
  assert.equal(defaults().main,undefined);
  models.library.connections=[];
  assert.equal(defaults(),undefined);
});

test('new task freezes the displayed ordinary selection on BEGIN without changing blank-task reuse or saved runs',()=>{
  const {models,defaults,storage,data} = fixture(), refs=defaults();
  rememberSimpleModels('',models.userId,{...refs, main:{...refs.main,secret:'omit'}},storage);
  assert.doesNotMatch(JSON.stringify([...data]),/omit/);
  data.delete('tuyan.model-routing.v1');
  const old=newWorkspace('first');
  old.tasks[0].done=true;
  old.tasks[0].automaticTitle=false;
  const next=workspaceReducer(old,{type:'CREATE_TASK',id:'second'});
  assert.equal(next.selectedTaskId,'second');
  const view=withSimpleModels(next,defaults());
  assert.equal(taskHasContent(next.tasks[0]),false);
  assert.deepEqual(currentDraft(view).settings.simple.models,refs);
  const edited=workspaceReducer(view,{type:'EDIT_DRAFT',patch:{text:'sample'}});
  const started=workspaceReducer(edited,{type:'BEGIN',runId:'first-run'});
  assert.deepEqual(started.tasks[0].runs[0].input.settings.simple.models,refs);
  models.userId='two';
  assert.equal(defaults(),undefined);
});

test('ordinary references survive advanced, Plus, and back without replacing explicit draft choices',()=>{
  const {defaults}=fixture(), refs=defaults();
  let state=withSimpleModels(newWorkspace('one'),refs);
  const edit=patch=>{state=workspaceReducer(state,{type:'EDIT_DRAFT',patch})};
  edit({mode:'advanced'});
  edit({settings:{...currentDraft(state).settings,advanced:{...currentDraft(state).settings.advanced,plusMode:'extreme'}}});
  edit({mode:'simple'});
  for(const plusMode of ['balanced',undefined]) {
    const settings=currentDraft(state).settings;
    edit({settings:{...settings,simple:{...settings.simple,plusMode}}});
    assert.deepEqual(currentDraft(state).settings.simple.models,refs);
  }
  currentDraft(state).settings.simple.models.main=null;
  assert.equal(currentDraft(withSimpleModels(state,defaults())).settings.simple.models.main,null);
  assert.match(workspaceProgress({status:'running',stages:[{type:'stylist'},{type:'svg_rendering',round:0}]}),/矢量绘制.*v1/);
});
