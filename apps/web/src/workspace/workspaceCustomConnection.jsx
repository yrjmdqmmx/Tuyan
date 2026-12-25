import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { UNIVERSAL_PROTOCOL_OPTIONS } from '../lib/universalProtocols.js';
import { normalizeUniversalConnection, universalDefaultAuth } from '../lib/universalContract.js';

// Connection-level fields of a custom (OpenAI/Anthropic/Gemini-compatible)
// channel. Model capability editing lives in WorkspaceCustomModel.jsx.
export function CustomConnectionFields({ value, onChange }) {
  const c=value.custom||{version:1,connectionId:value.id,protocol:'openai-chat',baseUrl:'',auth:'bearer',catalogFormat:'none'};
  const change=patch=>onChange({...value,custom:{...c,...patch}});
  return <><ControlField label={<>{ui('API 基础地址')}</>}><input type="url" required placeholder={ui("https://服务地址/v1")} value={c.baseUrl} onChange={e=>change({baseUrl:e.target.value})}/></ControlField><ControlField label={<>{ui('接口协议')}</>}><MenuSelect value={c.protocol} onChange={e=>change({protocol:e.target.value,auth:universalDefaultAuth(e.target.value)})}>{UNIVERSAL_PROTOCOL_OPTIONS.map(([id,label])=><option key={id} value={id}>{label}</option>)}</MenuSelect></ControlField><ControlField label={<>{ui('鉴权方式')}</>}><MenuSelect value={c.auth} onChange={e=>change({auth:e.target.value})}>{['bearer','x-api-key','x-goog-api-key','api-key','bearer-expiring'].map(id=><option key={id}>{id}</option>)}</MenuSelect></ControlField>{c.auth==='bearer-expiring'&&<ControlField label={<>{ui('令牌到期时间')}</>}><input type="datetime-local" required value={value.expiresAt?new Date(value.expiresAt-new Date(value.expiresAt).getTimezoneOffset()*60000).toISOString().slice(0,16):''} onChange={e=>onChange({...value,expiresAt:new Date(e.target.value).getTime()})}/></ControlField>}<p className="tw-muted">{ui('沿用现有协议和地址安全校验。填写基础地址，不填写完整操作端点。修改地址、协议或鉴权需重新保存密钥。')}</p></>;
}
export function cleanCustomConnection(form) { return form.provider==='custom'?{...form,custom:normalizeUniversalConnection({...form.custom,connectionId:form.id})}:form; }
