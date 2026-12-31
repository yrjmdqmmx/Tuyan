import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import React, { act, useReducer } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import WelcomeTypewriter from '../src/workspace/WelcomeTypewriter.jsx';
import TaskWorkspace from '../src/workspace/TaskWorkspace.jsx';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

const originalMedia = window.matchMedia;
const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
afterEach(() => {
  cleanup(); window.matchMedia = originalMedia; window.localStorage.clear();
  if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
  else delete document.hidden;
});
function setup(t, reduced = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = new Set();
  const media = { matches: reduced, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  window.matchMedia = query => query.includes('prefers-reduced-motion') ? media : { matches: false, addEventListener() {}, removeEventListener() {} };
  return { tick: ms => act(() => t.mock.timers.tick(ms)), reduce: value => act(() => { media.matches = value; listeners.forEach(fn => fn()); }), listeners };
}
const heading = () => document.querySelector('.tw-welcome-title');
for (const reduced of [true,false]) test('welcome heading is complete from first paint, reduced motion '+reduced, t => {
  const clock=setup(t,reduced), nickname='👩🏽‍🔬e\u0301';
  const view=render(React.createElement(WelcomeTypewriter,{nickname}));
  const expected=`HI！${nickname}，今天想绘制什么？`;
  assert.equal(heading().textContent,expected);
  assert.ok(screen.getByRole('heading',{name:expected}));
  clock.tick(60000); clock.reduce(!reduced);
  view.rerender(React.createElement(WelcomeTypewriter,{nickname,paused:true}));
  assert.equal(heading().textContent,expected);
  assert.equal(document.querySelector('.tw-welcome-cursor'),null);
  view.unmount();
  assert.equal(clock.listeners.size,0);
});

function Harness({ initial = newWorkspace('welcome-task') }) {
  const [state, dispatch] = useReducer(workspaceReducer, initial);
  return React.createElement(TaskWorkspace, { state, dispatch, onFiles() {}, onSubmit() {
    dispatch({type:'BEGIN',runId:'welcome-run'});dispatch({type:'ACCEPT',runId:'welcome-run'});dispatch({type:'FINISH',runId:'welcome-run'});
  }, user: { name: '小研' } });
}
test('IME start stops immediately; clearing typed text does not restart; a new task shows the stable heading', t => {
  const clock = setup(t); render(React.createElement(Harness));
  const input = screen.getByRole('textbox', { name: '绘图要求' });
  clock.tick(220); assert.equal(heading().textContent, 'HI！小研，今天想绘制什么？');
  fireEvent.compositionStart(input); assert.equal(document.querySelector('.tw-welcome'), null);
  fireEvent.change(input, { target: { value: '研究内容' } }); fireEvent.compositionEnd(input);
  fireEvent.change(input, { target: { value: '' } });
  clock.tick(20000); assert.equal(document.querySelector('.tw-welcome'), null); assert.equal(input.value, '');
  fireEvent.change(input, { target: { value: '新建应继续这份草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '新建任务' }));
  assert.equal(screen.getByRole('textbox', { name:'绘图要求' }).value, '');
  fireEvent.click(screen.getByRole('button', { name: '新建应继续这份草稿' }));
  assert.equal(document.querySelector('.tw-welcome'), null);
  assert.equal(screen.getByRole('textbox',{name:'绘图要求'}).value, '新建应继续这份草稿');
  fireEvent.click(screen.getByRole('button', { name: '生成图像' }));
  fireEvent.click(screen.getByRole('button', { name: '新建任务' })); assert.equal(heading().textContent, 'HI！小研，今天想绘制什么？');
});

test('restored drafts keep the task header and never show the welcome hero', t => {
  const clock = setup(t);
  const initial = workspaceReducer(newWorkspace('draft-task'), { type: 'EDIT_DRAFT', patch: { text: '保留已有草稿' } });
  render(React.createElement(Harness, { initial }));
  assert.equal(document.querySelector('.tw-welcome'), null); assert.ok(screen.getByRole('heading',{level:1}));
  clock.tick(30000); assert.equal(screen.getByRole('textbox', { name: '绘图要求' }).value, '保留已有草稿');
});
