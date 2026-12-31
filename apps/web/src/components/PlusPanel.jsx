import { resolveEntitlements } from '@paperbanana/api/entitlements';
import { ui } from '../lib/siteText.js';
import HostedModels from '../plus/HostedModels.jsx';
import GlobalPlusPanel, { clearBillingReturn } from '../plus/GlobalPlusPanel.jsx';
import { globalSite } from '../lib/siteEdition.js';
import {Checkout,PaymentHistory,PendingTasks} from '../plus/Checkout.jsx';
import ControlField from './ControlField.jsx';
import InfoTip from './InfoTip.jsx';
import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,Sparkles} from 'lucide-react';
import {plusTaskSpec} from '../../../../packages/api/src/plus.mjs';
import {catalogPricingVersion,MANAGED_MODES,MODE_LABELS,catalogPlan,catalogTierOrder,formatCredits,formatYuan,imageSizesFor,managedModelGroups,managedTaskIssue,memberTier,resolveManagedModels,tierModelHighlights} from '../plus/plusCatalog.js';
import {managedModelOptions} from '../plus/managedModelOptions.jsx';
import {createPlusClient} from '../plus/plusClient.js';
import {adminPilot,withAdminGrant} from '../plus/plusGate.js';
import './plus.css';
export {createPlusClient} from '../plus/plusClient.js';

const date=value=>value?new Date(value*1000).toLocaleString(globalSite ? 'en' : 'zh-CN',{dateStyle:'medium',timeStyle:'short'}):'—';
const labels={restored:ui('权益恢复'),pilot_ended:ui('结束试点'),grant:ui('周期发放'),reserve:ui('任务预留'),settle:ui('任务结算'),release:ui('预留释放'),expired:ui('周期到期'),suspended:ui('权益待核对'),period_review:ui('会员周期异常'),period_corrected:ui('平台周期修正'),refund_requested:ui('退款申请'),refund_confirmed:ui('退款权益收回')};
const STATUS={pilot_ended:ui('本期试点已结束'),active:ui('会员生效中'),expired:ui('会员已到期'),suspended:ui('权益待核对'),review_required:ui('会员周期待核对'),refund_requested:ui('退款处理中'),refunded:ui('本期权益已收回')};
const cycleStatus = member => member.status === 'active' && member.expiresAt != null && member.expiresAt * 1000 <= Date.now()
  ? 'expired' : member.status;
const STATUS_TONE={active:'success',suspended:'warning',review_required:'warning',refund_requested:'warning'};
const SUMMARY_STATES=new Set(['active','refund_requested','suspended','review_required','expired']);
// A cycle in these states still holds the account, so another tier offers no purchase.
const HOLDING_STATES=new Set(['active','refund_requested','suspended','review_required']);
const PAYMENT_TEXT={pending:'等待支付确认。完成购买后，请点击查询。',checking:'正在向支付平台核对',confirmed:'已由后端确认会员权益',unknown:'支付结果待确认，不重复购买。',left:'已退出购买；是否支付成功仍需查询确认。',blocked:'上期权益仍需核对，暂不提供再次购买入口。',paused:'新购买已暂停，已有会员仍可核对状态。',unavailable:'暂时无法购买，请稍后查询'};
const PAYMENT_TONE={pending:'info',checking:'info',left:'info',confirmed:'success',unknown:'warning',blocked:'warning',paused:'warning',unavailable:'warning'};
const TIER_LEDE={free:'使用自有 API 密钥',plus:'日常制图与论文拼版',pro:'解锁全部工作流与国内模型',max:'与 Pro 同功能、同模型，更高额度'};
const tierTitle=plan=>plan.tier==='free'?'免费版':plan.name;
const planPrice=plan=>formatYuan(plan.priceFen);
const creditYuan=plan=>((plan.creditCostMicros||10000)/1000000).toFixed(2);

function planFeatures(catalog,tier){
  if(tier==='free')return ['直连境内模型渠道，零加价','PNG / SVG 绘图、精修与编辑','1 候选 · 1 轮评审 · 6 项规范','2 套模板 · 31 枚科研图标','1 个项目 · 20 个云端任务','图库、排行榜、Skill 与 MCP'];
  const {text,image}=tierModelHighlights(catalog,tier);
  const models=[`${ui('文本')} ${text.join(' / ')}`,`${ui('绘图')} ${image.join(' / ')}`];
  if(tier==='plus')return [...models,'快速 / 均衡 · 2 候选 · 2 轮评审','PDF / EPS / TIFF · 论文拼版','22 项规范 · 6 套模板 · 86 枚科研图标','5 个项目 · 100 个云端任务'];
  if(tier==='max')return [...models,'同享 Pro 全部功能与极致推理','100 个项目 · 1,000 个云端任务'];
  return [...models,'极致推理 · 6 候选 · 5 轮评审','可编辑 PPTX · 4K · 600 DPI','跨图配色锁定 · 双语图注核对','60 项规范 · 12 套模板 · 162 枚科研图标','25 个项目 · 300 个云端任务'];
}

function planScrollTarget(track,card){
  const max=Math.max(0,track.scrollWidth-track.clientWidth);
  const centered=card.offsetLeft-(track.clientWidth-card.offsetWidth)/2;
  return Math.min(max,Math.max(0,centered));
}

export default function PlusPanel({userId,onSelectTask,apiBase='',enabled=false,request:providedRequest,onOpenModels,onMembershipChange}){
  const [returning]=useState(()=>globalSite && new URLSearchParams(window.location.search).get('billing')==='success');
  useEffect(()=>{if(returning)clearBillingReturn();},[returning]);
  const request=useCallback((...args)=>providedRequest?providedRequest(...args):createPlusClient(apiBase,userId)(...args),[providedRequest,apiBase,userId]);
  const activityRequest=globalSite ? async(...args)=>{
    try { return await request(...args); }
    catch { throw Error('Could not update credit history. Please try again.'); }
  } : request;
  const onMembershipRef=useRef(onMembershipChange);onMembershipRef.current=onMembershipChange;
  const [catalog,setCatalog]=useState(null),[account,setAccount]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [purchase,setPurchase]=useState(null),[paymentState,setPaymentState]=useState('idle'),[closed,setClosed]=useState(false);
  const [checkout,setCheckout]=useState(null);
  const [activePlan,setActivePlan]=useState('pro'),[checkoutTier,setCheckoutTier]=useState(null);
  const generation=useRef(0),assets=useRef(null),plansTrack=useRef(null);
  const snapFrame=useRef(0),wasScrollable=useRef(false),scrollTarget=useRef(null),activePlanRef=useRef('pro'),ids=useId();
  activePlanRef.current=activePlan;
  useEffect(()=>{
    const id=++generation.current,controller=new AbortController();setCatalog(null);setAccount(null);setPurchase(null);setPaymentState('idle');setError('');setBusy(false);setClosed(false);setCheckoutTier(null);
    setCheckout(null);wasScrollable.current=false;scrollTarget.current=null;setActivePlan('pro');
    if(!enabled||!userId)return()=>controller.abort();
    Promise.all([request('/catalog',undefined,controller.signal),request('/account',undefined,controller.signal)]).then(async ([c,account])=>{
      if(generation.current!==id)return;
      const a=await withAdminGrant(request,c,account,globalSite,controller.signal);
      if(generation.current!==id)return;
      const m=a?.membership||{};
      setCatalog(c);setAccount(a);setPaymentState(a?.checkoutPending?'pending':'idle');
      if(a?.membership)onMembershipRef.current?.(a.membership);
      if(cycleStatus(m)==='active'&&catalogTierOrder(c).includes(memberTier(m,c)))setActivePlan(memberTier(m,c));
    }).catch(e=>{if(!controller.signal.aborted&&generation.current===id){if(e.status===404)setClosed(true);else setError(globalSite?'Could not load plans. Reload the page to try again.':e.message);}});
    return()=>{++generation.current;controller.abort();};
  },[enabled,userId,request]);
  useEffect(()=>()=>{if(snapFrame.current)window.cancelAnimationFrame?.(snapFrame.current);},[]);
  const cardOf=tier=>plansTrack.current?.querySelector(`.tw-plus-plan[data-tier="${tier}"]`);
  useLayoutEffect(()=>{
    if(!catalog)return;
    const track=plansTrack.current;
    if(!track)return;
    const align=()=>{
      const scrollable=track.scrollWidth>track.clientWidth+4;
      if(scrollable&&!wasScrollable.current){
        const card=cardOf(activePlanRef.current);
        if(card)track.scrollLeft=planScrollTarget(track,card);
      }
      wasScrollable.current=scrollable;
    };
    align();
    if(typeof ResizeObserver!=='function')return;
    const observer=new ResizeObserver(align);
    observer.observe(track);
    return()=>observer.disconnect();
  },[catalog]);
  function selectPlan(plan){
    setActivePlan(plan);
    const track=plansTrack.current,card=cardOf(plan);
    if(!track||!card||track.scrollWidth<=track.clientWidth+4)return;
    const left=planScrollTarget(track,card);
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    scrollTarget.current=reduced?null:{plan,left,until:Date.now()+550};
    if(typeof track.scrollTo==='function')track.scrollTo({left,behavior:reduced?'auto':'smooth'});
    else track.scrollLeft=left;
  }
  function syncActivePlan(){
    if(snapFrame.current)return;
    const update=()=>{
      snapFrame.current=0;
      const track=plansTrack.current;
      if(!track||track.scrollWidth<=track.clientWidth+4)return;
      const locked=scrollTarget.current;
      if(locked){
        if(Date.now()<locked.until&&Math.abs(track.scrollLeft-locked.left)>4)return;
        scrollTarget.current=null;
      }
      const center=track.scrollLeft+track.clientWidth/2;
      let nearest=null,distance=Infinity;
      for(const card of track.querySelectorAll('.tw-plus-plan')){
        const gap=Math.abs(card.offsetLeft+card.offsetWidth/2-center);
        if(gap<distance){distance=gap;nearest=card.dataset.tier;}
      }
      if(nearest)setActivePlan(nearest);
    };
    if(typeof window.requestAnimationFrame==='function')snapFrame.current=window.requestAnimationFrame(update);
    else update();
  }
  function handlePlanCardClick(plan,event){
    if(activePlan===plan)return;
    const track=plansTrack.current;
    if(!track||track.scrollWidth<=track.clientWidth+4)return;
    if(event.target?.closest?.('button,a,summary,input,select'))return;
    selectPlan(plan);
  }
  async function refresh(){
    const id=generation.current,account=await activityRequest('/account');
    if(generation.current!==id)return;
    const a=await withAdminGrant(activityRequest,catalog,account,globalSite);
    if(generation.current===id){setAccount(a);if(a?.membership)onMembershipRef.current?.(a.membership);}
  }
  async function checkPayment(tier){
    if(busy)return;const id=generation.current;setBusy(true);setError('');setCheckoutTier(tier);setPaymentState('checking');
    // The pilot tier is set by the gateway, so its check names no plan.
    const pilot=adminPilot(catalog);
    const purchasable=!pilot&&catalog?.newPurchasesEnabled===true&&catalog.paymentConfigured===true&&catalogPlan(catalog,tier)?.sellable===true;
    try{const result=await request('/membership/check',pilot?{}:{planId:tier});if(generation.current!==id)return;
      setAccount(a=>({...a,membership:result.membership}));
      if(result.membership)onMembershipRef.current?.(result.membership);
      if(result.membership.status==='active'){setPurchase(null);setPaymentState('confirmed');await refresh();}
      else{const url=purchasable&&result.purchaseUrl||null;setPurchase(url);setPaymentState(result.purchaseBlocked?'blocked':result.purchasePaused?'paused':url?'pending':'unavailable');}
    }catch(e){if(generation.current===id){setError(e.message);setPurchase(null);setPaymentState('unknown');if(e.code==='PLUS_PAYMENT_PERIOD_REVIEW')await refresh();}}
    finally{if(generation.current===id)setBusy(false);}
  }
  function showAssets(){
    const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    assets.current?.scrollIntoView?.({behavior:reduced?'auto':'smooth',block:'start'});
    assets.current?.focus({preventScroll:true});
  }
  if(!enabled||!userId)return null;
  // A disabled service (404) explains itself instead of leaving a blank page.
  if(closed)return <section className="tw-plus" aria-label={ui("订阅套餐")}><p className="tw-plus-closed" role="status">{ui('订阅套餐尚未开放')}</p></section>;
  if(!catalog)return <section className="tw-plus" aria-label={ui("订阅套餐")} aria-busy={error?undefined:'true'}>{error?<p role="alert">{error}</p>:<PlusSkeleton/>}</section>;
  const member=account?.membership||{},status=cycleStatus(member),active=status==='active',live=catalog.environment==='live';
  const statusLabel=STATUS[status]||ui('尚未开通'),tone=STATUS_TONE[status]||'neutral';
  const plans=catalogTierOrder(catalog).map(tier=>catalogPlan(catalog,tier)).filter(Boolean);
  // Legacy cycles carry no planId and are Plus.
  const cycleTier=member.cycleId||active?memberTier(member,catalog):null,cyclePlan=catalogPlan(catalog,cycleTier||'plus');
  const statusTier=checkoutTier||(cycleTier&&cyclePlan.sellable?cycleTier:plans.find(plan=>plan.sellable)?.tier);
  // Pilot admins check their monthly grant without any checkout.
  const pilot=adminPilot(catalog),canCheck=catalog.paymentConfigured===true||pilot;
  const direct=Boolean(catalog.capabilities?.enabledProviders?.length);
  const paymentText=PAYMENT_TEXT[paymentState]||(pilot?'':!catalog.paymentConfigured?(live?'开通准备中':'沙箱凭证尚未配置'):live?(catalog.newPurchasesEnabled?'':'暂未开放购买'):'本页为沙箱，不产生真实扣款。');

  function planAction(plan){
    const tier=plan.tier,own=cycleTier===tier;
    if(tier==='free')return onOpenModels
      ?<button type="button" className="tw-plus-button" onClick={onOpenModels}>前往模型管理</button>
      :<p className="tw-plus-plan-current"><Check size={16} aria-hidden="true"/>当前可用</p>;
    // Unsold tiers never offer a purchase; an assigned cycle still reads as current.
    if(!plan.sellable||!direct&&tier!=='plus')return own&&HOLDING_STATES.has(status)
      ?<p className="tw-plus-plan-current" data-state={active?'current':'review'}>{active&&<Check size={16} aria-hidden="true"/>}{statusLabel}</p>
      :<p className="tw-plus-plan-current" data-state="soon">即将开放</p>;
    if(cycleTier&&!own&&HOLDING_STATES.has(status))return <p className="tw-plus-plan-current">{`已开通 ${cyclePlan.name}`}</p>;
    if(direct){
      if(own&&HOLDING_STATES.has(status))return <p className="tw-plus-plan-current">{statusLabel}</p>;
      return catalog.capabilities.canPurchase?<button type="button" className="tw-primary tw-plus-button" onClick={()=>setCheckout({plan})}>购买 {plan.name}</button>:<p className="tw-plus-plan-current">暂未开放购买</p>;
    }
    const mine=tier===statusTier,price=planPrice(plan);
    const cta=busy&&mine?'正在查询…':mine&&['pending','unknown','left'].includes(paymentState)?'查询购买结果':own&&status==='expired'&&!pilot?'查看续购入口':own?'核对会员状态':pilot||catalog.newPurchasesEnabled!==true?'查询会员状态':live?`购买 ${plan.name}`:'查看沙箱购买入口';
    return <>
      <button type="button" className={`tw-primary tw-plus-button${purchase&&mine&&!active?' is-subdued':''}`} onClick={()=>checkPayment(tier)} disabled={busy||!canCheck}>{cta}</button>
      {purchase&&mine&&<div className="tw-plus-paybar">
        <div className="tw-plus-paybar-actions">
          {!active&&<a className="tw-plus-pay" href={purchase} target="_blank" rel="noopener noreferrer" onClick={()=>setPaymentState('pending')}>{live?`支付 ¥${price}`:`模拟购买 ¥${price}`}<ArrowUpRight size={16} aria-hidden="true"/></a>}
          <button type="button" className="tw-plus-button is-quiet" onClick={()=>{setPurchase(null);setPaymentState('left');}}>返回套餐</button>
        </div>
        {live&&<p className="tw-plus-paybar-terms">{`本次支付 ¥${price}，有效期 30 个自然日，购买 ${plan.name} 会员；不自动续费，周期结束未用积分失效。`}</p>}
      </div>}
      {mine&&<p role="status" className="tw-plus-payment-status" data-tone={PAYMENT_TONE[paymentState]||'neutral'}>{paymentText}</p>}
      {mine&&error&&<p role="alert">{error}</p>}
    </>;
  }

  return <section className="tw-plus" aria-label={ui("订阅套餐")}>
    {globalSite ? <GlobalPlusPanel key={userId} {...{catalog,member,apiBase,userId,onOpenModels,refresh,returning}}/> : <>
    <header className="tw-plus-hero" style={{marginBlock:'4px 20px'}}>
      {(!live||pilot)&&<span className="tw-plus-env" data-env={live?'live':'sandbox'}>{live?'管理员内测':'沙箱预览'}</span>}
      <h2 className="tw-plus-title">选择你的图研方案 <InfoTip preferRight label="已备案国内基座模型公示" title="已备案国内基座模型公示">图研中国大陆站托管推理全量采用已完成国家网信办备案的国内基座大模型，{catalogPricingVersion(catalog)==='plus-cn-20261225-v7'
        ? '当前由阿里云百炼（通义千问 / 通义万相系列）与火山方舟（豆包系列）提供境内合规算力支持'
        : '当前由阿里云百炼（通义千问 / 通义万相 / DeepSeek 系列）与火山方舟（豆包 / Kimi 系列）提供境内合规算力支持'}，所有生成内容均带有人工智能生成合成标识。</InfoTip></h2>
      <p style={{fontSize:'var(--tuyan-text-sm)',color:'var(--tuyan-ink-muted)',wordBreak:'keep-all',textWrap:'balance',maxWidth:'24em'}}>会员期内，自有密钥同享套餐功能，积分用完仍可用。降档后，超额项目和任务仍可查看、编辑和删除。</p>
      {SUMMARY_STATES.has(status)&&<p className="tw-plus-summary" data-tone={tone}>
        <span className="tw-plus-summary-dot" aria-hidden="true"/>
        <span>{`${cyclePlan.name} · ${statusLabel}${member.expiresAt?` · ${status==='review_required'?'平台返回到期':'有效期至'} ${date(member.expiresAt)}`:''}`}</span>
        <button type="button" className="tw-plus-summary-link" onClick={showAssets}>查看积分与周期</button>
      </p>}
    </header>

    <HostedModels catalog={catalog}/>
    <div className="tw-plus-plan-switch" role="group" aria-label="切换方案">
      {plans.map(plan=><button key={plan.tier} type="button" className="tw-plus-plan-tab" data-plan={plan.tier} aria-pressed={activePlan===plan.tier} onClick={()=>selectPlan(plan.tier)}>{tierTitle(plan)}</button>)}
    </div>

    <div className="tw-plus-plans" ref={plansTrack} onScroll={syncActivePlan} onPointerDown={()=>{scrollTarget.current=null;}} onTouchStart={()=>{scrollTarget.current=null;}}>
      {plans.map(plan=>{
        const tier=plan.tier,headingId=`${ids}-${tier}`,current=active&&cycleTier===tier,featured=current||(!active&&tier==='pro');
        const badge=current?'当前方案':featured?'推荐':'';
        return <article key={tier} className={`tw-plus-plan${featured?' is-featured':''}`} data-tier={tier} aria-labelledby={headingId} onClick={e=>handlePlanCardClick(tier,e)}>
          <div className="tw-plus-plan-head">
            <h3 id={headingId}>{featured&&<Sparkles size={18} aria-hidden="true"/>}{tierTitle(plan)}</h3>
            {tier==='free'&&<span className="tw-plus-tag">自有 API</span>}
            {badge&&<span className="tw-plus-plan-badge" data-current={current?'true':undefined}>{badge}</span>}
          </div>
          <p className="tw-plus-plan-price"><strong>{`¥${planPrice(plan)}`}</strong>{tier!=='free'&&<span>/ 30 个自然日</span>}</p>
          {tier==='free'?<div className="tw-plus-plan-meta" aria-hidden="true"/>:<div className="tw-plus-plan-meta">
            <span className="tw-plus-credits">{`${formatCredits(plan.credits)} 积分`}</span>
            <span className="tw-plus-concurrency">{`并发 ${plan.maxConcurrent}`}</span>
            <InfoTip label={`${plan.name} 积分说明`} title="积分怎么算">
              <span className="info-tip-line">{`模型成本 ¥${creditYuan(plan)} 折算为 1 积分，每期 ${formatCredits(plan.credits)} 积分。`}</span>
              <span className="info-tip-line">按实际模型用量扣减，整项任务向上取整一次。</span>
              <span className="info-tip-line">{`最多 ${plan.maxConcurrent} 个托管任务同时运行。`}</span>
              <span className="info-tip-line">{`有效期内可按未用积分 ÷ ${formatCredits(plan.credits)} × 订单实付金额申请退款。`}</span>
            </InfoTip>
          </div>}
          <p className="tw-plus-plan-lede" style={{marginBottom:14}}>{TIER_LEDE[tier]||''}</p>
          <div className="tw-plus-plan-action tw-plus-cta" style={{marginBottom:16}}>{planAction(plan)}</div>
          <PlusFeatures items={planFeatures(catalog,tier)}/>
          {plan.sellable&&(direct||tier==='plus')&&<div className="tw-plus-plan-foot" style={{marginTop:14,paddingTop:10}}>
            <p className="tw-plus-plan-rules">不自动续费 · 到期清零不结转</p>
            <details className="tw-plus-rules"><summary>积分与退款规则</summary>
              <p>{`正式使用按模型计费成本换算：每 ¥${creditYuan(plan)} 对应 1 积分，整项任务向上取整一次。失败任务只结算已确认的用量；费用未知时保留预留，等待核对。`}</p>
              <p>{`有效期内可按未用积分 ÷ ${formatCredits(plan.credits)} × 订单实付金额申请退款。提交申请后暂停新任务，退款成功后结束本期会员、收回余分。`}</p>
              <p>支付确认后生效，有效期以账户显示为准。有效期内不可重复购买；到期手动续购。</p>
              {!live&&<p>当前为沙箱演练，模拟扣分不是正式用量；未开放真实收款。</p>}
            </details>
          </div>}
        </article>;
      })}
    </div>

    <section className="tw-plus-assets" ref={assets} tabIndex={-1} aria-labelledby={`${ids}-assets`}>
      <div className="tw-plus-assets-head">
        <h3 id={`${ids}-assets`}>{ui('我的积分与周期')}</h3>
        {cycleTier&&<span className="tw-plus-tier-chip">{cyclePlan.name}</span>}
        <span className="tw-plus-status" data-tone={tone}>{statusLabel}</span>
        {member.expiresAt&&<span className="tw-plus-expiry">{status==='review_required'?ui('平台返回到期时间'):ui('会员到期时间')} {date(member.expiresAt)}</span>}
      </div>
      <PlusCreditMeter member={member} credits={member.grantedCredits??cyclePlan.credits}/>
      <dl className="tw-plus-balances">
        <div data-part="available"><dt>{ui('可用积分')}</dt><dd>{formatCredits(member.available)}</dd></div>
        <div data-part="held"><dt>{ui('预留中')}</dt><dd>{formatCredits(member.held)}</dd></div>
        <div data-part="spent"><dt>{ui('本期已用')}</dt><dd>{formatCredits(member.spent)}</dd></div>
      </dl>
      {member.lockedCredits>0&&<p role="status" className="tw-plus-note">{ui('待处理积分：')}{formatCredits(member.lockedCredits)}{ui('，记录保留，暂不可用。')}</p>}
      {!globalSite&&status==='refund_requested'&&<p role="status" className="tw-plus-note">退款申请待人工处理：¥{(member.refundFen/100).toFixed(2)}。尚未退款，本期暂停新任务。</p>}
    </section>
    </>}

    {!globalSite&&checkout&&<Checkout key={userId} {...checkout} catalog={catalog} request={request} onClose={()=>{setCheckout(null);refresh().catch(e=>setError(e.message));}} refresh={refresh}/>}
    {account?.pending?.length>0&&<PendingTasks pending={account.pending} request={activityRequest} refresh={refresh} onSelectTask={onSelectTask}/>}
    {!globalSite&&direct&&<PaymentHistory request={request} account={account} reopen={order=>setCheckout({plan:catalogPlan(catalog,order.planId),initial:order})}/>}
    {!globalSite&&active&&member.grantSource==='admin_pilot'&&catalog.capabilities?.canInspectAdmin&&<button type="button" className="tw-plus-button is-danger" disabled={!!member.held} onClick={async()=>{
      if(!window.confirm(ui('结束本期试点将收回剩余积分，本期不可恢复，不涉及现金退款。')))return;
      try{await request('/admin/pilot/end',{});await refresh();}catch(e){setError(e.message);}
    }}>{ui('结束试点')}</button>}
    <div className="tw-plus-records">
      <PlusLedger key={`ledger:${userId}`} request={activityRequest} entries={account?.ledger} nextCursor={account?.ledgerNextCursor}/>
      {!globalSite&&active&&member.paidFen>0&&['direct_payment','watcha'].includes(member.grantSource)&&<PlusRefundRequest live={live} request={request} member={member} plan={cyclePlan} hasPending={Boolean(account?.pending?.length)} onChange={refresh}/>}
    </div>
    {catalog.executionMode==='simulation'&&<PlusSimulationTasks key={`simulation:${userId}`} request={request} member={member} catalog={catalog} tier={memberTier(member,catalog)} pending={account?.pending?.[0]} allowStart={catalog.newTasksEnabled===true} onChange={refresh}/>}
  </section>;
}

function PlusSkeleton(){
  return <><p role="status" className="tw-plus-sr">{ui('正在载入方案…')}</p><div className="tw-plus-skeleton" aria-hidden="true"><span/><span/><span/><span/><span/></div></>;
}

function PlusFeatures({items}){
  return <ul className="tw-plus-features" style={{gap:7,paddingTop:14}}>{items.map(item=><li key={item}><Check size={16} aria-hidden="true"/><span style={{wordBreak:'keep-all',overflowWrap:'normal',textWrap:'pretty'}}>{item}</span></li>)}</ul>;
}

// Remaining-balance bar over the active tier's grant: available, then held, then spent.
function PlusCreditMeter({member,credits}){
  const parts=[['available',member.available],['held',member.held],['spent',member.spent]].map(([part,value])=>[part,Math.max(0,Number(value)||0)]);
  const total=Math.max(Number(credits)||0,parts.reduce((sum,[,value])=>sum+value,0),1);
  const [available,held,spent]=parts.map(([,value])=>formatCredits(value));
  return <div className="tw-plus-meter" role="img" aria-label={`${ui('本期')} ${formatCredits(credits)} ${ui('积分：可用')} ${available}${ui('，预留中')} ${held}${ui('，已用')} ${spent}`}>
    {parts.filter(([,value])=>value>0).map(([part,value])=><span key={part} data-part={part} style={{width:`${(value/total*100).toFixed(2)}%`}}/>)}
  </div>;
}

function PlusLedger({request,entries,nextCursor}){
  const [older,setOlder]=useState([]),[cursor,setCursor]=useState(nextCursor),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const generation=useRef(0);
  useEffect(()=>{++generation.current;setOlder([]);setCursor(nextCursor);setBusy(false);setError('');return()=>{++generation.current;};},[entries,nextCursor]);
  async function more(){
    if(busy||!cursor)return;const id=generation.current;setBusy(true);setError('');
    try{const page=await request('/ledger?cursor='+encodeURIComponent(cursor));if(id===generation.current){setOlder(v=>[...v,...page.entries]);setCursor(page.nextCursor);}}
    catch(e){if(id===generation.current)setError(e.message);}finally{if(id===generation.current)setBusy(false);}
  }
  const grouped=new Map(),rows=[];
  for(const entry of [...(entries||[]),...older]){
    if(!entry.operationKey){rows.push(entry);continue;}
    let line=grouped.get(entry.operationKey);
    if(!line){line={...entry,task:true};grouped.set(entry.operationKey,line);rows.push(line);}
    if(entry.kind==='reserve')line.reserved=entry.heldDelta;
    else if(['settle','release'].includes(entry.kind)){
      line.reserved=-entry.heldDelta;line.actual=entry.charged||0;line.released=-entry.heldDelta-line.actual;
    }
  }
  return <details className="tw-plus-card tw-plus-ledger"><summary>{ui('任务积分流水')}</summary><div className="tw-plus-card-body">
    {rows.length?<ol>{rows.map((entry,i)=>{
      if(entry.task)return <li key={entry.operationKey}><span>{entry.operationKey}</span><small>{new Date(entry.at).toLocaleString(globalSite ? 'en' : 'zh-CN')}</small><strong>{ui('预留')} {entry.reserved} {ui('· 实扣')} {entry.actual??ui('待核对')} {ui('· 已释放')} {entry.released??'—'}</strong></li>;
      const sign=entry.kind==='settle'||entry.availableDelta<0?'minus':entry.availableDelta>0?'plus':'none';
      return <li key={entry.entryId||`${entry.kind}-${entry.operationKey||entry.cycleId}-${i}`}>
        <span className="tw-plus-ledger-kind" data-kind={entry.kind}>{labels[entry.kind]||entry.kind}</span>
        <small>{new Date(entry.at).toLocaleString(globalSite ? 'en' : 'zh-CN')}</small>
        <strong data-sign={sign}>{entry.kind==='settle'?`${ui('消耗')} ${entry.charged}`:entry.availableDelta>0?`+${entry.availableDelta}`:entry.availableDelta||'—'}</strong>
      </li>;})}</ol>:<p className="tw-plus-empty">{ui('暂无记录')}</p>}
    {cursor&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={more}>{busy?ui('正在加载…'):ui('加载更多记录')}</button>}
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}

// Use the original grant and verified amount even if catalog pricing changes.
function PlusRefundRequest({live=false,request,member,plan,hasPending,onChange}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const eligible=member.available>0&&member.held===0&&!hasPending;
  const granted=member.grantedCredits??plan.credits;
  const estimate=granted>0?Math.min(member.paidFen,Math.round(member.paidFen*(Number(member.available)||0)/granted))/100:0;
  async function apply(){setBusy(true);setError('');try{await request('/refund/request',{});await onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <details className="tw-plus-card tw-plus-refund"><summary>按剩余积分申请退款</summary><div className="tw-plus-card-body">
    <p className="tw-plus-refund-amount">预计可退 <strong>¥{estimate.toFixed(2)}</strong>（{formatCredits(member.available)} ÷ {formatCredits(granted)} × ¥{formatYuan(member.paidFen)}）</p>
    <p className="tw-plus-refund-terms">申请后暂停新任务，等待人工核对。退款成功后结束本周期会员并收回未用积分。预留中的任务须先结清。{!live&&'本次仅演练，不退真实款项。'}</p>
    <button type="button" className="tw-plus-button is-danger" disabled={busy||!eligible} onClick={apply}>{busy?ui('正在提交…'):'确认提交退款申请'}</button>
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}

const SPEC_ERRORS={PLUS_UNSUPPORTED_MODEL:ui('所选模型不在当前方案内。'),PLUS_UNSUPPORTED_MODEL_DIMENSIONS:ui('所选模型不支持该清晰度。'),PLUS_INVALID_TIER:ui('当前方案暂不支持托管任务。')};

// Exercises the same authenticated reservation APIs. Deliberately separate from
// real drawing: mock tariff and images must never masquerade as a paid service.
export function PlusSimulationTasks({request,member,pending,onChange,allowStart=true,catalog=null,tier='plus'}){
  const [spec,setSpec]=useState({path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'2K',aspectRatio:'landscape'});
  const [quote,setQuote]=useState(null),[operation,setOperation]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const keyRef=useRef(null),live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{if(pending&&!keyRef.current){keyRef.current=pending.key;setOperation(pending);if(pending.spec)setSpec(pending.spec);}},[pending]);
  const resolve=s=>resolveManagedModels({catalog,tier,mode:s.mode,mainModel:s.mainModel,imageModel:s.imageModel});
  const limits=resolveEntitlements(tier);
  const resolved=resolve(spec),sizes=spec.path==='png'?imageSizesFor(resolved.image):['1K','2K'];
  // A model change keeps the size when the new model accepts it, else falls back to 2K or its first size.
  const fit=s=>{if(s.path!=='png')return s;const allowed=imageSizesFor(resolve(s).image);return allowed.length&&!allowed.includes(s.imageSize)?{...s,imageSize:allowed.includes('2K')?'2K':allowed[0]}:s;};
  const change=patch=>{setSpec(s=>fit({...s,...patch}));setQuote(null);setError('');};
  async function estimate(){
    const issue=managedTaskIssue({catalog,tier,mode:spec.mode,candidates:spec.candidates,reviews:spec.reviews,path:spec.path,imageSize:spec.imageSize,aspectRatio:spec.aspectRatio,resolved});
    if(issue){setError(issue);return;}
    let body;
    try{body=plusTaskSpec({...spec,tier,mainModel:spec.mainModel||undefined,imageModel:spec.path==='png'&&spec.imageModel||undefined},catalogPricingVersion(catalog));}
    catch(e){setError(SPEC_ERRORS[e.code||e.message]||e.message);return;}
    setBusy(true);setError('');
    try{const q=await request('/quote',body);if(live.current)setQuote({...q,spec:q.spec||body});}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}
  }
  async function submit(){
    if(!quote||busy)return;setBusy(true);setError('');
    const key=keyRef.current||crypto.randomUUID();keyRef.current=key;const quoted=quote;setQuote(null);
    try{const op=await request('/jobs',{key,quote:quoted.token,spec:quoted.spec});if(live.current){setOperation(op);setQuote(null);}await onChange();}
    catch(e){if(live.current){if(e.status>=400&&e.status<500&&e.code!=='PLUS_IDEMPOTENCY_CONFLICT'){keyRef.current=null;setQuote(null);setOperation(null);}else setOperation({key,status:'unknown'});setError(e.message);}}
    finally{if(live.current)setBusy(false);}
  }
  async function poll(){if(!keyRef.current)return;setBusy(true);setError('');try{const result=await request('/jobs/'+encodeURIComponent(keyRef.current));if(live.current)setOperation(result.operation);await onChange();}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}}
  async function cancel(){setBusy(true);try{const op=await request('/jobs/'+encodeURIComponent(keyRef.current)+'/cancel',{});if(live.current)setOperation(op);await onChange();}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}}
  const terminal=['settled','released'].includes(operation?.status),locked=Boolean(keyRef.current&&!terminal);
  return <details className="tw-plus-card tw-plus-simulation"><summary>{ui('积分流程演练')}</summary><div className="tw-plus-card-body">
    <p className="tw-plus-muted">{ui('模拟扣分与占位结果，不代表正式扣分标准，不调用模型。')}</p>
    {!allowStart&&<p role="status">{ui('新任务已暂停，原任务仍可查询和结算。')}</p>}
    <fieldset disabled={busy||locked||!allowStart}><legend>{ui('任务设置')}</legend><div className="tw-plus-fields">
      <ControlField label={<>{ui('格式')}</>}><select value={spec.path} onChange={e=>change({path:e.target.value})}><option value="png">PNG</option><option value="svg">SVG</option></select></ControlField>
      <ControlField label={<>{ui('模式')}</>}><select value={spec.mode} onChange={e=>change({mode:e.target.value})}>{MANAGED_MODES.map(id=><option key={id} value={id} disabled={!limits.managedModes.includes(id)}>{MODE_LABELS[id]}{!limits.managedModes.includes(id)&&' · Pro'}</option>)}</select></ControlField>
      <ControlField label={<>{ui('文本模型')}</>}><select value={spec.mainModel||''} onChange={e=>change({mainModel:e.target.value||undefined})}>{managedModelOptions({groups:managedModelGroups(catalog,tier,'text'),value:spec.mainModel,autoLabel:`${ui('按模式自动 ·')} ${resolved.presetText?.label||'—'}`})}</select></ControlField>
      {spec.path==='png'&&<ControlField label={<>{ui('绘图模型')}</>}><select value={spec.imageModel||''} onChange={e=>change({imageModel:e.target.value||undefined})}>{managedModelOptions({groups:managedModelGroups(catalog,tier,'image'),value:spec.imageModel,autoLabel:`${ui('按模式自动 ·')} ${resolved.presetImage?.label||'—'}`})}</select></ControlField>}
      <ControlField label={<>{ui('候选数')}</>}><input type="number" min="1" max={limits.maxCandidates} value={spec.candidates} onChange={e=>change({candidates:Number(e.target.value)})}/></ControlField>
      <ControlField label={<>{ui('评审轮数')}</>}><input type="number" min="1" max={limits.maxReviewRounds} value={spec.reviews} onChange={e=>change({reviews:Number(e.target.value)})}/></ControlField>
      <ControlField label={<>{ui('清晰度')}</>}><select value={spec.imageSize} onChange={e=>change({imageSize:e.target.value})}>{!sizes.includes(spec.imageSize)&&<option value={spec.imageSize} disabled>{`${spec.imageSize} ${ui('· 当前模型不适用')}`}</option>}{sizes.map(x=><option key={x} value={x} disabled={!limits.allowedImageSizes.includes(x)}>{x}{!limits.allowedImageSizes.includes(x)&&' · Pro'}</option>)}</select></ControlField>
    </div></fieldset>
    <div className="tw-plus-sim-actions">
      {!locked&&!terminal&&<button type="button" className="tw-plus-button is-quiet" onClick={estimate} disabled={busy||!allowStart||member.status!=='active'}>{ui('查看本次预留积分')}</button>}
      {locked&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={poll}>{ui('查询原任务并结算')}</button>}
      {operation?.status==='reserved'&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={cancel}>{ui('取消未提交任务')}</button>}
      {terminal&&<button type="button" className="tw-plus-button is-quiet" onClick={()=>{keyRef.current=null;setOperation(null);setQuote(null);}}>{ui('新建演练任务')}</button>}
    </div>
    {quote&&<div className="tw-plus-sim-confirm"><strong>{ui('本次预留')} {formatCredits(quote.credits)} {ui('积分（模拟）')}</strong><p>{ui('提交后先预留；结果或费用未知时保持预留，等待核对。')}</p><div className="tw-plus-sim-actions"><button type="button" className="tw-primary tw-plus-button" disabled={busy||!allowStart} onClick={submit}>{ui('确认并开始演练')}</button><button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={()=>setQuote(null)}>{ui('取消')}</button></div></div>}
    {operation&&<p role="status">{({reserved:ui('积分已预留'),submitting:ui('正在提交'),running:ui('等待结算'),unknown:ui('结果待核对；不会重复提交'),settled:ui('任务已结算'),released:ui('预留已释放')})[operation.status]}</p>}
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}
