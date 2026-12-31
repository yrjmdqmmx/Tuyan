import { ui } from '../lib/siteText.js';
import {isNewVectorRun,managedVectorFields} from '../workspace/vectorRequest.js';
import {PLUS_VECTOR_ENGINES,plusTaskSpec} from '../../../../packages/api/src/plus.mjs';
import {managedTasksOpen} from './plusGate.js';
import {catalogPricingVersion,MANAGED_DEFAULT_SIZE,imageSizesFor,managedTaskIssue,memberTier,poolEntries,resolveManagedModels} from './plusCatalog.js';

// Keep managed-only admission and confirmation out of the task shell.
export async function loadManagedContext(request){
  const [catalog,account]=await Promise.all([request('/catalog'),request('/account')]);
  if(!managedTasksOpen(catalog))throw Error(ui('托管任务暂未开放，草稿已保留。'));
  let membership=account?.membership;
  // A pilot check can only grant a cycle while new purchases are disabled.
  if(membership?.status!=='active'&&catalog.newPurchasesEnabled!==true){
    membership=(await request('/membership/check',{}))?.membership||membership;
  }
  if(membership?.status!=='active' || (membership.expiresAt!=null && membership.expiresAt*1000<=Date.now()))throw Object.assign(Error(ui('会员权益尚未生效，请在订阅套餐页核对；草稿已保留。')),{code:'PLUS_MEMBERSHIP_REQUIRED'});
  return {catalog,membership};
}

const SPEC_ERRORS={PLUS_UNSUPPORTED_MODEL:ui('所选模型不在当前方案内，请在绘图设置改选。'),PLUS_INVALID_TIER:ui('当前会员方案暂不支持托管任务。'),PLUS_EDIT_SINGLE_CANDIDATE:ui('修改原图每次只生成一个结果。')};

/**
 * Normalized managed spec for one run: the member's tier, the mode preset and
 * any model the member picked. Locked, unavailable or size-incompatible
 * models fail here, before a quote is requested.
 */
export function plusRunSpec({run,body,catalog=null,membership=null}){
  const s=run.input.settings[run.input.mode],tier=memberTier(membership,catalog);
  // A PNG with an uploaded original is a refinement even without a saved target.
  const vector=body.generationPath==='smart-v2';
  if(vector&&(!isNewVectorRun(run)||!PLUS_VECTOR_ENGINES.includes(body.vectorEngine)))
    throw Error(ui('此任务不能使用所选托管矢量策略。'));
  const kind=run.path==='png'?(body.action==='refineImage'?'edit':'generate'):
    run.kind==='generate'&&!run.parentId&&!run.input.attachments?.some(a=>a.purpose==='source')?'generate':'edit';
  const editing=kind==='edit',imageSize=body.imageSize||MANAGED_DEFAULT_SIZE;
  const source=run.input.attachments?.find(a=>a.purpose==='source');
  if(run.path==='png'&&editing&&s.refineMask&&s.refineMask.sourceId!==(run.parentId||source?.id))throw Error(ui('遮罩属于另一张原图，请清除或重新绘制。'));
  const resolved=resolveManagedModels({catalog,tier,mode:s.plusMode,mainModel:vector?undefined:s.plusMainModel,imageModel:vector?undefined:s.plusImageModel});
  const issue=managedTaskIssue({catalog,tier,mode:s.plusMode,candidates:body.numCandidates,reviews:body.maxCriticRounds,path:run.path,editing,imageSize,aspectRatio:body.aspectRatio,mask:run.path==='png'&&editing&&Boolean(s.refineMask),resolved});
  if(issue)throw Error(issue);
  try{
    // Keep the gateway's preset during a rolling tariff upgrade, even without a manual override.
    const spec=plusTaskSpec({tier,path:run.path,mode:s.plusMode,kind,candidates:body.numCandidates,reviews:body.maxCriticRounds||1,imageSize,aspectRatio:body.aspectRatio,
      ...(!vector?{mainModel:resolved.text.key}:{}),...(run.path==='png'?{imageModel:resolved.image.key}:{})},catalogPricingVersion(catalog));
    // An initial vector quote must not specify a model. Only the canonical
    // server response may include a preset key when we submit that quote.
    if(vector)delete spec.mainModel;
    return spec;
  }catch(error){
    if(error.message==='PLUS_UNSUPPORTED_MODEL_DIMENSIONS')throw Error(`${resolved.image?.label||ui('当前绘图模型')} ${editing?ui('修改'):ui('生成')}${ui('支持')} ${imageSizesFor(resolved.image,editing).join('、')||'—'}${ui('，请在绘图设置调整清晰度。')}`);
    throw Error(SPEC_ERRORS[error.code||error.message]||error.message);
  }
}

export async function submitPlusWorkspace({request,taskId,run,prepared,confirm,title,onDispatch,isCurrent=()=>true,catalog=null,membership=null,dispatch}){
  const snapshot={workspace:null,spec:null,quote:null};
  try{
    const address = {taskId,runId:run.id,path:run.path,targetVersion:run.parentId || null,
      draftRevision:run.draftRevision, title:title || run.input.text.trim().slice(0,80)};
    const {workspaceExecution:_execution,workspaceAccount:_account,...original}=prepared;
    const input=structuredClone(original), initialSpec=plusRunSpec({run,body:input,catalog,membership});
    const vector=input.generationPath==='smart-v2';
    let generation=0, confirmedSettings;
    async function price(choices) {
      const revision=++generation;
      snapshot.quote=null;
      const body=structuredClone(input);
      if(choices){
        delete body.figureData;
        Object.assign(body,managedVectorFields(run,choices));
      }
      const candidate={taskId,runId:run.id,request:body};
      const result=await request('/quote',{...initialSpec,workspace:candidate});
      if(revision!==generation||!isCurrent())return null;
      snapshot.workspace=candidate;
      snapshot.quote=result;
      snapshot.spec=result?.spec&&typeof result.spec==='object'?result.spec:initialSpec;
      if(choices)confirmedSettings=choices;
      return {...address,quote:result,spec:snapshot.spec};
    }
    await price();
    const {vectorEngine,figureStyle,figureTypeId,journalSelection}=run.input.settings[run.input.mode];
    const settings={vectorEngine,figureStyle,figureTypeId,journalSelection};
    const options=vector?{settings,attachments:run.input.attachments,text:run.input.text,
      requote:next=>price({vectorEngine:next.vectorEngine,figureStyle:structuredClone(next.figureStyle)})}:null;
    const approved=isCurrent() && snapshot.quote && await confirm({...address,quote:snapshot.quote,spec:snapshot.spec,catalog,vector:options});
    if(!approved||!isCurrent())
      throw Object.assign(Error(ui('已取消，未开始模型任务。')),{cancelled:true});
    const {quote}=snapshot;
    if(!quote || (approved!==true && approved!==quote.token))throw Error(ui('参数已变化，请重新确认积分报价。'));
    if(Number.isFinite(quote.expiresAt)&&quote.expiresAt<=Date.now())throw Error(ui('积分报价已过期，请重新确认；尚未开始模型任务。'));
    if(confirmedSettings)dispatch?.({type:'EXECUTION',taskId,runId:run.id,vectorSettings:confirmedSettings});
  }catch(error){error.beforeDispatch=true;throw error;}
  // Once submitted, any uncertainty is reconciled under the same run ID.
  // Never regenerate a key, automatically retry, or infer failure from timeout.
  try{
    const {workspace,quote,spec}=snapshot;
    onDispatch?.();
    const operation=await request('/jobs',{key:run.id,quote:quote.token,spec,workspace});
    return {id:operation.jobId};
  }catch(error){
    if(['PLUS_QUOTE_EXPIRED','PLUS_PRICING_CHANGED','PLUS_INSUFFICIENT_CREDITS','PLUS_NEW_TASKS_PAUSED','PLUS_PERIOD_CHANGED_REVIEW_REQUIRED','PLUS_CONCURRENCY_LIMIT','PLUS_MEMBERSHIP_REQUIRED','PLUS_MEMBERSHIP_EXPIRED'].includes(error.code)){
      try{const closed=await request('/jobs/'+encodeURIComponent(run.id)+'/cancel',{});if(closed.status==='released'&&closed.settlement?.kind==='not_sent')error.beforeDispatch=true;}catch{/* Unknown cancellation is reconciled under the original operation key. */}
    }
    throw error;
  }
}

export function hostedTrialSettings(model,catalog,membership) {
  const provider=model.route?.provider || model.provider;
  const id=model.route?.modelId || model.modelId;
  if (!provider || !id || model.lifecycle!=='active' || membership?.status!=='active' ||
      membership.expiresAt*1000<=Date.now() || !managedTasksOpen(catalog) || !catalog.capabilities?.canExecute) return null;
  const tier=memberTier(membership,catalog);
  for (const role of ['image','text']) {
    const entry=poolEntries(catalog,role).find(m=>m.provider===provider && m.modelId===id && !m.retired &&
      catalog.modelPool?.[role]?.[m.key]?.available===true);
    if (!entry) continue;
    const settings={plusMode:'fast',[role==='image'?'plusImageModel':'plusMainModel']:entry.key};
    const run={path:'png',kind:'generate',input:{mode:'simple',settings:{simple:settings}}};
    try {
      plusRunSpec({run,body:{action:'createJob',numCandidates:1,maxCriticRounds:1,aspectRatio:'auto'},catalog,membership});
      return settings;
    } catch { /* Incompatible size, tier or tariff. Use the catalog instead. */ }
  }
  return null;
}
