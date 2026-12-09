import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import WorkspacePromptGuide, { promptGuideExample } from '../src/workspace/WorkspacePromptGuide.jsx';

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else delete navigator.clipboard;
});
const clipboard = writeText => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText && { writeText } });
const guide = (path = 'png') => render(React.createElement(WorkspacePromptGuide, { path, onClose() {} }));
const status = () => screen.getByRole('status');

for (const path of ['png', 'svg']) test(`${path} guide copies exactly the visible example and reports success`, async () => {
  const copies = [];
  clipboard(async text => { copies.push(text); });
  guide(path);
  const example = promptGuideExample(path === 'svg');
  assert.ok(screen.getByText(example), 'the copied sample is the visible one');
  assert.equal(status().textContent, '');
  fireEvent.click(screen.getByRole('button', { name: '复制示例' }));
  await waitFor(() => assert.ok(screen.getByRole('button', { name: '已复制' })));
  assert.deepEqual(copies, [example]);
  assert.match(status().textContent, /示例已复制/u);
  assert.match(example, path === 'svg' ? /矢量流程图/u : /科研流程图/u);
});

for (const [name, writeText] of [['rejected', async () => { throw new Error('Denied'); }], ['unavailable', null]]) {
  test(`${name} clipboard never reports success and selects the sample for manual copy`, async () => {
    clipboard(writeText);
    guide();
    // Let the modal finish its initial focus before checking the fallback selection.
    await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    fireEvent.click(screen.getByRole('button', { name: '复制示例' }));
    await waitFor(() => assert.match(status().textContent, /复制失败/u));
    assert.doesNotMatch(status().textContent, /已复制/u);
    assert.equal(screen.queryByRole('button', { name: '已复制' }), null);
    assert.ok(screen.getByRole('button', { name: '复制示例' }));
    assert.equal(window.getSelection().toString(), promptGuideExample(false));
    clipboard(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '复制示例' }));
    await waitFor(() => assert.ok(screen.getByRole('button', { name: '已复制' })), 'a retry can still succeed');
  });
}

test('a clipboard result that settles after closing reports nothing', async () => {
  let settle;
  clipboard(() => new Promise(resolve => { settle = resolve; }));
  const view = guide();
  fireEvent.click(screen.getByRole('button', { name: '复制示例' }));
  assert.equal(screen.getByRole('button', { name: '复制中…' }).disabled, true);
  view.unmount();
  await act(async () => settle());
  assert.equal(document.body.textContent.includes('示例已复制'), false);
});

test('guide styles load with its lazy chunk and keep readable, tokenised text', () => {
  const workspace = readFileSync(new URL('../src/workspace/TaskWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(workspace, /lazyWithRetry\(\(\) => import\('\.\/WorkspacePromptGuide\.jsx'\)\)/u);
  assert.doesNotMatch(workspace, /^import WorkspacePromptGuide/mu);
  assert.doesNotMatch(readFileSync(new URL('../src/workspace/workspace.css', import.meta.url), 'utf8'), /\.tw-prompt-guide-(?:dialog|tips|example)\b/u);
  const css = readFileSync(new URL('../src/workspace/workspacePromptGuide.css', import.meta.url), 'utf8');
  assert.match(css, /\.tw-prompt-guide-copy\{[^}]*min-height:36px/u);
  assert.match(css, /@media\(max-width:767px\)\{[^\n]*\.tw-prompt-guide-copy\{min-height:44px\}/u);
  for (const [, size] of css.matchAll(/font-size:(\d+)px/gu)) assert.ok(Number(size) >= 12, `font-size ${size}px`);
});
