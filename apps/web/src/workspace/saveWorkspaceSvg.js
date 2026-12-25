import { ui } from '../lib/siteText.js';
import {locateVersion} from './workspaceState.js';
import {vectorResultFields} from './workspaceVector.js';

// Task autosave, a PNG-derived first candidate and an ecosystem import all
// persist through the normal workspace store. An idempotent retry must not
// append a second copy if the first local flush failed after the reducer ran.
export async function saveWorkspaceSvg({alive,stateRef,dispatch,sync},svg,{taskId,runId,versionId,parentId=null,derivedFromVersionId,origin,newTaskTitle,projectId,metadata,description,review,figureSettings}){
  function task(){
    if(!alive.current)throw Error(ui('账号已切换，编辑备份仍保留在原账号的本机记录中。'));
    return stateRef.current.tasks.find(t=>t.id===taskId&&!t.deleted);
  }
  const source=task(),prior=source&&locateVersion(source,versionId);
  if(!source&&!newTaskTitle)throw Error(ui('原任务已不可用，请导出当前稿。'));
  if(source?.activeRunId)throw Error(ui('本任务有活动执行，请完成后保存编辑版本。当前编辑稿已保留在本机。'));
  if(derivedFromVersionId&&!locateVersion(source,derivedFromVersionId))throw Error(ui('原始版本已不可用，请导出当前稿。'));
  if(prior&&prior.runId!==runId)throw Error(ui('保存版本冲突，请导出当前稿。'));
  const selected=stateRef.current.selectedTaskId;
  const mapped=origin==='表格绘图';
  if(!prior){
    if(projectId&&!stateRef.current.projects?.some(p=>p.id===projectId))throw Error(ui('论文项目已变更，请重新选择。'));
    const fields=metadata||parentId&&locateVersion(source,parentId);
    dispatch({type:'SAVE_SVG',taskId,versionId,runId,parentId,derivedFromVersionId,origin,newTaskTitle,projectId,
      metadata:vectorResultFields(fields),description,review,figureSettings,select:false,url:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});
  }
  await sync.flush();
  const saved=task();
  if(!saved||locateVersion(saved,versionId)?.runId!==runId)throw Error(ui('修改尚未写入原任务，编辑备份仍保留，请重试。'));
  if(newTaskTitle||derivedFromVersionId||mapped){
    // Only navigate if the user is still on the originating result.
    if(stateRef.current.selectedTaskId!==selected)return;
    if(newTaskTitle)dispatch({type:'SELECT_TASK',id:taskId});
    else if(selected!==taskId||(saved.branches[saved.path].versionId||null)!==(derivedFromVersionId||null))return;
    dispatch({type:'SET_PATH',taskId,path:'svg'});
    dispatch({type:'VIEW',taskId,path:'svg',versionId});
  }else dispatch({type:'FOLLOW_SVG_SAVE',taskId,parentId,versionId});
  await sync.flush();
}
