import {useCallback,useEffect,useRef,useState} from 'react';
import {createPlusClient} from './plusClient.js';
import {managedTasksOpen} from './plusGate.js';
// Frontend visibility is supplementary; every server route checks the admin ID.
// Ordinary accounts make no request. Admins read the catalog, and the member's
// cycle only once managed tasks are open, so the workspace can show the tier's
// presets and model pool without loading the subscription page.
export function usePlusManaged(userId,isAdmin,base){
  const [value,setValue]=useState(null);
  const scope=useRef({userId:'',isAdmin:false,base:'',generation:0});
  useEffect(()=>{
    const generation=++scope.current.generation;
    scope.current={userId:userId||'',isAdmin:Boolean(isAdmin),base,generation};
    let live=true;setValue(null);
    if(userId&&isAdmin){
      const request=createPlusClient(base,userId);
      request('/catalog').then(catalog=>{
        if(!live)return;
        const enabled=managedTasksOpen(catalog);
        setValue({userId,base,catalog,enabled,membership:null});
        if(enabled)return request('/account').then(account=>{if(live)setValue(v=>v?.catalog===catalog?{...v,membership:account?.membership||null}:v);});
      }).catch(()=>{});
    }
    return()=>{live=false;scope.current.generation++;};
  },[userId,isAdmin,base]);
  // Reconciliations, reservations, settlements and subscription-page reads keep the shared balance current.
  const setMembership=useCallback((owner,membership)=>setValue(v=>v?.userId===owner&&v.catalog?{...v,membership}:v),[]);
  const refreshMembership=useCallback(()=>{
    const {userId:owner,isAdmin:admin,base:origin,generation}=scope.current;
    if(!owner||!admin)return Promise.resolve();
    return createPlusClient(origin,owner)('/account').then(account=>{
      if(scope.current.generation===generation)setValue(v=>v?.userId===owner&&v.base===origin&&v.catalog?{...v,membership:account?.membership||null}:v);
    }).catch(()=>{});
  },[]);
  const current=isAdmin&&value?.userId===userId&&value.base===base?value:null;
  return {enabled:Boolean(current?.enabled),catalog:current?.catalog??null,membership:current?.membership??null,setMembership,refreshMembership};
}
export function usePlusAvailability(userId,isAdmin,base){
  return usePlusManaged(userId,isAdmin,base).enabled;
}
