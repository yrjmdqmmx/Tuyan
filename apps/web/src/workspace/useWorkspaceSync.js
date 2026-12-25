import { ui } from '../lib/siteText.js';
import { purgeLocalTaskAssets } from './workspaceDeletion.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTH_BASE_DEFAULT, API_BASE_DEFAULT } from '../config.js';
import { createWorkspaceCache, createWorkspaceClient, importBrowserDrafts, readLegacy, WorkspaceSyncController, workspaceFingerprint } from './workspaceSync.js';
import { WorkspaceHistorySync } from './workspaceHistorySync.js';
import { taskHasContent } from './workspaceState.js';
import { workspaceAssets } from './workspaceAssets.js';
import { registerBeforeReload } from '../lib/chunkRecovery.js';

// The account endpoint connects independent origins and devices; broadcasts only
// accelerate same-origin delivery. Pending writes, unsynced changes and running
// executions poll at the active cadence; a settled, synced workspace backs off.
export const ACTIVE_SYNC_POLL_MS = 5000;
export const IDLE_SYNC_POLL_MS = 30000;

/**
 * @typedef {Pick<WorkspaceSyncController, 'client' | 'disposed' | 'status' | 'persistPending' | 'running' | 'inFlight' | 'state'>} PolledController
 */

/**
 * Background poll cadence for a workspace controller, or null when nothing
 * should be armed: guests have no account endpoint, and hidden pages catch up
 * on visibilitychange, pageshow, focus or online instead.
 * @param {PolledController} controller
 * @param {DocumentVisibilityState} [visibility]
 * @returns {number | null}
 */
export function workspaceSyncPollInterval(controller, visibility = globalThis.document?.visibilityState) {
  if (!controller?.client || controller.disposed || visibility !== 'visible') return null;
  const executing = (controller.state?.tasks || []).some(task => !task.deleted && (task.activeRunId || task.runs?.some(run => run.status === 'running' || run.status === 'submitting')));
  return controller.status !== 'synced' || controller.persistPending || controller.running || executing ? ACTIVE_SYNC_POLL_MS : IDLE_SYNC_POLL_MS;
}

/**
 * Self-scheduling poll. `update` re-evaluates the cadence after any controller
 * change: a shorter cadence pulls the next poll forward at once, a longer one
 * restarts from now, and an unchanged cadence keeps its deadline so frequent
 * edits never postpone it. `restart` re-arms after an explicit wake.
 * @param {{ controller: PolledController, sync: () => unknown, interval?: (controller: PolledController) => number | null, now?: () => number, setTimer?: (fn: () => void, ms: number) => unknown, clearTimer?: (id: unknown) => void }} options
 */
export function createSyncPoller({controller, sync, interval = workspaceSyncPollInterval, now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (id))}) {
  /** @type {unknown} */
  let timer = null;
  /** @type {number | null} */
  let cadence = null;
  /** @type {Promise<unknown> | null} */
  let watched = null;
  let due = 0, stopped = false;
  const clear = () => { if (timer !== null) clearTimer(timer); timer = null; cadence = null; };
  /** @param {number} every @param {number} [delay] */
  const arm = (every, delay = every) => { clear(); cadence = every; due = now() + delay; timer = setTimer(fire, delay); };
  function fire() {
    timer = null; cadence = null;
    if (stopped || interval(controller) === null) return;
    void sync();
    update();
  }
  function update() {
    if (stopped) return;
    // A sync in flight counts as activity, but settling it does not notify:
    // re-evaluate once it ends so a settled workspace backs off right away.
    const flight = controller.running ? controller.inFlight : null;
    if (flight && flight !== watched) { watched = flight; flight.then(update, update); }
    const every = interval(controller);
    if (every === null) clear();
    else if (timer === null || every > cadence) arm(every);
    else if (every < cadence) arm(every, Math.min(every, Math.max(0, due - now())));
  }
  return {
    update,
    restart() { if (!stopped) { clear(); update(); } },
    stop() { stopped = true; clear(); },
  };
}

const cache = createWorkspaceCache();
const tabIds=new Map();
function recoveryIds(key) {
  if(!tabIds.has(key)) {
    let restoreId;try{restoreId=sessionStorage.getItem(key+':tab');}catch{}
    const recoveryId=crypto.randomUUID();try{sessionStorage.setItem(key+':tab',recoveryId);}catch{}
    tabIds.set(key,{restoreId,recoveryId});
  }
  return tabIds.get(key);
}
const labels = { local:ui('草稿已保存在此浏览器'), saving:ui('正在保存本机草稿…'), pending:ui('本机已保存，等待账号同步'), syncing:ui('正在同步任务、设置和结果…'), synced:ui('任务、设置和结果已同步账号'), error:ui('同步未完成，本机草稿仍保留') };
export default function useWorkspaceSync(userId, baseUrl = AUTH_BASE_DEFAULT) {
  const prefix=`workspace-v1:${baseUrl || location.origin}:`;
  const [view,setView]=useState({state:null,status:'saving',error:'',notice:''});
  const [guest,setGuest]=useState(null);
  const current=useRef(null);
  const [historyView,setHistoryView]=useState({historyStatus:'',historyIssue:''});
  const history=useRef(null);
  const loadHistory=useCallback(()=>history.current?.refresh({manual:true}),[]);
  useEffect(()=>{
    const key=prefix+(userId||'guest');
    const channel=typeof window.BroadcastChannel==='function'?new window.BroadcastChannel('tuyan-workspace-updates-v1'):null;
    const broadcast=message=>{channel?.postMessage(message);try{localStorage.setItem('tuyan-workspace-update',JSON.stringify({...message,nonce:crypto.randomUUID()}));}catch{}};
    let historySync,poller;
    setHistoryView({historyStatus:'',historyIssue:''});
    const assets=workspaceAssets();
    const controller=new WorkspaceSyncController({cache,key,assets,purgeLocal:state=>purgeLocalTaskAssets({state,key,cache,assets,baseUrl:API_BASE_DEFAULT,userId}),...recoveryIds(key),broadcast,client:userId?createWorkspaceClient({baseUrl,userId,assets}):null,notify:c=>{setView({state:c.state,status:c.status,error:c.error,notice:c.notice,importedGuest:c.importedGuest});if(c.state&&!c.disposed)historySync?.start();poller?.update();}});
    if(userId)historySync=new WorkspaceHistorySync({controller,notify:update=>setHistoryView(previous=>({...previous,...update})),canRefresh:()=>navigator.onLine!==false&&document.visibilityState==='visible'});
    history.current=historySync;
    poller=createSyncPoller({controller,sync:()=>controller.sync({background:true})});
    current.current=controller;void controller.init();poller.update();
    const receive=event=>{try{const data=event.type==='storage'?JSON.parse(event.newValue):event.data;void controller.receive(data);poller.restart();}catch{}};
    const storage=event=>{if(event.key==='tuyan-workspace-update')receive(event);};
    channel?.addEventListener('message',receive);window.addEventListener('storage',storage);
    const retry=()=>{void controller.persist().then(()=>controller.sync({background:true}));historySync?.wake();poller.restart();};
    // Deferred draft writes reach local storage before the page is hidden or unloaded.
    const save=()=>{void controller.flush().catch(()=>{});};
    // Hidden pages arm no poll; they catch up on visibility/pageshow/focus/online.
    const visible=()=>{if(document.visibilityState==='visible')retry();else{save();poller.update();}};
    const unregister=registerBeforeReload(()=>controller.flush());
    window.addEventListener('online',retry);window.addEventListener('focus',retry);window.addEventListener('pageshow',retry);window.addEventListener('pagehide',save);document.addEventListener('visibilitychange',visible);
    return()=>{poller.stop();historySync?.dispose();controller.dispose();unregister();channel?.close();window.removeEventListener('storage',storage);window.removeEventListener('online',retry);window.removeEventListener('focus',retry);window.removeEventListener('pageshow',retry);window.removeEventListener('pagehide',save);document.removeEventListener('visibilitychange',visible);};
  },[prefix,userId,baseUrl]);
  useEffect(()=>{let live=true;if(userId)cache.read(prefix+'guest').then(async saved=>{const state=saved?.state||readLegacy();const fingerprint=await workspaceFingerprint(state);if(live&&(state.tasks.some(taskHasContent)||state.projects?.length))setGuest({state,fingerprint});}).catch(()=>{});return()=>{live=false};},[prefix,userId]);
  const setState=useCallback((update,options)=>current.current?.setState(update,options),[]);
  const flush=useCallback(()=>current.current?.flush(),[]);
  const importGuest=()=>{current.current.importedGuest=guest.fingerprint;current.current.setState(s=>importBrowserDrafts(s,guest.state));};
  return {...view,deleteTask:taskId=>current.current.deleteTask(taskId),...historyView,loadHistory,setState,saveStatus:labels[view.status],retry:()=>current.current?.sync(),flush,ensureSynced:async()=>{const c=current.current;await c.flush();await c.sync();if(c.status==='pending')await c.sync();if(c.status!=='synced')throw Error(c.error||ui('请等待账号同步完成再执行。'));},canImport:!!(userId&&guest&&view.importedGuest!==guest.fingerprint),importGuest};
}
