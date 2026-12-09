// Page modules load on first visit so the task shell stays light. The public
// entry calls `preloadWorkspacePage` at boot to fetch the current page's chunk
// alongside the shell instead of after it renders.
export const WORKSPACE_PAGE_LOADERS = Object.freeze({
  leaderboard: () => import('./WorkspaceLeaderboard.jsx'),
  changelog: () => import('../components/ChangelogPage.jsx'),
  guide: () => import('../components/GuidePanel.jsx'),
  ecosystem: () => import('./EcosystemPage.jsx'),
  // Admin-only subscription page; never preloaded by a public entry.
  plus: () => import('../plus/PlusPage.jsx'),
});

// Public HTML entries know their page from the path alone, without the router
// (which carries the changelog anchors). Prompt review is an admin page.
export function publicPageForPath(pathname = '') {
  if (/\/(?:leaderboard|bench)\/admin(?:\/|$)/.test(pathname)) return null;
  if (/\/(?:leaderboard|bench)(?:\/|$)/.test(pathname)) return 'leaderboard';
  return /\/changelog(?:\/|$)/.test(pathname) ? 'changelog' : null;
}

export function preloadWorkspacePage(page) {
  // A failed warm-up is harmless: the page slot retries through lazyWithRetry.
  WORKSPACE_PAGE_LOADERS[page]?.().catch(() => {});
}
