import {
  activeSubscriptionTier, assertManagedTaskEntitlement, ENTITLEMENT_CONTRACT_VERSION,
  ENTITLEMENT_TIERS, RECOMMENDED_SUBSCRIPTION_TIER,
} from '../../../packages/api/src/entitlements.mjs';
import { GLOBAL_PLANS } from '../../../packages/api/src/plus-global.mjs';
import { tierFields } from './entitlements.js';
import {CN_TERMS_VERSION,TERMS_VERSION} from './payments/common.js';
import {screenRequest,withTemplatePrompt} from './creem-moderation.js';
import {plusPatchRequest,patchOutput,PATCH_INPUT_FIELDS} from '../../../packages/api/src/plus-patch.mjs';
import {plusVectorStrategyHash} from '../../../packages/api/src/plus-vector.mjs';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {CN_TIER_ORDER,CN_PRICING_VERSION,matchesPlusModelPricing,PLUS_MODEL_POOL,SUBSCRIPTION_PLANS,plusPlansForPricing,SUBSCRIPTION_TIER_ORDER,PLUS_PRODUCT,PLUS_PRESET_VERSION,plusSimulationQuote,plusOptimizeSpec,plusTaskSpec} from '../../../packages/api/src/plus.mjs';
import {optimizeInputLimits,plusOptimizeRequest,plusWorkspaceRequest} from '../../../packages/api/src/plus-request.mjs';
import {assertPlusPricingEdition,isPlusModelEnabled,plusOptimizeQuote,plusPreparedQuote} from './plus-pricing.js';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function createPlusService({config,store,payment,secret,executor,creditsService,now=()=>Date.now()}){
  assertPlusPricingEdition(config.pricing,config.siteEdition);
  const domestic=config.siteEdition==='cn';
  const globalSite=config.siteEdition==='global';
  // Only the derived, server-routed staff service uses local credits on Global.
  // A missing wallet or an explicitly configured pilot is not an exemption.
  const globalAdmin=globalSite && config.isolatedAdminExecution===true && !config.creem &&
    config.adminOnly===true && config.adminPilotPlan==='ultra' && config.newPurchasesEnabled===false;
  const remote=globalSite&&config.creem ? creditsService : undefined;
  const walletOnly=remote&&!config.adminPilotPlan;
  const spendKey=key=>config.adminPilotPlan?'pilot:'+config.adminPilotPlan+':'+key:key;
  const summary=user=>walletOnly?remote.membership(user):store.summary(user);
  async function debit(user,key,amount,moderation){
    if(!globalSite||globalAdmin||config.executionMode==='simulation')return;
    try{
      if(!remote)throw fail('CREEM_CREDITS_REQUIRED',503);
      await remote.debit(user,spendKey(key),amount,moderation);
    }catch(error){
      // No model was submitted. An uncertain debit is reconciled from creemSpends.
      throw Object.assign(error,{confirmedNotSent:true,debitFailed:true});
    }
  }
  async function release(user,key,error){
    if(error.code==='CREEM_DEBIT_UNKNOWN'){
      await store.markUnknown(user,key);
      return;
    }
    if(remote&&!error.debitFailed)await remote.reverse(user,spendKey(key));
    await store.settle(user,key,{kind:'unbilled',evidenceId:'core-confirmed-not-sent'});
  }
  const activeCnVersion=()=>config.pricing?.version || CN_PRICING_VERSION;
  const currentVersion=()=>domestic?activeCnVersion():config.pricing?.version;
  const quoteVersion=quote=>domestic && quote.simulation ? activeCnVersion() : quote.pricingVersion;
  const sign=value=>createHmac('sha256',secret).update('tuyan-plus-quote-v1\0'+value).digest('base64url');
  async function check(user,{exposePurchase=true,planId:requestedPlan}={}){
    if(config.creem&&!remote)throw fail('CREEM_CREDITS_REQUIRED',503);
    if(walletOnly)return {membership:await summary(user),checkedAt:now(),purchasePaused:!config.creem.checkoutEnabled};
    const current=await store.summary(user);
    const planId=requestedPlan===undefined?(current.planId && current.planId!=='free'?current.planId:'plus'):requestedPlan;
    if(typeof planId!=='string'||!Object.hasOwn(SUBSCRIPTION_PLANS,planId)||!SUBSCRIPTION_PLANS[planId].managedExecution)throw fail('PLUS_INVALID_TIER',400);
    const differentCyclePlan=current.cycleId && current.planId!==planId;
    if(config.enabledProviders?.length)return {membership:current,checkedAt:now(),
      purchaseBlocked:!await store.canCreateOrder(user),purchasePaused:!config.newPurchasesEnabled};
    const eventAt=now();
    let access;try{access={eventAt,...await payment.access(user,{planId}),...(config.adminPilotPlan?{grantSource:'admin_pilot',paidFen:0}:{})};}catch(error){if(!differentCyclePlan&&error.code==='PLUS_PAYMENT_PERIOD_REVIEW'&&error.observedPeriod)await store.flagPeriodReview(user,error.observedPeriod);throw error;}
    // A negative SKU-specific response cannot revoke a different cycle.
    const membership=differentCyclePlan&&access.access==='purchase_required'?current:await store.reconcile(user,access);
    // Explicit Creem-backed pilots also enforce the remote spending cap.
    if(remote)membership.available=Math.min(membership.available,(await remote.membership(user)).available);
    // Never offer another payment while the previous local cycle is unresolved.
    // Watcha entitlements still require an independent billing period.
    const purchaseBlocked=access.access==='purchase_required'&&Boolean(membership.cycleId)&&
      (membership.held!==0||!(membership.status==='expired'||membership.status==='refunded'&&membership.expiresAt*1000<=now()));
    const showPurchase=planId==='plus'&&SUBSCRIPTION_PLANS[planId].sellable&&SUBSCRIPTION_PLANS[access.planId??planId]?.sellable&&exposePurchase&&access.purchaseUrl&&config.newPurchasesEnabled===true&&!purchaseBlocked;
    if(showPurchase)await store.noteCheckout?.(user,planId);
    return {membership,...(showPurchase?{purchaseUrl:access.purchaseUrl}:{}),purchaseBlocked,purchasePaused:access.access==='purchase_required'&&config.newPurchasesEnabled!==true,checkedAt:now()};
  }
  function modelStatus(entry){
    const simulation=config.executionMode==='simulation';
    // During a rolling upgrade the loaded pricing file can still enable a retired model.
    if(domestic&&!matchesPlusModelPricing(entry.key,activeCnVersion()))return {enabled:false,available:false};
    const enabled=simulation ? domestic || entry.retired!==true : Boolean(config.pricing && isPlusModelEnabled(config.pricing,entry.key));
    const keys=config.providerApiKeys ?? {bailian:config.bailianApiKey};
    const available=config.enabled!==false && config.newTasksEnabled===true && enabled && (simulation||Boolean(config.modelExecutionEnabled && keys[entry.provider]?.trim()));
    return {enabled,available};
  }
  // Admission only. Polling, replay and settlement must honor already reserved operations.
  function checkAdmission(spec, membership, workspace) {
    const tier = activeSubscriptionTier(membership, now());
    if (tier === 'free') throw fail('PLUS_MEMBERSHIP_REQUIRED', 403);
    assertManagedTaskEntitlement(tier, spec, workspace?.request, { siteEdition: config.siteEdition });
    const plan=SUBSCRIPTION_PLANS[tier];
    if(!plan?.managedExecution)throw fail('PLUS_MODEL_NOT_AVAILABLE',403);
    for(const entry of [PLUS_MODEL_POOL.text[spec.mainModel],...(spec.imageModel?[PLUS_MODEL_POOL.image[spec.imageModel]]:[])]){
      if(SUBSCRIPTION_TIER_ORDER.indexOf(tier)<SUBSCRIPTION_TIER_ORDER.indexOf(entry.minTier)||!modelStatus(entry).available)throw fail('PLUS_MODEL_NOT_AVAILABLE');
    }
  }
  function catalogModelPool(){
    return Object.fromEntries(Object.entries(PLUS_MODEL_POOL).map(([role,entries])=>[role,
      Object.fromEntries(Object.entries(entries).flatMap(([key,entry])=>{
        const status=modelStatus(entry);
        if(domestic&&!matchesPlusModelPricing(key,activeCnVersion()))return [];
        if(entry.retired===true && !status.available)return [];
        return [[key,{...(role==='image'?{generateOnly:false,supportsMask:false}:{}),...entry,...status}]];
      }))]));
  }
  async function quote(user,input){
    if(globalSite)input={...input,workspace:withTemplatePrompt(input.workspace)};
    if(config.newTasksEnabled!==true)throw fail('PLUS_NEW_TASKS_PAUSED',503);
    if(config.executionMode!=='simulation'&&!(config.executionMode==='managed'&&config.modelExecutionEnabled&&config.pricing))throw fail('PLUS_PRICING_NOT_VALIDATED',503);
    const {membership}=await check(user,{exposePurchase:false});
    if(membership.status!=='active')throw fail('PLUS_MEMBERSHIP_REQUIRED',403);
    input={...input,tier:membership.planId??'plus'};
    const pricingVersion=currentVersion();
    const workspace=plusWorkspaceRequest(input.workspace,input,pricingVersion);
    if(!workspace&&(config.executionMode==='managed'||input.plusVectorStrategyVersion!==undefined))throw fail('PLUS_WORKSPACE_REQUIRED',400);
    const price=config.executionMode==='simulation'?plusSimulationQuote(input,pricingVersion):plusPreparedQuote(input,config.pricing);
    checkAdmission(price,membership,workspace);
    if(price.credits>membership.available)throw fail('PLUS_INSUFFICIENT_CREDITS');
    const vector=price.plusVectorStrategyVersion?{plusVectorStrategyHash:plusVectorStrategyHash(workspace.request)}:{};
    const data={user:String(user),environment:config.environment,entitlementId:config.entitlementId,cycleId:membership.cycleId,planId:membership.planId??'plus',...price,...vector,workspaceHash:hash(workspace),pricingHash:price.simulation?null:hash(config.pricing),expiresAt:now()+120000};
    const encoded=Buffer.from(JSON.stringify(data)).toString('base64url');
    return {spec:plusTaskSpec(price,pricingVersion),credits:price.credits,pricingVersion:price.pricingVersion,simulation:price.simulation,expiresAt:data.expiresAt,token:encoded+'.'+sign(encoded)};
  }
  function verify(user,token,input){
    if(typeof token!=='string'||token.length>4096)throw fail('PLUS_INVALID_QUOTE',400);
    const [encoded,signature,...rest]=token.split('.'),expected=Buffer.from(sign(encoded||'')),actual=Buffer.from(signature||'');
    if(rest.length||expected.length!==actual.length||!timingSafeEqual(expected,actual))throw fail('PLUS_INVALID_QUOTE',400);
    let quote;try{quote=JSON.parse(Buffer.from(encoded,'base64url'));}catch{throw fail('PLUS_INVALID_QUOTE',400);}
    if(input.tier!==undefined&&input.tier!==(quote.planId??'plus'))throw fail('PLUS_QUOTE_MISMATCH');
    // A preset may change without a new tariff. An omitted PNG model must
    // still replay the signed choice. Explicit mismatches remain invalid.
    input={...input,tier:quote.planId??'plus'};
    if(input.imageModel===undefined)input.imageModel=quote.imageModel;
    const version=quoteVersion(quote);
    const workspace=plusWorkspaceRequest(input.workspace,input,version);
    if(quote.plusVectorStrategyVersion&&(!workspace||quote.plusVectorStrategyHash!==plusVectorStrategyHash(workspace.request)))throw fail('PLUS_QUOTE_MISMATCH');
    const normalized=plusTaskSpec(input,version);
    if(quote.user!==String(user)||quote.environment!==config.environment||quote.entitlementId!==config.entitlementId||quote.simulation!==(config.executionMode==='simulation')||quote.workspaceHash!==hash(workspace)||JSON.stringify(plusTaskSpec(quote,version))!==JSON.stringify(normalized))throw fail('PLUS_QUOTE_MISMATCH');
    return {quoted:quote,normalized};
  }
  async function settleJob(user,key,operation,job){
    // An audited terminal ledger is final; later result reads must not replace
    // its evidence or charge it again (especially after manual reconciliation).
    if(['settled','released'].includes(operation.status))return {operation,job};
    if(job.recovery?.canResume===true){
      if(!operation.canResume)await store.setPaused(user,key);
      return {operation:await store.operation(user,key),job};
    }
    if(remote && (job.status==='failed'||job.billing==='confirmed_unbilled') && job.businessCode!=='PLUS_RESULT_PENDING'){
      // A failed generation is reversed in full even when the model provider
      // reported partial usage. A failed reversal must never look like a refund.
      await remote.reverse(user,spendKey(key));
      await store.settle(user,key,{kind:'unbilled',evidenceId:operation.jobId});
      return {operation:await store.operation(user,key),job};
    }
    if(job.status==='completed'&&['confirmed_usage','simulation_usage'].includes(job.billing)&&Number.isSafeInteger(job.actualCredits)){
      if(job.billing==='simulation_usage'&&config.executionMode!=='simulation')throw fail('PLUS_INVALID_SETTLEMENT',503);
      await store.settle(user,key,{kind:'success',actualCredits:walletOnly?operation.credits:job.actualCredits,evidenceId:operation.jobId,...(job.modelCostMicros===undefined?{}:{modelCostMicros:job.modelCostMicros,tariffVersion:job.tariffVersion})});
      operation=await store.operation(user,key);
    }else if(job.status==='failed'&&job.billing==='confirmed_usage'&&Number.isSafeInteger(job.actualCredits)){
      await store.settle(user,key,{kind:'partial_failure',actualCredits:job.actualCredits,evidenceId:operation.jobId,...(job.modelCostMicros===undefined?{}:{modelCostMicros:job.modelCostMicros,tariffVersion:job.tariffVersion})});operation=await store.operation(user,key);
    }else if(['failed','completed'].includes(job.status)&&job.billing==='confirmed_unbilled'){
      await store.settle(user,key,{kind:'unbilled',evidenceId:operation.jobId});operation=await store.operation(user,key);
    }else if(['failed','completed'].includes(job.status)&&operation.status!=='unknown'){await store.markUnknown(user,key);operation=await store.operation(user,key);}
    return {operation,job};
  }
  async function poll(user,key){
    let operation=await store.operation(user,key);
    if(!operation)throw fail('PLUS_OPERATION_NOT_FOUND',404);
    // A confirmed admission rejection has no Core job to poll. Resume only
    // a reversal already requested against a known transaction.
    if(!operation.jobId&&['submitting','unknown'].includes(operation.status)&&await remote?.reversalStarted?.(user,spendKey(key))){
      await release(user,key,{});
      return {operation:await store.operation(user,key)};
    }
    if(['optimize','patch'].includes(operation.spec?.kind) && (operation.pricingVersion==='simulation-only-v1')!==(config.executionMode==='simulation'))throw fail('PLUS_RESULT_PENDING',503);
    if(!operation.jobId&&executor?.find&&(operation.dispatchedAt||['submitting','unknown'].includes(operation.status))){const found=await executor.find({userId:String(user),operationKey:key,spec:operation.spec});if(found){await store.acceptJob(user,key,found);operation=await store.operation(user,key);}}
    if(!operation.jobId||!executor)return {operation};
    const privateOperation=store.execution?await store.execution(user,key):operation;
    // Only the original server-recorded job may be queried. There is no
    // public endpoint accepting claimed usage, refund proof or a job result.
    let job;try{job=await executor.get({userId:String(user),id:operation.jobId,spec:operation.spec,credits:operation.credits,pricing:privateOperation.pricing,operationKey:key});}catch{throw fail('PLUS_RESULT_PENDING',503);}
    return settleJob(user,key,operation,job);
  }
  async function singleStepResult(user,request,{operation,job}){
    const patch=operation.spec?.kind==='patch';
    if(operation.status==='unknown')throw fail('PLUS_SUBMISSION_UNKNOWN',503);
    if(!['released','settled'].includes(operation.status))throw fail('PLUS_RESULT_PENDING',409);
    if(operation.settlement?.kind!=='success')throw fail(job?.businessCode??(patch?'PLUS_PATCH_FAILED':'PLUS_OPTIMIZE_FAILED'),job?.errorStatus??409);
    if(patch){
      const output=job?.simulation
        ?{mode:'simulation',patchedIds:[],summary:'模拟结算，未调用模型，原图未修改。'}
        :job&&patchOutput(job);
      if(!output)throw fail('PLUS_PATCH_RESULT_UNAVAILABLE',409);
      return {code:0,...output,actualCredits:operation.settlement.actualCredits,membership:await summary(user),simulation:Boolean(job.simulation)};
    }
    const output=job?.simulation?simulateOptimization(request):job;
    if(!output?.optimizedText||output.target!==request.target)throw fail('PLUS_OPTIMIZE_RESULT_UNAVAILABLE',409);
    return {target:output.target,optimizedText:output.optimizedText,materialWarnings:output.materialWarnings,
      actualCredits:operation.settlement.actualCredits,membership:await summary(user),simulation:job.simulation};
  }
  async function singleStep(user,payload,kind){
    const patch=kind==='patch';
    const specFor=(tier,version)=>({...plusOptimizeSpec({tier,mode,mainModel},version),kind});
    const {key,mode,mainModel}=payload??{};
    if(typeof key!=='string'||!/^[A-Za-z0-9._:-]{3,160}$/.test(key))throw fail(patch?'PLUS_PATCH_INVALID_INPUT':'PLUS_OPTIMIZE_INVALID_INPUT',400);
    if(patch&&Object.keys(payload).some(k=>!['key','mode','mainModel',...PATCH_INPUT_FIELDS].includes(k)))throw fail('PLUS_PATCH_INVALID_INPUT',400);
    const request=patch?plusPatchRequest(payload):plusOptimizeRequest(payload);
    const simulation=config.executionMode==='simulation';
    const old=await store.operation(user,key);
    if(old){
      if(old.spec?.kind!==kind)throw fail('PLUS_IDEMPOTENCY_CONFLICT');
      const spec=specFor(old.planId,old.pricingVersion);
      if((await store.execution(user,key)).fingerprint!==hash({spec,request}))throw fail('PLUS_IDEMPOTENCY_CONFLICT');
      return singleStepResult(user,request,await poll(user,key));
    }
    if(config.newTasksEnabled!==true)throw fail('PLUS_NEW_TASKS_PAUSED',503);
    if(!simulation && !(config.executionMode==='managed' && config.modelExecutionEnabled && config.pricing && executor?.optimize))
      throw fail('PLUS_EXECUTION_DISABLED',503);
    const {membership}=await check(user,{exposePurchase:false});
    if(membership.status!=='active')throw fail('PLUS_MEMBERSHIP_REQUIRED',403);
    const spec=specFor(membership.planId,currentVersion());
    checkAdmission(spec,membership);
    const pricing=simulation?undefined:config.pricing;
    const {credits,limits,maxCostMicros}=simulation?{credits:1}:plusOptimizeQuote(spec,request,pricing);
    if(credits>membership.available)throw fail('PLUS_INSUFFICIENT_CREDITS');
    const userId=String(user);
    if(!simulation){
      if(typeof executor.preflight!=='function')throw fail('PLUS_CORE_NOT_PREPARED',503);
      await executor.preflight({userId,spec,pricing});
    }
    const moderation=await screenRequest(config,userId,{...request,action:patch?'patchSvgElements':'optimizeInputs'},key);
    const reservation=await store.reserve(user,{key,expectedCycleId:membership.cycleId,planId:spec.tier,moderation,
      fingerprint:hash({spec,request}),credits,pricingVersion:pricing?.version??'simulation-only-v1',spec,pricing});
    if(!reservation.created)return singleStepResult(user,request,await poll(user,key));
    let dispatched=false,job;
    try {
      dispatched=await store.claimDispatch(user,key);
      if(!dispatched)throw fail('PLUS_OPERATION_CLOSED');
      await debit(user,key,credits,moderation);
      job=simulation?{id:'plus-sim-'+hash([userId,key]),status:'completed',simulation:true,billing:'simulation_usage',actualCredits:1}
        :await executor.optimize({userId,operationKey:key,spec,request,credits,limits,maxCostMicros,pricing});
      await store.acceptJob(user,key,job.id);
    }catch(error){
      if(!dispatched){
        if((await store.operation(user,key))?.status==='reserved')await store.settle(user,key,{kind:'not_sent',evidenceId:'admission-not-sent'});
      }
      else if(error.confirmedNotSent)await release(user,key,error);
      else {await store.markUnknown(user,key);throw fail('PLUS_SUBMISSION_UNKNOWN',503);}
      throw error;
    }
    const settled=await settleJob(user,key,await store.operation(user,key),job);
    return singleStepResult(user,request,settled);
  }
  function catalog({canManage=false,admin=false,tier='free'}={}){
    if(globalAdmin && admin) tier='ultra';
    const enabledProviders=config.enabledProviders||[];
    const capabilities={canView:true,canManage,canInspectAdmin:admin,canPurchase:canManage&&config.newPurchasesEnabled===true&&(globalSite?config.creem?.checkoutEnabled===true:enabledProviders.length>0),
      canExecute:canManage&&config.newTasksEnabled===true&&(config.modelExecutionEnabled===true||config.executionMode==='simulation'),
      ...(globalSite ? {creemCheckout:Boolean(config.creem?.checkoutEnabled),creemPortal:Boolean(config.creem),
        currency:'USD',billingCycle:'monthly_auto_renew'} : {enabledProviders,jsapi:config.direct?.wechatpay?.jsapi===true})};
    const tierOrder=domestic?CN_TIER_ORDER:SUBSCRIPTION_TIER_ORDER;
    const pricingVersion=currentVersion();
    const tariffPlans=plusPlansForPricing(pricingVersion);
    // The CN pilot needs its non-sellable Ultra plan, but never a storefront entry.
    const plans=domestic && admin && config.adminPilotPlan==='ultra' ? tariffPlans
      : Object.fromEntries(tierOrder.map(id=>[id,globalSite
        ? {...GLOBAL_PLANS[id],presets:tariffPlans[id].presets} : tariffPlans[id]]));
    return {tier,pricingVersion,entitlementContractVersion:ENTITLEMENT_CONTRACT_VERSION,
      recommendedTier:RECOMMENDED_SUBSCRIPTION_TIER,entitlements:ENTITLEMENT_TIERS,
      termsVersion:domestic?CN_TERMS_VERSION:TERMS_VERSION,capabilities,adminPilot:admin&&Boolean(config.adminPilotPlan),plans,tierOrder,modelPool:catalogModelPool(),enabled:config.enabled,environment:config.environment,executionMode:config.executionMode,paymentConfigured:config.paymentConfigured,newPurchasesEnabled:config.newPurchasesEnabled===true,newTasksEnabled:config.newTasksEnabled===true,product:domestic||globalSite?plans.plus:PLUS_PRODUCT,presets:Object.fromEntries(tierOrder.filter(tier=>plans[tier].managedExecution).map(tier=>[tier,plans[tier].presets])),presetVersion:PLUS_PRESET_VERSION,imageModel:plans.plus.presets.fast.imageModel,paidExecutionEnabled:config.modelExecutionEnabled===true};
  }
  return {
    catalog,
    rateLimit:(user,bucket)=>store.consumeRequest(user,bucket),
    check,
    async status(user){
      const page=await store.history(user);
      const membership=walletOnly ? await remote.membership(user,{readOnly:true}) : await summary(user);
      const staff=globalAdmin && catalog({admin:true,canManage:true});
      return {...tierFields(globalAdmin || (domestic && config.adminPilotPlan==='ultra') ? 'ultra' : activeSubscriptionTier(membership, now())),
        ...(staff && {adminPilot:staff.adminPilot,capabilities:staff.capabilities,modelPool:staff.modelPool}),
        membership,ledger:page.entries,
        ledgerNextCursor:page.nextCursor,checkoutPending:await store.checkoutPending(user),pending:await store.pending(user)};
    },
    async recover(user,key,finalize=false){
      if(!finalize&&!config.newTasksEnabled)throw fail('PLUS_NEW_TASKS_PAUSED',503);
      const op=await store.execution(user,key);
      if(!op.jobId||!['unknown','running'].includes(op.status)||!executor?.recover)throw fail('PLUS_RECOVERY_UNAVAILABLE');
      // A legacy operation has no stored prompt to screen on resume. Finalization never generates.
      if(!finalize&&(globalSite||config.moderatePrompt)&&config.executionMode==='managed'&&
        (!op.moderationId||op.moderationDecision!=='allow'))throw fail('PROMPT_MODERATION_UNAVAILABLE',503);
      if(!finalize&&globalSite){
        if(!remote && !globalAdmin)throw fail('CREEM_CREDITS_REQUIRED',503);
        await screenRequest(config,user,{action:'providerResume'},key);
      }
      await executor.recover({userId:String(user),operationKey:key,jobId:op.jobId,finalize});
      await store.acceptJob(user,key,op.jobId);
      return poll(user,key);
    },
    async endPilot(user){if(!config.adminPilotPlan)throw fail('PLUS_PILOT_REQUIRED',403);return store.endPilot(user);},
    history:(user,cursor)=>store.history(user,{cursor}),
    quote,
    async requestRefund(user){return {...await store.requestRefund(user),moneyRefunded:false,processing:'manual'};},
    async cancelUnsent(user,key){await store.cancelUnclaimed(user,key);return store.operation(user,key);},
    async submit(user,{key,quote:token,spec,workspace:inputWorkspace}){
      if(globalSite)inputWorkspace=withTemplatePrompt(inputWorkspace);
      if(!['simulation','managed'].includes(config.executionMode)||!executor)throw fail('PLUS_EXECUTION_DISABLED',503);
      const {quoted,normalized}=verify(user,token,{...spec,workspace:inputWorkspace});
      const workspace=plusWorkspaceRequest(inputWorkspace,normalized,quoteVersion(quoted));
      if(workspace&&workspace.runId!==key)throw fail('PLUS_OPERATION_BINDING_MISMATCH',400);
      const old=await store.operation(user,key);
      const pricing=quoted.simulation?undefined:structuredClone(config.pricing);
      if(!old&&config.newTasksEnabled!==true)throw fail('PLUS_NEW_TASKS_PAUSED',409);
      const legacyReplay=Boolean(old && !old.spec?.mainModel && !quoted.mainModel);
      if(!quoted.mainModel && !legacyReplay)throw fail('PLUS_QUOTE_MISMATCH');
      const {tier,...v2Spec}=normalized;
      const {mainModel,imageModel,...legacySpec}=v2Spec;
      const fingerprint=hash({spec:legacyReplay?legacySpec:quoted.tier===undefined?v2Spec:normalized,...(legacyReplay?{}:{planId:quoted.planId}),credits:quoted.credits,pricingVersion:quoted.pricingVersion,cycleId:quoted.cycleId,workspaceHash:quoted.workspaceHash,pricingHash:quoted.pricingHash,
        ...(quoted.plusVectorStrategyVersion?{plusVectorStrategyHash:quoted.plusVectorStrategyHash}:{})});
      let moderation;
      if(!old){
        if(!quoted.simulation&&(!config.modelExecutionEnabled||quoted.pricingHash!==hash(pricing)))throw fail('PLUS_PRICING_CHANGED');
        if(quoted.expiresAt<=now())throw fail('PLUS_QUOTE_EXPIRED');
        if(normalized.plusVectorStrategyVersion){
          const verified={...normalized,workspace};
          const cap=quoted.simulation?plusSimulationQuote(verified,quoteVersion(quoted)):plusPreparedQuote(verified,pricing);
          if(cap.credits!==quoted.credits||cap.pricingVersion!==quoted.pricingVersion||
            plusVectorStrategyHash(workspace.request)!==quoted.plusVectorStrategyHash)throw fail('PLUS_QUOTE_MISMATCH');
        }
        const {membership}=await check(user,{exposePurchase:false});
        if((membership.planId??'plus')!==quoted.planId||membership.cycleId!==quoted.cycleId||membership.status!=='active')throw fail('PLUS_PERIOD_CHANGED_REVIEW_REQUIRED');
        checkAdmission(normalized,membership,workspace);
        if(globalSite||config.moderatePrompt){
          if(quoted.credits>membership.available)throw fail('PLUS_INSUFFICIENT_CREDITS');
          moderation=await screenRequest(config,user,workspace?.request??{action:'createJob'},key);
          if(quoted.expiresAt<=now())throw fail('PLUS_QUOTE_EXPIRED');
        }
      }
      const reservation=await store.reserve(user,{key,expectedCycleId:quoted.cycleId,planId:quoted.planId,fingerprint,credits:quoted.credits,pricingVersion:quoted.pricingVersion,spec:normalized,workspace,moderation,...(!quoted.simulation?{pricing}:{})});
      // Existing reservation/submission is queried; never resubmitted, even if
      // the first worker crashed before it could persist a returned job ID.
      if(!reservation.created)return store.operation(user,key);
      let dispatched=false;
      try{
        await executor.preflight?.({userId:String(user),workspace,spec:normalized,pricing});
        dispatched=await store.claimDispatch(user,key);if(!dispatched)return store.operation(user,key);
        await debit(user,key,quoted.credits,moderation);
        const result=await executor.submit({userId:String(user),operationKey:key,spec:normalized,preset:plusPlansForPricing(quoteVersion(quoted))[normalized.tier].presets[normalized.mode],presetVersion:PLUS_PRESET_VERSION,workspace,credits:quoted.credits,pricing});
        await store.acceptJob(user,key,result.id);
      }catch(error){
        if(dispatched&&error.confirmedNotSent)await release(user,key,error);
        else if(dispatched)await store.markUnknown(user,key);
        else await store.settle(user,key,{kind:'not_sent',evidenceId:'admission-not-sent'});
        throw fail(dispatched&&!error.confirmedNotSent?'PLUS_SUBMISSION_UNKNOWN':error.code||'PLUS_EXECUTION_DISABLED',dispatched&&!error.confirmedNotSent?503:error.status||409);
      }
      return store.operation(user,key);
    },
    poll,
    optimize:(user,payload)=>singleStep(user,payload,'optimize'),
    patch:(user,payload)=>singleStep(user,payload,'patch'),
  };
}

// Local preparation executor. No provider key, transport or model API exists
// here. Real execution requires a separate, calibrated adapter and review gate.
export function createPlusSimulationExecutor(){return {
  async submit({userId,operationKey}){return {id:'plus-sim-'+hash([userId,operationKey])};},
  async find({userId,operationKey,spec}){return ['optimize','patch'].includes(spec.kind)?'plus-sim-'+hash([userId,operationKey]):null;},
  async get({id,spec}){
    if(['optimize','patch'].includes(spec.kind))return {id,status:'completed',simulation:true,billing:'simulation_usage',actualCredits:1};
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640"><rect width="960" height="640" fill="#f4f7f5"/><rect x="160" y="200" width="220" height="140" rx="24" fill="#dce9df"/><path d="M400 270H550" stroke="#31533e" stroke-width="6"/><rect x="580" y="200" width="220" height="140" rx="24" fill="#c0d7c6"/><text x="480" y="440" text-anchor="middle" font-size="28" font-family="sans-serif" fill="#31533e">LOCAL SIMULATION — NO MODEL CALL</text></svg>';
    const png=spec.path==='png'?(await (await import('sharp')).default(Buffer.from(svg)).png().toBuffer()).toString('base64'):'';
    return {id,status:'completed',simulation:true,billing:'simulation_usage',actualCredits:plusSimulationQuote(spec).credits,result_images:Array.from({length:spec.candidates},(_,i)=>({candidate_id:i+1,filename:`simulation-${i+1}.${spec.path}`,mime_type:spec.path==='svg'?'image/svg+xml':'image/png',url:spec.path==='svg'?'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'):'data:image/png;base64,'+png,review:'本地模拟，未调用模型'}))};
  },
};}

function simulateOptimization({target,inputs}){
  const examples={methodContent:'按实验顺序整理研究方法。',caption:'概括图中的主要流程。',negativePrompt:'避免遮挡标注。',editInstruction:'按所列要求修改图像。'};
  return {target,optimizedText:('模拟优化：'+(inputs[target]?.trim()||examples[target])).slice(0, optimizeInputLimits[target]),materialWarnings:[]};
}
