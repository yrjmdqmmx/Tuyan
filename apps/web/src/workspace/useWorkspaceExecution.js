import {createPlusClient} from '../plus/plusClient.js';
import {submitPlusWorkspace} from '../plus/plusWorkspace.js';
import {workspaceProgress} from './workspaceProgress.js';
import {generationProgressSnapshot} from './generationProgress.js';
import { historyJob } from '../../../../packages/api/src/workspace-history.mjs';
import { mergeAccountHistory } from './workspaceHistory.js';
import {useEffect,useRef,useState} from 'react';
import useBackendHealth from '../hooks/useBackendHealth.js';
import {API_BASE_DEFAULT} from '../config.js';
import {workspaceResultDataUrl,workspaceAccountResultDataUrl} from './workspaceResultAsset.js';
import {loadWorkspaceExecution} from './workspaceExecutionLoader.js';
import {currentTask,currentDraft,workspaceReducer,uid} from './workspaceState.js';
const terminal=['completed','succeeded','failed','cancelled'];
const EXECUTOR_UNAVAILABLE='执行模块加载失败，请检查网络后重试；草稿已保留。';
function reviewSummary(review,simulation){
  if(simulation)return '本地模拟 · 未执行模型评审';
  if(typeof review==='string')return review.slice(0,1000);
  return ({passed:'模型评审通过',issues_found:'模型评审发现问题',modified_unreviewed:'修改后的版本尚未复审',review_failed:'模型评审未完成'})[review?.status]||'未提供评审结论';
}
export default function useWorkspaceExecution({stateRef,dispatch,sync,models,userId,base=API_BASE_DEFAULT}){
  const {health,healthError,healthStatus,retryHealth}=useBackendHealth(base);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[plusConfirmation,setPlusConfirmation]=useState(null);
  const plusAnswer=useRef(null);
  const answerPlus=accepted=>{const done=plusAnswer.current;plusAnswer.current=null;setPlusConfirmation(null);done?.(accepted);};
  const plusRequest=createPlusClient(base,userId);
  const [waitingForConnection,setWaitingForConnection]=useState(false);
  const [progressByRunId,setProgressByRunId]=useState({});
  const live=useRef(true),submitting=useRef(new Set()),polling=useRef(false);
  useEffect(()=>{live.current=true;return()=>{live.current=false;plusAnswer.current?.(false);plusAnswer.current=null;};},[base]);
  async function refresh(){
    if(polling.current||!live.current||!stateRef.current||!userId)return;
    polling.current=true;
    const activeIds=new Set(stateRef.current.tasks.map(t=>t.activeRunId).filter(Boolean));
    setProgressByRunId(current=>Object.fromEntries(Object.entries(current).filter(([id])=>activeIds.has(id))));
    try{for(const t of stateRef.current.tasks){const run=t.runs.find(r=>r.id===t.activeRunId&&r.execution);if(t.deleted||t.syncConflict||!run||submitting.current.has(run.id))continue;
      try{
        const {recoverWorkspaceRun,pollWorkspaceRun}=await loadWorkspaceExecution();if(!live.current)return;
        const plus=run.execution.billing==='plus';
        let job,remote;
        if(plus){const result=await plusRequest('/jobs/'+encodeURIComponent(run.id));remote=result.operation;job=result.job;
          if(['released','settled'].includes(remote.status)&&!job){dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:remote.status==='settled'?'费用已核对，但未恢复到输出；请联系支持，原执行记录已保留。':remote.settlement?.kind==='not_sent'?'本次未调用模型，预留积分已释放。':'已确认未产生模型计费，预留积分已释放。'});continue;}
          if(job&&['completed','failed','cancelled'].includes(job.status)&&!['settled','released'].includes(remote.status))job={...job,status:'awaiting_provider'};
        }else remote=run.execution.jobId?{jobId:run.execution.jobId}:await recoverWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id);
        if(!live.current)return;
        if(!remote?.jobId){if(remote?.status==='failed')dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'执行未获接收，原要求已保留。'});else dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:'正在核对提交状态；不会重复发送。'});continue;}
        dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,execution:{jobId:remote.jobId}});dispatch({type:'ACCEPT',taskId:t.id,runId:run.id});
        if(!plus)job=await pollWorkspaceRun(base,userId,run.execution.taskId||t.id,run.id,remote.jobId);if(!live.current||!job)return;
        if(stateRef.current.tasks.find(task=>task.id===t.id)?.activeRunId!==run.id)continue;
        setProgressByRunId(current=>({...current,[run.id]:generationProgressSnapshot(job,{taskId:t.id,runId:run.id,base})}));
        if(run.history){sync.setState(current=>mergeAccountHistory(current,[historyJob(job,run.history.source,userId)]));continue;}
        for(const [i,image]of(job.result_images||[]).entries()){const format=image.mime_type==='image/svg+xml'||/\.svg(?:$|\?)/i.test(image.filename)?'svg':'png';if(format!==run.path)throw Error('返回格式与此执行不一致，未替换已有版本。');if(!image.url&&!image.storage_error)continue;const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${run.id}:${image.candidate_id}:${image.filename}`));const versionId=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');if(!live.current)return;dispatch({type:'RESULT',taskId:t.id,runId:run.id,candidateId:`${run.id}-${image.candidate_id}`,label:String.fromCharCode(65+i),version:{id:versionId,format,url:image.storage_error?'':image.library_id?await workspaceAccountResultDataUrl(image.library_id,format,base,userId):await workspaceResultDataUrl(image.url,format,base),...(image.library_id?{resultId:image.library_id}:{}),...(image.storage_error?{loadError:image.storage_error}:{}),review:reviewSummary(image.review,run.execution.simulation)}});}
        if(terminal.includes(job.status))dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:['failed','cancelled'].includes(job.status)?job.error||'执行未完成，已有结果及要求保留。':''});
        else dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:`${run.execution.simulation?'本地模拟 · ':''}${workspaceProgress(job)}`});
      }catch(e){if(live.current){setProgressByRunId(current=>current[run.id]?{...current,[run.id]:{...current[run.id],refreshFailed:true}}:current);dispatch({type:'EXECUTION',taskId:t.id,runId:run.id,stage:e.message+'；保留当前执行并稍后查询。'});}}}
    }finally{polling.current=false;}
  }
  const refreshRef=useRef(refresh);refreshRef.current=refresh;
  useEffect(()=>{const tick=()=>void refreshRef.current();tick();const timer=setInterval(tick,5000);const visible=()=>{if(document.visibilityState==='visible')tick();};window.addEventListener('online',tick);document.addEventListener('visibilitychange',visible);window.addEventListener('pageshow',tick);return()=>{clearInterval(timer);window.removeEventListener('online',tick);document.removeEventListener('visibilitychange',visible);window.removeEventListener('pageshow',tick);};},[userId]);
  async function submit(){
    if(submitting.current.size)return;setError('');if(!userId){setError('请先登录图研，任务执行需要账号归属。草稿已保留。');return;}
    if(!health){setWaitingForConnection(true);void retryHealth();return;}
    setWaitingForConnection(false);
    const draft=currentDraft(stateRef.current);
    const plus=Boolean(draft.settings[draft.mode].plusMode);
    if(plus&&import.meta.env.VITE_PLUS_PREPARATION_UI!=='true'){setError('Plus 执行尚未开放，草稿已保留。');return;}
    let executor;try{executor=await loadWorkspaceExecution();}catch{if(live.current)setError(EXECUTOR_UNAVAILABLE);return;}
    if(!live.current)return;
    const {buildWorkspaceRequest,startWorkspaceRun,workspaceExecutionIssue}=executor;
    const unavailable=plus?'':workspaceExecutionIssue(health);if(unavailable){setError(unavailable);return;}
    let simulation=health.simulation===true;
    if(plus){try{const catalog=await plusRequest('/catalog');if(!catalog.newTasksEnabled)throw Error('Plus 新任务暂未开放');simulation=catalog.executionMode==='simulation';}catch(e){setError(e.message);return;}}
    const execution={version:1,simulation,...(plus?{billing:'plus'}:{})};
    setBusy(true);const original=stateRef.current,task=currentTask(original),runId=uid();submitting.current.add(runId);
    let begun=false,requestStarted=false;
    try{
      const started=workspaceReducer(original,{type:'BEGIN',runId,execution}),run=started.tasks.find(t=>t.id===task.id).runs.find(r=>r.id===runId);if(!run)throw Error('请先完成当前任务的输入检查。');
      const request=buildWorkspaceRequest({task,run,models,plus});
      const issue=plus?'':workspaceExecutionIssue(health,request);if(issue)throw Error(issue);
      dispatch({type:'BEGIN',taskId:task.id,runId,execution});begun=true;
      await sync.ensureSynced();if(!live.current)return;
      if(stateRef.current.tasks.find(t=>t.id===task.id)?.activeRunId!==runId)throw Error('另一标签页已更新本任务的执行，请查看当前进度。');
      requestStarted=true;
      const result=await startWorkspaceRun({base,userId,task,run,models,simulation,request,...(plus?{dispatchPrepared:prepared=>submitPlusWorkspace({request:plusRequest,taskId:task.id,run,prepared,isCurrent:()=>live.current,confirm:value=>new Promise(resolve=>{plusAnswer.current=resolve;setPlusConfirmation(value);})})}:{})});if(!live.current)return;
      dispatch({type:'EXECUTION',taskId:task.id,runId,execution:{jobId:result.id}});dispatch({type:'ACCEPT',taskId:task.id,runId});
    }catch(e){if(live.current){if(begun&&(!requestStarted||e.beforeDispatch||!plus&&e.status>=400&&e.status<500))dispatch({type:'FINISH',taskId:task.id,runId,error:e.message});else if(begun)dispatch({type:'EXECUTION',taskId:task.id,runId,stage:'提交状态待核对；不重复发送。'});setError(e.message);}}
    finally{submitting.current.delete(runId);if(live.current)setBusy(false);void refreshRef.current();}
  }
  async function closeUnaccepted(){
    const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);
    if(!run?.execution||run.accepted||busy)return;
    try {
      if(run.execution.billing==='plus'){await plusRequest('/jobs/'+encodeURIComponent(run.id)+'/cancel',{});if(live.current)dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'未发出的提交已关闭，原输入保留。'});return;}
      const response=await fetch(base+'/paperbanana-api',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},body:JSON.stringify({action:'workspaceCloseUnaccepted',workspaceExecution:{version:1,taskId:run.execution.taskId||t.id,runId:run.id}}),signal:AbortSignal.timeout(15000)});
      const data=await response.json();if(!response.ok)throw Error(data.error||'暂时无法确认提交状态');
      if(live.current)dispatch({type:'FINISH',taskId:t.id,runId:run.id,error:'未被服务接收的提交已取消，输入已保留。'});
    }catch(e){if(live.current)setError(e.message);}
  }
  async function simulateFailure(){const t=currentTask(stateRef.current),run=t.runs.find(r=>r.id===t.activeRunId);if(!run?.execution||!health?.simulation)return;await fetch(base+'/paperbanana-api',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},body:JSON.stringify({action:'workspaceSimulationFail',runId:run.id,jobId:run.execution.jobId})});await refresh();}
  const connectionNotice=!health&&waitingForConnection?'正在检查服务连接，恢复后请再次提交。':'';
  return {plusConfirmation,answerPlus,submit,refresh,simulateFailure,closeUnaccepted,busy,error:error||healthError||connectionNotice,health,healthError,healthStatus,retryHealth,progressByRunId};
}
