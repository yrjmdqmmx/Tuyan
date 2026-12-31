import { matchesIntent, workspaceIntent, quotaProblem } from './workspaceIntent.js';
import { checkSession, sessionExpired } from '../lib/sessionExpired.js';
import { ui } from '../lib/siteText.js';
import {createPlusClient} from '../plus/plusClient.js';
import {importWithRetry} from '../lib/chunkRecovery.js';
import {generationProgressSnapshot} from './generationProgress.js';
import {useEffect,useRef,useState} from 'react';
import useBackendHealth from '../hooks/useBackendHealth.js';
import {API_BASE_DEFAULT} from '../config.js';
import {loadWorkspaceExecution} from './workspaceExecutionLoader.js';
import { journalIssue, taskProject } from './workspaceJournal.js';
import {currentTask,currentDraft,currentJournal,workspaceReducer,uid} from './workspaceState.js';
const terminal=['completed','succeeded','failed','cancelled'];
const EXECUTOR_UNAVAILABLE=ui('执行模块加载失败，请检查网络后重试；草稿已保留。');
// Managed submission and its confirmation dialog load on first use,
// so ordinary task shells never download the subscription catalog.
const loadPlusWorkspace=()=>Promise.all([importWithRetry(()=>import('../plus/plusWorkspace.js')),importWithRetry(()=>import('../plus/PlusTaskConfirm.jsx'))]).then(([module])=>module);
// A dropped stream is retried at most this many times per run, after a pause.
const STREAM_ATTEMPTS=3,STREAM_RETRY_MS=30000;
export default function useWorkspaceExecution({stateRef,dispatch,sync,models,userId,base=API_BASE_DEFAULT,onPlusMembership,onPlusRefresh,onSignIn,workspaceVisible=true}){
  const {health,healthError,healthStatus,retryHealth,lastVerified}=useBackendHealth(base);
  const [problems,setProblems]=useState({}), [pending,setPending]=useState({});
  const [preparing,setPreparing]=useState({});
  const selectedTaskId=stateRef.current?.selectedTaskId;
  const problem=problems[selectedTaskId], busy=!!preparing[selectedTaskId];
  const setError=(error,id=selectedTaskId)=>{
    checkSession(error?.status,userId);
    if (error && (navigator.onLine===false || error.name==='TypeError' && /fetch|network/i.test(error.message))) {
      error={message:error.message || String(error),transient:true};
      void retryHealth();
    }
    setProblems(previous=>({...previous,[id]:error || null}));
  };
  const error=problem?.message || problem || '';
  const recovery=problem && quotaProblem(problem) ? {code:problem.code,
    message:problem.code==='PLUS_INSUFFICIENT_CREDITS' ? ui('积分不足，无法预留本次用量。')
      : problem.code==='PLUS_CONCURRENCY_LIMIT' ? ui('已达到并发上限，请稍后再试。')
      : ['PLUS_MEMBERSHIP_REQUIRED','PLUS_MEMBERSHIP_EXPIRED'].includes(problem.code)
        ? ui('会员权益尚未生效，请在订阅套餐页核对；草稿已保留。') : ui('请核对当前套餐和积分。'),
    clear:()=>setError(null),refresh:()=>onPlusRefresh?.()} : null;
  const answers=useRef(new Map()), awaitingApproval=useRef(new Map());
  // Clear unapproved runs from this owner's local snapshot before re-auth.
  // A request already sent to /jobs must retain its original operation key.
  useEffect(()=>{
    const expire=event=>{
      if (event.detail!==userId) return;
      for(const [runId,taskId] of awaitingApproval.current) {
        dispatch({type:'WITHDRAW_QUOTE',taskId,runId});
        answers.current.get(runId)?.(false);
        answers.current.delete(runId);
      }
      awaitingApproval.current.clear();
    };
    window.addEventListener(sessionExpired,expire);
    return ()=>window.removeEventListener(sessionExpired,expire);
  },[userId,dispatch]);
  const valid=quote=>matchesIntent(quote,stateRef.current,userId) &&
    stateRef.current.tasks.find(t=>t.id===quote.taskId)?.activeRunId===quote.runId;
  const candidate=pending[selectedTaskId];
  const plusConfirmation=workspaceVisible && candidate && valid(candidate) ? candidate : null;
  function answerPlus(accepted,quote=plusConfirmation) {
    const done=answers.current.get(quote?.runId);
    if (!done) return;
    answers.current.delete(quote.runId);
    setPending(previous=>{
      const next={...previous}; delete next[quote.taskId]; return next;
    });
    const approved=accepted && workspaceVisible && stateRef.current?.selectedTaskId===quote.taskId && valid(quote);
    done(approved ? quote.quote.token : false);
  }
  useEffect(()=>{
    for (const quote of Object.values(pending)) if (!valid(quote)) answerPlus(false,quote);
  },[pending,stateRef.current,userId]);
  useEffect(()=>{
    if (health) setProblems(previous=>Object.fromEntries(Object.entries(previous).filter(([,e])=>!e?.transient)));
  },[health]);
  const plusRequest=createPlusClient(base,userId);
  const [waitingForConnection,setWaitingForConnection]=useState(false);
  const [progressByRunId,setProgressByRunId]=useState({});
  const live=useRef(true),submitting=useRef(new Set()),polling=useRef(false),pollAgain=useRef(false);
  // Live job events per run: {controller, open, done, attempts, retryAt}. Only
  // the selected task's active run streams; everything else keeps polling.
  const streams=useRef(new Map());
  useEffect(()=>{live.current=true;return()=>{live.current=false;for(const done of answers.current.values())done(false);answers.current.clear();};},[base,userId]);
  const activeId=taskId=>stateRef.current.tasks.find(t=>t.id===taskId)?.activeRunId;
  function closeStream(runId){const entry=streams.current.get(runId);entry?.controller.abort();streams.current.delete(runId);}
  function pruneStreams(){
    const s=stateRef.current;
    for(const runId of [...streams.current.keys()]){
      const t=s?.tasks.find(task=>task.activeRunId===runId);
      if(!t||t.deleted||t.syncConflict||t.id!==s.selectedTaskId)closeStream(runId);
    }
  }
  const streamable=(t,run)=>{
    if(run.history||run.execution.simulation||t.id!==stateRef.current?.selectedTaskId)return false;
    const entry=streams.current.get(run.id);
    return !entry||!entry.open&&!entry.done&&entry.attempts<STREAM_ATTEMPTS&&Date.now()>=(entry.retryAt||0);
  };
  // One job snapshot applied to the task, from polling or from the event stream.
  async function applyJob(t,run,job,executor){
    if(!live.current||activeId(t.id)!==run.id)return;
    setProgressByRunId(current=>({...current,[run.id]:generationProgressSnapshot(job,{taskId:t.id,runId:run.id,base})}));
    return executor.applyJobSnapshot(t,run,job,{live,stateRef,sync,base,userId,dispatch,terminal});
  }
  function reportFailure(t,run,e){checkSession(e.status,userId);setProgressByRunId(current=>current[run.id]?{...current,[run.id]:{...current[run.id],refreshFailed:true}}:current);dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:e.message+ui('；保留当前执行并稍后查询。')});}
  // Server-sent snapshots replace the 5 s poll while the stream is healthy. Any
  // disconnect, non-SSE response or early end falls back to polling at once.
  function openStream(t,run,jobId,executor){
    const previous=streams.current.get(run.id),controller=new AbortController();
    const entry={controller,open:true,done:false,attempts:(previous?.attempts||0)+1,retryAt:0};
    streams.current.set(run.id,entry);
    const plus=run.execution.billing==='plus';
    let reconciled=false,terminalFailed=false,terminalSeen=false;
    const apply=async job=>{
      if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry||terminalSeen)return;
      try{
        // A stream is never a billing receipt or a workspace lock release.
        // The server may send the terminal update followed by the same done.
        if(terminal.includes(job?.status)){
          terminalSeen=true;
          const managed=plus?await executor.recoverManagedOperation(plusRequest,run.id):null;
          const resolved=plus?managed.job:await executor.pollWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id,jobId);
          if(controller.signal.aborted||!live.current||streams.current.get(run.id)!==entry)return;
          if(managed?.error){
            dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:managed.error});
            reconciled=true;
          }else if(!resolved)throw Error(ui('执行状态暂时无法确认'));
          else{
            await applyJob(t,run,resolved,executor);
            reconciled=terminal.includes(resolved.status);
          }
          if(plus&&reconciled)void onPlusRefresh?.();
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
    if(polling.current||!live.current||!stateRef.current||!userId||document.visibilityState!=='visible')return;
    polling.current=true;
    const activeIds=new Set(stateRef.current.tasks.map(t=>t.activeRunId).filter(Boolean));
    setProgressByRunId(current=>Object.fromEntries(Object.entries(current).filter(([id])=>activeIds.has(id))));
    pruneStreams();
    try{for(const t of stateRef.current.tasks){
      if(document.visibilityState!=='visible')break;
      const run=t.runs.find(r=>r.id===t.activeRunId&&r.execution);if(t.deleted||t.syncConflict||!run||submitting.current.has(run.id)||streams.current.get(run.id)?.open)continue;
      try{
        const executor=await loadWorkspaceExecution(),{recoverWorkspaceRun,pollWorkspaceRun}=executor;if(!live.current)return;
        const plus=run.execution.billing==='plus';
        let job,remote;
        if(plus&&run.execution.jobId&&streamable(t,run))remote={jobId:run.execution.jobId};
        else if(plus){
          const result=await executor.recoverManagedOperation(plusRequest,run.id);
          if(!live.current)return;
          remote=result.remote;job=result.job;
          if(result.error){dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:result.error});void onPlusRefresh?.();continue;}
        }else remote=run.execution.jobId?{jobId:run.execution.jobId}:await recoverWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id);
        if(!live.current)return;
        if(!remote?.jobId){if(remote?.status==='failed')dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:ui('执行未获接收，原要求已保留。')});else dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:ui('正在核对提交状态；不会重复发送。')});continue;}
        dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,execution:{jobId:remote.jobId}});dispatch({type:'ACCEPT',taskId:t.id,runId:run.id});
        if(streamable(t,run)&&!terminal.includes(job?.status)&&job?.status!=='awaiting_provider'){
          if(job)await applyJob(t,run,job,executor);
          openStream(t,run,remote.jobId,executor);continue;
        }
        if(!plus)job=await pollWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id,remote.jobId);
        if(!live.current)return;
        if(!job)continue;
        await applyJob(t,run,job,executor);
        if(plus&&terminal.includes(job.status))void onPlusRefresh?.();
      }catch(e){if(live.current)reportFailure(t,run,e);}}
    }finally{polling.current=false;if(pollAgain.current&&live.current){pollAgain.current=false;void refreshRef.current();}}
  }
  const refreshRef=useRef(refresh);refreshRef.current=refresh;
  useEffect(()=>{
    let timer, lastTick = -Infinity;
    const tick = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastTick < 500) return;
      lastTick = Date.now();
      void refreshRef.current();
    };
    const visible = () => {
      clearInterval(timer);
      if (document.visibilityState !== 'visible') { lastTick = -Infinity; return; }
      tick();
      timer = setInterval(tick, 5000);
    };
    visible();
    window.addEventListener('online', tick);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', tick);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pageshow', tick);
    };
  }, [userId]);
  // Switching account, gateway or unmounting releases every open stream.
  useEffect(()=>()=>{for(const runId of [...streams.current.keys()])closeStream(runId);},[userId,base]);
  // Switching task releases the previous stream and lets the newly selected run stream.
  useEffect(()=>{if(!selectedTaskId)return;pruneStreams();const t=stateRef.current?.tasks.find(task=>task.id===selectedTaskId);if(t?.activeRunId&&!streams.current.has(t.activeRunId))void refreshRef.current();},[selectedTaskId]);
  const validating=useRef(new Set());
  async function submit(){
    const id=stateRef.current?.selectedTaskId;
    if (!id || validating.current.has(id)) return;
    validating.current.add(id);
    try { await submitTask(); } finally { validating.current.delete(id); }
  }
  async function submitTask(){
    if(!stateRef.current || busy || navigator.onLine===false)return;setError('');if(!userId){if(onSignIn)return onSignIn();setError(ui('请先登录图研，任务执行需要账号归属。草稿已保留。'));return;}
    if(!health){setWaitingForConnection(true);void retryHealth();return;}
    setWaitingForConnection(false);
    const initial = stateRef.current, draft = currentDraft(initial);
    const intent=workspaceIntent(initial,userId);
    const unchanged = () => {
      const state = stateRef.current;
      return live.current && matchesIntent(intent,state,userId) && currentTask(state).id === currentTask(initial).id &&
        currentDraft(state).revision === draft.revision && currentDraft(state).mode === draft.mode &&
        JSON.stringify(currentJournal(state)) === JSON.stringify(currentJournal(initial));
    };
    const journalProblem = await journalIssue(currentJournal(initial));
    if (!live.current) return;
    if (journalProblem || !unchanged()) { setError(journalProblem || ui('输入已变化，请确认后再次提交。')); return; }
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
      plusContext=await plusModule.loadManagedContext(plusRequest);
      if(!live.current)return;
      onPlusMembership?.(userId,plusContext.membership);
      simulation=plusContext.catalog.executionMode==='simulation';
    }catch(e){if(live.current)setError(e);return;}}
    if (currentTask(stateRef.current)?.activeRunId) return;
    if (!unchanged()) { if (live.current) setError(ui('输入已变化，请确认后再次提交。')); return; }
    const execution={version:1,simulation,...(plus?{billing:'plus'}:{})};
    setPreparing(v=>({...v,[intent.taskId]:true}));const original=stateRef.current,task=currentTask(original),runId=uid();submitting.current.add(runId);
    let begun=false,requestStarted=false;
    try{
      const started=workspaceReducer(original,{type:'BEGIN',runId,execution}),run=started.tasks.find(t=>t.id===task.id).runs.find(r=>r.id===runId);if(!run)throw Error(ui('请先完成当前任务的输入检查。'));
      const request=buildWorkspaceRequest({task,run,models,project:taskProject(original,task),plus:Boolean(plusContext)});
      if(plusContext)plusModule.plusRunSpec({run,body:request,...plusContext}); // Tier, model, size and mask checks precede any upload.
      const issue=plus?'':workspaceExecutionIssue(health,request);if(issue)throw Error(issue);
      if (plus) awaitingApproval.current.set(runId,task.id);
      dispatch({type:'BEGIN',taskId:task.id,runId,execution});begun=true;
      await sync.ensureSynced();if(!live.current)return;
      if(activeId(task.id)!==runId)throw Error(ui('另一标签页已更新本任务的执行，请查看当前进度。'));
      requestStarted=true;
      const current=()=>live.current && activeId(task.id)===run.id && matchesIntent(intent,stateRef.current,userId);
      const confirm=value=>new Promise(resolve=>{
        if (!current()) return resolve(false);
        answers.current.set(run.id,resolve);
        // The dialog can unmount during a vector re-quote. Returning to this
        // task must show exactly the price and settings awaiting approval.
        const publish=(result,settings)=>{
          if (!current() || !answers.current.has(run.id)) return;
          const vector=value.vector && {...value.vector,settings,requote:async next=>{
            const revised=await value.vector.requote(next);
            if (revised) publish(revised,next);
            return revised;
          }};
          setPending(previous=>({...previous,[task.id]:{...intent,...value,...result,vector}}));
        };
        publish(value,value.vector?.settings);
      });
      const result=await startWorkspaceRun({base,userId,task,run,models,simulation,request,...(plus?{dispatchPrepared:prepared=>plusModule.submitPlusWorkspace({request:plusRequest,taskId:task.id,run,prepared,dispatch,...plusContext,title:task.automaticTitle ? undefined : task.title,isCurrent:current,confirm,onDispatch:()=>awaitingApproval.current.delete(runId)})}:{})});if(!live.current)return;
      dispatch({type:'EXECUTION',taskId:task.id,runId,execution:{jobId:result.id}});dispatch({type:'ACCEPT',taskId:task.id,runId});
      if(plus)void onPlusRefresh?.();
    } catch(e) {
      if(!live.current)return;
      if(begun && plus && (e.beforeDispatch || !requestStarted)) {
        dispatch({type:'WITHDRAW_QUOTE',taskId:task.id,runId});
      } else if(begun && (!requestStarted || e.beforeDispatch || (!plus && e.status>=400 && e.status<500))) {
        dispatch({type:'FINISH',taskId:task.id,runId,error:e.message});
      } else if(begun) {
        dispatch({type:'EXECUTION',taskId:task.id,runId,stage:ui('提交状态待核对；不重复发送。')});
      }
      if(plus && requestStarted && !e.beforeDispatch)void onPlusRefresh?.();
      if(!e.cancelled)setError(e,task.id);
    } finally {
      awaitingApproval.current.delete(runId);
      submitting.current.delete(runId);
      if(live.current)setPreparing(v=>({...v,[task.id]:false}));
      void refreshRef.current();
    }
  }
  async function closeUnaccepted(){
    const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);
    if(!run?.execution||run.accepted||busy)return;
    try {
      if(run.execution.billing==='plus'){await plusRequest('/jobs/'+encodeURIComponent(run.id)+'/cancel',{});if(live.current){dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:ui('未发出的提交已关闭，原输入保留。')});void onPlusRefresh?.();}return;}
      const {closeWorkspaceSubmission}=await loadWorkspaceExecution();
      await closeWorkspaceSubmission(base,userId,run.execution.taskId||t.id,run.id);
      if(live.current)dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:ui('未被服务接收的提交已取消，输入已保留。')});
    }catch(e){if(live.current)setError(e.message);}
  }
  async function simulateFailure(){const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);if(!run?.execution||!health?.simulation)return;await fetch(base+'/paperbanana-api',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},body:JSON.stringify({action:'workspaceSimulationFail',runId:run.id,jobId:run.execution.jobId})});await refresh();}
  const connectionNotice=!health&&waitingForConnection?ui('正在检查服务连接，恢复后请再次提交。'):'';
  return {plusConfirmation,pendingQuotes:pending,recovery,lastVerified,answerPlus,submit,refresh,simulateFailure,closeUnaccepted,busy,error:error||healthError||connectionNotice,health,healthError,healthStatus,retryHealth,progressByRunId};
}
