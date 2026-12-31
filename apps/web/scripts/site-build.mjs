import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { GLOBAL_ORIGIN, isGlobalOrigin } from '../../../packages/api/src/site.mjs';
import { globalPages, writeGlobalAccounts, writeGlobalAssets } from './global-pages.mjs';
import { changelogForEdition, validateChangelog } from '../src/changelog.js';
import { globalLinks, legalLinks } from '../src/lib/siteEdition.js';

// Only the Global build ships USD plans. The default build retains origin
// selection for the three legal pages that also have a domestic counterpart.
const alternateLinks = legalLinks.filter(([path]) => path !== '/billing-refund-policy.html');

function changelogMessages(data) {
  return new Set([...data.entries, ...data.events].flatMap(entry => [
    entry.title, entry.summary, ...entry.surfaces, ...(entry.notes ?? []),
    ...(entry.topics ?? []).flatMap(topic => [topic.title, topic.summary]),
    ...entry.changes.map(change => change.text), ...entry.sources.map(source => source.label),
  ]));
}

export function siteBuild() {
  let global, email, compiled;
  return {
    name: 'site-edition',
    configResolved({ env }) {
      // Use precisely the same public build values as import.meta.env.
      global = env.VITE_SITE_EDITION === 'global';
      email = env.VITE_SUPPORT_EMAIL?.trim() || undefined;
    },
    // Vite's JSON plugin would otherwise ship both editions in the lazy page
    // and the English dictionary, even when the domestic items never render.
    transform: {
      order: 'pre',
      handler(code, id) {
        if (!global) return;
        if (id.endsWith('/src/data/changelog.json')) {
          const archive = JSON.parse(code);
          const errors = validateChangelog(archive);
          if (errors.length) throw Error(errors.join('\n'));
          return JSON.stringify(changelogForEdition(archive, 'global'));
        }
        if (id.endsWith('/src/i18n/changelog.en.json')) {
          const file = new URL('../src/data/changelog.json', import.meta.url);
          const archive = JSON.parse(readFileSync(file, 'utf8'));
          const all = changelogMessages(archive);
          const visible = changelogMessages(changelogForEdition(archive, 'global'));
          const dictionary = JSON.parse(code);
          for (const key of Object.keys(dictionary)) if (all.has(key) && !visible.has(key)) delete dictionary[key];
          return JSON.stringify(dictionary);
        }
      },
    },
    renderChunk: {
      order: 'post',
      async handler(code, chunk) {
        if (!global || !/\p{Script=Han}/u.test(code)) return;
        compiled ??= import('./global-ui-literals.mjs').then(({globalMessages, localizeLegacyUi}) => {
          const messages = globalMessages();
          const dictionary = JSON.parse(readFileSync(new URL('./global-ui.en.json', import.meta.url),'utf8'));
          const translations = { ...Object.fromEntries(messages), ...dictionary };
          return (source, name) => localizeLegacyUi(source, name, messages, translations);
        });
        return (await compiled)(code, chunk.fileName);
      },
    },
    transformIndexHtml(html, { path }) {
      if (!global) return;
      const title = path.includes('changelog') ? 'Changelog · Tuyan' : path.includes('leaderboard') || path.includes('bench')
        ? 'Scientific figure benchmarks · Tuyan' : 'Tuyan Workbench';
      const description = 'Create scientific figures and editable vector diagrams from methods, reference images and data.';
      return html.replaceAll('zh-CN', 'en').replaceAll('https://tuyansci.cn', GLOBAL_ORIGIN)
        .replace(/(<title>|property="og:title" content=")[^"<]+/g, '$1' + title)
        .replace(/(description" content=")[^"]+/g, '$1' + description)
        .replaceAll('这个地址不存在，或者页面已经移动。', 'This page has moved or no longer exists.')
        .replaceAll('页面未找到', 'Page not found').replaceAll('正在打开排行榜', 'Opening leaderboard')
        .replaceAll('返回图研Tuyan工作台', 'Back to Tuyan').replaceAll('图研Tuyan工作台', 'Tuyan Workbench')
        .replaceAll('正在恢复模型或题目详情，请稍候。', 'Loading details…');
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        if (!global && !isGlobalOrigin('https://' + req.headers.host)) return next();
        const page = globalPages(email, global ? globalLinks : alternateLinks).find(([route]) => route === path);
        if (!page) return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(page[1]);
      });
    },
    writeBundle({ dir }) {
      if (global) return writeGlobalAssets(dir, email);
      // If a default artifact is served on a global host, select its English
      // legal pages before the domestic body can paint.
      const alternate = join(dir, 'global');
      mkdirSync(alternate, { recursive: true });
      const selectByOrigin = target => writeFileSync(target, readFileSync(target, 'utf8')
        .replace('<head>', '<head><script src="/site-origin.js"></script>'));
      for (const name of writeGlobalAccounts(dir, alternate)) selectByOrigin(join(dir, 'account', name));
      for (const [path, html] of globalPages(email, alternateLinks)) {
        writeFileSync(join(dir, 'global', path), html);
        selectByOrigin(join(dir, path));
      }
      writeFileSync(join(dir, 'site-origin.js'), `if (['https://tuyanlab.com', 'https://www.tuyanlab.com'].includes(location.origin)) {
  document.documentElement.hidden = true;
  const params = location.pathname.startsWith('/account/') ? location.search + location.hash : '';
  location.replace('/global' + location.pathname + params);
}`);
    },
  };
}
