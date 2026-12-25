import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GLOBAL_ORIGIN } from '../../../packages/api/src/site.mjs';
import { legalLinks } from '../src/lib/siteEdition.js';

const company = 'Ningbo Topology Technology Co., Ltd.';
const pages = {
  '/about.html': ['About Tuyan', `
    <p class="lead">A workspace for scientific figures and editable vector diagrams.</p>
    <p>Turn methods, reference images and data into figures. Refine a draft, compare versions and export artwork for your paper or presentation.</p>
    <h2>Open source and model access</h2>
    <p>Explore the <a href="https://github.com/yrjmdqmmx/Tuyan">source code</a> or connect a model provider with your own API key (BYOK). Your provider bills you directly. A global subscription with hosted credits is planned.</p>
    <h2>Operator</h2><p>${company} operates Tuyan for users outside Mainland China.</p>
    <a class="primary" href="/">Open workspace <span aria-hidden="true">→</span></a>`],
  '/terms-of-service.html': ['Terms of Service', `
    <p>These terms govern your use of Tuyan at tuyanlab.com, operated by ${company} This edition serves users outside Mainland China. By using the service, you agree to these terms and confirm you can enter into this agreement.</p>
    <h2>Accounts and acceptable use</h2>
    <p>Keep your credentials private. Only upload materials you have permission to process and share with your selected providers. Do not submit identifiable patient records or restricted research, falsify evidence, infringe rights, interfere with the service or bypass access or usage limits.</p>
    <h2>Research and intellectual property</h2>
    <p>You retain your rights to your inputs. As between you and Tuyan, you own your outputs to the extent permitted by law and the applicable provider terms. Results may be similar to others’ work. Check scientific accuracy, attribution, permissions and publication rules before use.</p>
    <p>You authorize us to store, process and transmit your materials as needed to provide and secure the service. Software and third-party assets remain subject to their respective licenses.</p>
    <h2>Models and credits</h2>
    <p>With BYOK you manage your own provider account and charges. Hosted tasks use Tuyan credits when available. Review the <a href="/billing-refund-policy.html">Billing &amp; Refund Policy</a> before committing to a paid plan.</p>
    <h2>Termination and changes</h2>
    <p>You can stop using Tuyan and delete your account in Settings. Export your work first. We may restrict or terminate access for abuse, security risks or legal requirements. Contact us to appeal. We will give notice of material changes. Applicable mandatory consumer rights remain in force.</p>`],
  '/privacy-policy.html': ['Privacy Policy', `
    <p>${company} is the data controller for Tuyan Global. Contact us at {{contact}} about your information.</p>
    <h2>What we collect and why</h2>
    <p>To provide your account and workspace we process your email address, profile, password hash or linked Google or GitHub identifier, session cookies, drafts, uploaded materials, model settings, outputs and usage. We use OAuth to sign you in without receiving your provider password.</p>
    <p>We process IP addresses, timestamps, device information and error logs for our legitimate interests in preventing abuse and maintaining security. We keep records required by law and seek consent where required for optional processing.</p>
    <h2>Models, keys and service providers</h2>
    <p>Browser keys stay in browser storage between requests. Account keys are stored encrypted on the server. When you run a task, our servers use the necessary credentials and send the selected inputs to the relevant model providers. Their processing and retention terms may differ. Remove keys in model settings and revoke them with your provider when no longer needed.</p>
    <p>Hosting, email, authentication and model providers may process data outside your country, including in Singapore. Where required, transfers must rely on an adequacy decision, appropriate safeguards such as standard contractual clauses or another lawful basis. Contact us for details or a copy of applicable safeguards.</p>
    <h2>Retention and deletion</h2>
    <p>We retain account data and saved work while needed to provide your workspace. After deletion, limited records may remain for security, legal obligations or disputes, and copies may persist until backups rotate. Logs are retained as needed to investigate incidents. Clear site data to remove browser-only copies.</p>
    <h2>Your choices</h2>
    <p>Use account settings to update your profile, export a backup or delete your account. Email us to request access, correction, export, erasure or restriction, object to processing or withdraw consent. We may verify your identity. You may lodge a complaint with your local data protection authority.</p>`],
  '/billing-refund-policy.html': ['Billing & Refund Policy', `
    <h2>Current availability</h2>
    <p>Global subscriptions are not yet on sale. There is no Tuyan subscription charge for using your own API key. Your model provider sets its prices, charges your account and handles refunds for those calls.</p>
    <h2>Pricing and renewal</h2>
    <p>USD pricing, included credits, billing periods, taxes and any renewal terms will be shown before checkout opens. The merchant of record named at checkout will process payments, issue receipts and handle applicable sales taxes. Cancel a renewing plan through the billing portal before renewal to stop the next charge.</p>
    <h2>Hosted credits</h2>
    <p>Credits cover hosted model usage. They have no cash value and cannot be transferred. A task may reserve credits until actual usage is confirmed. Check the plan’s expiry and rollover terms before buying.</p>
    <h2>Request a refund</h2>
    <p>Email {{contact}} with your receipt number, account email and reason. Never send card details or API keys. We review duplicate charges, failed delivery, unused credits and other requests with the merchant of record. We will email the outcome. Approved refunds go to the original payment method and corresponding credits are removed.</p>
    <p>Cancellation alone does not refund past usage. Applicable statutory refund and withdrawal rights take precedence. Any consent needed for immediate digital delivery will be requested at checkout.</p>`],
};

export function globalPages(email = 'dingyi@tuyansci.cn') {
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(email)) throw Error('Invalid VITE_SUPPORT_EMAIL');
  const contact = `<a href="mailto:${email}">${email}</a>`;
  const links = legalLinks.map(([path, name]) => `<a href="${path}">${name.replace('&', '&amp;')}</a>`).join(' ');
  return Object.entries(pages).map(([path, [heading, content]]) => {
    const title = heading.replace('&', '&amp;');
    return [path, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Tuyan</title><link rel="canonical" href="${GLOBAL_ORIGIN}${path}"><link rel="icon" href="/logo.svg">
<style>
*{box-sizing:border-box}body{margin:0;color:#20251f;background:#f6f5ef;font:16px/1.6 system-ui,sans-serif}
main,footer{width:min(750px,100% - 36px);margin:auto}main{margin-top:clamp(20px,6vh,64px);padding:clamp(24px,5vw,52px);border:1px solid #deddd4;border-radius:20px;background:#fffffb}
a{color:#315f51;text-underline-offset:3px}a:focus-visible{outline:3px solid #b98518;outline-offset:4px}
.brand,.primary{display:inline-flex;align-items:center;gap:12px;text-decoration:none;font-weight:650}.brand{font-size:20px}.brand img{border-radius:10px}
h1{margin:24px 0 12px;font-size:clamp(30px,5vw,42px);letter-spacing:-.035em;line-height:1.18}h2{margin:24px 0 4px;font-size:19px}
p{margin:6px 0 12px;color:#454b45}.lead{font-size:21px;line-height:1.45;color:#315f51}.primary{margin-top:12px;padding:11px 20px;border-radius:12px;background:#315f51;color:white}
footer{text-align:center;padding:24px 0 36px;font-size:13px;color:#56645d}nav{display:flex;justify-content:center;gap:4px 16px;flex-wrap:wrap;margin-top:6px}
</style></head><body><main><a class="brand" href="/"><img src="/brand/tuyan-logo-192.webp" width="40" height="40" alt="">Tuyan</a>
<h1>${title}</h1>${content.replaceAll('{{contact}}', contact)}
${path === '/privacy-policy.html' || path === '/billing-refund-policy.html' ? '' : `<p>Contact ${contact}</p>`}
</main><footer>© 2026 ${company} · Tuyan<nav aria-label="Company and policies">${links} ${contact}</nav></footer></body></html>`];
  });
}

export function writeGlobalAssets(dir, email) {
  const save = (path, html) => writeFileSync(join(dir, path), html);
  const read = path => readFileSync(join(dir, path), 'utf8');
  for (const [path, html] of globalPages(email)) save(path, html);
  save('membership-terms.html', read('billing-refund-policy.html'));
  save('ecosystem-preview.html', read('ecosystem-preview.html')
    .replace('lang="zh-CN"', 'lang="en"').replace('DataViz 交互预览', 'DataViz interactive preview'));
  save('CNAME', 'tuyanlab.com\n');
  save('robots.txt', read('robots.txt').replaceAll('https://tuyansci.cn', GLOBAL_ORIGIN));
  save('sitemap.xml', read('sitemap.xml').replaceAll('https://tuyansci.cn', GLOBAL_ORIGIN)
    .replace('</urlset>', `  <url><loc>${GLOBAL_ORIGIN}/billing-refund-policy.html</loc></url>\n</urlset>`));
  for (const name of ['mps-beian.png', 'contact-qr.png', 'account/wechat-callback.html', 'account/wechat-callback.js',
    'account/watcha-callback.html', 'account/watcha-callback.js']) rmSync(join(dir, name), { force: true });
  writeGlobalAccounts(dir);
}

export function writeGlobalAccounts(dir, output = dir) {
  const target = join(output, 'account');
  mkdirSync(target, { recursive: true });
  const source = name => readFileSync(join(dir, 'account', name), 'utf8');
  const assets = readdirSync(join(dir, 'account')).filter(name =>
    /\.(html|js|css)$/.test(name) && !/^(wechat|watcha)-callback\./.test(name));
  const copy = JSON.parse(readFileSync(new URL('../src/i18n/account-pages.en.json', import.meta.url), 'utf8'));
  const keys = Object.keys(copy).sort((a, b) => b.length - a.length);
  for (const name of assets) {
    let result = source(name);
    if (!name.endsWith('.css')) {
      result = result.replaceAll('zh-CN', 'en').replaceAll('https://tuyansci.cn', GLOBAL_ORIGIN);
      for (const key of keys) result = result.replaceAll(key, copy[key]);
      if (/\p{Script=Han}/u.test(result)) throw Error('Missing English copy in account/' + name);
    }
    writeFileSync(join(target, name), result);
  }
  return assets.filter(name => name.endsWith('.html'));
}
