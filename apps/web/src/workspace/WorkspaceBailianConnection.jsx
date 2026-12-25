import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { BAILIAN_WORKSPACE_REGIONS, normalizeBailianWorkspace } from '../lib/bailianWorkspace.js';
export function cleanBailianConnection(form) {
  const {bailian,...rest}=form;
  return {...rest,...(form.provider==='bailian'&&bailian!=null?{bailian:normalizeBailianWorkspace(bailian)}:{})};
}
export default function WorkspaceBailianConnection({value,onChange}) {
  const config=value.bailian;
  return <><ControlField label={<>{ui('业务空间接入')}</>}><MenuSelect value={config?'workspace':'legacy'} onChange={e=>onChange({...value,bailian:e.target.value==='workspace'?{workspaceId:'',region:'cn-beijing'}:undefined})}><option value="legacy">{ui('旧型号原有接口')}</option><option value="workspace">{ui('配置新型号业务空间')}</option></MenuSelect></ControlField>
    {config&&<><ControlField label={<>{ui('百炼业务空间 ID')}</>}><input required maxLength={63} placeholder={ui("百炼控制台中的 WorkspaceId")} value={config.workspaceId} onChange={e=>onChange({...value,bailian:{...config,workspaceId:e.target.value}})}/></ControlField>
    <ControlField label={<>{ui('百炼服务地区')}</>}><MenuSelect value={config.region} onChange={e=>onChange({...value,bailian:{...config,region:e.target.value}})}>{Object.entries(BAILIAN_WORKSPACE_REGIONS).filter(([id])=>globalSite||id==='cn-beijing').map(([id,label])=><option key={id} value={id}>{ui(label)}</option>)}</MenuSelect></ControlField>
    <p className="tw-muted">{!globalSite?'业务空间与 API 密钥须属于华北2（北京）。':ui('业务空间与 API 密钥须属于所选地区。MiniMax M3.1 Flash、MiMo UltraSpeed 仅支持北京；DeepSeek 1017 支持列表中的五个地区。旧型号仍沿用原有接口。')}</p></>}
    <p className="tw-muted">{ui('保存不会开通百炼模型或发起调用；请先在百炼确认服务已开通。三个新型号均可用于文字分析和图片理解；实际调用仍需对应账户权限。')}</p></>;
}
