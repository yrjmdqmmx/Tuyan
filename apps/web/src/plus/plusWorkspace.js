import {plusTaskSpec} from '../../../../packages/api/src/plus.mjs';
import {MANAGED_DEFAULT_SIZE,imageSizesFor,managedTaskIssue,memberTier,resolveManagedModels} from './plusCatalog.js';

const SPEC_ERRORS={PLUS_UNSUPPORTED_MODEL:'所选模型不在当前方案内，请在绘图设置改选。',PLUS_INVALID_TIER:'当前会员方案暂不支持托管任务。',PLUS_EDIT_SINGLE_CANDIDATE:'修改原图每次只生成一个结果。'};

/**
 * Normalized managed spec for one run: the member's tier, the mode preset and
 * any model the member picked. Locked, unavailable or size-incompatible
 * models fail here, before a quote is requested.
 */
export function plusRunSpec({run,body,catalog=null,membership=null}){
  const s=run.input.settings[run.input.mode],tier=memberTier(membership,catalog);
  // A PNG with an uploaded original is a refinement even without a saved target.
  const kind=run.path==='png'?(body.action==='refineImage'?'edit':'generate'):run.kind==='generate'?'generate':'edit';
  const editing=kind==='edit',imageSize=body.imageSize||MANAGED_DEFAULT_SIZE;
  const source=run.input.attachments?.find(a=>a.purpose==='source');
  if(run.path==='png'&&editing&&s.refineMask&&s.refineMask.sourceId!==(run.parentId||source?.id))throw Error('遮罩属于另一张原图，请清除或重新绘制。');
  const resolved=resolveManagedModels({catalog,tier,mode:s.plusMode,mainModel:s.plusMainModel,imageModel:s.plusImageModel});
  const issue=managedTaskIssue({catalog,tier,path:run.path,editing,imageSize,aspectRatio:body.aspectRatio,mask:run.path==='png'&&editing&&Boolean(s.refineMask),resolved});
  if(issue)throw Error(issue);
  try{
    return plusTaskSpec({tier,path:run.path,mode:s.plusMode,kind,candidates:body.numCandidates,reviews:body.maxCriticRounds||1,imageSize,aspectRatio:body.aspectRatio,
      ...(s.plusMainModel?{mainModel:resolved.text.key}:{}),...(run.path==='png'&&s.plusImageModel?{imageModel:resolved.image.key}:{})});
  }catch(error){
    if(error.message==='PLUS_UNSUPPORTED_MODEL_DIMENSIONS')throw Error(`${resolved.image?.label||'当前绘图模型'} ${editing?'修改':'生成'}支持 ${imageSizesFor(resolved.image,editing).join('、')||'—'}，请在绘图设置调整清晰度。`);
    throw Error(SPEC_ERRORS[error.code||error.message]||error.message);
  }
}

export async function submitPlusWorkspace({request,taskId,run,prepared,confirm,isCurrent=()=>true,catalog=null,membership=null}){
  let spec,workspace,quote;
  try{
    const {workspaceExecution:_execution,workspaceAccount:_account,...body}=prepared;
    spec=plusRunSpec({run,body,catalog,membership});
    workspace={taskId,runId:run.id,request:structuredClone(body)};
    quote=await request('/quote',{...spec,workspace});
    // The server normalizes the spec under the member's actual cycle; reserve exactly that.
    if(quote?.spec&&typeof quote.spec==='object')spec=quote.spec;
    if(!isCurrent()||!await confirm({quote,spec,catalog})||!isCurrent())throw Error('已取消，未开始模型任务。');
    if(Number.isFinite(quote.expiresAt)&&quote.expiresAt<=Date.now())throw Error('积分报价已过期，请重新确认；尚未开始模型任务。');
  }catch(error){error.beforeDispatch=true;throw error;}
  // Once submitted, any uncertainty is reconciled under the same run ID.
  // Never regenerate a key, automatically retry, or infer failure from timeout.
  try{
    const operation=await request('/jobs',{key:run.id,quote:quote.token,spec,workspace});
    return {id:operation.jobId};
  }catch(error){
    if(['PLUS_QUOTE_EXPIRED','PLUS_PRICING_CHANGED','PLUS_INSUFFICIENT_CREDITS','PLUS_NEW_TASKS_PAUSED','PLUS_PERIOD_CHANGED_REVIEW_REQUIRED'].includes(error.code)){
      try{const closed=await request('/jobs/'+encodeURIComponent(run.id)+'/cancel',{});if(closed.status==='released'&&closed.settlement?.kind==='not_sent')error.beforeDispatch=true;}catch{/* Unknown cancellation is reconciled under the original operation key. */}
    }
    throw error;
  }
}
