import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { createElement } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import WorkspaceFrame from '../src/workspace/WorkspaceFrame.jsx';

afterEach(cleanup);

const attribution = '© 2026 宁波拓扑学科技有限公司 · Ningbo Topology Technology Co., Ltd';

test('Tuyan shows the company alongside the ICP filing and adjacent public security badge', () => {
  render(createElement(WorkspaceFrame, { origin: 'https://tuyansci.cn' }));
  const footer = within(screen.getByRole('contentinfo'));
  assert.ok(footer.getByText(attribution));
  const icp = footer.getByRole('link', { name: '浙ICP备2026071869号-3' });
  const psb = footer.getByRole('link', { name: '浙公网安备33021202004615号' });
  assert.equal(icp.nextElementSibling, psb);
  assert.equal(icp.href, 'https://beian.miit.gov.cn/');
  assert.equal(psb.href, 'https://beian.mps.gov.cn/#/query/webSearch?code=33021202004615');
  for (const link of [icp, psb]) {
    assert.equal(link.target, '_blank');
    assert.equal(link.rel, 'noopener noreferrer');
  }
  const badge = psb.firstChild;
  assert.equal(badge.tagName, 'IMG');
  assert.equal(badge.getAttribute('src'), '/mps-beian.png');
  assert.equal(badge.getAttribute('alt'), '');
  assert.equal(badge.width, 16);
  assert.equal(badge.height, 16);
});

test('other origins keep the workspace without the attribution or filing links', () => {
  for (const origin of ['http://localhost:5173', 'http://tuyansci.cn', 'https://www.tuyansci.cn', 'https://paperbanana.asia']) {
    const view = render(createElement(WorkspaceFrame, { origin }, 'Workspace'));
    assert.ok(view.getByText('Workspace'));
    assert.equal(view.queryByText(/宁波拓扑学科技有限公司|Ningbo Topology/u), null, origin);
    assert.equal(view.queryByRole('contentinfo'), null, origin);
    assert.equal(view.queryByRole('link'), null, origin);
    view.unmount();
  }
});

test('the full-screen workspace respects the space reserved for the filing links', t => {
  const style = document.createElement('style');
  style.textContent = readFileSync(new URL('../src/workspace/workspace.css', import.meta.url), 'utf8');
  document.head.append(style);
  t.after(() => style.remove());
  const { container } = render(createElement(WorkspaceFrame, { origin: 'https://tuyansci.cn' },
    createElement('div', { className: 'tw-preview-root' })));
  const workspace = container.querySelector('.tw-preview-root');
  assert.equal(getComputedStyle(workspace.parentElement).position, 'relative');
  assert.equal(getComputedStyle(workspace).position, 'absolute');
  assert.equal(getComputedStyle(workspace).height, '100%');
});
