import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, RefreshCw } from 'lucide-react';
import { activeSubscriptionTier, ENTITLEMENT_TIER_ORDER, RECOMMENDED_SUBSCRIPTION_TIER, resolveEntitlements } from '@paperbanana/api/entitlements';
import { creemRedirect, GLOBAL_PLANS } from '../../../../packages/api/src/plus-global.mjs';
import HostedModels from './HostedModels.jsx';
import { hasAdminTier } from './plusGate.js';
import './globalPlus.css';

const count = n => Number(n).toLocaleString('en-US');

function featureList(tier) {
  const e = resolveEntitlements(tier);
  const projects = e.maxProjects + (e.maxProjects === 1 ? ' project' : ' projects');
  const quota = projects + ' · ' + count(e.maxSyncedTasks) + ' tasks';
  const reviews = e.maxCandidates + (e.maxCandidates === 1 ? ' candidate' : ' candidates') +
    ' · ' + e.maxReviewRounds + (e.maxReviewRounds === 1 ? ' review' : ' reviews');
  if (tier === 'free') return [reviews, 'PNG and SVG', 'Up to 2K · ' + e.maxExportDpi + ' DPI', quota];
  if (tier === 'plus') return [reviews, 'PDF, EPS and TIFF', 'Multi-panel figures', quota];
  return [tier === 'pro' ? 'All workflow features' : 'All Pro features', reviews,
    '4K · ' + e.maxExportDpi + ' DPI · PPTX', quota];
}

function Offer({plan, current, recommended, children}) {
  const [expanded, setExpanded] = useState(recommended);
  return <article className="gb-offer" data-tier={plan.tier} data-recommended={recommended} aria-label={plan.name}>
    <div className="gb-name">
      <h3>{plan.name}</h3>
      <button className="gb-details" type="button" aria-label={plan.name+' features'} aria-controls={'features-'+plan.tier} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
        <ChevronDown size={16} aria-hidden="true"/>
      </button>
      {recommended && <span className="gb-badge">Recommended</span>}
    </div>
    <div className="gb-price"><strong>${plan.priceUsd}</strong>{plan.sellable && ' /mo'}</div>
    <div className="gb-volume">{plan.sellable ? <>
      <span>{count(plan.credits)} credits</span>
      <span>{plan.maxConcurrent} concurrent {plan.maxConcurrent === 1 ? 'job' : 'jobs'}</span>
    </> : <><span>Bring your own keys</span><span>Pay your provider</span></>}</div>
    <div className="gb-action">
      {current && <span className="gb-current"><Check size={14} aria-hidden="true"/>Current plan</span>}
      {children}
    </div>
    <ul id={'features-'+plan.tier} className="gb-features"  data-expanded={expanded}>
      {featureList(plan.tier).map(item=><li key={item}><Check size={14} aria-hidden="true"/>{item}</li>)}
    </ul>
  </article>;
}

async function billingLink(apiBase, userId, plan, signal) {
  const path = plan ? 'checkout' : 'portal';
  const response = await fetch(apiBase + '/api/creem/' + path, {
    method:'POST', credentials:'include', redirect:'error', signal,
    headers:{'Content-Type':'application/json','X-Workspace-Account':userId},
    body:JSON.stringify(plan ? {plan} : {}),
  });
  if (!response.ok) throw Object.assign(Error('Billing unavailable'),{status:response.status});
  const result = await response.json();
  const url = creemRedirect(plan ? result.checkout_url : result.portal_url);
  if (!url) throw Error('Invalid billing link');
  return url;
}

// Only the signed-in account response can confirm payment. Never persist redirect IDs or signatures.
export function clearBillingReturn() {
  const url = new URL(window.location.href);
  if (url.searchParams.get('billing') !== 'success') return;
  for (const key of ['billing','checkout_id','order_id','subscription_id','customer_id','product_id','request_id','signature'])
    url.searchParams.delete(key);
  window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
}

export default function GlobalPlusPanel({catalog, member, apiBase, userId, onOpenModels, refresh, returning}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(null);
  const staff = hasAdminTier(catalog,true);
  const activeTier = activeSubscriptionTier(member);
  const tier = staff ? 'ultra' : activeTier;
  const paid = activeTier !== 'free';
  const capabilities = catalog.capabilities || {};
  const portal = !staff && capabilities.creemPortal === true && (paid || member.hasCreemCustomer || member.portalAvailable);
  const checking = !staff && returning && (!paid || (!member.available && attempt < 4));
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(()=>()=>{
    pending.current?.abort();
    pending.current = null;
  },[]);
  useEffect(()=>{
    if (!checking || attempt >= 4 || busy) return;
    const timer = setTimeout(async()=>{
      try { await refreshRef.current(); }
      catch { /* Keep the last confirmed account and allow manual refresh. */ }
      setAttempt(n=>n+1);
    }, 1500 * (attempt+1));
    return ()=>clearTimeout(timer);
  },[checking,attempt,busy]);

  async function act(action, plan) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    setError('');
    try {
      if (action === 'refresh') await refresh();
      else {
        const url = await billingLink(apiBase,userId,plan,AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]));
        if (!controller.signal.aborted) globalThis.location.assign(url);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.status === 409 ? 'Account status changed. Refresh before continuing.'
        : action === 'refresh' ? 'Could not refresh your account. Try again.'
        : 'Could not open Creem. Refresh your status and try again.');
    } finally {
      if (pending.current === controller) {
        setBusy('');
        pending.current = null;
      }
    }
  }

  function cta(plan) {
    const id = plan.tier;
    if (!plan.sellable) return <button type="button" className="gb-button" onClick={onOpenModels}>Configure API keys</button>;
    if (paid) return portal && <button type="button" className="gb-button" disabled={!!busy} onClick={()=>act(id)}>
      {busy === id ? 'Opening…' : id === tier ? 'Manage billing' : 'Billing portal'}<ArrowUpRight size={15} aria-hidden="true"/>
    </button>;
    const offer = catalog.plans?.[id];
    const aligned = !offer || (offer.currency === 'USD' && offer.priceUsd === plan.priceUsd &&
      offer.credits === plan.credits && offer.maxConcurrent === plan.maxConcurrent);
    const enabled = capabilities.creemCheckout === true && aligned && ['inactive','expired'].includes(member.status) && !checking;
    return <button type="button" className="gb-button" disabled={!!busy || !enabled} onClick={()=>act(id,id)}>
      {busy === id ? 'Opening…' : enabled ? 'Subscribe' : checking ? 'Confirming…' : 'Opening soon'}
    </button>;
  }

  const end = member.expiresAt > 0 && member.expiresAt <= 8640000000000 ? new Date(member.expiresAt*1000) : null;
  const status = paid ? (member.cancelAtPeriodEnd ? 'Canceled' : 'Active') : member.status === 'expired' ? 'Expired' : staff ? 'Inactive' : 'No subscription';
  return <div className="gb-plans" lang="en">
    <header className="gb-heading">
      <h2>Plans &amp; credits</h2>
      {!staff && <a href="/pricing.html">Compare plans <ArrowUpRight size={15} aria-hidden="true"/></a>}
    </header>
    <section className="gb-account" aria-label="My credits & billing">
      <div className="gb-account-plan">
        <h3>My credits &amp; billing</h3>
        <div><span className="gb-badge">{GLOBAL_PLANS[tier].name}</span> {status}</div>
      </div>
      <div className="gb-balance"><strong>{member.available == null ? 'Unavailable' : count(member.available)}</strong> available credits</div>
      {end && <div className="gb-end">{paid ? member.cancelAtPeriodEnd ? 'Access until' : 'Period ends' : 'Expired on'}{' '}
        <time dateTime={end.toISOString()}>{end.toLocaleDateString('en-US',{dateStyle:'medium'})}</time>
      </div>}
      <div className="gb-account-actions">
        <button type="button" className="gb-button" disabled={!!busy} onClick={()=>act('refresh')}>
          <RefreshCw size={14} aria-hidden="true"/>{busy === 'refresh' ? 'Refreshing…' : 'Refresh status'}
        </button>
        {portal && <button type="button" className="gb-button" disabled={!!busy} onClick={()=>act('portal')}>
          {busy === 'portal' ? 'Opening…' : 'Manage billing & cancel'}<ArrowUpRight size={15} aria-hidden="true"/>
        </button>}
      </div>
    </section>
    {checking && <p role="status">Waiting for Creem to confirm your plan and credits. {attempt >= 4 && 'Refresh status in a moment.'}</p>}
    {error && <p role="alert">{error}</p>}
    <HostedModels catalog={catalog}/>
    {staff ? <button type="button" className="gb-button" onClick={onOpenModels}>Configure API keys</button> : <>
    <div className="gb-grid">
      {ENTITLEMENT_TIER_ORDER.map(id=>{
        const plan = GLOBAL_PLANS[id];
        return <Offer key={id} plan={plan} current={paid && tier === id} recommended={id === RECOMMENDED_SUBSCRIPTION_TIER}>
          {cta(plan)}
        </Offer>;
      })}
    </div>
    <footer className="gb-terms">
      <p>Prices in USD. Paid plans auto-renew monthly. Cancel anytime in the billing portal. <a href="/billing-refund-policy.html">14-day refunds for unused plans</a></p>
      <p>With your own API keys, you keep your plan’s features even at zero credits.</p>
    </footer>
    </>}
  </div>;
}
