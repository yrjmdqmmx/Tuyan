import { GLOBAL_PAID_TIERS, GLOBAL_PLANS } from '../../../packages/api/src/plus-global.mjs';
import { RECOMMENDED_SUBSCRIPTION_TIER } from '../../../packages/api/src/entitlements.mjs';

const hosted = GLOBAL_PAID_TIERS.map(tier => {
  const {name, priceUsd, credits, maxConcurrent} = GLOBAL_PLANS[tier];
  return [name, priceUsd, credits.toLocaleString('en-US'), maxConcurrent];
});

function plans(includeFree = false) {
  const rows = includeFree ? [['BYOK Free', GLOBAL_PLANS.free.priceUsd, 'Unlimited', 'Standard'], ...hosted] : hosted;
  return `<table aria-label="Monthly plans in USD">
    <thead><tr><th scope="col">Plan</th><th scope="col">Price (USD)</th><th scope="col">Monthly credits</th><th scope="col">Concurrent jobs</th></tr></thead>
    <tbody>${rows.map(([name, price, credits, jobs]) => {
      const recommended = includeFree && name === GLOBAL_PLANS[RECOMMENDED_SUBSCRIPTION_TIER].name;
      return `<tr${recommended ? ' class="recommended"' : ''}>
        <th scope="row">${name}${recommended ? ' <span class="badge">Recommended</span>' : ''}</th>
        <td><strong>$${price}</strong> <span class="unit">/ month</span></td>
        <td>${credits}</td><td>${jobs}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}

const renewal = `<p>Hosted subscriptions auto-renew monthly. Creem, our Merchant of Record, processes payments and calculates applicable taxes and VAT at checkout.</p>
  <p>Cancel anytime in your account or the <a href="https://www.creem.io/portal/login">Creem customer portal</a>. Cancellation stops future renewals. Your remaining credits stay active through the end of the current billing period.</p>`;

export const pricing = `
  ${plans(true)}
  <h2 id="workflow">Workflow features by tier</h2>
  <table class="features" aria-labelledby="workflow">
    <thead><tr><th scope="col">Plan</th><th scope="col">Workflow</th><th scope="col">Projects / tasks</th></tr></thead>
    <tbody>
      <tr><th scope="row">BYOK Free</th><td>1 candidate, 1 review round, up to 2K, PNG and SVG at 300 DPI. 6 presets, 2 templates and 31 scientific icons.</td><td>1 / 20</td></tr>
      <tr><th scope="row">Plus</th><td>Fast and Balanced modes, 2 candidates, 2 rounds, PDF, EPS, TIFF and multi-panel figures. 22 presets, 6 templates and 86 scientific icons.</td><td>5 / 100</td></tr>
      <tr class="recommended"><th scope="row">Pro</th><td>All workflow features. Extreme reasoning, 6 candidates, 5 rounds, 4K, 600 DPI, editable PPTX, color locks and bilingual caption checks. All 60 presets, 12 templates and 162 scientific icons.</td><td>25 / 300</td></tr>
      <tr><th scope="row">Max &amp; Ultra</th><td>The same full workflow as Pro with higher limits on monthly credits, concurrent jobs, projects and synced tasks.</td><td>100 / 1,000</td></tr>
    </tbody>
  </table>
  <div class="details">
    <section><h2>Model access</h2>
      <p><b>BYOK Free</b> is free forever. Use your own API keys with any model you supply. Paid workflow features stay available with your keys until the plan expires, even at zero hosted credits. Your provider bills you directly.</p>
      <p>All hosted plans include Qwen and Seedream. Pro, Max and Ultra also include Gemini, Claude, GPT and Flux. Hosted model access follows each plan’s model table. GPT-6.3 Astra and Claude Fable 5.2 require Max or Ultra.</p>
    </section>
    <section><h2>Billing and cancellation</h2>${renewal}
      <a href="/billing-refund-policy.html">Billing &amp; Refund Policy <span aria-hidden="true">→</span></a>
    </section>
  </div>`;

export const billingPolicy = `
  ${plans()}
  <h2>Renewal and cancellation</h2>${renewal}
  <h2>Digital subscriptions and refunds</h2>
  <p><b>Unused subscriptions.</b> If you have spent no credits in the current period, request a full refund within 14 days of purchase or renewal.</p>
  <p><b>Partial use.</b> If you have spent credits, we review requests for a prorated refund based on the unused share of the period’s credits. Cancellation alone does not issue a refund.</p>
  <p><b>Failed jobs.</b> We debit the quoted credits before generation. If a job fails or never starts, we reverse that debit in full. We investigate uncertain outcomes and correct any duplicate or incorrect debits.</p>
  <h2>How to request a refund</h2>
  <p>Email {{contact}} with your account email, receipt number and reason. For a failed job, include the job ID. Never send card details or API keys.</p>
  <p>We email you the decision. Approved refunds go to your original payment method and the corresponding credits are removed. Credits have no cash value and cannot be transferred.</p>
  <p>Your statutory refund and withdrawal rights take precedence. We request any consent required for immediate digital delivery at checkout.</p>
  <h2>Bring your own key (BYOK)</h2>
  <p>Tuyan does not charge for BYOK. Your model provider bills you directly and handles refunds for those calls.</p>`;

export const pricingStyles = `
  main,footer{width:min(928px,100% - 36px)}
  main{margin-top:clamp(16px,3vh,32px);padding:clamp(24px,3.2vw,44px);font-size:15px;line-height:1.55}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px}
  header>a:last-child{font-size:14px;font-weight:600;text-decoration:none}
  header>a:last-child:hover{text-decoration:underline}
  h1{margin:22px 0 24px}
  table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #d9dfd7;border-radius:14px;overflow:hidden;font-variant-numeric:tabular-nums}
  th,td{text-align:right;padding:13px 18px;line-height:1.3}
  th:first-child{text-align:left}
  thead{background:#f4f6f1;color:#48564e;font-size:13px}
  thead th{font-weight:600}
  tbody th,td{border-top:1px solid #e2e6de;font-size:16px}
  tbody th,strong{font-weight:650;font-size:18px}
  .unit{font-size:13px;color:#56645d}
  .recommended{background:#e4f2e9;color:#164d3c}
  .recommended th{box-shadow:inset 3px 0 #28634d}
  .badge{display:inline-block;vertical-align:middle;margin:-2px 0 0 6px;padding:4px 9px;border-radius:16px;font-size:11px;font-weight:600;color:#fff;background:#28634d}
  .features th,.features td{padding:10px 14px;font-size:14px}
  .features th:first-child,.features td:last-child{white-space:nowrap}
  @media(min-width:721px){.features th:last-child{white-space:nowrap}.features+.details{margin-top:24px}}
  .features :is(th,td):nth-child(2){text-align:left;line-height:1.45}
  .details{display:grid;grid-template-columns:1fr 1.15fr;gap:46px}
  .details p:last-child{margin-bottom:0}
  @media(max-width:720px){
    main,footer{width:min(100% - 20px,680px)}
    main{margin-top:10px;padding:20px 14px;border-radius:16px}
    h1{margin:18px 0}
    th,td{padding:12px 5px}
    th:first-child{padding-left:10px}
    th:last-child,td:last-child{padding-right:10px}
    thead{font-size:12px}
    tbody th,td{font-size:14px}
    strong{font-size:16px}
    .unit{display:block;white-space:nowrap;font-size:11px}
    .badge{display:block;width:max-content;margin:4px 0 0;padding:3px 5px;font-size:10px}
    .features th,.features td{padding:9px 6px;font-size:13px}
    .features th:first-child{white-space:normal}
    .details{display:block}
  }
  @media(max-width:370px){
    main{padding-inline:9px}
    th,td{padding-inline:3px}
    tbody th,td{font-size:13px}
    thead{font-size:11px}
    .badge{padding:2px;font-size:9px}
  }`;
