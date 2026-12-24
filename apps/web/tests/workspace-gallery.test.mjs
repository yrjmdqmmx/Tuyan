import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import React, { useReducer, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { browseFigureReferences, selectFigureReferences } from '../../../packages/figure-taxonomy/src/library.js';
import { getFigureType } from '../../../packages/figure-taxonomy/src/index.js';
import { FEATURED_TEMPLATES } from '../src/lib/featuredTemplates.js';
import WorkspaceReferences from '../src/workspace/WorkspaceReferences.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import WorkspaceFrame from '../src/workspace/WorkspaceFrame.jsx';
import { currentDraft, newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

window.matchMedia = query => ({media:query, matches:false, addEventListener(){}, removeEventListener(){}});
afterEach(cleanup);
function library(t, intercept) {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (_,options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.action,'referenceLibrary');
    calls.push(body);
    const result = body.referenceIds ? {references:selectFigureReferences(body.referenceIds)} : browseFigureReferences(body);
    const response = Response.json({code:0,...result});
    return intercept?.(body, options.signal, response) || response;
  });
  return calls;
}
const click = name => fireEvent.click(screen.getByRole('button',{name}));
const cards = () => screen.getAllByRole('article');
const choose = index => fireEvent.click(within(cards()[index]).getByRole('button',{name:'选用'}));
const page = value => waitFor(() => assert.equal(document.querySelector('.reference-pagination [aria-current]')?.textContent,String(value)));
function Gallery({ids=[]}) {
  const [selectedIds,onChange] = useState(ids);
  return React.createElement(WorkspaceReferences,{selectedIds,onChange});
}

test('real SDK container renders 107 approved images on 9 pages, retains and removes cross-page selections and resets search', async t => {
  const calls = library(t);
  render(React.createElement(Gallery));
  click(/打开参考图库/);
  const images = new Set();
  for (let i=1;i<=9;i++) {
    await page(i);
    assert.equal(cards().length,i===9?11:12);
    for (const card of cards()) images.add(card.querySelector('img').src);
    if (i===1 || i===9) choose(0);
    if (i<9) click('下一页');
  }
  assert.equal(images.size,107);
  assert.ok(screen.getByRole('button',{name:'下一页'}).disabled);
  const tray = () => document.querySelectorAll('.reference-selection-list button');
  assert.equal(tray().length,2);
  fireEvent.click(tray()[0]);
  assert.equal(tray().length,1);
  fireEvent.change(screen.getByRole('searchbox'),{target:{value:'工作流'}});
  await page(1);
  assert.equal(calls.at(-1).query,'工作流');
  assert.equal(calls.at(-1).page,1);
  assert.equal(tray().length,1);
  click('清除筛选');
  await waitFor(() => assert.equal(calls.at(-1).query,''));
  assert.equal(calls.at(-1).page,1);
});

test('a remounted selection uses exact batches and an aborted late page cannot replace the latest result',async t=>{
  let release, stale;
  const calls = library(t,(body,signal,response)=>{
    if(body.page===2) {
      stale=signal;
      return new Promise(resolve=>{release=()=>resolve(response);});
    }
  });
  const ids=browseFigureReferences({page:9}).references.slice(0,10).map(row=>row.id);
  render(React.createElement(Gallery,{ids}));
  click(/打开参考图库/);
  await page(1);
  await waitFor(()=>assert.equal(document.querySelectorAll('.reference-selection-list img').length,10));
  assert.doesNotMatch(document.querySelector('.reference-selection-list').textContent,/journal_/);
  assert.deepEqual(calls.filter(c=>c.referenceIds).map(c=>c.referenceIds.length),[6,4]);
  click('下一页');
  click('9');
  await page(9);
  assert.ok(stale.aborted);
  await act(async()=>release());
  await page(9);
  assert.equal(cards().length,11);
});

test('all template structures carry valid figure types, and manual use preserves draft and restores favorites by ID',async t=>{
  for(const template of FEATURED_TEMPLATES) {
    const next=workspaceReducer(newWorkspace(),{type:'APPLY_TEMPLATE',template});
    assert.ok(getFigureType(template.figureTypeId));
    assert.equal(currentDraft(next).settings.simple.figureTypeId,template.figureTypeId);
    assert.doesNotMatch(currentDraft(next).text,/教学示意任务/);
  }
  library(t);
  let latest;
  function Harness(){
    const [state,dispatch]=useReducer(workspaceReducer,null,()=>{
      const original=newWorkspace('task');
      currentDraft(original).text='保留这段草稿';
      return original;
    });
    latest=state;
    return React.createElement(TaskWorkspace,{state,dispatch,user:{id:'reader'},onFiles(){},onSubmit(){}});
  }
  render(React.createElement(WorkspaceFrame,{origin:'https://tuyansci.cn'},React.createElement(Harness)));
  assert.equal(screen.getAllByRole('contentinfo').length,1);
  assert.ok(document.querySelector('.tw-main .icp-footer'));
  assert.ok(document.querySelector('.tw-composer .tw-composer-summary'));
  assert.equal(document.querySelector('.tw-welcome'),null);
  click('参考图库');
  fireEvent.click(await screen.findByRole('button',{name:'预览多智能体方法框架'},{timeout:8000}));
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'设为参考图'}).disabled,false));
  click('设为参考图');
  assert.equal(currentDraft(latest).text,'保留这段草稿');
  assert.equal(currentDraft(latest).settings.simple.retrievalSetting,'manual');
  assert.deepEqual(currentDraft(latest).settings.simple.manualReferenceIds,[FEATURED_TEMPLATES[0].sourceReferenceId]);
  click('从图库选择');
  await page(1);
  fireEvent.click(within(cards()[0]).getByRole('button',{name:/^收藏/}));
  const expected=browseFigureReferences().references[0].id;
  assert.deepEqual(JSON.parse(window.localStorage.getItem('tuyan.reference-favorites.v1:reader')),[expected]);
  click('确认选择');
  click('参考图库');
  fireEvent.click(await screen.findByRole('tab',{name:'我的收藏'}));
  await screen.findByRole('article');
  choose(0);
  assert.ok(currentDraft(latest).settings.simple.manualReferenceIds.includes(expected));
});

test('even an empty named or completed task retains its header without a welcome hero',()=>{
  for (const fields of [{automaticTitle:false,title:'独立命名'},{done:true}]) {
    const state = newWorkspace('task');
    Object.assign(state.tasks[0],fields);
    const view=render(React.createElement(TaskWorkspace,{state,dispatch(){},onFiles(){},onSubmit(){}}));
    assert.ok(screen.getByRole('heading',{level:1,name:state.tasks[0].title}));
    assert.equal(view.container.querySelector('.tw-welcome,.tw-home-templates'),null);
    view.unmount();
  }
});
