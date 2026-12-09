import ControlField from './ControlField.jsx';
import InfoTip from './InfoTip.jsx';
import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {ArrowUpRight,Check,Sparkles} from 'lucide-react';
import {PLUS_PRESETS,PLUS_PRODUCT} from '../../../../packages/api/src/plus.mjs';
import {createPlusClient} from '../plus/plusClient.js';
import './plus.css';
export {createPlusClient} from '../plus/plusClient.js';

const date=value=>value?new Date(value*1000).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}):'—';
const labels={grant:'周期发放',reserve:'任务预留',settle:'任务结算',release:'失败释放',expired:'周期到期',suspended:'权益待核对',period_review:'会员周期异常',period_corrected:'平台周期修正',refund_requested:'退款申请',refund_confirmed:'退款权益收回'};
// Every figure comes from the public product contract, never a local copy.
const PRICE=PLUS_PRODUCT.priceFen/100,CREDITS=PLUS_PRODUCT.credits,CREDIT_YUAN=(PLUS_PRODUCT.creditCostMicros/1000000).toFixed(2);
const MODES=Object.values(PLUS_PRESETS).map(preset=>preset.label).join(' / ');
const STATUS={active:'会员生效中',expired:'会员已到期',suspended:'权益待核对',review_required:'会员周期待核对',refund_requested:'退款处理中',refunded:'本期权益已收回'};
const STATUS_TONE={active:'success',suspended:'warning',review_required:'warning',refund_requested:'warning'};
const SUMMARY_STATES=new Set(['active','refund_requested','suspended','review_required','expired']);
const PAYMENT_TEXT={pending:'等待支付确认。完成购买后，请点击查询。',checking:'正在向支付平台核对',confirmed:'已由后端确认会员权益',unknown:'支付结果待确认，不重复购买。',left:'已退出购买；是否支付成功仍需查询确认。',blocked:'上期权益仍需核对，暂不提供再次购买入口。',paused:'新购买已暂停，已有会员仍可核对状态。',unavailable:'暂时无法购买，请稍后查询'};
const PAYMENT_TONE={pending:'info',checking:'info',left:'info',confirmed:'success',unknown:'warning',blocked:'warning',paused:'warning',unavailable:'warning'};
const FREE_FEATURES=['完整 PNG / SVG 科研绘图、精修与矢量编辑','自由接入多渠道 API 密钥或观猹 TokenDance 授权','渠道直连计费，图研不收加价','完整使用期刊规范、科研图型与参考图检索'];
const PLUS_FEATURES=['免配 API 密钥，开箱即用国内精选模型',`${MODES} 三档智能模式自由切换`,`PNG（1K / 2K）与 SVG 矢量绘图共用 ${CREDITS} 积分`,'按实际模型用量透明结算，失败释放预留','有效期内支持按未用积分比例申请退款'];

function planScrollTarget(track,card){
  const max=Math.max(0,track.scrollWidth-track.clientWidth);
  const centered=card.offsetLeft-(track.clientWidth-card.offsetWidth)/2;
  return Math.min(max,Math.max(0,centered));
}

export default function PlusPanel({userId,apiBase='',enabled=false,request:providedRequest,onOpenModels}){
  const request=useCallback((...args)=>providedRequest?providedRequest(...args):createPlusClient(apiBase,userId)(...args),[providedRequest,apiBase,userId]);
  const [catalog,setCatalog]=useState(null),[account,setAccount]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [purchase,setPurchase]=useState(null),[paymentState,setPaymentState]=useState('idle'),[closed,setClosed]=useState(false);
  const [activePlan,setActivePlan]=useState('plus');
  const generation=useRef(0),assets=useRef(null),plansTrack=useRef(null),freeCard=useRef(null),plusCard=useRef(null);
  const snapFrame=useRef(0),wasScrollable=useRef(false),scrollTarget=useRef(null),activePlanRef=useRef('plus'),ids=useId();
  activePlanRef.current=activePlan;
  useEffect(()=>{
    const id=++generation.current,controller=new AbortController();setCatalog(null);setAccount(null);setPurchase(null);setPaymentState('idle');setError('');setBusy(false);setClosed(false);
    wasScrollable.current=false;scrollTarget.current=null;setActivePlan('plus');
    if(!enabled||!userId)return()=>controller.abort();
    Promise.all([request('/catalog',undefined,controller.signal),request('/account',undefined,controller.signal)]).then(([c,a])=>{if(generation.current===id){setCatalog(c);setAccount(a);setPaymentState(a.checkoutPending?'pending':'idle');}}).catch(e=>{if(!controller.signal.aborted&&generation.current===id){if(e.status===404)setClosed(true);else setError(e.message);}});
    return()=>{++generation.current;controller.abort();};
  },[enabled,userId,request]);
  useEffect(()=>()=>{if(snapFrame.current)window.cancelAnimationFrame?.(snapFrame.current);},[]);
  useLayoutEffect(()=>{
    if(!catalog)return;
    const track=plansTrack.current;
    if(!track)return;
    const align=()=>{
      const scrollable=track.scrollWidth>track.clientWidth+4;
      if(scrollable&&!wasScrollable.current){
        const card=activePlanRef.current==='free'?freeCard.current:plusCard.current;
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
    const track=plansTrack.current,card=plan==='free'?freeCard.current:plusCard.current;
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
      const track=plansTrack.current,free=freeCard.current,plus=plusCard.current;
      if(!track||!free||!plus||track.scrollWidth<=track.clientWidth+4)return;
      const locked=scrollTarget.current;
      if(locked){
        if(Date.now()<locked.until&&Math.abs(track.scrollLeft-locked.left)>4)return;
        scrollTarget.current=null;
      }
      const center=track.scrollLeft+track.clientWidth/2;
      const freeDist=Math.abs(free.offsetLeft+free.offsetWidth/2-center);
      const plusDist=Math.abs(plus.offsetLeft+plus.offsetWidth/2-center);
      setActivePlan(plusDist<=freeDist?'plus':'free');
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
  async function refresh(){const id=generation.current,a=await request('/account');if(generation.current===id)setAccount(a);}
  async function checkPayment(){
    if(busy)return;const id=generation.current;setBusy(true);setError('');setPaymentState('checking');
    try{const result=await request('/membership/check',{});if(generation.current!==id)return;
      setAccount(a=>({...a,membership:result.membership}));
      if(result.membership.status==='active'){setPurchase(null);setPaymentState('confirmed');await refresh();}
      else{setPurchase(result.purchaseUrl||null);setPaymentState(result.purchaseBlocked?'blocked':result.purchasePaused?'paused':result.purchaseUrl?'pending':'unavailable');}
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
  if(closed)return <section className="tw-plus" aria-label="Plus 套餐"><p className="tw-plus-closed" role="status">Plus 尚未开放</p></section>;
  if(!catalog)return <section className="tw-plus" aria-label="Plus 套餐" aria-busy={error?undefined:'true'}>{error?<p role="alert">{error}</p>:<PlusSkeleton/>}</section>;
  const member=account?.membership||{},status=member.status,active=status==='active',live=catalog.environment==='live';
  const statusLabel=STATUS[status]||'尚未开通',tone=STATUS_TONE[status]||'neutral';
  const cta=busy?'正在查询…':['pending','unknown','left'].includes(paymentState)?'查询购买结果':status==='expired'?'查看续购入口':member.cycleId||active?'核对会员状态':catalog.newPurchasesEnabled===false?'查询会员状态':live?'购买 Plus':'查看沙箱购买入口';
  const paymentText=PAYMENT_TEXT[paymentState]||(!catalog.paymentConfigured?(live?'开通准备中':'沙箱凭证尚未配置'):live?(catalog.newPurchasesEnabled?'':'暂未开放购买'):'本页为沙箱，不产生真实扣款。');
  return <section className="tw-plus" aria-label="Plus 套餐">
    <header className="tw-plus-hero">
      <span className="tw-plus-env" data-env={live?'live':'sandbox'}>{live?'管理员内测':'沙箱预览'}</span>
      <h2 className="tw-plus-title">选择你的图研方案</h2>
      {SUMMARY_STATES.has(status)&&<p className="tw-plus-summary" data-tone={tone}>
        <span className="tw-plus-summary-dot" aria-hidden="true"/>
        <span>{`${statusLabel}${member.expiresAt?` · ${status==='review_required'?'平台返回到期':'有效期至'} ${date(member.expiresAt)}`:''}`}</span>
        <button type="button" className="tw-plus-summary-link" onClick={showAssets}>查看积分与周期</button>
      </p>}
    </header>

    <div className="tw-plus-plan-switch" role="group" aria-label="切换方案">
      <button type="button" className="tw-plus-plan-tab" data-plan="free" aria-pressed={activePlan==='free'} onClick={()=>selectPlan('free')}>免费版</button>
      <button type="button" className="tw-plus-plan-tab" data-plan="plus" aria-pressed={activePlan==='plus'} onClick={()=>selectPlan('plus')}>图研 Plus</button>
    </div>

    <div className="tw-plus-plans" ref={plansTrack} onScroll={syncActivePlan} onPointerDown={()=>{scrollTarget.current=null;}} onTouchStart={()=>{scrollTarget.current=null;}}>
      <article className="tw-plus-plan" ref={freeCard} aria-labelledby={`${ids}-free`} onClick={e=>handlePlanCardClick('free',e)}>
        <div className="tw-plus-plan-head"><h3 id={`${ids}-free`}>免费版</h3><span className="tw-plus-tag">自有 API</span></div>
        <p className="tw-plus-plan-price"><strong>¥0</strong><span>/ 月</span></p>
        <div className="tw-plus-plan-meta" aria-hidden="true"/>
        <p className="tw-plus-plan-lede">接入自有密钥或观猹授权</p>
        <div className="tw-plus-plan-action">{onOpenModels
          ?<button type="button" className="tw-plus-button" onClick={onOpenModels}>前往模型管理</button>
          :<p className="tw-plus-plan-current"><Check size={16} aria-hidden="true"/>当前可用</p>}</div>
        <PlusFeatures items={FREE_FEATURES}/>
      </article>

      <article className="tw-plus-plan is-featured" ref={plusCard} aria-labelledby={`${ids}-plus`} onClick={e=>handlePlanCardClick('plus',e)}>
        <span className="tw-plus-plan-badge" data-current={active?'true':undefined}>{active?'当前方案':'推荐'}</span>
        <div className="tw-plus-plan-head"><h3 id={`${ids}-plus`}><Sparkles size={18} aria-hidden="true"/>图研 Plus</h3></div>
        <p className="tw-plus-plan-price"><strong>{`¥${PRICE}`}</strong><span>/ 月</span></p>
        <div className="tw-plus-plan-meta">
          <span className="tw-plus-credits">{`${CREDITS} 积分`}</span>
          <InfoTip label="积分换算说明" title="积分怎么算">
            <span className="info-tip-line">{`¥${CREDIT_YUAN} = 1 积分，每期 ${CREDITS} 积分。`}</span>
            <span className="info-tip-line">按实际模型用量扣减，整项任务向上取整一次。</span>
            <span className="info-tip-line">{`有效期内可按未用积分 ÷ ${CREDITS} × ¥${PRICE} 申请退款。`}</span>
          </InfoTip>
        </div>
        <p className="tw-plus-plan-lede">免配置直用国内精选模型，专注科研作图</p>
        <div className="tw-plus-plan-action tw-plus-cta">
          <button type="button" className={`tw-primary tw-plus-button${purchase&&!active?' is-subdued':''}`} onClick={checkPayment} disabled={busy||!catalog.paymentConfigured}>{cta}</button>
          {purchase&&<div className="tw-plus-paybar">
            <div className="tw-plus-paybar-actions">
              {!active&&<a className="tw-plus-pay" href={purchase} target="_blank" rel="noopener noreferrer" onClick={()=>setPaymentState('pending')}>{live?`支付 ¥${PRICE}`:`模拟购买 ¥${PRICE}`}<ArrowUpRight size={16} aria-hidden="true"/></a>}
              <button type="button" className="tw-plus-button is-quiet" onClick={()=>{setPurchase(null);setPaymentState('left');}}>返回套餐</button>
            </div>
            {live&&<p className="tw-plus-paybar-terms">{`本次支付 ¥${PRICE}，购买一个日历月会员；不自动续费，周期结束未用积分失效。`}</p>}
          </div>}
          <p role="status" className="tw-plus-payment-status" data-tone={PAYMENT_TONE[paymentState]||'neutral'}>{paymentText}</p>
          {error&&<p role="alert">{error}</p>}
        </div>
        <PlusFeatures items={PLUS_FEATURES}/>
        <div className="tw-plus-plan-foot">
          <p className="tw-plus-plan-rules">日历月有效 · 不自动续费 · 到期清零不结转</p>
          <details className="tw-plus-rules"><summary>积分与退款规则</summary>
            <p>{`正式使用按模型计费成本换算：每 ¥${CREDIT_YUAN} 对应 1 积分，整项任务向上取整一次。失败任务只结算已确认的用量；费用未知时保留预留，等待核对。`}</p>
            <p>{`有效期内可按未用积分 ÷ ${CREDITS} × ¥${PRICE} 申请退款。提交申请后暂停新任务，退款成功后结束本期会员、收回余分。`}</p>
            <p>支付确认后生效，有效期以账户显示为准。有效期内不可重复购买；到期手动续购。</p>
            {!live&&<p>当前为沙箱演练，模拟扣分不是正式用量；未开放真实收款。</p>}
          </details>
        </div>
      </article>
    </div>

    <section className="tw-plus-assets" ref={assets} tabIndex={-1} aria-labelledby={`${ids}-assets`}>
      <div className="tw-plus-assets-head">
        <h3 id={`${ids}-assets`}>我的积分与周期</h3>
        <span className="tw-plus-status" data-tone={tone}>{statusLabel}</span>
        {member.expiresAt&&<span className="tw-plus-expiry">{status==='review_required'?'平台返回到期时间':'会员到期时间'} {date(member.expiresAt)}</span>}
      </div>
      <PlusCreditMeter member={member}/>
      <dl className="tw-plus-balances">
        <div data-part="available"><dt>可用积分</dt><dd>{member.available||0}</dd></div>
        <div data-part="held"><dt>预留中</dt><dd>{member.held||0}</dd></div>
        <div data-part="spent"><dt>本期已用</dt><dd>{member.spent||0}</dd></div>
      </dl>
      {member.lockedCredits>0&&<p role="status" className="tw-plus-note">待处理积分：{member.lockedCredits}，记录保留，暂不可用。</p>}
      {status==='refund_requested'&&<p role="status" className="tw-plus-note">退款申请待人工处理：¥{(member.refundFen/100).toFixed(2)}。尚未退款，本期暂停新任务。</p>}
    </section>

    <div className="tw-plus-records">
      <PlusLedger key={`ledger:${userId}`} request={request} entries={account?.ledger} nextCursor={account?.ledgerNextCursor}/>
      {active&&<PlusRefundRequest live={live} request={request} member={member} hasPending={Boolean(account?.pending?.length)} onChange={refresh}/>}
    </div>
    {catalog.executionMode==='simulation'&&<PlusSimulationTasks key={`simulation:${userId}`} request={request} member={member} pending={account?.pending?.[0]} allowStart={catalog.newTasksEnabled===true} onChange={refresh}/>}
  </section>;
}

function PlusSkeleton(){
  return <><p role="status" className="tw-plus-sr">正在载入套餐…</p><div className="tw-plus-skeleton" aria-hidden="true"><span/><span/></div></>;
}

function PlusFeatures({items}){
  return <ul className="tw-plus-features">{items.map(item=><li key={item}><Check size={16} aria-hidden="true"/><span>{item}</span></li>)}</ul>;
}

// Remaining-balance bar over the period's grant: available, then held, then spent.
function PlusCreditMeter({member}){
  const parts=[['available',member.available],['held',member.held],['spent',member.spent]].map(([part,value])=>[part,Math.max(0,Number(value)||0)]);
  const total=Math.max(CREDITS,parts.reduce((sum,[,value])=>sum+value,0));
  const [available,held,spent]=parts.map(([,value])=>value);
  return <div className="tw-plus-meter" role="img" aria-label={`本期 ${CREDITS} 积分：可用 ${available}，预留中 ${held}，已用 ${spent}`}>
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
  const rows=[...(entries||[]),...older];
  return <details className="tw-plus-card tw-plus-ledger"><summary>积分记录</summary><div className="tw-plus-card-body">
    {rows.length?<ol>{rows.map((entry,i)=>{
      const sign=entry.kind==='settle'||entry.availableDelta<0?'minus':entry.availableDelta>0?'plus':'none';
      return <li key={entry.entryId||`${entry.kind}-${entry.operationKey||entry.cycleId}-${i}`}>
        <span className="tw-plus-ledger-kind" data-kind={entry.kind}>{labels[entry.kind]||entry.kind}</span>
        <small>{new Date(entry.at).toLocaleString('zh-CN')}</small>
        <strong data-sign={sign}>{entry.kind==='settle'?`消耗 ${entry.charged}`:entry.availableDelta>0?`+${entry.availableDelta}`:entry.availableDelta||'—'}</strong>
      </li>;})}</ol>:<p className="tw-plus-empty">暂无记录</p>}
    {cursor&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={more}>{busy?'正在加载…':'加载更多记录'}</button>}
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}

function PlusRefundRequest({live=false,request,member,hasPending,onChange}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const eligible=member.available>0&&member.held===0&&!hasPending;
  async function apply(){setBusy(true);setError('');try{await request('/refund/request',{});await onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
  return <details className="tw-plus-card tw-plus-refund"><summary>按剩余积分申请退款</summary><div className="tw-plus-card-body">
    <p className="tw-plus-refund-amount">预计可退 <strong>¥{(Math.round(PLUS_PRODUCT.priceFen*member.available/CREDITS)/100).toFixed(2)}</strong>（{member.available} ÷ {CREDITS} × ¥{PRICE}）</p>
    <p className="tw-plus-refund-terms">申请后暂停新任务，等待人工核对。退款成功后结束本周期会员并收回未用积分。预留中的任务须先结清。{!live&&'本次仅演练，不退真实款项。'}</p>
    <button type="button" className="tw-plus-button is-danger" disabled={busy||!eligible} onClick={apply}>{busy?'正在提交…':'确认提交退款申请'}</button>
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}

// Exercises the same authenticated reservation APIs. Deliberately separate from
// real drawing: mock tariff and images must never masquerade as a paid service.
export function PlusSimulationTasks({request,member,pending,onChange,allowStart=true}){
  const [spec,setSpec]=useState({path:'png',mode:'fast',kind:'generate',candidates:1,reviews:1,imageSize:'2K',aspectRatio:'landscape'});
  const [quote,setQuote]=useState(null),[operation,setOperation]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const keyRef=useRef(null),live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  useEffect(()=>{if(pending&&!keyRef.current){keyRef.current=pending.key;setOperation(pending);if(pending.spec)setSpec(pending.spec);}},[pending]);
  const change=patch=>{setSpec(s=>({...s,...patch}));setQuote(null);setError('');};
  async function estimate(){setBusy(true);setError('');try{const q=await request('/quote',spec);if(live.current)setQuote(q);}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}}
  async function submit(){
    if(!quote||busy)return;setBusy(true);setError('');
    const key=keyRef.current||crypto.randomUUID();keyRef.current=key;setQuote(null);
    try{const op=await request('/jobs',{key,quote:quote.token,spec});if(live.current){setOperation(op);setQuote(null);}await onChange();}
    catch(e){if(live.current){if(e.status>=400&&e.status<500&&e.code!=='PLUS_IDEMPOTENCY_CONFLICT'){keyRef.current=null;setQuote(null);setOperation(null);}else setOperation({key,status:'unknown'});setError(e.message);}}
    finally{if(live.current)setBusy(false);}
  }
  async function poll(){if(!keyRef.current)return;setBusy(true);setError('');try{const result=await request('/jobs/'+encodeURIComponent(keyRef.current));if(live.current)setOperation(result.operation);await onChange();}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}}
  async function cancel(){setBusy(true);try{const op=await request('/jobs/'+encodeURIComponent(keyRef.current)+'/cancel',{});if(live.current)setOperation(op);await onChange();}catch(e){if(live.current)setError(e.message);}finally{if(live.current)setBusy(false);}}
  const terminal=['settled','released'].includes(operation?.status),locked=Boolean(keyRef.current&&!terminal);
  return <details className="tw-plus-card tw-plus-simulation"><summary>积分流程演练</summary><div className="tw-plus-card-body">
    <p className="tw-plus-muted">模拟扣分与占位结果，不代表正式扣分标准，不调用模型。</p>
    {!allowStart&&<p role="status">新任务已暂停，原任务仍可查询和结算。</p>}
    <fieldset disabled={busy||locked||!allowStart}><legend>任务设置</legend><div className="tw-plus-fields">
      <ControlField label={<>格式</>}><select value={spec.path} onChange={e=>change({path:e.target.value})}><option value="png">PNG</option><option value="svg">SVG</option></select></ControlField>
      <ControlField label={<>模式</>}><select value={spec.mode} onChange={e=>change({mode:e.target.value})}>{Object.entries(PLUS_PRESETS).map(([id,p])=><option key={id} value={id}>{p.label}</option>)}</select></ControlField>
      <ControlField label={<>候选数</>}><input type="number" min="1" max="6" value={spec.candidates} onChange={e=>change({candidates:Number(e.target.value)})}/></ControlField>
      <ControlField label={<>评审轮数</>}><input type="number" min="1" max="5" value={spec.reviews} onChange={e=>change({reviews:Number(e.target.value)})}/></ControlField>
      <ControlField label={<>清晰度</>}><select value={spec.imageSize} onChange={e=>change({imageSize:e.target.value})}>{['1K','2K'].map(x=><option key={x}>{x}</option>)}</select></ControlField>
    </div></fieldset>
    <div className="tw-plus-sim-actions">
      {!locked&&!terminal&&<button type="button" className="tw-plus-button is-quiet" onClick={estimate} disabled={busy||!allowStart||member.status!=='active'}>查看本次预留积分</button>}
      {locked&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={poll}>查询原任务并结算</button>}
      {operation?.status==='reserved'&&<button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={cancel}>取消未提交任务</button>}
      {terminal&&<button type="button" className="tw-plus-button is-quiet" onClick={()=>{keyRef.current=null;setOperation(null);setQuote(null);}}>新建演练任务</button>}
    </div>
    {quote&&<div className="tw-plus-sim-confirm"><strong>本次预留 {quote.credits} 积分（模拟）</strong><p>提交后先预留；结果或费用未知时保持预留，等待核对。</p><div className="tw-plus-sim-actions"><button type="button" className="tw-primary tw-plus-button" disabled={busy||!allowStart} onClick={submit}>确认并开始演练</button><button type="button" className="tw-plus-button is-quiet" disabled={busy} onClick={()=>setQuote(null)}>取消</button></div></div>}
    {operation&&<p role="status">{({reserved:'积分已预留',submitting:'正在提交',running:'等待结算',unknown:'结果待核对；不会重复提交',settled:'任务已结算',released:'预留已释放'})[operation.status]}</p>}
    {error&&<p role="alert">{error}</p>}
  </div></details>;
}
