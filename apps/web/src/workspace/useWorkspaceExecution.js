import {createPlusClient} from '../plus/plusClient.js';
import {managedTasksOpen} from '../plus/plusGate.js';
import {importWithRetry} from '../lib/chunkRecovery.js';
import {workspaceProgress} from './workspaceProgress.js';
import {generationProgressSnapshot} from './generationProgress.js';
import { historyJob } from '../../../../packages/api/src/workspace-history.mjs';
import { mergeAccountHistory } from './workspaceHistory.js';
import {useEffect,useRef,useState} from 'react';
import useBackendHealth from '../hooks/useBackendHealth.js';
import {API_BASE_DEFAULT} from '../config.js';
import {workspaceResultDataUrl,workspaceAccountResultDataUrl} from './workspaceResultAsset.js';
import {loadWorkspaceExecution} from './workspaceExecutionLoader.js';
import { journalIssue, taskProject } from './workspaceJournal.js';
import {currentTask,currentDraft,currentJournal,workspaceReducer,uid,locateVersion} from './workspaceState.js';
const terminal=['completed','succeeded','failed','cancelled'];
const EXECUTOR_UNAVAILABLE='执行模块加载失败，请检查网络后重试；草稿已保留。';
const PLUS_CLOSED='托管任务暂未开放，草稿已保留。',PLUS_INACTIVE='会员权益尚未生效，请在 Plus 套餐页核对；草稿已保留。';
// Managed (admin-only) submission and its confirmation dialog load on first use,
// so ordinary task shells never download the subscription catalog.
const loadPlusWorkspace=()=>Promise.all([importWithRetry(()=>import('../plus/plusWorkspace.js')),importWithRetry(()=>import('../plus/PlusTaskConfirm.jsx'))]).then(([module])=>module);
// A dropped stream is retried at most this many times per run, after a pause.
const STREAM_ATTEMPTS=3,STREAM_RETRY_MS=30000;
function reviewSummary(review,simulation){
  if(simulation)return '本地模拟 · 未执行模型评审';
  if(typeof review==='string')return review.slice(0,1000);
  return ({passed:'模型评审通过',issues_found:'模型评审发现问题',modified_unreviewed:'修改后的版本尚未复审',review_failed:'模型评审未完成'})[review?.status]||'未提供评审结论';
}
export default function useWorkspaceExecution({stateRef,dispatch,sync,models,userId,base=API_BASE_DEFAULT,onPlusMembership,onPlusRefresh}){
  const {health,healthError,healthStatus,retryHealth}=useBackendHealth(base);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[plusConfirmation,setPlusConfirmation]=useState(null);
  const plusAnswer=useRef(null);
  const answerPlus=accepted=>{const done=plusAnswer.current;plusAnswer.current=null;setPlusConfirmation(null);done?.(accepted);};
  const plusRequest=createPlusClient(base,userId);
  const [waitingForConnection,setWaitingForConnection]=useState(false);
  const [progressByRunId,setProgressByRunId]=useState({});
  const live=useRef(true),submitting=useRef(new Set()),polling=useRef(false),pollAgain=useRef(false);
  // Live job events per run: {controller, open, done, attempts, retryAt}. Only
  // the selected task's active run streams; everything else keeps polling.
  const streams=useRef(new Map());
  useEffect(()=>{live.current=true;return()=>{live.current=false;plusAnswer.current?.(false);plusAnswer.current=null;};},[base]);
  function closeStream(runId){const entry=streams.current.get(runId);entry?.controller.abort();streams.current.delete(runId);}
  function pruneStreams(){
    const s=stateRef.current;
    for(const runId of [...streams.current.keys()]){
      const t=s?.tasks.find(task=>task.activeRunId===runId);
      if(!t||t.deleted||t.syncConflict||t.id!==s.selectedTaskId)closeStream(runId);
    }
  }
  const streamable=(t,run,plus)=>{
    if(plus||run.history||run.execution.simulation||t.id!==stateRef.current?.selectedTaskId)return false;
    const entry=streams.current.get(run.id);
    return !entry||!entry.open&&!entry.done&&entry.attempts<STREAM_ATTEMPTS&&Date.now()>=(entry.retryAt||0);
  };
  // One job snapshot applied to the task, from polling or from the event stream.
  async function applyJob(t,run,job,executor){
    if(!live.current||stateRef.current.tasks.find(task=>task.id===t.id)?.activeRunId!==run.id)return;
    setProgressByRunId(current=>({...current,[run.id]:generationProgressSnapshot(job,{taskId:t.id,runId:run.id,base})}));
    if(run.history){sync.setState(current=>mergeAccountHistory(current,[historyJob(job,run.history.source,userId)]));return;}
    for(const [i,image]of(job.result_images||[]).entries()){const format=image.mime_type==='image/svg+xml'||/\.svg(?:$|\?)/i.test(image.filename)?'svg':'png';if(format!==run.path)throw Error('返回格式与此执行不一致，未替换已有版本。');if(!image.url&&!image.storage_error)continue;const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${run.id}:${image.candidate_id}:${image.filename}`));const versionId=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');if(!live.current)return;
      // Live events repeat earlier results; skip the download for a version already shown.
      const task=stateRef.current.tasks.find(task=>task.id===t.id);if(task&&locateVersion(task,versionId))continue;
      const candidate=Number(image.candidate_id);
      dispatch({type:'RESULT',taskId:t.id,runId:run.id,candidateId:`${run.id}-${image.candidate_id}`,label:String.fromCharCode(65+i),version:{id:versionId,format,url:image.storage_error?'':image.library_id?await workspaceAccountResultDataUrl(image.library_id,format,base,userId):await workspaceResultDataUrl(image.url,format,base),...(image.library_id?{resultId:image.library_id}:{}),...(image.storage_error?{loadError:image.storage_error}:{}),review:reviewSummary(image.review,run.execution.simulation),...(Number.isSafeInteger(candidate)&&candidate>=0?{jobCandidateId:candidate}:{}),...executor.vectorResultFields(image)}});}
    if(terminal.includes(job.status))dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:['failed','cancelled'].includes(job.status)?job.error||'执行未完成，已有结果及要求保留。':''});
    else dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:`${run.execution.simulation?'本地模拟 · ':''}${workspaceProgress(job)}`});
  }
  function reportFailure(t,run,e){setProgressByRunId(current=>current[run.id]?{...current,[run.id]:{...current[run.id],refreshFailed:true}}:current);dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:e.message+'；保留当前执行并稍后查询。'});}
  // Server-sent snapshots replace the 5 s poll while the stream is healthy. Any
  // disconnect, non-SSE response or early end falls back to polling at once.
  function openStream(t,run,jobId,executor){
    const previous=streams.current.get(run.id),controller=new AbortController();
    const entry={controller,open:true,done:false,attempts:(previous?.attempts||0)+1,retryAt:0};
    streams.current.set(run.id,entry);
    let reconciled=false,terminalFailed=false;
    const apply=async job=>{
      if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry||reconciled)return;
      try{
        // SSE bypasses Gateway's workspaceExecutionMiddleware, so reconcile any
        // terminal snapshot through pollWorkspaceRun before finishing the run.
        if(terminal.includes(job?.status)){
          const resolved=await executor.pollWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id,jobId);
          if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry)return;
          if(!resolved)throw Error('执行状态暂时无法确认');
          await applyJob(t,run,resolved,executor);
          reconciled=terminal.includes(resolved?.status);
          return;
        }
        await applyJob(t,run,job,executor);
      }catch(e){
        if(live.current&&!controller.signal.aborted)reportFailure(t,run,e);
        if(terminal.includes(job?.status)){terminalFailed=true;throw e;}
      }
    };
    executor.streamWorkspaceRun(base,userId,jobId,{onSnapshot:apply,onUpdate:apply,onStage:apply,onDone:apply,signal:controller.signal}).then(()=>{
      entry.open=false;
      if(reconciled){entry.done=true;return;}
      if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry)return;
      entry.retryAt=Date.now()+STREAM_RETRY_MS;
      if(polling.current)pollAgain.current=true;else void refreshRef.current();
    },()=>{
      entry.open=false;
      if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry)return;
      entry.retryAt=Date.now()+STREAM_RETRY_MS;
      if(!terminalFailed){if(polling.current)pollAgain.current=true;else void refreshRef.current();}
    });
  }
  async function refresh(){
    if(polling.current||!live.current||!stateRef.current||!userId)return;
    polling.current=true;
    const activeIds=new Set(stateRef.current.tasks.map(t=>t.activeRunId).filter(Boolean));
    setProgressByRunId(current=>Object.fromEntries(Object.entries(current).filter(([id])=>activeIds.has(id))));
    pruneStreams();
    try{for(const t of stateRef.current.tasks){const run=t.runs.find(r=>r.id===t.activeRunId&&r.execution);if(t.deleted||t.syncConflict||!run||submitting.current.has(run.id)||streams.current.get(run.id)?.open)continue;
      try{
        const executor=await loadWorkspaceExecution(),{recoverWorkspaceRun,pollWorkspaceRun}=executor;if(!live.current)return;
        const plus=run.execution.billing==='plus';
        let job,remote;
        if(plus){const result=await plusRequest('/jobs/'+encodeURIComponent(run.id));remote=result.operation;job=result.job;
          if(['released','settled'].includes(remote.status)&&!job){dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:remote.status==='settled'?'费用已核对，但未恢复到输出；请联系支持，原执行记录已保留。':remote.settlement?.kind==='not_sent'?'本次未调用模型，预留积分已释放。':'已确认未产生模型计费，预留积分已释放。'});void onPlusRefresh?.();continue;}
          if(job&&['completed','failed','cancelled'].includes(job.status)&&!['settled','released'].includes(remote.status))job={...job,status:'awaiting_provider'};
        }else remote=run.execution.jobId?{jobId:run.execution.jobId}:await recoverWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id);
        if(!live.current)return;
        if(!remote?.jobId){if(remote?.status==='failed')dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'执行未获接收，原要求已保留。'});else dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:'正在核对提交状态；不会重复发送。'});continue;}
        dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,execution:{jobId:remote.jobId}});dispatch({type:'ACCEPT',taskId:t.id,runId:run.id});
        if(streamable(t,run,plus)){openStream(t,run,remote.jobId,executor);continue;}
        if(!plus)job=await pollWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id,remote.jobId);if(!live.current||!job)return;
        await applyJob(t,run,job,executor);
        if(plus&&terminal.includes(job.status))void onPlusRefresh?.();
      }catch(e){if(live.current)reportFailure(t,run,e);}}
    }finally{polling.current=false;if(pollAgain.current&&live.current){pollAgain.current=false;void refreshRef.current();}}
  }
  const refreshRef=useRef(refresh);refreshRef.current=refresh;
  useEffect(()=>{const tick=()=>void refreshRef.current();tick();const timer=setInterval(tick,5000);const visible=()=>{if(document.visibilityState==='visible')tick();};window.addEventListener('online',tick);document.addEventListener('visibilitychange',visible);window.addEventListener('pageshow',tick);return()=>{clearInterval(timer);window.removeEventListener('online',tick);document.removeEventListener('visibilitychange',visible);window.removeEventListener('pageshow',tick);};},[userId]);
  // Switching account, gateway or unmounting releases every open stream.
  useEffect(()=>()=>{for(const runId of [...streams.current.keys()])closeStream(runId);},[userId,base]);
  // Switching task releases the previous stream and lets the newly selected run stream.
  const selectedTaskId=stateRef.current?.selectedTaskId;
  useEffect(()=>{if(!selectedTaskId)return;pruneStreams();const t=stateRef.current?.tasks.find(task=>task.id===selectedTaskId);if(t?.activeRunId&&!streams.current.has(t.activeRunId))void refreshRef.current();},[selectedTaskId]);
  async function submit(){
    if(submitting.current.size)return;setError('');if(!userId){setError('请先登录图研，任务执行需要账号归属。草稿已保留。');return;}
    if(!health){setWaitingForConnection(true);void retryHealth();return;}
    setWaitingForConnection(false);
    const initial = stateRef.current, draft = currentDraft(initial);
    const unchanged = () => {
      const state = stateRef.current;
      return live.current && currentTask(state).id === currentTask(initial).id &&
        currentDraft(state).revision === draft.revision && currentDraft(state).mode === draft.mode &&
        JSON.stringify(currentJournal(state)) === JSON.stringify(currentJournal(initial));
    };
    const journalProblem = await journalIssue(currentJournal(initial));
    if (!live.current) return;
    if (journalProblem || !unchanged()) { setError(journalProblem || '输入已变化，请确认后再次提交。'); return; }
    const plus=Boolean(draft.settings[draft.mode].plusMode);
    let executor,plusModule;try{[executor,plusModule]=await Promise.all([loadWorkspaceExecution(),plus?loadPlusWorkspace():null]);}catch{if(live.current)setError(EXECUTOR_UNAVAILABLE);return;}
    if(!live.current)return;
    const {buildWorkspaceRequest,startWorkspaceRun,workspaceExecutionIssue}=executor;
    const unavailable=plus?'':workspaceExecutionIssue(health);if(unavailable){setError(unavailable);return;}
    let simulation=health.simulation===true;
    // The live catalog opens managed tasks; the member's current cycle decides
    // the tier, its presets and which models may run. Both precede any upload.
    let plusContext=null;
    if(plus){try{
      const owner=userId,[catalog,account]=await Promise.all([plusRequest('/catalog'),plusRequest('/account')]);
      if(!managedTasksOpen(catalog))throw Error(PLUS_CLOSED);
      let membership=account?.membership||null;
      // A pilot cycle is granted on the first check of each calendar month. With
      // purchases closed the check can never open a checkout, so it runs once here.
      if(membership?.status!=='active'&&catalog.newPurchasesEnabled!==true)membership=(await plusRequest('/membership/check',{}))?.membership||membership;
      if(!live.current)return;
      if(membership?.status!=='active')throw Error(PLUS_INACTIVE);
      onPlusMembership?.(owner,membership);
      simulation=catalog.executionMode==='simulation';plusContext={catalog,membership};
    }catch(e){if(live.current)setError(e.message);return;}}
    if (submitting.current.size) return;
    if (!unchanged()) { if (live.current) setError('输入已变化，请确认后再次提交。'); return; }
    const execution={version:1,simulation,...(plus?{billing:'plus'}:{})};
    setBusy(true);const original=stateRef.current,task=currentTask(original),runId=uid();submitting.current.add(runId);
    let begun=false,requestStarted=false;
    try{
      const started=workspaceReducer(original,{type:'BEGIN',runId,execution}),run=started.tasks.find(t=>t.id===task.id).runs.find(r=>r.id===runId);if(!run)throw Error('请先完成当前任务的输入检查。');
      const request=buildWorkspaceRequest({task,run,models,project:taskProject(original,task),plus:Boolean(plusContext)});
      if(plusContext)plusModule.plusRunSpec({run,body:request,...plusContext}); // Tier, model, size and mask checks precede any upload.
      const issue=plus?'':workspaceExecutionIssue(health,request);if(issue)throw Error(issue);
      dispatch({type:'BEGIN',taskId:task.id,runId,execution});begun=true;
      await sync.ensureSynced();if(!live.current)return;
      if(stateRef.current.tasks.find(t=>t.id===task.id)?.activeRunId!==runId)throw Error('另一标签页已更新本任务的执行，请查看当前进度。');
      requestStarted=true;
      const result=await startWorkspaceRun({base,userId,task,run,models,simulation,request,...(plus?{dispatchPrepared:prepared=>plusModule.submitPlusWorkspace({request:plusRequest,taskId:task.id,run,prepared,...plusContext,isCurrent:()=>live.current,confirm:value=>new Promise(resolve=>{plusAnswer.current=resolve;setPlusConfirmation(value);})})}:{})});if(!live.current)return;
      dispatch({type:'EXECUTION',taskId:task.id,runId,execution:{jobId:result.id}});dispatch({type:'ACCEPT',taskId:task.id,runId});
      if(plus)void onPlusRefresh?.();
    }catch(e){if(live.current){if(begun&&(!requestStarted||e.beforeDispatch||!plus&&e.status>=400&&e.status<500))dispatch({type:'FINISH',taskId:task.id,runId,error:e.message});else if(begun)dispatch({type:'EXECUTION',taskId:task.id,runId,stage:'提交状态待核对；不重复发送。'});if(plus&&requestStarted&&!e.beforeDispatch)void onPlusRefresh?.();setError(e.message);}}
    finally{submitting.current.delete(runId);if(live.current)setBusy(false);void refreshRef.current();}
  }
  async function closeUnaccepted(){
    const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);
    if(!run?.execution||run.accepted||busy)return;
    try {
      if(run.execution.billing==='plus'){await plusRequest('/jobs/'+encodeURIComponent(run.id)+'/cancel',{});if(live.current){dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'未发出的提交已关闭，原输入保留。'});void onPlusRefresh?.();}return;}
      const response=await fetch(base+'/paperbanana-api',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},body:JSON.stringify({action:'workspaceCloseUnaccepted',workspaceExecution:{version:1,taskId:run.execution.taskId||t.id,runId:run.id}}),signal:AbortSignal.timeout(15000)});
      const data=await response.json();if(!response.ok)throw Error(data.error||'暂时无法确认提交状态');
      if(live.current)dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'未被服务接收的提交已取消，输入已保留。'});
    }catch(e){if(live.current)setError(e.message);}
  }
  async function simulateFailure(){const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);if(!run?.execution||!health?.simulation)return;await fetch(base+'/paperbanana-api',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},body:JSON.stringify({action:'workspaceSimulationFail',runId:run.id,jobId:run.execution.jobId})});await refresh();}
  const connectionNotice=!health&&waitingForConnection?'正在检查服务连接，恢复后请再次提交。':'';
  return {plusConfirmation,answerPlus,submit,refresh,simulateFailure,closeUnaccepted,busy,error:error||healthError||connectionNotice,health,healthError,healthStatus,retryHealth,progressByRunId};
}
