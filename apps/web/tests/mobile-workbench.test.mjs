import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WorkbenchHeader from '../src/components/WorkbenchHeader.jsx';
import useVisualViewport from '../src/hooks/useVisualViewport.js';

function compactMedia(initial = true) {
  const original = window.matchMedia;
  const listeners = new Set();
  const media = { matches: initial, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  window.matchMedia = () => media;
  return { resize(matches) { act(() => { media.matches = matches; listeners.forEach(fn => fn()); }); }, restore() { window.matchMedia = original; } };
}

test('mobile More keeps all secondary actions, closes on selection, restores focus and responds to desktop resize', async () => {
  const media = compactMedia(), actions = [];
  const props = Object.fromEntries(['onContact','onFeedback','onAgentConnection','onSignOut','onSignIn','onAccount','onGuide'].map(name => [name, () => actions.push(name)]));
  try {
    render(React.createElement(WorkbenchHeader, props));
    const more = screen.getByRole('button', {name:'更多',exact:true});
    assert.equal(screen.queryByRole('navigation', {name:'网站导航'}), null);
    await userEvent.click(more);
    const dialog = within(screen.getByRole('dialog', {name:'更多功能'}));
    const primary = dialog.getByRole('navigation', {name:'网站导航'});
    assert.deepEqual([...primary.querySelectorAll('.header-primary-link')].map(link => link.textContent.trim()), ['工作台','排行榜','更新日志']);
    assert.equal(within(primary).getByRole('link', {name:'工作台'}).getAttribute('aria-current'), 'page');
    assert.equal(within(primary).getByRole('link', {name:'排行榜'}).getAttribute('href'), '/leaderboard');
    for (const name of ['联系作者','意见反馈','智能体接入','登录 / 注册']) assert.ok(dialog.getByRole('button', {name,exact:true}));
    assert.equal(dialog.queryByRole('button', {name:'微信小程序'}), null);
    for (const name of ['openacad','GitHub','去观猹点评图研 Tuyan']) assert.ok(dialog.getByRole('link', {name,exact:true}));
    assert.deepEqual([...primary.querySelectorAll('.header-group')].map(group => group.getAttribute('aria-label')), ['页面导航','工具与生态','支持与交流','语言与账户']);
    assert.deepEqual([...dialog.getByRole('group',{name:'页面导航'}).querySelectorAll('a')].map(link=>link.textContent.trim()), ['工作台','排行榜','openacad','更新日志']);
    await userEvent.click(dialog.getByRole('button', {name:'智能体接入',exact:true}));
    assert.deepEqual(actions,['onAgentConnection']);
    assert.equal(screen.queryByRole('dialog'),null);
    await waitFor(() => assert.equal(document.activeElement, more));
    await userEvent.click(more);
    await userEvent.click(screen.getByRole('button', {name:'使用教程',exact:true}));
    assert.equal(actions.at(-1),'onGuide');
    assert.equal(screen.queryByRole('dialog'),null);
    await userEvent.click(more);
    await userEvent.keyboard('{Escape}');
    assert.equal(screen.queryByRole('dialog'),null);
    await userEvent.click(more);
    media.resize(false);
    assert.equal(screen.queryByRole('dialog'),null);
    assert.equal(screen.queryByRole('button',{name:'更多',exact:true}),null);
    assert.ok(screen.getByRole('navigation',{name:'网站导航'}));
    assert.equal(document.body.style.overflow,'');
  } finally { cleanup(); media.restore(); }
});

test('keyboard viewport changes update overlay bounds without affecting pinch zoom and clean up on unmount', () => {
  const original=window.visualViewport;
  const viewport=new window.EventTarget();
  Object.assign(viewport,{height:844,offsetTop:0,scale:1});
  Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
  function Probe() { useVisualViewport(); return null; }
  try {
    const view=render(React.createElement(Probe));
    viewport.height=360;viewport.offsetTop=90;viewport.dispatchEvent(new window.Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--workbench-viewport-height'),'360px');
    assert.equal(document.documentElement.style.getPropertyValue('--workbench-viewport-top'),'90px');
    viewport.scale=2;viewport.height=150;viewport.dispatchEvent(new window.Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--workbench-viewport-height'),'360px');
    view.unmount();
    viewport.scale=1;viewport.dispatchEvent(new window.Event('scroll'));
    assert.equal(document.documentElement.style.getPropertyValue('--workbench-viewport-height'),'');
  } finally { cleanup();Object.defineProperty(window,'visualViewport',{configurable:true,value:original}); }
});
