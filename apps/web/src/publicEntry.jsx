import { ui } from './lib/siteText.js';
import './appStyles.js';
import { globalSite } from './lib/siteEdition.js';
import { loadLocaleMessages } from './components/benchmarkLocale.js';
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary, { RouteLoading } from './components/ErrorBoundary.jsx';
import { installPreloadRecovery, lazyWithRetry } from './lib/chunkRecovery.js';
import { AppLocaleProvider } from './components/BenchmarkLocale.jsx';
import WorkspaceFrame from './workspace/WorkspaceFrame.jsx';
import { preloadWorkspacePage, publicPageForPath } from './workspace/workspacePageLoaders.js';

// Entry for the public HTML pages (leaderboard, benchmark, changelog). It boots
// the same routed shell as main.jsx, but fetches the shell and the current
// page's chunk in parallel and never warms the signed-in task workspace.
installPreloadRecovery(window);
if (globalSite) await loadLocaleMessages('en');

const loadWorkspaceRoot = () => import('./workspace/WorkspaceRoot.jsx');
const WorkspaceRoot = lazyWithRetry(loadWorkspaceRoot);
loadWorkspaceRoot().catch(() => {});
preloadWorkspacePage(publicPageForPath(window.location.pathname));

createRoot(document.getElementById('root')).render(
  <ErrorBoundary><AppLocaleProvider translated={globalSite}><WorkspaceFrame><ErrorBoundary><Suspense fallback={<RouteLoading label={ui("正在载入…")} />}><WorkspaceRoot /></Suspense></ErrorBoundary></WorkspaceFrame></AppLocaleProvider></ErrorBoundary>,
);
