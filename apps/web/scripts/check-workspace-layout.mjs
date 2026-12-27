// Run from apps/web after build or build:global. Provide Playwright via NODE_PATH
// and optionally set PLAYWRIGHT_CHANNEL=chrome to use an installed browser.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const text = '样本制备、荧光成像与定量分析的实验流程图 / Sample preparation, imaging and quantitative analysis. '.repeat(2);
const state = [
  { type: 'EDIT_DRAFT', patch: { text } },
  { type: 'BEGIN', runId: 'run' },
  { type: 'ACCEPT', taskId: 'task', runId: 'run' },
  { type: 'FINISH', taskId: 'task', runId: 'run', error: '参考图检索失败。Please check the selected model and its permissions.' },
  { type: 'RENAME', title: text },
].reduce(workspaceReducer, newWorkspace('task'));

function measure() {
  const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
  const title = document.querySelector('.tw-title h1');
  const lines = document.createRange();
  lines.selectNodeContents(document.querySelector('.tw-canvas-empty p'));
  return {
    header: box('.tw-topbar'), left: box('.tw-title'), meta: box('.tw-task-meta'),
    paths: box('.tw-paths'), tools: box('.tw-header-tools'),
    banner: box('.tw-run-status.is-error'), results: box('.tw-results'),
    buttons: [...document.querySelectorAll('.tw-run-status.is-error button')].map(button => button.getBoundingClientRect().toJSON()),
    overflow: [...document.querySelectorAll('html, .tw-topbar, .tw-topbar button, .tw-run-status.is-error, .tw-run-actions button')]
      .filter(el => el.scrollWidth > el.clientWidth).map(el => el.className || el.tagName),
    ellipsis: title.clientWidth > 0 && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
    lineWidths: [...lines.getClientRects()].map(rect => rect.width),
  };
}

const before = (a, b) => a.right <= b.left || a.bottom <= b.top || b.bottom <= a.top;
const inside = (box, parent, inset = 0) => box.width > 0 && box.height > 0 &&
  box.left >= parent.left + inset && box.right <= parent.right - inset &&
  box.top >= parent.top + inset && box.bottom <= parent.bottom - inset;

async function check(page, width, height, collapsed) {
  await page.setViewportSize({ width, height });
  await page.locator(width < 768 ? '[data-sidebar-toggle=open]' : collapsed ? '.tw-rail' : '.tw-sidebar').waitFor();
  const { header, left, meta, paths, tools, banner, results, buttons, overflow, ellipsis, lineWidths } = await page.evaluate(measure);
  const label = `${width}×${height} ${collapsed ? 'collapsed' : 'open'}`;
  assert.deepEqual(overflow, [], label);
  assert.ok(ellipsis && inside(meta, left), `${label} title or pills clipped`);
  assert.ok([left, paths, tools].every(rect => inside(rect, header)), `${label} outside header`);
  assert.ok(before(left, paths) && before(paths, tools) && before(left, tools), `${label} header overlap`);
  assert.ok(banner.top >= header.bottom && inside(banner, results), `${label} banner clipped`);
  assert.equal(buttons.length, 2, label);
  // Account for the keyboard outline (2px with 3px offset), not just the border box.
  assert.ok(buttons.every(button => inside(button, banner, 5)) && before(...buttons), `${label} actions clipped`);
  assert.equal(buttons[0].top, buttons[1].top, `${label} actions misaligned`);
  assert.ok(lineWidths.length && Math.min(...lineWidths) > Math.max(...lineWidths) / 2, `${label} orphan line`);
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  await page.route('**/*', route => {
    const { origin: host, pathname } = new URL(route.request().url());
    if (host !== origin) return route.abort();
    if (pathname === '/paperbanana-api') return route.fulfill({ json: { ok: true, runtime: 'gateway', simulation: true, providers: {} } });
    if (pathname.startsWith('/api/')) return route.fulfill({ body: 'null', contentType: 'application/json' });
    return route.continue();
  });
  await page.addInitScript(state => localStorage.setItem('tuyan.workspace-ui-preview.v1', JSON.stringify({ state })), state);
  await page.goto(origin);
  await page.locator('.tw-task-done').waitFor();
  await page.locator('.tw-run-status.is-error button').first().focus();
  await page.evaluate(() => document.fonts.ready);
  for (const collapsed of [false, true]) {
    if (collapsed) await page.locator('[data-sidebar-toggle=collapse]').click();
    for (const [width, height] of [[768, 1024], [1024, 768], [1100, 800], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]]) {
      await check(page, width, height, collapsed);
    }
  }
  await check(page, 390, 844, true);
  await page.locator('[data-sidebar-toggle=open]').click();
  await page.locator('.tw-mobile-nav-dialog .tw-sidebar').waitFor();
  assert.ok(await page.locator('.tw-main').evaluate(main => main.inert));
  console.log('Workspace layout OK');
} finally {
  await browser?.close();
  await server.close();
}
