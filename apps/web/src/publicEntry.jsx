import './appStyles.js';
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

const loadWorkspaceRoot = () => import('./workspace/WorkspaceRoot.jsx');
const WorkspaceRoot = lazyWithRetry(loadWorkspaceRoot);
loadWorkspaceRoot().catch(() => {});
preloadWorkspacePage(publicPageForPath(window.location.pathname));

createRoot(document.getElementById('root')).render(
  <ErrorBoundary><AppLocaleProvider translated={false}><WorkspaceFrame><ErrorBoundary><Suspense fallback={<RouteLoading label="正在载入…" />}><WorkspaceRoot /></Suspense></ErrorBoundary></WorkspaceFrame></AppLocaleProvider></ErrorBoundary>,
);
