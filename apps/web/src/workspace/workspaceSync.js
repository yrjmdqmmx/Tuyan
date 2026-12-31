import { checkSession } from '../lib/sessionExpired.js';
import { ui } from '../lib/siteText.js';
import { workspaceDatabase } from './workspaceDatabase.js';
import { applyTaskDeletions, deletionMarkers, permanentlyRemoveTask, taskMaterialIds } from '../../../../packages/api/src/workspace-deletion.mjs';
import { createHistoryReader, nextHistoryCursor, readAccountHistory } from './workspaceHistory.js';
import { cleanWorkspace, withTaskJournal } from '../../../../packages/api/src/workspace-sync.mjs';
import { newWorkspace, uid, taskHasContent, hasRequirements, normalizeProjects } from './workspaceState.js';
import { isAssetRef, isInlineResult, replaceResultUrls, bytesToBase64 } from './workspaceAssets.js';
import { readAccountResult } from './resultTransfer.js';
import { IMAGE_LIBRARY_MAX_BYTES } from '../../../../packages/api/src/image-library.mjs';

export const LEGACY_WORKSPACE_KEY = 'tuyan.workspace-ui-preview.v1';
export const ORIGINAL_SCOPE = 'workspace-ui-preview:local';
// Saved results missing from this browser are read a few at a time.
export const HYDRATE_CONCURRENCY = 4;
// History entries (and their signed URLs) are reused for this long.
export const HISTORY_SCAN_TTL_MS = 240_000;
// Per-tab recovery copies: only recent, reference-only ones survive cleanup.
export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000, BACKUP_MAX_KEEP = 3;
/**
 * Runs `worker` over `items` with at most `limit` in flight. The first failure
 * stops new work and rejects once the running items have settled.
 * @template T @param {T[]} items @param {number} limit @param {(item: T) => Promise<void>} worker
 */
export async function runLimited(items, limit, worker) {
  let next = 0, failed = false;
  /** @type {unknown} */
  let failure;
  async function lane() {
    while (!failed && next < items.length) {
      const item = items[next++];
      try { await worker(item); } catch (error) { if (!failed) { failed = true; failure = error; } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failed) throw failure;
}
// Browser preferences, journal provenance and local evidence survive merges.
// Supported version metadata participates in conflict detection, except
// acknowledged omissions.
const LOCAL_SETTINGS=['sourceDeclaration','vectorEngine','figureStyle','plusMainModel','plusImageModel'];
const LOCAL_RESULT=['layoutEvidence','jobCandidateId'];
const SYNC_RESULT=['vectorEngineUsed','vectorInputSyntax','sourceCode'];
const supportedEngine=value=>['plot','elk','graphviz','smiles','recraft','llm-svg','composition'].includes(value);
export const LOCAL_ONLY_FIELDS = Object.freeze(['customJournal',...LOCAL_SETTINGS,...LOCAL_RESULT,'sourceSyncOmitted']);
function canonical(value, context = '') {
  if(Array.isArray(value)){const items=value.map(item=>canonical(item,context));return ['tasks','runs','groups','candidates','versions','projects'].includes(context)?items.sort((a,b)=>a.id.localeCompare(b.id)):items;}
  if(!value||typeof value!=='object')return value;
  if(value.branches && value.runs)value=withTaskJournal(value);
  // Workspaces without paper projects keep their original fingerprint.
  return Object.fromEntries(Object.keys(value).sort().filter(key=> !(
    key==='sourceCode'&&value.sourceSyncOmitted || key==='vectorEngineUsed'&&!supportedEngine(value[key]) ||
    key==='vectorInputSyntax'&&value[key]!=='mermaid' ||
    LOCAL_ONLY_FIELDS.includes(key) || key==='projects'&&!value.projects?.length || key==='projectId'&&value.projectId==null ||
    // An explicit `done: false` equals a legacy task without the field.
    ['deleted','done'].includes(key)&&!value[key] ||['url','loadError'].includes(key)&&(value.resultId || value.history) || ['status','browserSaved'].includes(key)&&value.clientFileId ||
    key==='selectedTaskId'&&value.tasks || key==='path'&&value.branches ||
    ['targetId','lastTargetId','groupId','candidateId','versionId','navRevision','unreadVersionId'].includes(key)&&value.groups&&value.draft ||
    key==='viewedVersionId'&&value.versions
  )).map(key=>[key,canonical(value[key], context==='refinements'?'draft':key)]));
}
const comparable = value => JSON.stringify(canonical(value));
export const equal = (a,b) => comparable(a) === comparable(b);
export async function workspaceFingerprint(state) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(comparable(state)));
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
export const versionsOf = state => state.tasks.flatMap(t=>Object.values(t.branches).flatMap(b=>b.groups.flatMap(g=>g.candidates.flatMap(c=>c.versions))));
export function readLegacy(storage = globalThis.localStorage) {
  const raw = storage.getItem(LEGACY_WORKSPACE_KEY);
  if (!raw) return newWorkspace();
  const state = JSON.parse(raw)?.state;
  if (state?.schema !== 1 || !state.tasks?.length || !state.tasks.some(t=>t.id===state.selectedTaskId) || !state.tasks.every(t=>t.runs && ['png','svg'].every(p=>t.branches?.[p]?.draft?.settings && Array.isArray(t.branches[p].groups)))) throw Error(ui('原浏览器草稿无法读取，已保留原存储；请先导出备份后处理。'));
  state.tasks = state.tasks.map(task => withTaskJournal(task));
  return state;
}
// Three-way merge at editable fields and stable entity IDs. Derived execution
// observations never become user conflicts. Local navigation is projected last.
const clone = value => value === undefined ? undefined : structuredClone(value);
// Structural equality with JSON semantics for absent/undefined keys. Shared
// subtrees short-circuit, and the first difference stops the walk.
function same(a,b) {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  if(Array.isArray(a)){if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(!same(a[i],b[i]))return false;return true;}
  let keys=0;
  for(const k in a){if(!Object.hasOwn(a,k)||a[k]===undefined)continue;keys++;if(!same(a[k],b[k]))return false;}
  for(const k in b)if(Object.hasOwn(b,k)&&b[k]!==undefined)keys--;
  return keys===0;
}
const inlineResults = state => versionsOf(state||{tasks:[]}).some(v=>isInlineResult(v.url));
export const PERSIST_DEBOUNCE_MS = 400, PERSIST_MAX_WAIT_MS = 2000;
function conflictId(task) {
  // Stable across retries/tabs; two independent 64-bit hashes over canonical data.
  const source=comparable(task);let a=14695981039346656037n,b=7809847782465536322n;
  for(let i=0;i<source.length;i++){const c=BigInt(source.charCodeAt(i));a=BigInt.asUintN(64,(a^c)*1099511628211n);b=BigInt.asUintN(64,(b^c)*14029467366897019727n);}
  return `conflict-${a.toString(16)}-${b.toString(16)}`;
}
function mergeText(base,local,remote) {
  const change=value=>{let start=0,end=base.length,tail=value.length;while(start<end&&start<tail&&base[start]===value[start])start++;while(end>start&&tail>start&&base[end-1]===value[tail-1]){end--;tail--;}return {start,end,text:value.slice(start,tail)};};
  const a=change(local),b=change(remote);
  if(a.start===b.start||a.start<b.end&&b.start<a.end)return null;
  return [a,b].sort((x,y)=>y.start-x.start).reduce((text,c)=>text.slice(0,c.start)+c.text+text.slice(c.end),base);
}
function mergeValue(base, local, remote, fields, path='') {
  if(same(local,remote))return clone(local);
  if(same(local,base))return clone(remote);
  if(same(remote,base))return clone(local);
  const key=path.split('.').at(-1);
  if(key==='journalSelection'){fields.add(path);return clone(remote);}
  if(['text','caption','avoid'].includes(key)&&[base,local,remote].every(v=>typeof v==='string')){const merged=mergeText(base,local,remote);if(merged!==null)return merged;}
  if(['updatedAt','revision'].includes(key)&&Number.isFinite(local)&&Number.isFinite(remote))return Math.max(local,remote)+(key==='revision'?1:0);
  if(key==='createdAt'&&Number.isFinite(local)&&Number.isFinite(remote))return Math.min(local,remote);
  if(Array.isArray(local)&&Array.isArray(remote)&&[...(base||[]),...local,...remote].every(v=>v&&typeof v.id==='string')) {
    const before=new Map((base||[]).map(v=>[v.id,v])),ours=new Map(local.map(v=>[v.id,v])),theirs=new Map(remote.map(v=>[v.id,v]));
    return [...new Set([...ours.keys(),...theirs.keys()])].map(id=>mergeValue(before.get(id),ours.get(id),theirs.get(id),fields,`${path}.${id}`)).filter(v=>v!==undefined);
  }
  if(local&&remote&&typeof local==='object'&&typeof remote==='object'&&!Array.isArray(local)&&!Array.isArray(remote)) {
    // A terminal server observation wins over a delayed running poll.
    const isRun=local.input&&local.groupId&&local.status&&remote.status;
    const rank=r=>['succeeded','failed'].includes(r.status)?2:r.accepted?1:0;
    const observation=isRun?(rank(local)>rank(remote)?local:remote):null;
    const out={};
    for(const k of new Set([...Object.keys(base||{}),...Object.keys(local),...Object.keys(remote)])) {
      if(observation&&['status','stage','accepted','error'].includes(k)){if(observation[k]!==undefined)out[k]=clone(observation[k]);continue;}
      if(k==='activeRunId')continue;
      if(k==='title'&&(local.automaticTitle||remote.automaticTitle)){out[k]=!local.automaticTitle?local[k]:remote[k];continue;}
      const v=mergeValue(base?.[k],local[k],remote[k],fields,path?`${path}.${k}`:k);if(v!==undefined)out[k]=v;
    }
    if(local.runs&&remote.runs) {
      const running=out.runs.filter(r=>['running','submitting'].includes(r.status));
      out.activeRunId=running.find(r=>(r.accepted||r.execution?.jobId)&&[remote.activeRunId,local.activeRunId].includes(r.id))?.id||running.find(r=>r.id===remote.activeRunId)?.id||running.find(r=>r.id===local.activeRunId)?.id||null;
      if(out.automaticTitle&&!out.runs.length)out.title=out.branches[local.path||remote.path||'png'].draft.text.trim().split('\n')[0].slice(0,32)||ui('新任务');
    }
    return out;
  }
  // Deleting an entity while someone edits it is a real conflict too.
  fields.add(path);return clone(remote);
}
// ACCEPT clears only the submitted input. A concurrently typed next draft is
// independent user work, so that derived clear must not conflict with it.
function preserveConcurrentDraft(task, other, before) {
  for(const run of task.runs) {
    if(!run.accepted)continue;
    const get=t=>{const branch=t?.branches?.[run.path];return run.parentId?branch?.refinements?.[run.parentId]:branch?.draft;};
    const draft=get(task),prior=get(before),concurrent=get(other);
    if(!draft||!prior||!concurrent||draft.revision!==run.draftRevision+1||prior.revision!==run.draftRevision)continue;
    for(const key of run.parentId?['text']:['text','caption','avoid','attachments']) {
      const empty=key==='attachments'?[]:'';
      if(same(draft[key],empty)&&!same(concurrent[key],empty)&&same(prior[key],run.input[key])&&!same(concurrent[key],prior[key]))draft[key]=clone(prior[key]);
    }
  }
}
// Projects merge by id and field; a deletion wins, concurrent reorders keep
// the remote order first. normalizeProjects then derives membership from tasks.
function mergeProjects(base=[],local=[],remote=[]) {
  const before=new Map(base.map(p=>[p.id,p])),theirs=new Map(remote.map(p=>[p.id,p])),out=[];
  for(const l of local)if(!theirs.has(l.id)&&!before.has(l.id))out.push(clone(l));
  for(const r of remote) {
    const b=before.get(r.id),l=local.find(p=>p.id===r.id);
    if(!l){if(!b)out.push(clone(r));continue;}
    const p={};
    for(const k of new Set([...Object.keys(l),...Object.keys(r)])) {
      const v=same(l[k],r[k])||same(r[k],b?.[k])?l[k]:same(l[k],b?.[k])?r[k]:k==='figureOrder'?[...new Set([...r[k]||[],...l[k]||[]])]:k==='updatedAt'?Math.max(l[k],r[k]):(r.updatedAt>l.updatedAt?r:l)[k];
      if(v!==undefined)p[k]=clone(v);
    }
    out.push(p);
  }
  return out;
}
export function mergeWorkspaces(base, local, remote, makeId = conflictId) {
  const purgedTasks=deletionMarkers(base,local,remote);
  base=applyTaskDeletions(base,purgedTasks);local=applyTaskDeletions(local,purgedTasks);remote=applyTaskDeletions(remote,purgedTasks);
  if(!remote)return {state:local,conflicts:0};
  if(!base&&!local.tasks.some(taskHasContent)&&!local.projects?.length)return {state:remote,conflicts:0};
  const baseline=new Map((base?.tasks||[]).map(t=>[t.id,t])),ours=new Map(local.tasks.map(t=>[t.id,t])),theirs=new Map(remote.tasks.map(t=>[t.id,t]));
  const tasks=[],copies=[];let conflicts=0;
  for(const id of new Set([...ours.keys(),...theirs.keys()])) {
    const before=withTaskJournal(baseline.get(id)),fields=new Set();
    const task=withTaskJournal(ours.get(id),before),other=withTaskJournal(theirs.get(id),before);
    if(!task&&!before){tasks.push(clone(other));continue;}
    if(!other&&!before){tasks.push(clone(task));continue;}
    // Compare content without view cursors, URLs or local material availability.
    let merged;
    if(equal(task,other)||equal(other,before))merged=clone(task);
    else if(equal(task,before))merged=task&&other?preserveView(other,task):clone(other);
    else if(!task||!other){fields.add('deleted');merged=clone(other);}
    else {
      const left=canonical(task),right=canonical(other),prior=canonical(before);
      preserveConcurrentDraft(left,canonical(other),prior);preserveConcurrentDraft(right,canonical(task),prior);
      merged=mergeValue(prior,left,right,fields);
      // Preserve hydrated assets and browser material flags after canonical merge.
      merged=restoreLocalAssets(merged,[other,task]);
      if(task.deleted!==other.deleted&&(task.deleted||other.deleted)){fields.add('deleted');merged.deleted=!!other.deleted;}
      merged=preserveView(merged,task);
    }
    if(merged)tasks.push(merged);
    if(fields.size&&task) {
      const copy={...clone(task),id:makeId(task),title:`${task.title.slice(0,105)} ${ui('· 冲突副本')}`,automaticTitle:false,deleted:false,
        syncConflict:{taskId:id,fields:[...fields].slice(0,40)},activeRunId:null};
      // Copies are evidence/drafts, never a second execution owner.
      copies.push(copy);conflicts++;
    }
  }
  for(const copy of copies)if(!tasks.some(t=>t.id===copy.id))tasks.push(copy);
  // Old clients can still remove records. Keep a selected deleted task as a
  // tombstone instead of navigating away; new clients use explicit tombstones.
  if(!tasks.some(t=>t.id===local.selectedTaskId)&&ours.has(local.selectedTaskId))tasks.push({...clone(ours.get(local.selectedTaskId)),deleted:true,activeRunId:null});
  return {state:normalizeProjects(applyTaskDeletions({projects:mergeProjects(base?.projects,local.projects,remote.projects),schema:1,selectedTaskId:local.selectedTaskId,tasks},purgedTasks)),conflicts};
}
function restoreLocalAssets(task,sources) {
  const assets=new Map();for(const source of sources)for(const v of versionsOf({tasks:[source]}))if(v.url&&!assets.has(v.id))assets.set(v.id,v);
  for(const d of [...Object.values(task.branches).flatMap(b=>[b.draft,...Object.values(b.refinements)]),...task.runs.map(r=>r.input)])for(const a of d.attachments){a.status='local';a.browserSaved=true;}
  for(const v of versionsOf({tasks:[task]})){const source=assets.get(v.id);if(source){v.url=source.url;if(source.loadError)v.loadError=source.loadError;}}
  return task;
}
function restoreLocalSettings(targetDraft, sourceDraft) {
  if (!targetDraft?.settings || !sourceDraft?.settings) return;
  for (const mode of Object.keys(sourceDraft.settings)) {
    const src = sourceDraft.settings[mode], dst = targetDraft.settings[mode];
    if (!src || !dst) continue;
    for (const key of LOCAL_SETTINGS) {
      if (dst[key] === undefined && src[key] !== undefined) dst[key] = clone(src[key]);
    }
  }
}
function preserveView(remote, local) {
  const task=structuredClone(remote);task.path=local.path;
  if (local.customJournal && same(local.journalSelection,task.journalSelection)) task.customJournal=true;
  const versions=new Map(versionsOf({tasks:[local]}).map(v=>[v.id,v]));
  for(const v of versionsOf({tasks:[task]})){
    const previous=versions.get(v.id);
    if(previous?.sourceSyncOmitted&&!v.sourceCode)v.sourceSyncOmitted=previous.sourceSyncOmitted;
    for(const key of [...LOCAL_RESULT,...SYNC_RESULT])if(v[key]===undefined&&previous?.[key]!==undefined)v[key]=previous[key];
  }
  for(const path of ['png','svg']) {
    const b=task.branches[path], old=local.branches[path], ids=new Set(b.groups.flatMap(g=>g.candidates.flatMap(c=>c.versions.map(v=>v.id))));
    restoreLocalSettings(b.draft, old.draft);
    for(const [refId, refDraft] of Object.entries(b.refinements||{})) restoreLocalSettings(refDraft, old.refinements?.[refId]);
    for(const key of ['targetId','lastTargetId','versionId','unreadVersionId'])b[key]=old[key]&&ids.has(old[key])?old[key]:null;
    if(b.targetId&&!b.refinements[b.targetId])b.targetId=null;
    b.groupId=b.groups.some(g=>g.id===old.groupId)?old.groupId:null;b.candidateId=b.groupId?old.candidateId:null;
    if(!b.versionId&&ids.size)b.unreadVersionId=[...ids].at(-1);
    if(!old.versionId&&!old.groups.some(g=>g.candidates.some(c=>c.versions.length))&&!old.targetId){const g=b.groups.find(g=>g.candidates.some(c=>c.versions.length)),c=g?.candidates.find(c=>c.versions.length);if(c){
      b.groupId=g.id;b.candidateId=c.id;b.versionId=c.versions[0].id;b.unreadVersionId=null;
      // First results can arrive from another tab while this tab is already
      // drafting the next instruction. Carry that merged draft into the first
      // source, without overwriting a real per-version draft from another tab.
      const next=b.refinements[b.versionId];
      if(!next || !hasRequirements(next)&&(b.draft.revision>next.revision||hasRequirements(b.draft)))b.refinements[b.versionId]=clone(b.draft);
    }}
    b.navRevision=old.navRevision;
    for(const g of b.groups)for(const c of g.candidates){const previous=old.groups.find(x=>x.id===g.id)?.candidates.find(x=>x.id===c.id);c.viewedVersionId=c.versions.some(v=>v.id===previous?.viewedVersionId)?previous.viewedVersionId:null;}
  }
  for(const run of task.runs||[]) restoreLocalSettings(run.input, local.runs?.find(r=>r.id===run.id)?.input);
  return task;
}
export function importBrowserDrafts(account, guest) {
  // Guest projects come along under fresh ids, keeping their figure order.
  const ids = new Map([...guest.tasks, ...guest.projects || []].map(item => [item.id, uid()]));
  const tasks = guest.tasks.filter(taskHasContent).map(t=>({ ...structuredClone(t), id: ids.get(t.id), automaticTitle: false, ...(t.projectId && {projectId: ids.get(t.projectId)}) }));
  const projects = (guest.projects || []).map(p => ({ ...structuredClone(p), id: ids.get(p.id), figureOrder: (p.figureOrder || []).map(id => ids.get(id)) }));
  return tasks.length || projects.length ? normalizeProjects(structuredClone({ ...account, projects: [...account.projects || [], ...projects].slice(0, 100), selectedTaskId: tasks[0]?.id || account.selectedTaskId, tasks: [...tasks, ...account.tasks] })) : account;
}
export function createWorkspaceClient({ baseUrl = '', userId, fetcher = fetch, assets = null }) {
  const base = baseUrl.replace(/\/$/,'') + '/api/workspace';
  const request = async (path, method = 'GET', body, signal) => {
    const response = await fetcher(base+path, { method, credentials:'include', cache:'no-store', headers: { 'X-Workspace-Account': userId, ...(body ? {'Content-Type':'application/json'} : {}) }, ...(body ? {body:JSON.stringify(body)} : {}), signal: signal || AbortSignal.timeout(20000) });
    checkSession(response.status,userId);
    const data = await response.json().catch(()=>null);
    const message=data?.error==='ACCOUNT_CHANGED'?ui('登录账号已变化，请刷新账号状态；当前草稿仍保留在本机。'):data?.error;
    if (!response.ok) throw Object.assign(Error(message || ui('同步暂时不可用，草稿仍保留在本机。')), {status:response.status});
    return data;
  };
  // No original-file reader is available to this transport. Only generated result
  // data URLs are accepted; signed external URLs and connection secrets are omitted.
  const resultCache = new Map();
  async function wire(state) {
    const out = structuredClone(state), versions=versionsOf(out);
    for (const v of versions) {
      if(!supportedEngine(v.vectorEngineUsed))delete v.vectorEngineUsed;
      if(v.vectorInputSyntax!=='mermaid')delete v.vectorInputSyntax;
      if (v.resultId || v.history) continue;
      const type = `image/${v.format==='png'?'png':'svg+xml'}`;
      if (!v.url?.startsWith(`data:${type}`) && !(isAssetRef(v.url) && assets)) throw Error(ui('此结果还不能同步，请先保留本机副本。'));
      if (!resultCache.has(v.url)) {
        let base64;
        if (isAssetRef(v.url)) {
          const stored = await assets.read(v.url).catch(() => null);
          if (stored?.type !== type) throw Error(ui('此结果还不能同步，请先保留本机副本。'));
          base64 = stored.base64;
        } else {
          const split = v.url.indexOf(','), header = v.url.slice(0,split), content = v.url.slice(split+1);
          base64 = header.endsWith(';base64') ? content : bytesToBase64(new TextEncoder().encode(decodeURIComponent(content)));
        }
        resultCache.set(v.url, (await request('/results','POST',{format:v.format,base64,taskId:out.tasks.find(t=>versionsOf({tasks:[t]}).some(item=>item===v))?.id})).resultId);
      }
      v.resultId = resultCache.get(v.url);
    }
    if(versions.some(v=>v.sourceCode!=null)){
      const {wireWithSources}=await import('./workspaceSourceSync.js');
      return wireWithSources(out,versionsOf);
    }
    return cleanWorkspace(out);
  }
  /** @type {Map<string, { expires: number, job: import('./workspaceHistory.js').HistoryJob }>} */
  const historyCache=new Map();let hydratedDeletions=null;
  // Start time of the last complete history scan and the jobs it looked for.
  // Within its TTL a job that scan did not return stays unavailable instead of
  // re-reading every page on each sync; a newly referenced job still rescans.
  let historySyncedAt=0,historyChecked=new Set();
  const historyReader=createHistoryReader(position=>readAccountHistory({baseUrl,userId,fetcher,...position}));
  const clearHistory=()=>{resultCache.clear();historyCache.clear();historyReader.clear();historySyncedAt=0;historyChecked=new Set();};
  /**
   * @param {import('./workspaceHistory.js').HistoryPage} [page] An offset, a `nextCursor` string or `{ cursor }`.
   * @param {{ force?: boolean }} [options]
   */
  async function history(page=0, options) {
    const data=await historyReader.read(page, options);
    for(const job of data.jobs)historyCache.set(job.id,{expires:Date.now()+HISTORY_SCAN_TTL_MS,job});
    return data;
  }
  // Reads every history page into the result cache. Cursor pages come first;
  // servers without nextCursor fall back to nextOffset. Any page that would not
  // advance ends the read: unresolved results stay saved with a load error.
  async function readAllHistory() {
    /** @type {import('./workspaceHistory.js').HistoryPage} */
    let page=0;
    const seen=new Set(),cursors=new Set(),started=Date.now();
    for(;;) {
      const data=await history(page);
      const fresh=data.jobs.filter(job=>!seen.has(job.id));fresh.forEach(job=>seen.add(job.id));
      let cursor;try{cursor=nextHistoryCursor(data,fresh.length,cursors);}catch{break;}
      if(cursor!==undefined){if(cursor===null)break;page=cursor;continue;}
      const next=data.nextOffset;
      if(typeof page!=='number' || typeof next!=='number' || next<=page)break;
      page=next;
    }
    // Every job this scan returned expires no earlier than `started` + TTL.
    historySyncedAt=started;
  }
  async function hydrate(wireState, existing) {
    if (!wireState) return null;
    const deleted=JSON.stringify(wireState.purgedTasks||[]);
    if(hydratedDeletions!==null && deleted!==hydratedDeletions)clearHistory();
    hydratedDeletions=deleted;
    const out = cleanWorkspace(wireState), known = new Map(versionsOf(existing || {tasks:[]}).filter(v=>v.resultId && v.url).map(v=>[v.resultId,v.url]));
    const jobs=new Set(versionsOf(out).filter(v=>v.history).map(v=>v.history.jobId));
    const scanned=historySyncedAt>0&&Date.now()-historySyncedAt<HISTORY_SCAN_TTL_MS;
    const stale=id=>historyCache.has(id)?historyCache.get(id).expires<Date.now():!(scanned&&historyChecked.has(id));
    if([...jobs].some(stale)){
      try {await readAllHistory();historyChecked=jobs;}
      catch(error){if(error.status===401 || error.status===409)throw error;}
    }
    const missing=[];
    for (const v of versionsOf(out)) {
      if(v.history){
        const h=v.history,k=h.jobId;
        try {
          if(!historyCache.has(k))throw Error(ui('历史结果暂不可用'));
          const job=historyCache.get(k).job,asset=job.results.find(r=>r.index===h.index&&r.format===v.format);
          if(asset?.storageError){v.url='';v.loadError=asset.storageError;continue;}
          if(job.source!==h.source || !asset?.url)throw Error(ui('历史结果文件暂不可用，记录已保留。'));
          v.url=asset.url;
        }catch(error){if(error.status===401 || error.status===409)throw error;v.url='';v.loadError=ui('历史结果暂不可用，可重新同步重试；原记录仍保留。');}
        continue;
      }
      if (known.has(v.resultId)) v.url = known.get(v.resultId);
      else missing.push(v);
    }
    // Each saved result is read once, a few at a time; results are applied in
    // version order with the same checks a serial read made.
    /** @type {Map<string, { result?: any, error?: Error }>} */
    const reads=new Map();
    await runLimited([...new Set(missing.map(v=>v.resultId))], HYDRATE_CONCURRENCY, async resultId => {
      try{reads.set(resultId,{result:await readAccountResult(query=>request('/results/'+resultId+query),{fetcher,maxBytes:IMAGE_LIBRARY_MAX_BYTES})});}
      catch(error){if(error.status!==410)throw error;reads.set(resultId,{error});}
    });
    for (const v of missing) {
      if (!known.has(v.resultId)) {
        const {result,error}=reads.get(v.resultId);
        if(error){v.url='';v.loadError=error.message;continue;}
        if (result.format !== v.format) throw Error(ui('保存结果的格式与版本记录不一致，请重试同步。'));
        known.set(v.resultId, `data:image/${v.format==='png'?'png':'svg+xml'};base64,${result.bytes?bytesToBase64(result.bytes):result.base64}`);
      }
      v.url = known.get(v.resultId);
    }
    for (const t of out.tasks) for (const d of [...Object.values(t.branches).flatMap(b=>[b.draft,...Object.values(b.refinements)]), ...t.runs.map(r=>r.input)]) for (const a of d.attachments) { a.status='local'; a.browserSaved=true; }
    return out;
  }
  return { history, deleteTask:async(taskId,revision)=>{const saved=await request('/tasks/'+encodeURIComponent(taskId),'DELETE',{revision});clearHistory();return saved;}, get:revision=>request(Number.isSafeInteger(revision)?`?revision=${revision}`:''), put:(revision,state)=>request('','PUT',{revision,state}), wire, hydrate };
}

/**
 * @typedef {ReturnType<typeof createWorkspaceClient>} WorkspaceClient
 * @typedef {ReturnType<typeof createWorkspaceCache>} WorkspaceCache
 * @typedef {object} WorkspaceSyncOptions
 * @property {Pick<WorkspaceCache, 'read' | 'write'> & Partial<Pick<WorkspaceCache, 'backup' | 'delete' | 'pruneBackups'>>} cache
 * @property {string} key
 * @property {WorkspaceClient | null} [client] Absent for guests, who keep drafts in this browser only.
 * @property {() => object} [legacy]
 * @property {(controller: WorkspaceSyncController) => void} [notify]
 * @property {(message: { key: string, cacheRevision: number }) => void} [broadcast]
 * @property {string} [recoveryId]
 * @property {string} [restoreId]
 * @property {(state: object) => Promise<void>} [purgeLocal]
 * @property {Pick<ReturnType<typeof import('./workspaceAssets.js').createWorkspaceAssetStore>, 'put' | 'read'> | null} [assets]
 */

export class WorkspaceSyncController {
  /** @param {WorkspaceSyncOptions} options */
  constructor({cache,key,client,legacy=readLegacy,notify=()=>{},broadcast=()=>{},recoveryId,restoreId,purgeLocal,assets=null}) {
    this.cache=cache;this.key=key;this.client=client;this.legacy=legacy;this.notify=notify;this.broadcast=broadcast;
    this.recoveryId=recoveryId;this.restoreId=restoreId;this.purgeLocal=purgeLocal;this.assets=assets;
    this.purgedLocally='';this.state=null;this.persistTimer=null;this.persistDue=null;this.draining=false;this.base=null;this.cacheBase=null;this.revision=0;this.cacheRevision=0;this.queue=Promise.resolve();this.disposed=false;this.blocked=false;this.running=false;this.generation=0;this.importedGuest=false;this.notice='';
    /** @type {object | null} State object the main snapshot last stored. */
    this.durable=null;
    /** @type {Promise<void> | null} Background recovery-copy cleanup started by init(). */
    this.housekeeping=null;
  }
  // The canonical fingerprint of the current state is computed at most once per
  // state object; every reassignment invalidates it.
  get state(){return this.current;}
  set state(value){this.current=value;this.fingerprint=undefined;}
  stateKey(){return this.fingerprint??=comparable(this.current);}
  matchesBase(){return !!this.base&&this.stateKey()===comparable(this.base);}
  // A disposed controller may still finish one pending draft write.
  get stopped(){return this.disposed&&!this.draining;}
  emit(status,error='') {
    this.status=status;this.error=error;
    const count=this.state?.tasks.filter(t=>t.syncConflict&&!t.deleted).length||0;
    this.notice=count?`${ui('有')} ${count} ${ui('份并发修改的冲突副本已保留，请查看处理；其他任务继续自动同步。')}`:'';
    if(!this.disposed)this.notify(this);
  }
  async init() {
    try {
      const saved=await this.cache.read(this.key);
      const recovery=this.restoreId&&await this.cache.read(`${this.key}:tab:${this.restoreId}`);
      if(this.disposed)return;
      if(recovery){Object.assign(this,{state:recovery.state,base:recovery.base,revision:recovery.revision,importedGuest:recovery.importedGuest||false});this.cacheBase=recovery.cacheBase;this.cacheRevision=recovery.cacheRevision||0;}
      else if(saved){Object.assign(this,{state:saved.state,base:saved.base,revision:saved.revision,cacheRevision:saved.cacheRevision,importedGuest:saved.importedGuest||false});this.cacheBase=clone(saved.state);}
      else this.state=this.client?newWorkspace():this.legacy();
      this.emit('local');await this.persist();if(this.client&&!this.blocked)this.schedule(0);
      // Recovery copies are cleaned in the background once the main snapshot is durable.
      if(this.durable&&!this.blocked)this.housekeeping=this.cleanBackups().catch(()=>{});
    }catch(error){this.blocked=true;this.emit('error',error.message);}
  }
  tabKey(id){return `${this.key}:tab:${id}`;}
  // The restored copy is superseded by the durable main snapshot and this tab's
  // own copy. Stale copies of closed tabs, including legacy ones that still hold
  // inline images, are removed so later writes never rescan them.
  async cleanBackups() {
    if(this.restoreId&&this.restoreId!==this.recoveryId)await this.cache.delete?.(this.tabKey(this.restoreId));
    await this.cache.pruneBackups?.(this.key,this.recoveryId?[this.tabKey(this.recoveryId)]:[],{maxAgeMs:BACKUP_MAX_AGE_MS,maxKeep:BACKUP_MAX_KEEP});
  }
  // High-frequency draft edits may defer the local write; structural changes
  // (tasks, runs, results, deletion) still persist immediately.
  setState(update,{deferPersist=false}={}) {
    if(!this.state||this.disposed)return;
    const updateState=typeof update==='function'?update(this.state):update;
    const next=applyTaskDeletions(updateState,deletionMarkers(this.state,updateState));
    if(next===this.state||same(next,this.state))return;
    const key=comparable(next),contentChanged=key!==this.stateKey();this.state=next;this.fingerprint=key;
    if(contentChanged)this.generation++;
    this.emit(this.blocked?'error':contentChanged?'saving':this.status,this.error);
    if(deferPersist)this.persistSoon();else void this.persist();
    if(contentChanged)this.schedule();
  }
  persistSoon(delay=PERSIST_DEBOUNCE_MS) {
    if(this.disposed)return;
    const now=Date.now();this.persistDue??=now+PERSIST_MAX_WAIT_MS;
    clearTimeout(this.persistTimer);
    this.persistTimer=setTimeout(()=>{this.persistTimer=null;void this.persist();},Math.max(0,Math.min(delay,this.persistDue-now)));
  }
  get persistPending(){return this.persistTimer!==null;}
  // Move inline result images to the asset store before any snapshot write.
  // A failed asset write keeps the legacy inline data instead of blocking drafts.
  async externalizeAssets() {
    if(!this.assets)return;
    const inline=new Set();
    for(const s of [this.state,this.base,this.cacheBase])for(const v of versionsOf(s||{tasks:[]}))if(isInlineResult(v.url))inline.add(v.url);
    if(!inline.size)return;
    const refs=new Map();
    for(const url of inline){try{refs.set(url,await this.assets.put(url));}catch{/* keep inline */}}
    if(!refs.size||this.stopped)return;
    this.state=replaceResultUrls(this.state,refs);this.base=replaceResultUrls(this.base,refs);this.cacheBase=replaceResultUrls(this.cacheBase,refs);
    this.emit(this.status,this.error);
  }
  async backup() {
    if(this.recoveryId&&this.cache.backup)await this.cache.backup(`${this.key}:tab:${this.recoveryId}`,clone({state:this.state,base:this.base,revision:this.revision,cacheBase:this.cacheBase,cacheRevision:this.cacheRevision,importedGuest:this.importedGuest}));
  }
  persist() {
    clearTimeout(this.persistTimer);this.persistTimer=null;this.persistDue=null;
    const write=async()=>{
      if(!this.state||this.stopped)return;
      try {
        await this.externalizeAssets();if(this.stopped)return;
        // Independent per-document recovery is durable before any merge/CAS retry.
        await this.backup();
        for(let attempt=0;attempt<12;attempt++) {
          const latest=await this.cache.read(this.key);if(this.stopped)return;
          if(latest&&latest.cacheRevision!==this.cacheRevision) {
            this.state=mergeWorkspaces(this.cacheBase,this.state,latest.state).state;
            if(latest.revision>=this.revision){this.base=latest.base;this.revision=latest.revision;}
            this.cacheRevision=latest.cacheRevision;this.cacheBase=clone(latest.state);this.importedGuest=latest.importedGuest||this.importedGuest;
            this.emit(this.status,this.error);await this.backup();
          }
          const deletionKey=JSON.stringify(this.state.purgedTasks||[]);
          if(this.purgeLocal&&deletionKey!==this.purgedLocally){await this.purgeLocal(this.state);this.purgedLocally=deletionKey;}
          this.base=applyTaskDeletions(this.base,this.state.purgedTasks);this.cacheBase=applyTaskDeletions(this.cacheBase,this.state.purgedTasks);
          if(inlineResults(this.state)||inlineResults(this.base)){await this.externalizeAssets();if(this.stopped)return;}
          const written=this.current;
          const snapshot=clone({state:this.state,base:this.base,revision:this.revision,importedGuest:this.importedGuest});
          const previous=this.cacheRevision;
          try {
            this.cacheRevision=await this.cache.write(this.key,previous,snapshot);this.cacheBase=clone(snapshot.state);this.blocked=false;
            // The main snapshot holds exactly the state object captured before the write.
            this.durable=written;
            await this.backup();
            if(this.cacheRevision!==previous)this.broadcast({key:this.key,cacheRevision:this.cacheRevision});
            if(!this.running&&this.status!=='error')this.emit(this.client?(this.matchesBase()?'synced':'pending'):'local');
            return;
          }catch(error){if(error.code!=='LOCAL_CONFLICT')throw error;}
        }
        // Contention is retryable, never a workspace-wide permanent lock.
        this.emit('pending');this.schedule(200);setTimeout(()=>{if(!this.disposed)void this.persist();},200);
      }catch(error){this.blocked=true;this.emit('error',error.message);}
    };
    this.queue=this.queue.then(write);return this.queue;
  }
  async receive(message) {
    if(this.disposed||message?.key!==this.key||message.cacheRevision<=this.cacheRevision)return;
    await this.persist();this.schedule(100);
  }
  schedule(delay=700) {
    if(!this.client||this.disposed)return;
    clearTimeout(this.timer);this.timer=setTimeout(()=>void this.sync({background:true}),delay);
  }
  async sync({background=false}={}) {
    if(!this.client||!this.state||this.disposed)return;
    if(this.running){this.resync=true;return this.inFlight;}
    this.running=true;
    this.inFlight=this.performSync(background).finally(()=>{this.running=false;this.inFlight=null;if(this.resync){this.resync=false;this.schedule(100);}});
    return this.inFlight;
  }
  async performSync(background) {
    let quiet=background&&this.status==='synced'&&this.matchesBase();
    if(!quiet)this.emit('syncing');
    try {
      if(!quiet||this.blocked)await this.persist();if(this.blocked||this.disposed)return;
      for(let attempt=0;attempt<6;attempt++) {
        const remote=await this.client.get(quiet?this.revision:undefined);if(this.disposed)return;

        if(!remote.deletionPending&&(remote.unchanged&&this.matchesBase()||quiet&&remote.revision===this.revision&&this.matchesBase()))return;
        // A revision-only reply may race with typing. We already have its base.
        const hydrated=remote.unchanged?this.base:await this.client.hydrate(remote.state,this.state);if(this.disposed)return;
        if(remote.revision<this.revision){quiet=false;continue;}
        this.state=mergeWorkspaces(this.base,this.state,hydrated).state;this.base=hydrated;this.revision=remote.revision;
        this.emit('syncing');await this.persist();if(this.blocked||this.disposed)return;
        if(remote.deletionPending)throw Error(ui('任务已移除，服务器文件清理仍在重试，请稍后同步确认。'));
        if(this.matchesBase()){this.emit('synced');return;}
        const snapshot=clone(this.state),expected=this.revision;
        const wire=await this.client.wire(snapshot);if(this.disposed)return;
        const wireVersions=versionsOf(wire),snapshotVersions=versionsOf(snapshot);
        const ids=new Map(snapshotVersions.map((v,i)=>[v.id,wireVersions[i].resultId]).filter(([,id])=>id));
        for(const v of [...versionsOf(this.state),...snapshotVersions])if(ids.has(v.id))v.resultId=ids.get(v.id);
        this.fingerprint=undefined;
        let saved;
        try{saved=await this.client.put(expected,wire);}catch(error){if(error.status===409&&error.message==='WORKSPACE_CONFLICT'){quiet=false;continue;}throw error;}
        if(this.disposed)return;
        const acknowledged=await this.client.hydrate(wire,snapshot);if(this.disposed)return;
        const sources=snapshotVersions.some(v=>v.sourceCode)&&await import('./workspaceSourceSync.js');
        if(this.disposed)return;
        // A broadcast can advance the shared base while an older PUT is in flight.
        if(saved.revision>=this.revision){
          if(sources)this.state=sources.reconcileSources(this.state,snapshot,wire,versionsOf);
          this.revision=saved.revision;this.base=acknowledged;
        }
        await this.persist();if(this.blocked)return;
        const clean=this.matchesBase();this.emit(clean?'synced':'pending');if(!clean)this.schedule(200);return;
      }
      this.emit('pending');this.schedule(300);
    }catch(error){if(this.disposed)return;this.emit('error',error.status===401?ui('登录已过期，本机草稿已保留；请重新登录后同步。'):error.message);if(!error.status||error.status>=500)this.schedule(5000);}
  }
  async deleteTask(taskId) {
    if(this.deleting)throw Error(ui('正在删除任务，请稍候。'));
    this.deleting=true;
    try {
      await this.flush();
      if(this.client){
        await this.sync();
        if(this.status!=='synced')throw Error(this.error||ui('请先完成账号同步再删除。'));
        try {
          const saved=await this.client.deleteTask(taskId,this.revision);
          const state=await this.client.hydrate(saved.state,this.state);
          this.state=mergeWorkspaces(this.base,this.state,state).state;this.base=state;this.revision=saved.revision;
        } catch(error) {await this.sync();throw error;}
      } else this.state=permanentlyRemoveTask(this.state,taskId);
      this.base=applyTaskDeletions(this.base,this.state.purgedTasks);
      this.cacheBase=applyTaskDeletions(this.cacheBase,this.state.purgedTasks);
      await this.persist();if(this.blocked)throw Error(this.error);
      this.emit(this.client?'synced':'local');
    } finally {this.deleting=false;}
  }
  async flush(){await this.persist();if(this.blocked)throw Error(ui('草稿尚未安全保存，请先导出备份再退出。'));}
  dispose(){
    // A deferred draft write still reaches local storage, without notifying the
    // unmounted view or starting account sync.
    const pending=this.persistPending&&this.state&&!this.blocked;
    if(pending){this.draining=true;this.queue=this.persist().finally(()=>{this.draining=false;});}
    else{clearTimeout(this.persistTimer);this.persistTimer=null;}
    this.disposed=true;clearTimeout(this.timer);
    // A clean exit leaves its state in the main snapshot; this tab's recovery
    // copy is then redundant. Any failed or skipped write keeps the copy.
    const id=this.recoveryId;
    if(id&&this.cache.delete)void this.queue.then(()=>{if(!this.blocked&&this.durable&&this.durable===this.current)return this.cache.delete(this.tabKey(id));}).catch(()=>{});
  }
}

/** Whether a stored snapshot still holds any of these tasks (or their conflict copies). */
function holdsTasks(snapshot,ids) {
  return ['state','base','cacheBase'].some(field=>snapshot[field]?.tasks?.some(t=>ids.has(t.id)||ids.has(t.syncConflict?.taskId)));
}
function scrubSnapshot(snapshot,markers=[]) {
  return {...snapshot,...Object.fromEntries(['state','base','cacheBase'].filter(k=>snapshot[k]).map(k=>[k,applyTaskDeletions(snapshot[k],markers)]))};
}

// Atomic CAS works even in browsers without navigator.locks. An older tab must
// not overwrite a newer tab's local queue, including while the network is down.
export function createWorkspaceCache(indexed = globalThis.indexedDB) {
  const db = workspaceDatabase(indexed, 'tuyan-account-workspaces-v1', 'snapshots', 'key',
    ui('浏览器存储不可用，请保持页面打开并导出草稿。'), ui('浏览器任务库被占用，请关闭旧页面后重试。'));
  return {
    async materialIds(key,markers){
      const d=await db();return new Promise((resolve,reject)=>{
        const ids=new Set(),r=d.transaction('snapshots').objectStore('snapshots').openCursor();
        r.onsuccess=()=>{const c=r.result;if(!c){resolve(ids);return;}const row=c.value;
          for(const field of ['state','base','cacheBase']){const state=row.key===key||row.key.startsWith(key+':tab:')?applyTaskDeletions(row[field],markers):row[field];for(const t of state?.tasks||[])for(const id of taskMaterialIds(t))ids.add(id);}c.continue();};r.onerror=()=>reject(r.error);
      });
    },
    async assetRefs(key,markers){
      const d=await db();return new Promise((resolve,reject)=>{
        const refs=new Set(),r=d.transaction('snapshots').objectStore('snapshots').openCursor();
        r.onsuccess=()=>{const c=r.result;if(!c){resolve(refs);return;}const row=c.value;
          for(const field of ['state','base','cacheBase']){const state=row.key===key||row.key.startsWith(key+':tab:')?applyTaskDeletions(row[field],markers):row[field];for(const v of versionsOf(state||{tasks:[]}))if(isAssetRef(v.url))refs.add(v.url);}c.continue();};r.onerror=()=>reject(r.error);
      });
    },
    async read(key) { const d=await db(); return new Promise((resolve,reject)=>{const r=d.transaction('snapshots').objectStore('snapshots').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}); },
    // `savedAt` dates each per-tab copy for cleanup; copies without it predate it.
    async backup(key,value) { const d=await db();return new Promise((resolve,reject)=>{const tx=d.transaction('snapshots','readwrite');const store=tx.objectStore('snapshots'), root=key.split(':tab:')[0], r=store.get(root);r.onsuccess=()=>store.put({...scrubSnapshot(value,r.result?.state?.purgedTasks),key,savedAt:Date.now()});tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(Error(ui('本机恢复草稿保存失败，请保持页面打开。')));}); },
    async delete(key) { const d=await db();return new Promise((resolve,reject)=>{const tx=d.transaction('snapshots','readwrite');tx.objectStore('snapshots').delete(key);tx.oncomplete=()=>resolve(undefined);tx.onerror=tx.onabort=()=>reject(tx.error||Error(ui('本机恢复草稿清理失败。')));}); },
    /**
     * Deletes `${key}:tab:*` copies other than `keepKeys` that lack `savedAt`,
     * hold inline result images, are older than `maxAgeMs`, or fall outside the
     * `maxKeep` newest. Keys are listed first and each value is read in its own
     * short transaction, so a large legacy row never holds up snapshot writes.
     * @param {string} key @param {string[]} [keepKeys] @param {{ maxAgeMs?: number, maxKeep?: number, now?: number }} [options]
     * @returns {Promise<string[]>} the deleted keys
     */
    async pruneBackups(key,keepKeys=[],{maxAgeMs=BACKUP_MAX_AGE_MS,maxKeep=BACKUP_MAX_KEEP,now=Date.now()}={}) {
      const d=await db(),keep=new Set(keepKeys),prefix=key+':tab:';
      const keys=await new Promise((resolve,reject)=>{const r=d.transaction('snapshots').objectStore('snapshots').getAllKeys();r.onsuccess=()=>resolve(r.result.filter(k=>typeof k==='string'&&k.startsWith(prefix)&&!keep.has(k)));r.onerror=()=>reject(r.error);});
      /** @param {(row: any) => boolean} remove @param {string[]} list @returns {Promise<Map<string, number>>} */
      const visit=(list,remove)=>new Promise((resolve,reject)=>{
        const tx=d.transaction('snapshots','readwrite'),s=tx.objectStore('snapshots'),kept=new Map();
        for(const k of list){const r=s.get(k);r.onsuccess=()=>{const row=r.result;if(!row)return;if(remove(row))s.delete(k);else kept.set(k,row.savedAt);};}
        tx.oncomplete=()=>resolve(kept);tx.onerror=tx.onabort=()=>reject(tx.error||Error(ui('本机恢复草稿清理失败。')));
      });
      const inline=row=>{try{return ['state','base','cacheBase'].some(field=>inlineResults(row[field]));}catch{return true;}};
      const stale=row=>!Number.isFinite(row.savedAt)||now-row.savedAt>maxAgeMs||inline(row);
      const fresh=new Map();
      for(const k of keys)for(const [kept,savedAt] of await visit([k],stale))fresh.set(kept,savedAt);
      const extra=[...fresh].sort((a,b)=>b[1]-a[1]).slice(Math.max(0,maxKeep)).map(([k])=>k);
      // A copy rewritten since it was read is live again and stays.
      const survived=extra.length?await visit(extra,row=>row.savedAt===fresh.get(row.key)):new Map();
      return keys.filter(k=>!fresh.has(k)||extra.includes(k)&&!survived.has(k));
    },
    async write(key, expected, value) {
      const d=await db(); return new Promise((resolve,reject)=>{
        const tx=d.transaction('snapshots','readwrite'), s=tx.objectStore('snapshots'); let revision, conflict=false;
        const r=s.get(key); r.onsuccess=()=>{
          const previous=r.result;
          value=scrubSnapshot(value,deletionMarkers(previous?.state,value.state));
          // Content-equal snapshots still rewrite once to move legacy inline images out.
          const migrating=previous && !inlineResults(value.state) && !inlineResults(value.base) && (inlineResults(previous.state) || inlineResults(previous.base));
          const sameContent=previous && !migrating && equal(previous.state,value.state) && equal(previous.base,value.base) && previous.revision===value.revision && previous.importedGuest===value.importedGuest;
          // A stale tab may renew signed URLs or browse a different version without
          // conflicting. The current writer still persists its own view for reload.
          if(sameContent){revision=previous.cacheRevision;return;}
          if ((previous?.cacheRevision||0)!==expected) { conflict=true; tx.abort(); return; }
          revision=expected+1; s.put({...value,key,cacheRevision:revision});
          // Recovery copies are rescanned only when this write adds a deletion,
          // and rewritten only when they still hold a removed task.
          const markers=value.state.purgedTasks||[],known=new Set((previous?.state?.purgedTasks||[]).map(p=>p.id));
          if(markers.some(p=>!known.has(p.id))){
            const ids=new Set(markers.map(p=>p.id)),keys=s.getAllKeys();
            keys.onsuccess=()=>{for(const k of keys.result)if(typeof k==='string'&&k.startsWith(key+':tab:')){const row=s.get(k);row.onsuccess=()=>{if(row.result&&holdsTasks(row.result,ids))s.put(scrubSnapshot(row.result,markers));};}};
          }
        };
        tx.oncomplete=()=>resolve(revision);tx.onerror=tx.onabort=()=>reject(conflict ? Object.assign(Error(ui('另一标签页已有更新，正在合并本机草稿。')),{code:'LOCAL_CONFLICT'}) : Error(ui('本机保存失败，请保持页面打开并导出草稿。')));
      });
    },
  };
}
