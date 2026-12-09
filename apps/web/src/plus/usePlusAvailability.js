import {useEffect,useState} from 'react';
import {createPlusClient} from './plusClient.js';
// Frontend visibility is supplementary; every server route checks the admin ID.
// Ordinary accounts make no request. Admins read the catalog, and the member's
// cycle only once managed tasks are open, so the workspace can show the tier's
// presets and model pool without loading the subscription page.
export function usePlusManaged(userId,isAdmin,base){
  const [value,setValue]=useState(null);
  useEffect(()=>{
    let live=true;setValue(null);
    if(userId&&isAdmin){
      const request=createPlusClient(base,userId);
      request('/catalog').then(catalog=>{
        if(!live)return;
        const enabled=catalog?.newTasksEnabled===true;
        setValue({userId,base,catalog,enabled,membership:null});
        if(enabled)return request('/account').then(account=>{if(live)setValue(v=>v?.catalog===catalog?{...v,membership:account?.membership||null}:v);});
      }).catch(()=>{});
    }
    return()=>{live=false;};
  },[userId,isAdmin,base]);
  const current=isAdmin&&value?.userId===userId&&value.base===base?value:null;
  return {enabled:Boolean(current?.enabled),catalog:current?.catalog??null,membership:current?.membership??null};
}
export function usePlusAvailability(userId,isAdmin,base){
  return usePlusManaged(userId,isAdmin,base).enabled;
}
