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

// Stale chunks after a release reload the page once instead of leaving it blank.
installPreloadRecovery(window);
if (globalSite) await loadLocaleMessages('en');

const WorkspaceRoot = lazyWithRetry(() => import('./workspace/WorkspaceRoot.jsx'));
// Local acceptance only: the production build removes this branch and fixture.
const WorkspacePreview = import.meta.env.DEV ? lazyWithRetry(() => import('./workspace/WorkspacePreview.jsx')) : null;
const workspacePreview = import.meta.env.DEV && new URLSearchParams(globalThis.location?.search).get('workspacePreview') === '1';
// Task routes always await the signed-in host after the root: request it now
// instead of discovering it only once the root has run. Public pages (guide,
// changelog anchors, not-found) skip it, as WorkspaceRoot does. The route table
// is a WorkspaceRoot dependency, so loading it here adds no bytes to the entry.
if (!workspacePreview) import('./workspace/workspaceRoutes.js')
  .then(({ resolveWorkspaceLocation }) => resolveWorkspaceLocation(window.location).publicPage || import('./workspace/WorkspaceHost.jsx'))
  .catch(() => {});

// Domestic pages retain their existing language preferences.
createRoot(document.getElementById('root')).render(
  <ErrorBoundary><AppLocaleProvider translated={globalSite}><WorkspaceFrame><ErrorBoundary><Suspense fallback={<RouteLoading variant="workspace" label={ui("正在载入任务工作区…")} />}>{workspacePreview ? <WorkspacePreview /> : <WorkspaceRoot />}</Suspense></ErrorBoundary></WorkspaceFrame></AppLocaleProvider></ErrorBoundary>,
);
