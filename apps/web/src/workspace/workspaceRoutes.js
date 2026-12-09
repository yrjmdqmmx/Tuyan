import { APP_BASE_URL, appPath, appRelativePath } from '../appPaths.js';
import { CHANGELOG_VIEWS } from '../changelog.js';
// Generated anchor index (ids + legacy aliases), kept in sync with the full
// changelog by scripts/sync-changelog-anchors.mjs so routing never bundles it.
import changelogAnchors from '../data/changelogAnchors.json';
import { ACCOUNT_SETTINGS_SECTIONS } from './accountSettingsSections.js';
import { resolveLeaderboardRoute } from '../leaderboardRoutes.js';
import { PUBLIC_WORKSPACE_PAGES, workspacePageId } from './workspacePageIds.js';

// `?view=` values are the stable page IDs that a query may open.
const VIEW_PAGES = new Set(['guide', 'account', 'records', 'models', 'ecosystem', 'agents', 'feedback', 'contact', 'miniprogram', 'changelog', 'plus']);
const CHANGELOG_ANCHORS = new Set(changelogAnchors);
const cleanPath = path => path.replace(/\/index\.html$/, '/').replace(/\/$/, '') || '/';

// Interpret compatibility URLs without discarding their query or fragment. The
// same resolver handles direct requests, Pages fallbacks and browser history.
export function resolveWorkspaceLocation(location, base = APP_BASE_URL) {
  const params = new URLSearchParams(location.search || '');
  let path = cleanPath(appRelativePath(location.pathname, base) || '/unknown');
  const fallback = params.get('__route');
  if (['/leaderboard', '/bench'].includes(path) && /^\/(?:leaderboard|bench)(?:\/|$)/.test(fallback || '')) path = cleanPath(fallback);
  path = path.replace(/^\/bench(?=\/|$)/, '/leaderboard');
  const leaderboard = resolveLeaderboardRoute(path);
  const view = params.get('view');
  let anchor = ''; try { anchor = decodeURIComponent((location.hash || '').slice(1)); } catch {}
  const logAnchor = Object.hasOwn(CHANGELOG_VIEWS, anchor) || CHANGELOG_ANCHORS.has(anchor);
  const page = path === '/changelog' ? 'changelog'
    : leaderboard.isLeaderboard ? (leaderboard.promptAdmin ? 'prompt-review' : 'leaderboard')
      : path !== '/' ? 'not-found'
        : params.has('admin') ? 'admin'
          : params.has('tokendance_wallet') ? 'account'
            : (VIEW_PAGES.has(view) ? view : null) || (!view && logAnchor ? 'changelog' : !view && anchor.startsWith('guide-') ? 'guide' : 'workspace');
  return {
    page, publicPage: PUBLIC_WORKSPACE_PAGES.has(page), leaderboardPath: path,
    accountSection: params.has('tokendance_wallet') ? 'account' : ACCOUNT_SETTINGS_SECTIONS.some(section => section.id === params.get('section')) ? params.get('section') : null,
    composerAction: path === '/' && view === 'refine' ? 'attachments' : null,
    href: `${location.pathname}${location.search || ''}${location.hash || ''}`,
    search: location.search || '', hash: location.hash || '',
  };
}

// Accepts a stable page ID or a legacy display name.
export function workspacePageHref(target, location = window.location, base = APP_BASE_URL) {
  const page = workspacePageId(target);
  const query = new URLSearchParams(location.search || '');
  for (const key of [...query.keys()]) if (['view', '__route', 'admin', 'tokendance_wallet', 'section', 'auth'].includes(key) || key.startsWith('a_')) query.delete(key);
  let path = '/';
  if (page === 'changelog') path = '/changelog';
  else if (page === 'leaderboard') path = '/leaderboard';
  else if (page === 'prompt-review') path = '/leaderboard/admin/prompt-submissions';
  else if (page === 'admin') query.set('admin', 'overview');
  else if (VIEW_PAGES.has(page)) query.set('view', page);
  return `${appPath(path, base)}${query.size ? `?${query}` : ''}`;
}
