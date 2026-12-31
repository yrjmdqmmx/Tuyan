import { checkSession } from '../lib/sessionExpired.js';
import { ui } from '../lib/siteText.js';
export function createPlusClient(base,userId){return async(path,body,signal)=>{
  const response=await fetch(base+'/api/plus'+path,{method:body===undefined?'GET':'POST',credentials:'include',headers:{'Content-Type':'application/json','X-Workspace-Account':userId},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:signal||AbortSignal.timeout(body===undefined?20000:45000)});
  checkSession(response.status,userId);
  let data;try{data=await response.json();}catch{if(response.status!==429)throw Error(ui('服务响应暂时无法确认，请稍后查询'));}
  if(!response.ok){
    const retryAfter=response.status===429?response.headers?.get('Retry-After'):null;
    throw Object.assign(Error(data?.error||ui('暂时无法完成')),{code:data?.code,status:response.status,...(retryAfter?{retryAfter}:{})});
  }
  return data;
};}
