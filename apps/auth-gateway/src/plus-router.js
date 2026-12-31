import { TIER_ENTITLEMENT_ERROR_CODE } from '../../../packages/api/src/entitlements.mjs';
import { resolveActiveTier, sendEntitlementError } from './entitlements.js';
import express from 'express';
import {refundRejection} from './payments/common.js';
const messages={PLUS_MEMBERSHIP_REQUIRED:'Plus 尚未生效或已到期',PLUS_INSUFFICIENT_CREDITS:'可用积分不足以预留本次调用',PLUS_CONCURRENCY_LIMIT:'已有任务正在执行或核对，请先处理该任务',PLUS_PAYMENT_NOT_CONFIGURED:'支付服务尚未配置',PLUS_PAYMENT_CHECK_UNKNOWN:'支付状态待确认，请稍后重新查询',PLUS_SUBMISSION_UNKNOWN:'提交结果待核对；积分保持预留，不会重复提交',PLUS_PRICING_NOT_VALIDATED:'正式积分规则尚未验证，暂不开放套餐执行',PLUS_QUOTE_EXPIRED:'积分报价已过期，请重新确认',PLUS_RESULT_PENDING:'任务结果待确认，请稍后查询'};
messages.PLUS_PAYMENT_PERIOD_REVIEW='支付平台返回的会员周期与月度套餐不符，已暂停使用并等待核对';
messages.PLUS_REFUND_PENDING='退款状态待核对，请先查询原退款号';
messages.PLUS_REFUND_RECONCILIATION_REQUIRED='请先核对仍在预留中的任务，再计算退款';
messages.PLUS_RATE_LIMIT='操作较频繁，请稍后再试';
messages.PLUS_NEW_TASKS_PAUSED='已暂停新任务，原任务仍可查询和结算';
Object.assign(messages,{PLUS_OPERATION_NOT_FOUND:'尚未查询到这次提交，可稍后查询或取消未接收提交',PLUS_EDIT_INSTRUCTION_TOO_LONG:'图片修改要求请控制在 2000 字符以内，尚未调用模型',PLUS_WORKSPACE_CHANGED:'任务已发生变化，请检查当前任务后重新确认',PLUS_CORE_NOT_PREPARED:'套餐模型服务尚未启用，未调用模型',PLUS_PRICING_CHANGED:'积分规则已更新，请重新确认',PLUS_INVALID_WORKSPACE_REQUEST:'本次输入不符合套餐接口要求，请检查材料与修改要求',PLUS_UNSUPPORTED_MODEL:'所选型号不在套餐模型池中',PLUS_MODEL_NOT_AVAILABLE:'当前套餐或积分规则尚未开放此型号',PLUS_MODEL_NOT_CONFIGURED:'所选型号的渠道尚未配置',PLUS_UNSUPPORTED_MODEL_DIMENSIONS:'所选型号不支持本次操作的清晰度，请调整清晰度',PLUS_DISPATCH_MAY_HAVE_OCCURRED:'此任务可能已发出，请查询原任务，不能直接释放积分'});
Object.assign(messages,{
  PROMPT_MODERATION_BLOCKED:'Please revise your prompt and try again. No credits were charged.',
  CREEM_CREDITS_REQUIRED:'Hosted generation is unavailable. No model was called.',
  CREEM_REVERSAL_PENDING:'Generation failed. Your credit reversal is pending confirmation.',
  CREEM_DEBIT_UNKNOWN:'No model was called. Your debit is pending confirmation. Do not resubmit this job.',
  CREEM_UPSTREAM_UNAVAILABLE:'The credits service is unavailable. Check your balance before trying again.',
  PROMPT_MODERATION_UNAVAILABLE:'We could not check your prompt. Please try again later. No credits were charged.',
  PLUS_OPTIMIZE_INVALID_INPUT:'请检查优化字段、字数和附件编号',
  PLUS_PATCH_INVALID_INPUT:'请检查 SVG、所选对象、修改要求、邻域坐标和 PNG 预览。',
  PLUS_PATCH_FAILED:'修改未通过验证，原图已保留。可在积分记录中查看结算结果。',
  PLUS_PATCH_RESULT_UNAVAILABLE:'本次修改已结算，结果缓存不可用。',
  PLUS_OPTIMIZE_FAILED:'本次优化未能生成可用文本，请在积分记录中查看结算结果',
  PLUS_OPTIMIZE_RESULT_UNAVAILABLE:'本次优化已结算，结果缓存不可用',
  MATERIAL_READ_ERROR:'无法完整读取所选附件，请检查文件归属、有效期和大小',
  PLUS_IDEMPOTENCY_CONFLICT:'操作编号已用于其他输入，请检查原操作',
  PLUS_EXECUTION_DISABLED:'套餐模型执行尚未启用',
  PLUS_OPERATION_CLOSED:'这次操作已关闭，请查询原操作记录',
});
Object.assign(messages,{
 PLUS_ADMISSION_BUSY:'队列已满，预留积分已释放，请稍后重试',
 PLUS_REFERENCE_REJECTED:'参考图或材料未通过校验，预留积分已释放',
 PLUS_ADMISSION_REJECTED:'任务未受理，预留积分已释放，请检查输入',
 PLUS_RECOVERY_UNAVAILABLE:'暂时无法恢复，请重新核对任务',
 PLUS_TERMS_REQUIRED:'请阅读并同意最新会员与退款条款',
 PLUS_PENDING_ORDER_CONFLICT:'请先在订单记录中核对已有订单',
 PLUS_REFUND_NOT_ELIGIBLE_NON_PAID:'本期没有可核实的实付金额，无法申请现金退款',
 PLUS_WECHAT_BINDING_REQUIRED:'未绑定该公众号，请使用微信扫码支付',
});
export function createPlusRouter({auth,service,adminService,config,frontendOrigins=[],isMaintenance=()=>false,isAllowed=()=>false}){
  const router=express.Router();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');if(!config?.enabled||!service)return res.status(404).json({code:'PLUS_DISABLED',error:'Plus 尚未开放'});next();});
  // Webhooks bypass cookie auth and JSON parsers, never signature verification.
  for(const provider of ['alipay','wechatpay']){
    router.post('/webhooks/'+provider,express.raw({type:'*/*',limit:'128kb',inflate:false}),async(req,res)=>{
      try{
        if(!Buffer.isBuffer(req.body))throw Error();
        await auth.plusOrders.webhook(provider,req.body,req.headers);
        if(provider==='alipay')return res.type('text/plain').send('success');
        return res.status(204).end();
      }catch(error){return res.status(error.status===400?400:503).send('failure');}
    });
  }
  router.use(async(req,res,next)=>{try{
    if(req.get('origin')&&!frontendOrigins.includes(req.get('origin')))return res.status(403).json({error:'请求来源不匹配'});
    const session=await auth.optionalSession(req),userId=String(session?.user?.id||'');
    const admin=Boolean(userId&&isAllowed(session.user));
    // Never fall back to charging a customer's wallet if the staff ledger is unavailable.
    if(admin && config.siteEdition==='global' && config.creem && !config.adminPilotPlan && !adminService)
      return res.status(503).json({code:'PLUS_EXECUTION_DISABLED',error:'Staff credits unavailable.'});
    const isPlusBetaUser=config.plusBetaUserIds?.has(userId)===true;
    const canManage=Boolean(userId&&(!config.adminOnly||admin||isPlusBetaUser));
    req.plusAccess={admin,canManage};
    req.managed = admin && adminService ? adminService : service;
    if(req.method==='GET'&&req.path==='/catalog'){
      if(userId&&req.get('X-Workspace-Account')&&req.get('X-Workspace-Account')!==userId)return res.status(409).json({error:'账号已切换，请刷新页面'});
      return res.json(await req.managed.catalog({...req.plusAccess,tier:await resolveActiveTier(auth,userId)}));
    }
    if(!userId)return res.status(401).json({error:'请先登录图研'});
    if(!canManage||(/^\/admin(?:\/|$)/i.test(req.path)&&!admin))return res.status(403).json({code:'PLUS_ADMIN_ONLY',error:'暂未向该账号开放'});
    if(req.get('X-Workspace-Account')!==userId)return res.status(409).json({error:'账号已切换，请刷新页面'});
    if(isMaintenance())return res.status(503).json({error:'服务维护中，请稍后再试'});
    req.plusUserId=userId;next();
  }catch(error){next(error);}});
  router.post('/patch',express.json({limit:'20mb'}));
  router.use(express.json({limit:'160kb'}));
  const route=(method,path,handler)=>router[method](path,async(req,res)=>{
    try {
      await req.managed.rateLimit?.(req.plusUserId,method==='post'?'write':'read');
      // A promotion must not dispatch an already admitted direct or Creem operation again.
      if (req.managed !== service && ['/jobs','/optimize','/patch','/jobs/:key','/jobs/:key/cancel','/jobs/:key/resume','/jobs/:key/finalize'].includes(path)) {
        const key = req.params.key ?? req.body?.key;
        if (typeof key === 'string' && await auth.plusStore.operation(req.plusUserId,key)) req.managed = service;
      }
      res.json(await handler(req));
    } catch(error) {
      if(error.code===TIER_ENTITLEMENT_ERROR_CODE)return sendEntitlementError(res,error);
      const candidate=error.code||error.message;
      const code=typeof candidate==='string'&&(/^PLUS_[A-Z_]+$/.test(candidate)||Object.hasOwn(messages,candidate))?candidate:'PLUS_REQUEST_FAILED';
      if(path==='/admin/refunds/approve'&&req.plusAccess.admin&&code==='PLUS_REFUND_PROVIDER_REJECTED'&&error.definiteRejection===true){
        const {providerSubCode,providerSubMsg}=refundRejection(error.providerSubCode);
        return res.status(409).json({code,error:providerSubMsg,providerSubCode,providerSubMsg});
      }
      if(error.retryAfterSeconds)res.set('Retry-After',String(error.retryAfterSeconds));
      res.status(error.status||503).json({code,error:messages[code]||'暂时无法完成，请保留当前任务并稍后查询'});
    }
  });
  const admin=(req,work)=>{
    if(!req.plusAccess.admin)throw Object.assign(Error('PLUS_ADMIN_ONLY'),{status:403});
    return work();
  };
  route('get','/admin/review-queue',req=>admin(req,()=>auth.plusOps.inspect(req.plusUserId,req.query.namespace,{details:true})));
  route('post','/admin/reconcile',req=>admin(req,()=>auth.plusOps.reconcile(req.plusUserId,req.body)));
  route('post','/admin/refunds/approve',req=>admin(req,()=>auth.plusOrders.refund({...req.body,actor:req.plusUserId})));
  route('post','/admin/pilot/end',req=>admin(req,()=>req.managed.endPilot(req.plusUserId)));
  route('post','/orders',req=>auth.plusOrders.create(req.plusUserId,req.body));
  route('get','/orders',req=>auth.plusOrders.list(req.plusUserId));
  route('get','/orders/:orderId',req=>auth.plusOrders.detail(req.plusUserId,req.params.orderId));
  route('post','/orders/:orderId/sync',req=>auth.plusOrders.sync(req.plusUserId,req.params.orderId));
  route('post','/jobs/:key/resume',req=>req.managed.recover(req.plusUserId,req.params.key));
  route('post','/jobs/:key/finalize',req=>req.managed.recover(req.plusUserId,req.params.key,true));
  route('get','/account',req=>req.managed.status(req.plusUserId));
  route('get','/plans',async req=>req.managed.catalog({...req.plusAccess,tier:await resolveActiveTier(auth,req.plusUserId)}));
  route('get',['/status','/summary'],req=>req.managed.status(req.plusUserId));
  route('get','/ledger',req=>req.managed.history(req.plusUserId,req.query.cursor));
  route('post','/membership/check',req=>req.managed.check(req.plusUserId,{planId:req.body?.planId}));
  route('post','/optimize',req=>req.managed.optimize(req.plusUserId,req.body));
  route('post','/patch',req=>req.managed.patch(req.plusUserId,req.body));
  route('post','/quote',req=>req.managed.quote(req.plusUserId,req.body));
  route('post','/refund/request',req=>service.requestRefund(req.plusUserId));
  route('post','/jobs',req=>req.managed.submit(req.plusUserId,req.body));
  route('get','/jobs/:key',req=>req.managed.poll(req.plusUserId,req.params.key));
  route('post','/jobs/:key/cancel',req=>req.managed.cancelUnsent(req.plusUserId,req.params.key));
  return router;
}
