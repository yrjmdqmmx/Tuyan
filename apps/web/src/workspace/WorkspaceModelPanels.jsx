import { modelUnavailableForSelection } from '../lib/modelRegistry.js';
import { registryForRegions } from '../lib/providerRegions.js';
import { ui } from '../lib/siteText.js';
import { siteProvider } from '../lib/siteModels.js';
import { globalSite } from '../lib/siteEdition.js';
import ControlField from '../components/ControlField.jsx';
import { ModelLifecycleBadge } from '../components/ModelSpecifications.jsx';
import ModelReplacement from './ModelReplacement.jsx';
import { removedModel, auditedModelLifecycle } from '../lib/modelAudit.js';
import { useAppLocale } from '../components/BenchmarkLocale.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import WorkspaceBailianConnection, {cleanBailianConnection} from './WorkspaceBailianConnection.jsx';
import WorkspaceModelCatalog, {catalogRows} from './WorkspaceModelCatalog.jsx';
import WorkspaceModelPicker from './WorkspaceModelPicker.jsx';
import {ModelBrandLogo} from '../components/ModelBrandLogo.jsx';
import ThinkingSettings from '../components/ThinkingSettings.jsx';
import {workspaceThinking} from './workspaceThinking.js';
import {CustomConnectionFields,cleanCustomConnection} from './workspaceCustomConnection.jsx';
import { Suspense, useId, useEffect, useMemo, useRef, useState } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { createPortal } from 'react-dom';
import { Plus, KeyRound, Link2, RefreshCw, TriangleAlert } from 'lucide-react';
import { orderModelChannels } from '../lib/modelPresentation.js';
import { providerDefaultRoutes } from '../lib/modelRouting.js';
import { ROLE_NAMES, modelOption, selectedModelReference, libraryModelMissingFromCatalog } from './workspaceModels.js';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import WorkspaceChannelPicker, { channelLabel } from './WorkspaceChannelPicker.jsx';
import './workspaceModels.css';

// The advanced API editor (templates, profiles, imports and catalog checks)
// renders only inside its dialog, so it loads on intent instead of shipping
// with every visit to model management.
export const loadWorkspaceApiSetup = () => import('./WorkspaceApiSetup.jsx');
const TokenDancePanel = lazyWithRetry(() => import('../components/TokenDancePanel.jsx'));
const WorkspaceApiSetup = lazyWithRetry(loadWorkspaceApiSetup);
const preloadWorkspaceApiSetup = () => { loadWorkspaceApiSetup().catch(() => {}); };
// Custom-model capability editing (and the image-size contracts it checks
// against) is likewise only needed once a custom connection is being edited.
const WorkspaceCustomModel = lazyWithRetry(() => import('./WorkspaceCustomModel.jsx'));
function PanelLoading({ label }) {
  return <div className="tw-panel-loading" role="status" aria-live="polite"><span className="app-route-spinner" aria-hidden="true"/><span>{label}</span></div>;
}

// Use only the selected provider's current catalog. Check both roles against
// the same rules as the picker before adding either. No credential probe.
export function recommendedPair(connection, {library,registry,registryStatus}) {
  const provider=connection?.provider;
  if (!provider || provider==='custom' || provider==='tokendance' || !siteProvider(provider) ||
      connection.disabled || registryStatus!=='ready' || registry?.unavailableProviders?.[provider]) return null;
  const health=registry?.catalogHealth?.[provider];
  if (health && (health.stale || health.cause || health.state!=='ready')) return null;
  const scoped=provider==='minimax' ? registryForRegions(registry,{minimax:connection.region}) : registry;
  const channel=scoped?.providers?.[provider];
  if (!channel?.defaults) return null;
  const defaults=providerDefaultRoutes(provider,scoped,{});
  const preview={...library,connections:[...library.connections.filter(c=>c.id!==connection.id),{...connection,hasCredential:true}]};
  const additions=[],references={};
  for (const role of ['main','image']) {
    const eligible=channel.models.filter(m=>m.roles?.includes(role) && m.verified===true &&
      m.verificationState!=='unverified' && m.catalogPresence?.status!=='unverified' && !modelUnavailableForSelection(m));
    const model=eligible.find(m=>m.id===defaults?.[role]?.modelId) ||
      eligible.find(m=>m.id===channel.defaults[role]) || eligible.find(m=>m.recommended);
    if (!model) return null;
    const modelId=model.id;
    let entry=[...library.models,...additions].find(m=>m.connectionId===connection.id && m.modelId===modelId);
    if (!entry) {
      entry={id:crypto.randomUUID(),connectionId:connection.id,modelId,disabled:false};
      additions.push(entry);
    }
    const option=modelOption(entry,preview,scoped,role,'png',false);
    if (option.reason) return null;
    references[role]=selectedModelReference(option);
  }
  return {additions,references};
}

export function WorkspaceModelManager({ onBind, models, onSignIn, health, onUseApi, initialView, headerTarget }) {
  const { library, registry, summary, busy, error, ready } = models;
  const [form, setForm] = useState(null), [secret, setSecret] = useState(''), [formError, setFormError] = useState('');
  const [connectionId, setConnectionId] = useState(''), [role, setRole] = useState('main'), [tab, setTab] = useState(['library','connections'].includes(initialView) ? initialView : 'catalog');
  const [catalogRole, setCatalogRole] = useState('');
  const connection = library.connections.find(c => c.id === connectionId && !c.disabled);
  const visibleModels = library.models.filter(entry => !libraryModelMissingFromCatalog(entry, library, registry, { includeRemoved: true }));
  const providers = orderModelChannels([...new Set([...Object.keys(registry?.providers || {}), 'custom'])].filter(p=>siteProvider(p)));
  const [editingCustom,setEditingCustom]=useState(null);
  const [apiSetup,setApiSetup]=useState(initialView === 'api');
  const pairId = useId();
  const [autoPair,setAutoPair]=useState(true);
  const pair=useMemo(()=>recommendedPair(form,models),[form,library,registry,models.registryStatus]);
  async function saveConnection(e) {
    e.preventDefault(); setFormError('');
    if (!form.label.trim()) { setFormError(ui('请填写连接名称')); return; }
    if (form.scope === 'account' && !models.userId) { setFormError(ui('请先登录图研')); return; }
    let normalized;try{normalized=cleanBailianConnection(cleanCustomConnection(form));}catch(e){setFormError(e.message);return;}
    const previous = library.connections.find(c => c.id === form.id);
    if (previous && (previous.scope !== form.scope || previous.region !== form.region || JSON.stringify(previous.custom)!==JSON.stringify(normalized.custom) || JSON.stringify(previous.bailian)!==JSON.stringify(normalized.bailian)) && !secret.trim()) { setFormError(ui('更换保存位置、服务地区或业务空间时，请重新输入要使用的密钥。已有密钥不会自动复制。')); return; }
    const bind=autoPair && onBind && pair;
    if (bind && !secret.trim() && !previous?.hasCredential) { setFormError(ui('输入 API 密钥')); return; }
    const next={...library,connections:[...library.connections.filter(c=>c.id!==form.id),{...normalized,label:form.label.trim()}],
      models:bind ? [...library.models,...pair.additions] : library.models};
    if (await models.save(next,{id:form.id,value:secret},bind ? {intent:'add'} : undefined)) {
      if (bind) onBind(pair.references);
      setForm(null); setSecret('');
    }
  }
  // New keys default to the encrypted account store when signed in; a guest can
  // only use this browser's local storage.
  const [channelOpen, setChannelOpen] = useState(false);
  const authorization = library.connections.find(c => c.provider === 'tokendance' && !c.disabled);
  async function saveAuthorization() {
    if (!summary?.tokenDance?.connected || authorization) return;
    const channel = { id: crypto.randomUUID(), provider:'tokendance', label:channelLabel('tokendance'), scope:'authorization', region:'global', disabled:false };
    if (await models.save({ ...library, connections:[...library.connections, channel] })) {
      setTab('connections');
      setChannelOpen(false);
    }
  }
  const defaultRegion = provider => !globalSite && provider === 'minimax' ? 'cn' : 'global';
  const suggested = providers.find(id=>['main','image'].every(role=>registry?.providers[id]?.models?.some(m=>m.verified && m.selectable && m.roles?.includes(role) && (m.recommended || m.id===registry.providers[id].defaults?.[role]))));
  const openConnection = (c, provider = suggested || providers.find(p => p !== 'tokendance') || (globalSite ? 'openai' : 'bailian')) => {
    if (!globalSite && provider === 'tokendance') {
      setForm(null); setSecret(''); setChannelOpen(true); return;
    }
    setAutoPair(!c);
    setForm(c || { id: crypto.randomUUID(), provider, label: channelLabel(provider), scope: models.userId ? 'account' : 'browser', region: defaultRegion(provider), disabled: false });
    setSecret(''); setFormError('');
  };
  const connect = useRef(initialView==='connect');
  useEffect(()=>{
    if (connect.current && ready && models.registryStatus==='ready') {
      connect.current=false;
      openConnection();
    }
  },[ready,models.registryStatus]);
  const headerActions = <div className="tw-model-top-actions"><button className="tw-text-button" disabled={busy} onClick={() => { models.refresh(); models.retry(); }}><RefreshCw size={16}/>{ui('刷新目录')}</button><button className="tw-primary" disabled={!ready || busy} onClick={() => openConnection()}><Plus size={16}/>{ui('添加连接')}</button></div>;
  return <div className="tw-model-management">
    {headerTarget ? createPortal(headerActions, headerTarget) : headerTarget === undefined && <header className="tw-model-standalone-header"><h1>{ui('模型管理')}</h1>{headerActions}</header>}
    <nav className="tw-model-tabs" aria-label={ui("模型管理视图")}>{[['catalog',ui('模型目录'),catalogRows(registry,{role:catalogRole}).length],['library',ui('我的模型'),visibleModels.length],['connections',ui('渠道连接'),library.connections.length]].map(([id,label,count])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}<span>{count}</span></button>)}{globalSite&&<button className="tw-model-custom-link" disabled={!ready||busy} onPointerEnter={preloadWorkspaceApiSetup} onFocus={preloadWorkspaceApiSetup} onClick={()=>setApiSetup(true)}>{ui('自定义 API 与导入')}</button>}</nav>
    {!models.userId && <p className="tw-info">{ui('当前为浏览器模型库。')}<button onClick={onSignIn}>{ui('登录图研')}</button>{ui('后可保存账号连接；现有浏览器密钥不会自动上传。')}</p>}
    {(error || models.registryStatus !== 'ready') && <p role="status">{error || (models.registryStatus === 'loading' ? ui('正在读取现有模型目录…') : ui('模型目录暂时不可用，已有配置仍保留。'))}</p>}
    {tab==='catalog' && <WorkspaceModelCatalog key="catalog" models={models} role={catalogRole} onRoleChange={setCatalogRole} onConnection={provider=>{setTab('connections');openConnection(null,provider);}}/>}
    {tab==='connections' && <div className="tw-model-connections" tabIndex={0} aria-label={ui("渠道连接设置")}><section className="tw-management-section"><div className="tw-section-heading"><h3><Link2 size={18}/>{ui('渠道连接')}</h3><button className="tw-text-button" disabled={!ready || busy} onClick={() => openConnection()}><Plus size={16}/>{ui('添加连接')}</button></div>
      {library.connections.filter(c => siteProvider(c.provider)).map(c => <div className="tw-connection-card" key={c.id}><span className="tw-connection-logo"><ModelBrandLogo brand={c.provider} channel/></span><div className="tw-connection-identity"><strong>{c.label}</strong><small>{channelLabel(c.provider)} · {c.scope === 'browser' ? ui('当前浏览器') : c.scope === 'account' ? ui('图研账号') : ui('已有授权')} · {c.id.slice(0, 8)}</small></div><span className="tw-connection-status">{c.disabled ? ui('已停用') : c.scope === 'authorization' ? (summary?.tokenDance?.connected ? ui('授权已连接') : ui('需重新确认授权')) : c.hasCredential ? ui('已配置密钥') : ui('缺少密钥')}</span><div className="tw-connection-actions"><button onClick={() => openConnection(c, c.provider)}>{c.scope === 'authorization' ? ui('授权与钱包') : ui('配置')}</button></div></div>)}
      {!library.connections.length && <p className="tw-muted">{ui('还没有添加连接。')}</p>}
    </section>
    {globalSite&&<section className="tw-management-section"><h3>{ui('自定义模型')}</h3><p className="tw-muted">{ui('标准渠道的型号可直接从模型目录添加。自定义连接可在此填写精确型号及能力。')}</p><div className="tw-library-controls"><ControlField label={<>{ui('自定义连接')}</>}><MenuSelect value={connection?.provider==='custom'?connection.id:''} onChange={e => setConnectionId(e.target.value)}><option value="">{ui('选择连接')}</option>{library.connections.filter(c => !c.disabled && c.provider==='custom').map(c => <option key={c.id} value={c.id}>{c.label} · {c.id.slice(0, 8)}</option>)}</MenuSelect></ControlField><ControlField label={<>{ui('模型角色')}</>}><MenuSelect value={role} onChange={e => setRole(e.target.value)}>{Object.entries(ROLE_NAMES).map(([id,label])=><option key={id} value={id}>{label}</option>)}</MenuSelect></ControlField></div>
      {connection?.provider==='custom' && <Suspense fallback={<PanelLoading label={ui("正在载入模型能力配置…")}/>}><WorkspaceCustomModel key={`${connection.id}-${role}`} connection={connection} role={role} models={models}/></Suspense>}
    </section>}</div>}
    {tab==='library' && <WorkspaceModelCatalog key="library" mode="library" models={models} onBrowse={()=>setTab('catalog')} onEditCustom={setEditingCustom}/>}
    {!globalSite && channelOpen && <WorkspaceDialog wide title={ui('TokenDance 授权与钱包')} onClose={()=>setChannelOpen(false)}>
      {!models.userId ? <button className="tw-primary" onClick={()=>{setChannelOpen(false);onSignIn();}}>{ui('登录图研')}</button> : <>
        {summary?.tokenDance?.connected && !authorization && <button className="tw-primary" disabled={busy || !ready} onClick={saveAuthorization}>{ui('复用已有授权')}</button>}
        {error && <p role="alert">{error}</p>}
        <Suspense fallback={<PanelLoading label={ui('正在确认渠道服务…')}/>}><TokenDancePanel controller={models.tokenDance}/></Suspense>
      </>}
    </WorkspaceDialog>}
    {globalSite&&apiSetup&&<WorkspaceDialog wide title={ui("自定义 API 高级配置")} onClose={()=>setApiSetup(false)}><Suspense fallback={<PanelLoading label={ui("正在载入自定义 API 配置…")}/>}><WorkspaceApiSetup models={models} health={health} onUse={onUseApi} onSaved={()=>setApiSetup(false)}/></Suspense></WorkspaceDialog>}
    {editingCustom&&<WorkspaceDialog wide title={ui("自定义模型能力")} onClose={()=>setEditingCustom(null)}><Suspense fallback={<PanelLoading label={ui("正在载入模型能力配置…")}/>}><WorkspaceCustomModel entry={editingCustom} connection={library.connections.find(c=>c.id===editingCustom.connectionId)} role={editingCustom.custom.capabilities.imageGeneration?'image':'main'} models={models} onSaved={()=>setEditingCustom(null)}/></Suspense></WorkspaceDialog>}
    {form && <WorkspaceDialog className="tw-connection-dialog" title={ui("配置渠道连接")} onClose={() => { setForm(null); setSecret(''); }}><form className="tw-connection-form" onSubmit={saveConnection}>
      <div className="tw-connection-fields">
      <div className="tw-connection-basics">
      <ControlField label={<>{ui('连接名称')}</>}><input required maxLength={100} placeholder={ui("例如：科研项目")} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })}/></ControlField>
      <WorkspaceChannelPicker value={form.provider} providers={providers} disabled={library.connections.some(c => c.id === form.id)} onChange={provider => {
        if (provider === 'tokendance') return openConnection(null, provider);
        if (provider !== form.provider) setSecret('');
        setForm({ ...form, label:form.label===channelLabel(form.provider)?channelLabel(provider):form.label, provider, ...(!globalSite ? {region: defaultRegion(provider)} : {}), ...(provider==='custom'?{custom:{version:1,connectionId:form.id,protocol:'openai-chat',baseUrl:'',auth:'bearer',catalogFormat:'none'}}:{}) });
      }}/>
      </div>
      {form.provider==='custom'?<CustomConnectionFields value={form} onChange={next=>{setForm(next);setSecret('');}}/>:null}
      {form.provider === 'bailian' && <WorkspaceBailianConnection value={form} onChange={next=>{setForm(next);setSecret('');}}/>}
      {form.provider === 'minimax' && <ControlField label={<>{ui('服务区域')}</>}>{globalSite ? <MenuSelect value={form.region} onChange={e => setForm({ ...form, region: e.target.value })}><option value="global">{ui('国际')}</option><option value="cn">{ui('国内')}</option></MenuSelect> : <input readOnly value={ui('中国大陆')}/>}</ControlField>}
      <fieldset><legend>{ui('密钥保存位置')}</legend>{[['account', ui('绑定图研账号'), models.userId ? ui('同一图研账号可用；密钥在服务端加密保存。') : ui('登录图研后可用；密钥在服务端加密保存。')], ['browser', ui('保存在当前浏览器'), ui('密钥以明文存于本浏览器本地存储；公共或共享设备请勿使用，或用后清除网站数据。')]].map(([value, title, description]) => <label className={`tw-storage-option ${form.scope === value ? 'is-selected' : ''}`} key={value}><input type="radio" name="scope" checked={form.scope === value} disabled={value === 'account' && !models.userId} onChange={() => { setForm({ ...form, scope: value }); setSecret(''); }}/><span><strong>{title}</strong><small className={value === 'browser' ? 'tw-storage-warning' : undefined}>{value === 'browser' && <TriangleAlert size={13} aria-hidden="true"/>}{description}</small></span></label>)}</fieldset>
      <ControlField label={<span><KeyRound size={16} aria-hidden="true"/> {ui('API 密钥')}</span>}><input aria-label={ui("API 密钥")} type="password" autoComplete="off" value={secret} onChange={e => setSecret(e.target.value)} placeholder={library.connections.some(c=>c.id===form.id && c.scope===form.scope && c.hasCredential) ? ui("留空保留现有密钥") : ui("输入 API 密钥")} maxLength={16384}/></ControlField>
      {onBind && <div className="tw-autopair"><input id={pairId} type="checkbox" checked={!!pair && autoPair} disabled={!pair || busy} onChange={e=>setAutoPair(e.target.checked)}/>
        <label htmlFor={pairId}>{ui('自动添加并绑定该渠道推荐科研绘图组合')}<small>{pair
          ? pair.references.main.modelId+' + '+pair.references.image.modelId : ui('此渠道暂无可用组合，请在模型目录单独添加。')}</small></label></div>}
      </div>
      <div className="tw-connection-footer">
        {(formError || error) && <p role="alert">{formError || error}</p>}
        <div><button type="button" onClick={() => { setForm(null); setSecret(''); }}>{ui('取消')}</button><button className="tw-primary" disabled={busy} type="submit">{busy ? ui('正在保存…') : ui('保存连接')}</button></div>
      </div>
    </form></WorkspaceDialog>}
  </div>;
}

export function WorkspaceModelConfig({ onHosted, focusRole, models, draft, path, editing, onChange, onManage }) {
  const { t } = useAppLocale();
  const { library, registry, summary } = models, settings = draft.settings[draft.mode], selected = settings.models || {};
  const roles = path === 'png' ? ['main', 'image', 'vision'] : ['main', 'vision'];
  const [chosen,setPreset] = useState(null);
  const connections=new Set(Object.values(selected).filter(Boolean).map(ref=>ref.connectionId));
  const preset=chosen ?? (connections.size===1 ? [...connections][0] : '');
  const config=useRef(null);
  useEffect(()=>{
    if (!roles.includes(focusRole)) return;
    const button=config.current?.querySelector(`[data-role="${focusRole}"] .model-picker-trigger`);
    if (!button) return;
    const id=requestAnimationFrame(()=>button.focus());
    return ()=>cancelAnimationFrame(id);
  },[focusRole,library.models.length]);
  const thinking=workspaceThinking(settings,models,path,editing);
  function applyPreset() {
    const c = library.connections.find(c => c.id === preset); if (!c) return;
    const defaults = providerDefaultRoutes(c.provider, registry, {}), next = path === 'svg' && selected.image ? {image:selected.image} : {};
    for (const role of roles) {
      const entry = library.models.find(m => m.connectionId === c.id && m.modelId === defaults?.[role]?.modelId);
      const option = entry && modelOption(entry, library, registry, role, path, editing, summary?.tokenDance);
      if (option && !option.reason) next[role] = selectedModelReference(option);
    }
    // A multimodal main model can inspect the actual image in the planning and
    // review call itself. Do not default to a second pass through the same model.
    if (next.main && next.vision?.libraryModelId === next.main.libraryModelId) delete next.vision;
    onChange({ ...settings, models: next, presetConnectionId: c.id });
  }
  if (!library.models.length && onHosted)
    return <div className="tw-model-choices">
      <button type="button" onClick={onHosted}><Link2 size={20}/>{ui('使用会员托管模型')}</button>
      <button type="button" onClick={()=>onManage(focusRole,true)}><KeyRound size={20}/>{ui('连接自有 API 密钥')}</button>
      {models.error && <p role="alert">{models.error}</p>}
    </div>;
  return <div ref={config} className="tw-model-config">{models.error && <p role="alert">{models.error}</p>}
    {draft.mode === 'simple' && <section className="tw-field tw-preset-group"><ControlField className="tw-field" label={<span className="model-picker-label">{ui('普通预设')}</span>}><MenuSelect value={preset} onChange={e => setPreset(e.target.value)}><option value="">{connections.size>1 ? ui('自定义组合') : ui('选择连接')}</option>{library.connections.filter(c => !c.disabled).map(c => <option value={c.id} key={c.id}>{c.label}</option>)}</MenuSelect></ControlField><button disabled={!preset || models.registryStatus !== 'ready'} onClick={applyPreset}>{ui('应用此连接的默认组合')}</button><small>{ui('只使用该连接已添加且符合条件的默认型号，缺少角色会明确保留为空。')}</small></section>}
    {roles.map(role => {
      const options = library.models.map(m => modelOption(m, library, registry, role, path, editing, summary?.tokenDance));
      const current = selected[role], option = options.find(o => o.id === current?.libraryModelId);
      const lifecycle = current && auditedModelLifecycle(option?.connection?.provider || current.accessProvider, current.modelId);
      const removed = current && removedModel(option?.connection?.provider || current.accessProvider, current.modelId);
      const presetConnection = library.connections.find(c => c.id === settings.presetConnectionId);
      const noDefault = !current && presetConnection && !registry?.providers?.[presetConnection.provider]?.defaults?.[role];
      const main = selected.main && library.models.find(m => m.id === selected.main.libraryModelId);
      const mainVision = main && modelOption(main, library, registry, 'vision', path, editing, summary?.tokenDance);
      return <div className="tw-role-card" data-role={role} key={role}><WorkspaceModelPicker models={models} role={role} path={path} editing={editing} current={current} onManage={onManage} onChange={reference => onChange({ ...settings, models: { ...selected, [role]: reference } })}/>

        <div className="tw-catalog-card-actions"><ModelLifecycleBadge provider={option?.connection?.provider || current?.accessProvider} modelId={current?.modelId} lifecycle={lifecycle}/>{current && !removed && <ModelReplacement provider={option?.connection?.provider || current.accessProvider} modelId={current.modelId} models={models} entry={option} role={role} path={path} editing={editing} onReplace={reference => onChange({ ...settings, models: { ...selected, [role]: reference } })}/>}</div>
        {noDefault && <p className="tw-muted" role="status">{ui('此连接暂无默认')}{{main:ui('主'), image:ui('绘图'), vision:ui('视觉理解')}[role]}{ui('模型')}</p>}
        {option?.reason && !removed && <p role="status">{option.reason}{ui('。请在模型管理中处理，系统不会替换型号。')}</p>}{role === 'vision' && !current && <p className="tw-muted">{mainVision && !mainVision.reason ? ui('当前主模型具备视觉角色能力；需要视觉处理时可复用主模型。') : ui('需要视觉分析时须补充符合条件的模型。无视觉步骤时不会调用。')}</p>}
        {draft.mode==='advanced' && current && !removed && <ThinkingSettings role={role} settings={thinking} registry={registry} operation={editing?'editing':'generation'} onChange={(role,value)=>onChange({...settings,thinking:{...settings.thinking,[role]:{libraryModelId:selected[role].libraryModelId,options:value.options}}})}/>}
      </div>;
    })}<button className="tw-text-button" onClick={()=>onManage(focusRole)}>{ui('管理连接')}</button></div>;
}
