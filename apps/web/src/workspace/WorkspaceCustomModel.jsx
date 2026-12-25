import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import {customBindingChanged} from './workspaceModels.js';
import { useState } from 'react';
import UniversalCapabilities from '../components/UniversalCapabilities.jsx';
import UniversalExtensions from '../components/UniversalExtensions.jsx';
import { emptyUniversalDraft, updateUniversalDraft, universalDraftRoute } from '../lib/universalApi.js';
// The connection form fields stay importable from here; the model panels load
// them from the light module so this capability editor can be lazy.
export { CustomConnectionFields, cleanCustomConnection } from './workspaceCustomConnection.jsx';
export default function WorkspaceCustomModel({ connection, role, models, entry, onSaved }) {
  const [draft,setDraft]=useState(()=>({...emptyUniversalDraft(role),...(entry?{modelId:entry.modelId,declared:!customBindingChanged(entry,connection),ui:{capabilityMode:'manual'}}:{}),custom:{...emptyUniversalDraft(role).custom,...entry?.custom,...connection.custom}})),[error,setError]=useState('');
  const change=patch=>setDraft(d=>updateUniversalDraft(d,patch).draft);
  async function add(e){e.preventDefault();setError('');try{const route=universalDraftRoute(draft);if(models.library.models.some(m=>m.connectionId===connection.id&&m.modelId===route.modelId&&m.id!==entry?.id))throw Error(ui('此连接已添加该型号。'));if(await models.save({...models.library,models:[...models.library.models.filter(m=>m.id!==entry?.id),{id:entry?.id||crypto.randomUUID(),connectionId:connection.id,modelId:route.modelId,custom:route.custom,disabled:false}]}))onSaved?.();}catch(e){setError(e.message);}}
  return <form className="tw-custom-model" onSubmit={add}><ControlField className="tw-field" label={<>{ui('精确模型 ID')}</>}><input required value={draft.modelId} onChange={e=>change({modelId:e.target.value,declared:false})}/></ControlField><UniversalExtensions draft={draft} role={role} onChange={change}/><UniversalCapabilities draft={draft} role={role} label={ui("自定义模型")} onChange={change}/>{error&&<p role="alert">{error}</p>}<button className="tw-primary" disabled={models.busy}>{entry?ui('校验并保存型号能力'):ui('校验配置并添加模型')}</button><p className="tw-muted">{ui('只校验并保存声明，不请求服务商或验证真实调用。')}</p></form>;
}
