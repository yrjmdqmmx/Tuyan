import { useEffect, useState } from 'react';
import { AUTH_BASE_DEFAULT } from '../config.js';
import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import { createPlusClient } from './plusClient.js';

// Anonymous visitors see the public offer list, never an account, ledger,
// grant or checkout. Do not infer prices from another edition's catalog.
export default function PlanPreview({onSignIn}) {
  const [plans,setPlans] = useState(null), [attempt,retry] = useState(0);
  useEffect(() => {
    let live = true;
    setPlans(null);
    createPlusClient(AUTH_BASE_DEFAULT,'')('/catalog').then(catalog => {
      if (!live) return;
      const offers = catalog.enabled && catalog.capabilities?.canView && catalog.tierOrder?.map(id=>catalog.plans?.[id]);
      setPlans(offers ? offers.filter(p=>Number.isFinite(globalSite ? p?.priceUsd : p?.priceFen)) : []);
    }).catch(()=>{if(live)setPlans([]);});
    return ()=>{live=false;};
  },[attempt]);
  if (!plans) return <p role="status">{ui('正在加载订阅套餐…')}</p>;
  if (!plans.length) return <p role="status">{ui('页面暂不可用')} <button onClick={()=>retry(n=>n+1)}>{ui('重试')}</button></p>;
  return <section className="tw-plan-preview">
    <div>{plans.map(p=><article key={p.tier}><h2>{p.name}</h2>
      <strong>{globalSite ? '$'+p.priceUsd : '¥'+p.priceFen/100} {p.credits>0 && (globalSite ? '/ month' : ui('/ 月'))}</strong>
      <p>{p.credits ? p.credits.toLocaleString('en-US')+' '+ui('积分') : ui('我的模型')}</p>
    </article>)}</div>
    <button type="button" className="tw-primary" onClick={onSignIn}>{ui('登录图研')}</button>
    {globalSite && <a href="/pricing.html">Compare plans</a>}
  </section>;
}
