import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import ModelUnavailableText from '../components/ModelUnavailableText.jsx';
import ControlField from '../components/ControlField.jsx';
import { removedModel, withModelAudit } from '../lib/modelAudit.js';
import MenuSelect from '../components/MenuSelect.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, Check, ChevronDown, ArrowRight } from 'lucide-react';
import { ModelBrandLogo } from '../components/ModelBrandLogo.jsx';
import { modelCardName } from '../lib/modelCardSpecifications.js';
import ModelReplacement from './ModelReplacement.jsx';
import { ModelSpecifications, ModelLifecycleBadge } from '../components/ModelSpecifications.jsx';
import { MODEL_CHANNEL_LABELS, modelDeveloper, modelDeveloperAliases, orderModelChannels } from '../lib/modelPresentation.js';
import { modelUnavailableForSelection, modelMissingFromCatalog, modelRetiredFromCatalog } from '../lib/modelRegistry.js';
import { universalModelEntry } from '../lib/universalContract.js';
import { ROLE_NAMES, libraryModelMissingFromCatalog } from './workspaceModels.js';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import WorkspaceRoleFilter from './WorkspaceRoleFilter.jsx';
import '../components/modelUnavailable.css';

const PAGE_SIZE = 24;
const PREFILL_KEYS = ['model', 'provider'];
// A leaderboard "try in workbench" link (`?view=models&model=&provider=`) only
// focuses the catalog entry; adding a model or generating stays a user action.
export function readModelPrefill(location = globalThis.window?.location) {
  const params = new URLSearchParams(location?.search || '');
  const model = params.get('model')?.trim();
  return model ? { model, provider: params.get('provider')?.trim() || '' } : null;
}
function clearModelPrefill() {
  const url = new URL(window.location.href);
  if (!PREFILL_KEYS.some(key => url.searchParams.has(key))) return;
  for (const key of PREFILL_KEYS) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
const channelName = (id, registry) => ui(MODEL_CHANNEL_LABELS[id] || registry?.providers?.[id]?.label) || (id === 'custom' ? ui('自定义 API') : id);
export function catalogRows(registry, { provider = '', developer = '', role = '', query = '' } = {}) {
  const needle = query.trim().toLocaleLowerCase();
  return orderModelChannels(Object.keys(registry?.providers || {})).flatMap(id => {
    if (globalSite && id === 'tokendance') return [];
    if (provider && id !== provider) return [];
    return (registry.providers[id].models || []).filter(model => !removedModel(id, model.id)).map(model => withModelAudit(id, model)).filter(model => model.roles?.some(role => ROLE_NAMES[role])).filter(model => !model.catalogRemoval && (model.catalogReview?.status === 'pending' || !modelMissingFromCatalog(registry, id, model) && !modelRetiredFromCatalog(model))).filter(model => !role || model.roles?.includes(role))
      .filter(model => !developer || modelDeveloper(id, model).id === developer)
      .filter(model => !needle || [model.id, model.label, model.vendor, model.developerName, ...modelDeveloperAliases(modelDeveloper(id, model).id), channelName(id, registry), ...(model.roles || []).map(r => ROLE_NAMES[r])].join(' ').toLocaleLowerCase().includes(needle))
      .map(model => ({ provider: id, model }));
  });
}

// Keep the saved identity and connection even when multiple connections use the same model.
export function libraryRows(library, registry, { includeRemoved = false } = {}) {
  return library.models.filter(entry => !libraryModelMissingFromCatalog(entry, library, registry, { includeRemoved })).map(entry => {
    const connection = library.connections.find(item => item.id === entry.connectionId);
    const provider = connection?.provider || 'custom';
    const model = entry.custom
      ? universalModelEntry({ accessProvider: 'custom', modelId: entry.modelId, custom: { ...entry.custom, ...connection?.custom } })
      : registry?.providers?.[provider]?.models?.find(item => item.id === entry.modelId);
    const notice = includeRemoved && removedModel(provider, entry.modelId);
    if (notice) {
      const identity = { id: entry.modelId, vendorId: notice.developer, vendor: model?.vendorId || model?.vendor };
      return { provider, model: identity, entry, connection, notice };
    }
    return { provider, model: withModelAudit(provider, model || { id: entry.modelId, roles: [] }), entry, connection };
  });
}

function matchesRow({ provider, model, connection }, { developer, role, query }, registry) {
  const identity = modelDeveloper(provider, model);
  const needle = query.trim().toLocaleLowerCase();
  return (!developer || identity.id === developer) && (!role || model.roles?.includes(role)) &&
    (!needle || [model.id, model.label, model.vendor, identity.label, ...modelDeveloperAliases(identity.id), channelName(provider, registry), connection?.label, connection?.id, ...(model.roles || []).map(id => ROLE_NAMES[id])].join(' ').toLocaleLowerCase().includes(needle));
}

export default function WorkspaceModelCatalog({ models, onConnection, mode = 'catalog', onBrowse, onEditCustom, role: selectedRole, onRoleChange }) {
  const { registry, library, busy, ready, registryStatus } = models;
  const [provider, setProvider] = useState(''), [localRole, setLocalRole] = useState(''), [query, setQuery] = useState('');
  const role = selectedRole ?? localRole;
  const setRole = onRoleChange || setLocalRole;
  const [developer, setDeveloper] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE), [adding, setAdding] = useState(null), [connectionId, setConnectionId] = useState('');
  const [saveError, setSaveError] = useState('');
  const saved = mode === 'library';
  const scrollRef = useRef(null);
  const catalog = useMemo(() => saved ? [] : catalogRows(registry), [saved, registry]);
  const catalogFacets = useMemo(() => role ? catalog.filter(row => row.model.roles?.includes(role)) : catalog, [catalog, role]);
  const facetRows = saved ? libraryRows(library, registry, { includeRemoved: true }) : catalogFacets;
  const providers = orderModelChannels([...new Set([...facetRows.map(row => row.provider), ...(!globalSite && !saved && registry?.catalogHealth?.tokendance ? ['tokendance'] : [])])]);
  const channelCounts = useMemo(() => facetRows.reduce((counts, row) => {
    counts[row.provider] = (counts[row.provider] || 0) + 1;
    return counts;
  }, {}), [facetRows]);
  const providerId = providers.includes(provider) ? provider : providers.find(id => channelCounts[id]) || providers[0] || '';
  const channelRows = useMemo(() => facetRows.filter(row => row.provider === providerId), [facetRows, providerId]);
  const developers = useMemo(() => {
    const groups = new Map();
    for (const row of channelRows) {
      const identity = modelDeveloper(row.provider, row.model);
      if (!groups.has(identity.id)) groups.set(identity.id, { ...identity, count: 0 });
      const group = groups.get(identity.id);
      group.count++;
      if (row.notice) group.hasNotice = true;
    }
    return [...groups.values()];
  }, [channelRows]);
  const activeDeveloper = developers.find(item => item.id === developer) || developers.find(item => item.hasNotice) || developers[0];
  const developerId = activeDeveloper?.id || '';
  const removedHints = channelRows.filter(row => row.notice && modelDeveloper(row.provider, row.model).id === developerId);
  useEffect(() => {
    if (!saved) { setProvider(providerId); setDeveloper(developerId); }
  }, [saved, providerId, developerId]);
  const [prefill, setPrefill] = useState(() => saved ? null : readModelPrefill());
  useEffect(() => {
    if (!prefill) return;
    const match = catalog.find(row => row.model.id === prefill.model && (!prefill.provider || row.provider === prefill.provider)) || catalog.find(row => row.model.id === prefill.model);
    // Wait for the live catalog unless the entry is already listed.
    if (!match && registryStatus === 'loading') return;
    if (match) {
      setProvider(match.provider); setDeveloper(modelDeveloper(match.provider, match.model).id);
      if (role && !match.model.roles?.includes(role)) setRole('');
    }
    setQuery(prefill.model); setPrefill(null); clearModelPrefill();
  }, [prefill, catalog, registryStatus, role, setRole]);
  const rows = useMemo(() => channelRows.filter(row => !row.notice && matchesRow(row, { developer: developerId, role, query }, registry)), [channelRows, registry, developerId, role, query]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [providerId, developerId, role, query]);
  function chooseProvider(id) {
    setProvider(id);
    setDeveloper(developerId && facetRows.some(row => row.provider === id && modelDeveloper(row.provider, row.model).id === developerId) ? developerId : '');
    setLimit(PAGE_SIZE);
  }
  const connections = adding ? library.connections.filter(c => c.provider === adding.provider && !c.disabled) : [];
  const connection = connections.find(c => c.id === connectionId);
  const duplicate = adding && library.models.some(m => m.connectionId === connectionId && m.modelId === adding.model.id);
  const available = adding && !modelMissingFromCatalog(registry, adding.provider, adding.model.id) && registry?.providers?.[adding.provider]?.models.find(m => m.id === adding.model.id);
  function openAdd(row) {
    const matches = library.connections.filter(c => c.provider === row.provider && !c.disabled);
    setAdding(row); setConnectionId(matches.length === 1 ? matches[0].id : ''); setSaveError('');
  }
  async function add() {
    if (!connection || !available || duplicate || modelUnavailableForSelection(available) || !ready || busy || registryStatus !== 'ready') return;
    const saved = await models.save({ ...library, models: [...library.models, { id: crypto.randomUUID(), connectionId: connection.id, modelId: available.id, disabled: false }] }, undefined, { intent: 'add' });
    if (saved) setAdding(null); else setSaveError(ui('添加未完成，请检查连接状态后重试。'));
  }
  return <section className="tw-catalog" data-domestic={globalSite ? undefined : true} aria-label={saved ? ui('我的模型') : ui('模型目录')}>
    <aside className="tw-catalog-rail tw-catalog-channels" aria-label={ui("模型渠道筛选")} tabIndex={0}>
      <p>{ui('接入渠道')}</p>
      {providers.map(id => <button key={id} aria-pressed={providerId === id} onClick={() => chooseProvider(id)}><ModelBrandLogo brand={id} channel/><span>{channelName(id, registry)}</span><small>{channelCounts[id] || 0}</small></button>)}
    </aside>
    <aside className="tw-catalog-rail tw-catalog-developers" aria-label={ui("模型厂商筛选")} tabIndex={0}>
      <p>{ui('模型厂商')}</p>
      {developers.map(item => <button key={item.id} aria-pressed={developerId === item.id} onClick={() => { setDeveloper(item.id); setLimit(PAGE_SIZE); }}><ModelBrandLogo brand={item.id}/><span>{ui(item.label)}</span><small>{item.count}</small></button>)}
    </aside>
    <div className="tw-catalog-content">
      <div className="tw-catalog-filters">
        <ControlField className="tw-catalog-search" label={<Search size={18}/>}><input aria-label={saved ? ui('搜索已添加模型') : ui('搜索模型目录')} placeholder={saved ? ui('搜索型号、厂商或连接名称') : ui('搜索模型名称、ID 或厂商')} value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE_SIZE); }}/></ControlField>
        <WorkspaceRoleFilter value={role} onChange={value => { setRole(value); setLimit(PAGE_SIZE); }}/>
      </div>
      <div className="tw-catalog-caption"><span>{providerId ? channelName(providerId, registry) : ui('模型目录')}{activeDeveloper && ` / ${ui(activeDeveloper.label)}`} <strong>{rows.length + removedHints.length}</strong> {ui('个型号')}</span>{saved ? <button className="tw-text-button" onClick={onBrowse}><Plus size={14}/>{ui('从目录添加')}</button> : <span>{ui('同一模型在不同渠道分别列出')}</span>}</div>
      <div className="tw-catalog-scroll" ref={scrollRef} tabIndex={0} aria-label={saved ? ui('已添加模型卡片') : ui('模型目录卡片')}>
      {removedHints.length === 1 && <div className="tw-info model-unavailable-notice" role="status"><ModelUnavailableText provider={removedHints[0].provider} modelId={removedHints[0].model.id}/><ModelReplacement provider={removedHints[0].provider} modelId={removedHints[0].model.id} entry={removedHints[0].entry} models={models}/></div>}
      {removedHints.length > 1 && <details className="tw-info" key={`${providerId}:${developerId}`}><summary>{removedHints.length} {ui('个已保存型号已不可用')}</summary>{removedHints.map(hint => <div className="model-unavailable-notice" key={hint.entry.id} title={`${hint.connection.label} · ${hint.model.id}`}><ModelUnavailableText as="p" provider={hint.provider} modelId={hint.model.id}/><ModelReplacement provider={hint.provider} modelId={hint.model.id} entry={hint.entry} models={models}/></div>)}</details>}
      <div className="tw-catalog-grid">
        {rows.slice(0, limit).map(({ provider: id, model, entry, connection: savedConnection }) => {
          const added = library.models.filter(m => m.modelId === model.id && library.connections.some(c => c.id === m.connectionId && c.provider === id)).length;
          const unavailable = modelUnavailableForSelection(model);
          const developer = modelDeveloper(id, model);
          return <article className={`tw-catalog-card${model.catalogPresence?.status === 'unverified' ? ' is-paused' : ''}`} key={entry?.id || `${id}:${model.id}`}>
            <div className="tw-catalog-card-head"><span className="tw-catalog-logo"><ModelBrandLogo brand={developer.id}/></span><div><div className="tw-catalog-title"><h3 title={modelCardName(id, model)}>{modelCardName(id, model)}</h3><ModelLifecycleBadge provider={id} lifecycle={model.auditLifecycle} modelId={model.id}/></div><p title={`${developer.label || model.vendor || channelName(id, registry)} / ${channelName(id, registry)}${savedConnection ? ` · ${savedConnection.label} · ${savedConnection.id}` : ''}`}>{developer.label || model.vendor || channelName(id, registry)}<span> / </span>{channelName(id, registry)}{savedConnection ? ` · ${savedConnection.label}` : ''}</p></div></div>
            <div className="tw-catalog-card-meta">
              <code title={model.id}>{model.id}</code>
              <div className="tw-catalog-tags">{(model.roles || []).filter(r => ROLE_NAMES[r]).map(r => <span key={r}>{ROLE_NAMES[r]}</span>)}{!model.roles?.length && <span>{ui('角色待确认')}</span>}</div>
            </div>
            <ModelSpecifications provider={id} model={model} compactSources footerActions={<div className="tw-catalog-card-actions">
              {saved && entry.custom && <button onClick={() => onEditCustom(entry)}>{ui('配置能力')}</button>}
              {saved ? <><span className={entry.disabled || unavailable || savedConnection?.disabled || !savedConnection ? 'tw-catalog-unavailable' : 'tw-catalog-added'} title={model.disabledReason || ui('已添加不代表调用已验证；停用保留任务记录')}>{entry.disabled ? ui('已停用') : !savedConnection ? ui('连接不存在') : savedConnection.disabled ? ui('连接已停用') : unavailable ? model.catalogPresence?.status === 'unverified' ? ui('暂时无法确认') : ui('暂不可用') : ui('已添加')}</span><button disabled={!ready || busy} aria-label={`${entry.disabled ? ui('启用') : ui('停用')} ${model.label || model.id} · ${savedConnection?.label || entry.connectionId}`} onClick={() => models.save({ ...library, models: library.models.map(item => item.id === entry.id ? { ...item, disabled: !item.disabled } : item) })}>{entry.disabled ? ui('启用') : ui('停用')}</button></> : <>{unavailable ? <span className="tw-catalog-unavailable" title={model.disabledReason || ui('当前不可选')}>{model.catalogPresence?.status === 'unverified' ? ui('暂时无法确认') : ui('暂不可用')}</span> : added > 0 && <span className="tw-catalog-added"><Check size={12}/>{ui('已添加')}</span>}
              <button disabled={!ready || busy || registryStatus !== 'ready' || unavailable} aria-label={`${ui('添加')} ${model.label || model.id} · ${channelName(id, registry)}`} onClick={() => openAdd({ provider: id, model })}><Plus size={15}/><span>{ui('添加')}</span></button></>}
            </div>}/>
          </article>;
        })}
      </div>
      {!rows.length && !removedHints.length && <div className="tw-catalog-empty"><Search size={25}/><h3>{saved && !facetRows.length ? ui('还没有添加模型') : registry ? ui('没有匹配的模型') : registryStatus==='loading' ? ui('正在准备模型目录') : ui('暂时无法读取模型目录')}</h3><p>{saved && !facetRows.length ? ui('从模型目录添加后，可在这里查看规格、筛选和管理。') : registry ? ui('试试精确型号，或调整渠道、厂商与角色。') : registryStatus==='loading' ? ui('读取完成后将显示当前服务的模型列表。') : ui('可点击刷新目录重试，已有连接与模型仍保留。')}</p>{registry && <button onClick={() => { setRole(''); setQuery(''); setLimit(PAGE_SIZE); }}>{ui('清除筛选')}</button>}</div>}
      {rows.length > limit && <button className="tw-catalog-more" onClick={() => setLimit(limit + PAGE_SIZE)}>{ui('继续显示')} {Math.min(PAGE_SIZE, rows.length - limit)} {ui('个型号')} <ChevronDown size={15}/></button>}
      </div>
    </div>
    {adding && <WorkspaceDialog title={ui("添加到模型库")} onClose={() => setAdding(null)}><div className="tw-catalog-add"><h3>{adding.model.label || adding.model.id}</h3><code>{adding.model.id}</code><p>{ui('通过')} {channelName(adding.provider, registry)} {ui('接入，选择要绑定的连接。')}</p>
      {connections.length ? <ControlField label={<>{ui('所属连接')}</>}><MenuSelect value={connectionId} onChange={e => setConnectionId(e.target.value)}><option value="">{ui('选择连接')}</option>{connections.map(c => <option key={c.id} value={c.id}>{c.label} · {c.id.slice(0, 8)}{library.models.some(m => m.connectionId === c.id && m.modelId === adding.model.id) ? ui(' · 已添加') : ''}</option>)}</MenuSelect></ControlField> : <div className="tw-info">{ui('还没有此渠道的连接。')}<button onClick={() => { onConnection(adding.provider); setAdding(null); }}>{ui('配置')} {channelName(adding.provider, registry)} <ArrowRight size={14}/></button></div>}
      <p className="tw-muted">{ui('添加后可在任务的“模型配置”中选用。是否能调用取决于连接凭据、授权与该型号的权限。')}</p>
      {(saveError || models.error) && <p role="alert">{saveError || models.error}</p>}
      {connections.length > 0 && <button className="tw-primary" disabled={!connection || duplicate || busy || !ready || registryStatus !== 'ready' || !available || modelUnavailableForSelection(available)} onClick={add}>{duplicate ? ui('此连接已添加该型号') : busy ? ui('正在添加…') : ui('确认添加')}</button>}
    </div></WorkspaceDialog>}
  </section>;
}
