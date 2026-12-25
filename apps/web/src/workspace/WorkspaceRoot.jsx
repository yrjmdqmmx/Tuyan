import { ui } from '../lib/siteText.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import {AUTH_REQUIRED} from '../config.js';
import TaskWorkspace from './TaskWorkspace.jsx';
import WorkspaceAccount from './WorkspaceAccount.jsx';
import { newWorkspace } from './workspaceState.js';
import WorkspacePages from './WorkspacePages.jsx';
import { RouteLoading } from '../components/ErrorBoundary.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

import './workspace.css';
import './workspacePages.css';
import './workspaceMotion.css';

import { isLoginEntry } from '../appPaths.js';
import useWorkspaceNavigation from './useWorkspaceNavigation.js';

export const loadWorkspaceHost = () => import('./WorkspaceHost.jsx');
const WorkspaceHost = lazyWithRetry(loadWorkspaceHost);

export default function WorkspaceRoot({ preview = false }) {
  const beforeExit = useRef(null);
  const navigation = useWorkspaceNavigation();
  const publicPage = navigation.route.publicPage;
  // Task routes always need the host: fetch it while the session is checked.
  useEffect(() => { if (!publicPage) loadWorkspaceHost().catch(() => {}); }, [publicPage]);
  return <WorkspaceAccount loginRequested={isLoginEntry(navigation.route.search)} beforeSignOut={() => beforeExit.current?.()} requireLogin={AUTH_REQUIRED && !publicPage}>{account => !account.user && publicPage
    ? <PublicWorkspaceHost account={account} navigation={navigation}/>
    : account.accountPending && !account.user ? <RouteLoading variant="workspace" label={ui("正在确认账号并载入任务…")} />
      : <Suspense fallback={<RouteLoading variant="workspace" label={ui("正在载入任务工作区…")} />}><WorkspaceHost key={account.user?.id || 'guest'} account={account} beforeExit={beforeExit} preview={preview} navigation={navigation}/></Suspense>}</WorkspaceAccount>;
}
// Anonymous public navigation never initializes task/model stores or execution.
function PublicWorkspaceHost({account, navigation}) {
  const [state] = useState(() => newWorkspace('public-navigation'));
  return <TaskWorkspace state={state} dispatch={() => {}} {...account} navigation={navigation}
    onSubmit={account.onSignIn} onFiles={account.onSignIn}
    renderPage={(page,onClose,onNavigate,options) => <WorkspacePages {...options} key={options.pageId} page={page} onClose={onClose} onNavigate={onNavigate} account={account} models={{}}/>}/>;
}
