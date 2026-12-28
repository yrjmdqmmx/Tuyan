import {createHash,randomUUID} from 'node:crypto';
import {CN_PLANS,SUBSCRIPTION_PLANS} from '../../../packages/api/src/plus.mjs';
import {GLOBAL_PLANS} from '../../../packages/api/src/plus-global.mjs';
import {plusRefundFen} from '../../../packages/api/src/plus-metering.mjs';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const settledDirectRefund=cycle=>cycle?.status==='refunded'&&cycle.grantSource==='direct_payment'&&
  cycle.held===0&&cycle.available===0;
function allowsDirectPurchase(cycle,time) {
  if(!cycle)return true;
  if(cycle.held!==0)return false;
  if(cycle.status==='refunded')return settledDirectRefund(cycle);
  return ['expired','inactive'].includes(cycle.status)||cycle.status==='active'&&cycle.expiresAt*1000<=time;
}
function managedPlan(planId, siteEdition) {
  if (typeof planId!=='string'||!Object.hasOwn(SUBSCRIPTION_PLANS,planId)||!SUBSCRIPTION_PLANS[planId].managedExecution)throw fail('PLUS_INVALID_TIER',400);
  return siteEdition==='cn' && CN_PLANS[planId] || SUBSCRIPTION_PLANS[planId];
}
export const PLUS_MUTATIONS=['endPilot','setPaused','reconcile','flagPeriodReview','reserve','claimDispatch','acceptJob','markUnknown','settle','requestRefund','refundConfirmed','cancelUnclaimed','manualSettle','noteCheckout','clearCheckout','confirmPeriod','recordReconciliationAttempt'];

// Every mutation must run through accountWorkspaceStore / Mongo transactions.
// Financial collections are intentionally excluded from task hard-deletion.
export function createPlusStore({db,assertActive,siteEdition,namespace='sandbox:unconfigured',now=()=>Date.now()}){
  const creem=siteEdition==='global'&&namespace.startsWith('creem:');
  const accounts=db.collection('plusAccounts'),cycles=db.collection('plusCycles'),operations=db.collection('plusOperations'),ledger=db.collection('plusLedger');
  const accountId=user=>digest(namespace,String(user));
  const operationId=(user,key)=>digest(namespace,String(user),key);
  const audit=async(user,cycle,id,kind,availableDelta,heldDelta,extra={})=>ledger.insertOne({_id:id,userId:String(user),namespace,cycleId:cycle,kind,availableDelta,heldDelta,at:now(),...extra});
  async function current(user){const account=await accounts.findOne({_id:accountId(user)});return account?cycles.findOne({_id:account.cycleId}):null;}
  function publicCycle(c){
    if(!c)return {planId:'free',status:'inactive',available:0,held:0,spent:0};
    const status=c.status==='active'&&c.expiresAt*1000<=now()?'expired':c.status;
    return {cycleId:c._id,grantedCredits:c.grantedCredits,grantSource:c.grantSource??(namespace.startsWith('admin-pilot:')?'admin_pilot':'legacy'),paidFen:c.paidFen??null,
      refundable:['direct_payment','watcha'].includes(c.grantSource)&&integer(c.paidFen)&&c.paidFen>0&&status==='active',planId:c.planId??'plus',status,startsAt:c.startsAt,expiresAt:c.expiresAt,available:status==='active'?c.available:0,lockedCredits:['suspended','review_required','refund_requested'].includes(status)?c.available:0,held:c.held,spent:c.spent,...(c.refundFen!==undefined?{refundFen:c.refundFen}:{})};
  }
  async function requireOperation(user,key){const op=await operations.findOne({_id:operationId(user,key)});if(!op)throw fail('PLUS_OPERATION_NOT_FOUND',404);return op;}
  return {
    async reconciliationBatch(){
      const due={$or:[{nextReconcileAt:{$exists:false}},{nextReconcileAt:{$lte:now()}}]};
      return {
        operations:await operations.find({namespace,status:{$in:['reserved','submitting','running','unknown']},...due},
          {projection:{_id:0,userId:1,key:1,status:1,createdAt:1,reconciliationFailures:1}}).sort({createdAt:1,nextReconcileAt:1}).limit(5).toArray(),
        checkouts:await accounts.find({namespace,checkoutPending:true,...due},
          {projection:{_id:0,userId:1,checkoutPlanId:1,checkoutIssuedAt:1,reconciliationFailures:1}}).sort({checkoutIssuedAt:1,nextReconcileAt:1}).limit(5).toArray(),
        ...(namespace.startsWith('direct:')?{orders:await db.collection('plusOrders').find({namespace,pending:true,createdAt:{$lte:now()-60000},...due},
          {projection:{_id:0,userId:1,orderId:1,createdAt:1,reconciliationFailures:1}}).sort({createdAt:1}).limit(5).toArray()}:{}),
      };
    },
    async recordReconciliationAttempt(user,{kind,key,delayMs,failed,failures=0,escalated=false}){
      await assertActive(user);if(!['operation','checkout','order'].includes(kind)||!integer(delayMs)||delayMs<30000)throw fail('PLUS_INVALID_RECONCILIATION');
      const changes={$set:{lastReconciledAt:now(),nextReconcileAt:now()+delayMs,reconciliationDeferred:Boolean(failed),reconciliationFailures:failures,reviewRequired:escalated}};
      if(kind==='order')await db.collection('plusOrders').updateOne({namespace,userId:String(user),orderId:key,pending:true},changes);
      else await (kind==='operation'?operations:accounts).updateOne({_id:kind==='operation'?operationId(user,key):accountId(user)},changes);
    },
    async confirmPeriod(user,{startsAt,expiresAt,actor,evidenceId}){
      await assertActive(user);const cycle=await current(user),days=(expiresAt-startsAt)/86400;
      if(!cycle||!actor||!evidenceId||cycle.startsAt!==startsAt||!integer(expiresAt)||days<27||days>32||expiresAt*1000<=now()||!['suspended','review_required','active'].includes(cycle.status))throw fail('PLUS_RECONCILIATION_EVIDENCE_REQUIRED');
      if(cycle.status==='active'&&cycle.expiresAt===expiresAt)return;
      await cycles.updateOne({_id:cycle._id},{$set:{status:'active',expiresAt,sourceEventAt:now(),periodCorrectedAt:now()},$unset:{reviewReason:'',observedExpiresAt:''}});
      await audit(user,cycle._id,`${cycle._id}:manual-period:${expiresAt}:${digest(evidenceId)}`,'period_corrected',0,0,{oldExpiresAt:cycle.expiresAt,newExpiresAt:expiresAt,reviewedBy:actor,evidenceId});
    },
    async noteCheckout(user,planId='plus'){await assertActive(user);managedPlan(planId);await accounts.updateOne({_id:accountId(user)},{$set:{userId:String(user),namespace,checkoutPending:true,checkoutPlanId:planId,checkoutIssuedAt:now(),nextReconcileAt:now(),reconciliationFailures:0}},{upsert:true});},
    async clearCheckout(user,{actor,evidenceId}){await assertActive(user);if(!actor||!evidenceId)throw fail('PLUS_RECONCILIATION_EVIDENCE_REQUIRED');await accounts.updateOne({_id:accountId(user)},{$set:{checkoutPending:false,checkoutReviewedBy:actor,checkoutReviewEvidence:evidenceId,checkoutReviewedAt:now()}});},
    async consumeRequest(user,bucket='write'){
      await assertActive(user);if(!['write','read'].includes(bucket))throw fail('PLUS_INVALID_REQUEST',400);
      const window=Math.floor(now()/60000),collection=db.collection('plusRequestLimits'),id=digest(namespace,String(user),window,bucket);
      const row=await collection.findOneAndUpdate({_id:id},{$inc:{count:1},$setOnInsert:{userId:String(user),namespace,expiresAt:new Date((window+2)*60000)}},{upsert:true,returnDocument:'after'});
      if(!row||row.count>(bucket==='read'?90:30))throw Object.assign(fail('PLUS_RATE_LIMIT',429),{retryAfterSeconds:60-Math.floor(now()/1000)%60});

    },
    async summary(user){await assertActive(user);return publicCycle(await current(user));},
    async canCreateOrder(user){
      await assertActive(user);
      // Read the ledger itself: summary deliberately masks non-active balances.
      return allowsDirectPurchase(await current(user),now())&&
        !await db.collection('plusOrders').findOne({namespace,userId:String(user),pending:true});
    },
    async checkoutPending(user){await assertActive(user);return Boolean((await accounts.findOne({_id:accountId(user)}))?.checkoutPending);},
    async history(user,{cursor,limit=25}={}){
      await assertActive(user);
      if(!Number.isInteger(limit)||limit<1||limit>100)throw fail('PLUS_INVALID_HISTORY_CURSOR',400);
      const filter={userId:String(user),namespace};
      if(cursor!==undefined){
        let point;try{if(typeof cursor!=='string'||cursor.length>1024||!cursor)throw Error();point=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{throw fail('PLUS_INVALID_HISTORY_CURSOR',400);}
        if(!integer(point?.at)||typeof point?.id!=='string'||!point.id||point.id.length>500)throw fail('PLUS_INVALID_HISTORY_CURSOR',400);
        filter.$or=[{at:{$lt:point.at}},{at:point.at,_id:{$lt:point.id}}];
      }
      // Explicit public fields: keep operator identities and provider evidence private.
      const rows=await ledger.find(filter,{projection:{_id:1,kind:1,at:1,cycleId:1,operationKey:1,availableDelta:1,heldDelta:1,charged:1,refundFen:1,outcome:1}}).sort({at:-1,_id:-1}).limit(limit+1).toArray();
      const page=rows.slice(0,limit),last=page.at(-1);
      return {entries:page.map(({_id,...entry})=>({...entry,entryId:_id})),nextCursor:rows.length>limit?Buffer.from(JSON.stringify({at:last.at,id:last._id})).toString('base64url'):null};
    },
    async entries(user){await assertActive(user);return ledger.find({userId:String(user),namespace},{projection:{_id:0,userId:0,namespace:0}}).sort({at:-1,_id:-1}).limit(100).toArray();},
    async pending(user){await assertActive(user);return operations.find({userId:String(user),namespace,status:{$in:['reserved','submitting','running','unknown']}},{projection:{_id:0,userId:0,namespace:0,fingerprint:0,pricing:0,moderationId:0,moderationDecision:0}}).sort({createdAt:1}).limit(20).toArray();},
    async operation(user,key){await assertActive(user);const op=await operations.findOne({_id:operationId(user,key)});if(!op)return null;const {_id,userId,namespace:ns,fingerprint,pricing,moderationId,moderationDecision,...publicOp}=op;return publicOp;},
    async execution(user,key){await assertActive(user);return requireOperation(user,key);},
    async flagPeriodReview(user,{startsAt,expiresAt}){
      await assertActive(user);const cycle=await current(user);
      if(cycle?.startsAt!==startsAt||cycle.status!=='active')return;
      await cycles.updateOne({_id:cycle._id},{$set:{status:'review_required',sourceEventAt:now(),reviewReason:'payment_period_mismatch',observedExpiresAt:expiresAt}});
      await audit(user,cycle._id,`${cycle._id}:period-review:${randomUUID()}`,'period_review',0,0);
    },
    async reconcile(user,access){
      await assertActive(user);const previous=await current(user);
      // Order by provider sequence (or the time the server started a lookup).
      // A slow negative check may not revoke a later positive confirmation.
      const eventAt=access.eventAt??now();
      if(!integer(eventAt))throw fail('PLUS_INVALID_PAYMENT_PERIOD',502);
      const newDirect=access.access==='granted'&&access.grantSource==='direct_payment'&&
        access.orderId&&access.orderId!==previous?.orderId;
      const repurchase=newDirect&&settledDirectRefund(previous);
      if(previous && (eventAt<previous.sourceEventAt || !repurchase&&previous.grantSource==='direct_payment'&&access.orderId!==previous.orderId&&previous.expiresAt*1000>now()))return publicCycle(previous);
      if(previous?.status==='suspended' && access.access==='purchase_required')
        await cycles.updateOne({_id:previous._id},{$set:{sourceEventAt:eventAt}});
      if(access.access==='purchase_required'){
        if(previous?.status==='active'&&previous.expiresAt*1000>now()){
          await cycles.updateOne({_id:previous._id},{$set:{status:'suspended',sourceEventAt:eventAt}});
          await audit(user,previous._id,`${previous._id}:suspended:${randomUUID()}`,'suspended',0,0);
        }
        return publicCycle(await current(user));
      }
      if(access.access!=='granted'||!integer(access.startsAt)||!integer(access.expiresAt)||access.startsAt<=0||access.expiresAt<=access.startsAt||access.startsAt*1000>now()||access.expiresAt*1000<=now())throw fail('PLUS_INVALID_PAYMENT_PERIOD',502);
      const plan=managedPlan(access.planId===undefined?'plus':access.planId,siteEdition);
      if(newDirect&&!allowsDirectPurchase(previous,now()))throw fail('PLUS_OVERLAPPING_PERIOD');
      if(repurchase){
        if(access.startsAt<Math.min(previous.startsAt,Math.floor(previous.sourceEventAt/1000))||
          await cycles.findOne({namespace,userId:String(user),orderId:access.orderId}))
          throw fail('PLUS_OLD_PERIOD_REPLAY');
        // The unique period index uses seconds. Order two grants in the same
        // second without rewriting the refunded period or changing its ledger.
        if(access.startsAt<=previous.startsAt)
          access={...access,startsAt:previous.startsAt+1,expiresAt:previous.startsAt+1+(access.expiresAt-access.startsAt)};
      }
      await accounts.updateOne({_id:accountId(user)},{$set:{checkoutPending:false}});
      const id=digest(namespace,String(user),'cycle',access.startsAt);
      if(previous?._id===id){
        if((previous.planId??'plus')!==plan.tier)throw fail('PLUS_PERIOD_CHANGED_REVIEW_REQUIRED');
        if(previous.expiresAt!==access.expiresAt){
          const days=(access.expiresAt-access.startsAt)/86400;
          if(previous.status!=='review_required'||previous.reviewReason!=='payment_period_mismatch'||days<27||days>32){
            if(['active','suspended','review_required'].includes(previous.status)){await cycles.updateOne({_id:id},{$set:{status:'review_required',reviewReason:'unexpected_period_change',observedExpiresAt:access.expiresAt}});await ledger.updateOne({_id:`${id}:unexpected-period:${access.expiresAt}`},{$setOnInsert:{userId:String(user),namespace,cycleId:id,kind:'period_review',availableDelta:0,heldDelta:0,at:now(),oldExpiresAt:previous.expiresAt,observedExpiresAt:access.expiresAt}},{upsert:true});}
            return publicCycle(await current(user));
          }
          await cycles.updateOne({_id:id,status:'review_required'},{$set:{status:'active',expiresAt:access.expiresAt,sourceEventAt:eventAt,periodCorrectedAt:now()},$unset:{reviewReason:''}});
          await audit(user,id,`${id}:period-corrected:${access.expiresAt}`,'period_corrected',0,0,{oldExpiresAt:previous.expiresAt,newExpiresAt:access.expiresAt});
          return publicCycle(await current(user));
        }
        if(previous.status==='suspended'||previous.status==='active'){
          if(previous.status==='suspended')await audit(user,id,`${id}:restored:${randomUUID()}`,'restored',0,0);
          await cycles.updateOne({_id:id},{$set:{status:'active',sourceEventAt:eventAt}});
          return publicCycle({...previous,status:'active'});
        }
        return publicCycle(previous);
      }
      if(previous?.status==='refund_requested')throw fail('PLUS_REFUND_PENDING');
      if(previous&&!repurchase&&(access.startsAt<previous.expiresAt||previous.expiresAt*1000>now()))throw fail('PLUS_OVERLAPPING_PERIOD');
      if(await cycles.findOne({_id:id}))throw fail('PLUS_OLD_PERIOD_REPLAY');
      if(previous&&previous.status!=='refunded'){
        await cycles.updateOne({_id:previous._id},{$set:{status:'expired',available:0}});
        await audit(user,previous._id,`${previous._id}:expire`,'expired',-previous.available,0);
      }
      const grantSource=namespace.startsWith('admin-pilot:')?'admin_pilot':access.grantSource??'watcha';
      if(!['direct_payment','watcha','admin_pilot','promo'].includes(grantSource))throw fail('PLUS_INVALID_GRANT');
      const paidFen=['watcha','direct_payment'].includes(grantSource)?access.paidFen??0:0;
      const grantedCredits=access.grantedCredits??plan.credits;
      if(!integer(paidFen)||!integer(grantedCredits)||!grantedCredits||grantSource==='direct_payment'&&(!paidFen||!access.orderId||!access.termsVersion))throw fail('PLUS_INVALID_GRANT');
      const cycle={_id:id,maxConcurrent:access.maxConcurrent??plan.maxConcurrent,grantSource,orderId:access.orderId??null,paidFen,grantedCredits,currency:'CNY',termsVersion:access.termsVersion??'legacy',sourceEventAt:eventAt,planId:plan.tier,userId:String(user),namespace,status:'active',startsAt:access.startsAt,expiresAt:access.expiresAt,available:grantedCredits,held:0,spent:0};
      await cycles.insertOne(cycle);
      await accounts.updateOne({_id:accountId(user)},{$set:{userId:String(user),namespace,cycleId:id}},{upsert:true});
      await audit(user,id,`${id}:grant`,'grant',grantedCredits,0);
      return publicCycle(cycle);
    },
    async reserve(user,{key,expectedCycleId,planId='plus',fingerprint,credits,pricingVersion,spec,pricing,workspace,moderation}){
      await assertActive(user);
      const plan=managedPlan(planId,siteEdition);
      const limits=creem?GLOBAL_PLANS[planId]:plan;
      if(typeof key!=='string'||!/^[A-Za-z0-9._:-]{3,160}$/.test(key)||typeof fingerprint!=='string'||fingerprint.length!==64||!integer(credits)||credits<1||credits>limits.credits)throw fail('PLUS_INVALID_RESERVATION',400);
      const id=operationId(user,key),old=await operations.findOne({_id:id});
      if(old){if(old.fingerprint!==fingerprint||old.credits!==credits||old.pricingVersion!==pricingVersion)throw fail('PLUS_IDEMPOTENCY_CONFLICT');return {created:false,operation:old};}
      // Creem owns the only wallet. Keep concurrency and idempotency in this
      // transaction without creating a local grant or deducting a second balance.
      if(creem&&(!moderation?.moderationId||moderation.moderationDecision!=='allow'))throw fail('PROMPT_MODERATION_UNAVAILABLE',503);
      const cycle=creem ? {_id:expectedCycleId,planId,maxConcurrent:limits.maxConcurrent} : await current(user);
      if(!cycle||!creem&&publicCycle(cycle).status!=='active')throw fail('PLUS_MEMBERSHIP_REQUIRED',403);
      if(cycle._id!==expectedCycleId||(cycle.planId??'plus')!==planId)throw fail('PLUS_PERIOD_CHANGED_REVIEW_REQUIRED');
      if(await operations.countDocuments({userId:String(user),namespace,status:{$in:['reserved','submitting','running','unknown']}})>=(cycle.maxConcurrent??SUBSCRIPTION_PLANS[planId].maxConcurrent))throw fail('PLUS_CONCURRENCY_LIMIT');
      if(!creem){
        if(cycle.available<credits)throw fail('PLUS_INSUFFICIENT_CREDITS');
        const changed=await cycles.updateOne({_id:expectedCycleId,status:'active',expiresAt:{$gt:now()/1000},available:{$gte:credits}},{$inc:{available:-credits,held:credits}});
        if(changed.modifiedCount!==1)throw fail('PLUS_INSUFFICIENT_CREDITS');
      }
      const operation={_id:id,userId:String(user),namespace,key,fingerprint,credits,pricingVersion,spec,planId,...(pricing?{pricing}:{}),...(workspace?{workspace:{taskId:workspace.taskId,runId:workspace.runId}}:{}),cycleId:cycle._id,status:'reserved',createdAt:now()};
      if(moderation){
        operation.moderationId=moderation.moderationId;
        operation.moderationDecision=moderation.moderationDecision;
      }
      await operations.insertOne(operation);await audit(user,cycle._id,`${id}:reserve`,'reserve',-credits,credits,{operationKey:key});
      return {created:true,operation};
    },
    async cancelUnclaimed(user,key){
      await assertActive(user);
      if(typeof key!=='string'||!/^[A-Za-z0-9._:-]{3,160}$/.test(key))throw fail('PLUS_INVALID_RESERVATION',400);
      const id=operationId(user,key),op=await operations.findOne({_id:id});
      if(!op){await operations.insertOne({_id:id,userId:String(user),namespace,key,status:'released',credits:0,createdAt:now(),settledAt:now(),settlement:{kind:'not_sent',actualCredits:0,evidenceId:'closed-before-admission'}});return;}
      if(['released','settled'].includes(op.status))return;
      if(op.status!=='reserved')throw fail('PLUS_DISPATCH_MAY_HAVE_OCCURRED');
      await this.settle(user,key,{kind:'not_sent',evidenceId:'user-cancel-before-dispatch'});
    },
    async claimDispatch(user,key){
      await assertActive(user);const op=await requireOperation(user,key);
      if(op.status!=='reserved')return false;
      if(!creem&&publicCycle(await cycles.findOne({_id:op.cycleId})).status!=='active')throw fail('PLUS_MEMBERSHIP_REQUIRED',403);
      const r=await operations.updateOne({_id:op._id,status:'reserved'},{$set:{status:'submitting',dispatchedAt:now()}});return r.modifiedCount===1;
    },
    async acceptJob(user,key,jobId){
      await assertActive(user);const op=await requireOperation(user,key);
      if(typeof jobId!=='string'||!jobId||jobId.length>200)throw fail('PLUS_INVALID_JOB',502);
      if(op.jobId&&op.jobId!==jobId)throw fail('PLUS_JOB_CONFLICT');
      if(['settled','released'].includes(op.status)&&op.dispatchedAt){await operations.updateOne({_id:op._id},{$set:{jobId}});return;}
      if(!['submitting','unknown','running'].includes(op.status))throw fail('PLUS_OPERATION_CLOSED');
      await operations.updateOne({_id:op._id},{$set:{status:'running',jobId,canResume:false}});
    },
    async setPaused(user,key){
      await assertActive(user);
      await operations.updateOne({_id:operationId(user,key),status:{$in:['running','unknown']}},{$set:{status:'unknown',canResume:true}});
    },
    async markUnknown(user,key){
      await assertActive(user);const op=await requireOperation(user,key);
      if(['submitting','running'].includes(op.status))await operations.updateOne({_id:op._id},{$set:{status:'unknown'}});
    },
    async settle(user,key,{kind,actualCredits=0,evidenceId,modelCostMicros,tariffVersion}){
      await assertActive(user);const op=await requireOperation(user,key);
      const charged=['success','partial_failure'].includes(kind);
      if(!['success','partial_failure','not_sent','unbilled'].includes(kind)||!integer(actualCredits)||actualCredits>op.credits||typeof evidenceId!=='string'||!evidenceId||evidenceId.length>200||!charged&&actualCredits!==0)throw fail('PLUS_INVALID_SETTLEMENT',400);
      if(modelCostMicros!==undefined&&(!integer(modelCostMicros)||typeof tariffVersion!=='string'||!tariffVersion))throw fail('PLUS_INVALID_SETTLEMENT',400);
      const cost=modelCostMicros===undefined?{}:{modelCostMicros,tariffVersion};
      const settlement={kind,actualCredits,evidenceId,...cost};
      if(['settled','released'].includes(op.status)){if(JSON.stringify(op.settlement)!==JSON.stringify(settlement))throw fail('PLUS_SETTLEMENT_CONFLICT');return;}
      if(kind==='not_sent'&&op.status!=='reserved')throw fail('PLUS_DISPATCH_MAY_HAVE_OCCURRED');
      if(charged&&!['running','unknown'].includes(op.status))throw fail('PLUS_RESULT_NOT_CONFIRMED');
      const remaining=op.credits-actualCredits;
      if(creem){
        await operations.updateOne({_id:op._id},{$set:{status:charged?'settled':'released',settlement,settledAt:now()}});
        await audit(user,op.cycleId,op._id+':settle',charged?'settle':'release',remaining,-op.credits,
          {operationKey:key,charged:actualCredits,outcome:kind,moderationId:op.moderationId,...cost});
        return;
      }
      const cycle=await cycles.findOne({_id:op.cycleId});
      // Returning a hold must never reanimate expired/refunded credits or add
      // old-cycle credits to a new cycle. Suspended balances stay quarantined.
      const restore=cycle.expiresAt*1000>now()&&['active','suspended','review_required'].includes(cycle.status)?remaining:0;
      const changed=await cycles.updateOne({_id:cycle._id,held:{$gte:op.credits}},{$inc:{held:-op.credits,available:restore,spent:actualCredits}});
      if(changed.modifiedCount!==1)throw fail('PLUS_LEDGER_INCONSISTENT');
      await operations.updateOne({_id:op._id},{$set:{status:charged?'settled':'released',settlement,settledAt:now()}});
      await audit(user,cycle._id,`${op._id}:settle`,charged?'settle':'release',restore,-op.credits,{operationKey:key,charged:actualCredits,outcome:kind,...cost,expired:remaining-restore,
        ...(charged&&op.moderationId?{moderationId:op.moderationId}:{})});
    },
    async reviewQueue({session}={}){
      return {
        checkouts:await accounts.find({namespace,checkoutPending:true},{session}).sort({checkoutIssuedAt:1}).limit(100).toArray(),
        operations:await operations.find({namespace,status:{$in:['reserved','submitting','running','unknown']}},{session,projection:{pricing:0,fingerprint:0}}).sort({createdAt:1}).limit(100).toArray(),
        refunds:await cycles.find({namespace,status:'refund_requested'},{session}).sort({refundRequestedAt:1}).limit(100).toArray(),
        periods:await cycles.find({namespace,status:{$in:['suspended','review_required']}},{session}).sort({startsAt:1}).limit(100).toArray(),
        orders:await db.collection('plusOrders').find({namespace,pending:true},{session,projection:{checkoutPayload:0,idempotencyKey:0}}).sort({createdAt:1}).limit(100).toArray(),
        events:await db.collection('plusPaymentEvents').find({namespace,status:{$ne:'processed'}},{session,projection:{rawHeadersDigest:0,payloadHash:0}}).sort({receivedAt:1}).limit(100).toArray(),
        refundRequests:await db.collection('plusRefunds').find({namespace,status:{$ne:'refunded'}},{session}).sort({createdAt:1}).limit(100).toArray(),
      };
    },
    async manualSettle(user,key,{kind,actualCredits,evidenceId,actor,pricingVersion}){
      await assertActive(user);const op=await requireOperation(user,key);
      if(typeof actor!=='string'||!actor||actor.length>100||pricingVersion!==op.pricingVersion)throw fail('PLUS_RECONCILIATION_EVIDENCE_REQUIRED');
      if(op.status==='submitting')await this.markUnknown(user,key);
      await this.settle(user,key,{kind,actualCredits,evidenceId});
      await ledger.updateOne({_id:`${op._id}:settle`,reviewedBy:{$exists:false}},{$set:{reviewedBy:actor,reviewEvidence:evidenceId}});
    },
    async endPilot(user){
      await assertActive(user);
      const cycle=await current(user);
      if(!namespace.startsWith('admin-pilot:')||cycle?.status!=='active'||cycle.paidFen)throw fail('PLUS_PILOT_REQUIRED',403);
      if(cycle.held)throw fail('PLUS_REFUND_RECONCILIATION_REQUIRED');
      await cycles.updateOne({_id:cycle._id},{$set:{status:'pilot_ended',available:0}});
      await audit(user,cycle._id,cycle._id+':ended','pilot_ended',-cycle.available,0);
      return publicCycle(await current(user));
    },
    async requestRefund(user){
      await assertActive(user);const cycle=await current(user);
      if(cycle&&(!['watcha','direct_payment'].includes(cycle.grantSource)||!integer(cycle.paidFen)||cycle.paidFen<=0))
        throw fail('PLUS_REFUND_NOT_ELIGIBLE_NON_PAID',403);
      if(cycle?.status==='refund_requested')return {cycleId:cycle._id,refundFen:cycle.refundFen,status:'requested'};
      if(!cycle||publicCycle(cycle).status!=='active')throw fail('PLUS_MEMBERSHIP_REQUIRED',403);
      if(cycle.held!==0||await operations.countDocuments({userId:String(user),namespace,status:{$in:['reserved','submitting','running','unknown']}})>0)throw fail('PLUS_REFUND_RECONCILIATION_REQUIRED');
      const refundFen=plusRefundFen(cycle.available,cycle.grantedCredits,cycle.paidFen);
      if(refundFen<=0)throw fail('PLUS_NO_REFUNDABLE_CREDITS');
      await cycles.updateOne({_id:cycle._id},{$set:{status:'refund_requested',refundFen,refundRequestedAt:now()}});
      if(cycle.grantSource==='direct_payment'){
        const order=await db.collection('plusOrders').findOneAndUpdate({namespace,userId:String(user),orderId:cycle.orderId,fulfilledCycleId:cycle._id,status:'fulfilled',amountFen:cycle.paidFen},
          {$set:{status:'refund_pending',updatedAt:now()}},{returnDocument:'after'});
        if(!order)throw fail('PLUS_REFUND_NOT_RECONCILED');
        const refundId=randomUUID().replaceAll('-','');
        await db.collection('plusRefunds').insertOne({_id:refundId,namespace,refundId,orderId:order.orderId,cycleId:cycle._id,userId:String(user),provider:order.provider,
          requestedFen:refundFen,paidFenCap:cycle.paidFen,status:'requested',requestedBy:String(user),reason:'unused_credits',createdAt:now()});
      }
      await audit(user,cycle._id,`${cycle._id}:refund-request`,'refund_requested',0,0,{refundFen});
      return {cycleId:cycle._id,refundFen,status:'requested'};
    },
    async refundConfirmed(user,{cycleId,evidenceId,refundFen,actor}){
      await assertActive(user);const cycle=await cycles.findOne({_id:cycleId,userId:String(user),namespace});
      if(!cycle||!evidenceId||typeof evidenceId!=='string'||evidenceId.length>200)throw fail('PLUS_INVALID_REFUND',400);
      if(cycle.status==='refunded'){if(cycle.refundEvidence!==evidenceId||cycle.refundFen!==refundFen)throw fail('PLUS_REFUND_CONFLICT');return;}
      if(!['watcha','direct_payment'].includes(cycle.grantSource)||!integer(cycle.paidFen)||refundFen>cycle.paidFen||refundFen<=0||cycle.status!=='refund_requested'||cycle.held!==0||refundFen!==cycle.refundFen)throw fail('PLUS_REFUND_NOT_RECONCILED');
      await cycles.updateOne({_id:cycle._id},{$set:{status:'refunded',available:0,refundEvidence:evidenceId}});
      await audit(user,cycle._id,`${cycle._id}:refund`,'refund_confirmed',-cycle.available,0,{refundFen,evidenceId,...(actor?{reviewedBy:actor}:{})});
      // Submitted/unknown jobs remain held until their cost is reconciled.
      // This internal method does NOT send money or assert a Watcha refund API.
    },
  };
}
