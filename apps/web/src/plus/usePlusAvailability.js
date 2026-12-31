import {useCallback,useEffect,useRef,useState} from 'react';
import {createPlusClient} from './plusClient.js';
import {managedTasksOpen,withAdminGrant} from './plusGate.js';
import {globalSite} from '../lib/siteEdition.js';
export function usePlusManaged(userId,eligible,base){
  const [value,setValue]=useState(null), [attempt,setAttempt]=useState(0);
  const retry = useCallback(()=>setAttempt(n=>n+1),[]);
  const scope=useRef({userId:'',eligible:false,base:'',generation:0});
  useEffect(()=>{
    const generation=++scope.current.generation;
    scope.current={userId:userId||'',eligible:Boolean(eligible),base,generation};
    let live=true;setValue(userId && eligible ? {userId,base,status:"loading"} : null);
    if(userId&&eligible){
      const request=createPlusClient(base,userId);
      request('/catalog').then(catalog=>{
        if(!live)return;
        if(catalog.capabilities?.canManage!==true){
          setValue({userId,base,status:'unavailable'});
          return;
        }
        const enabled=catalog.capabilities.canExecute===true&&managedTasksOpen(catalog);
        setValue({userId,base,catalog,enabled,membership:null,status:enabled?'ready':'unavailable'});
        // A later checkout return or manual refresh may already have filled this account.
        if(enabled)return request('/account').then(async account=>{
          if(!live)return;
          const current=await withAdminGrant(request,catalog,account,globalSite);
          if(live)setValue(v=>v?.catalog===catalog&&!v.membership?{...v,membership:current?.membership||null}:v);
        });
      }).catch(error=>{
        if(live)setValue(v=>({...v,enabled:false,status:[403,404].includes(error.status)?'unavailable':'error'}));
      });
    }
    return()=>{live=false;scope.current.generation++;};
  },[userId,eligible,base,attempt]);
  // Reconciliations, reservations, settlements and subscription-page reads keep the shared balance current.
  const setMembership=useCallback((owner,membership)=>setValue(v=>v?.userId===owner&&v.catalog?{...v,membership}:v),[]);
  const refreshMembership=useCallback(()=>{
    const {userId:owner,eligible,base:origin,generation}=scope.current;
    if(!owner||!eligible||!value?.catalog?.capabilities?.canManage)return Promise.resolve();
    return createPlusClient(origin,owner)('/account').then(account=>{
      if(scope.current.generation===generation)setValue(v=>v?.userId===owner&&v.base===origin&&v.catalog?{...v,membership:account?.membership||null}:v);
    }).catch(()=>{});
  },[value]);
  const current=eligible&&value?.userId===userId&&value.base===base?value:null;
  return {status:current?.status || "unknown",retry,enabled:Boolean(current?.enabled),catalog:current?.catalog??null,membership:current?.membership??null,setMembership,refreshMembership};
}
export function usePlusAvailability(userId,eligible,base){
  return usePlusManaged(userId,eligible,base).enabled;
}
