import { ui } from './siteText.js';
const messages = {
  GITHUB_DISABLED:ui('GitHub 登录尚未启用，请使用其他方式'), GITHUB_EXPIRED:ui('GitHub 授权已过期，请重新授权'),
  GITHUB_BINDING_CONFLICT:ui('该 GitHub 已绑定其他账号，不能合并或覆盖账号数据'), GITHUB_ALREADY_LINKED:ui('当前账号已绑定 GitHub'),
  GITHUB_ACCOUNT_CHANGED:ui('登录账号已变化，请重新发起 GitHub 授权'), GITHUB_SIGN_IN_REQUIRED:ui('请先登录原来的图研账号'),
  GITHUB_SIGN_OUT_REQUIRED:ui('当前已有登录账号，请到账户设置绑定 GitHub'), GITHUB_ACCOUNT_UNAVAILABLE:ui('账号暂不可用'),
  GITHUB_REGISTRATION_REQUIRED:ui('请确认创建新账号，或使用原账号登录后绑定 GitHub'),
};
export async function githubRequest(apiBase,action,body,userId,fetcher=fetch) {
  if(!['status','start','complete','cancel'].includes(action))throw Error(ui('不支持的 GitHub 账号操作'));
  const response=await fetcher(`${String(apiBase || '').replace(/\/$/,'')}/api/auth/github/${action}`,{method:action==='status'?'GET':'POST',credentials:'include',cache:'no-store',
    headers:{'Content-Type':'application/json',...(userId?{'X-Workspace-Account':userId}:{})},...(action==='status'?{}:{body:JSON.stringify(body || {})}),signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>null);
  if(!response.ok || !data || (['complete','cancel'].includes(action) && data.ok!==true))throw Error(messages[data?.code] || (response.status===429?ui('操作过于频繁，请稍后重试'):ui('GitHub 账号操作未完成，请稍后重试')));
  return data;
}
export function githubLaunchUrl(value,apiBase,origin) {
  const url=new URL(value),apiOrigin=new URL(apiBase || origin,origin).origin;
  if(!new Set([apiOrigin,'https://tuyansci.cn','https://openacad.xyz','https://api.paperbanana.asia']).has(url.origin)
    || url.username || url.password || url.hash || url.pathname!=='/api/auth/github/launch' || [...url.searchParams.keys()].join()!=='ticket' || !/^[a-f0-9]{64}$/.test(url.searchParams.get('ticket') || ''))throw Error(ui('GitHub 授权地址无效'));
  return url.toString();
}
export function isGithubCallback(event,popup,origin) {
  return Boolean(popup && event.source===popup && event.origin===origin && event.data?.type==='tuyan-github-complete' && ['pending','error'].includes(event.data.status));
}
