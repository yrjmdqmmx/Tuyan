import { useEntitlements, planName } from '../plus/EntitlementContext.jsx';
import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import FigureReferencePreferences from '../components/FigureReferencePreferences.jsx';
import WorkspaceRefineControls from './WorkspaceRefineControls.jsx';
import {workspaceImageResolution} from './workspaceImageSize.js';
import {buildAspectRatioOptions,CANONICAL_ASPECT_RATIOS,resolutionLabel} from '../lib/aspectRatios.js';
import RatioCanvas from './RatioCanvas.jsx';
import FigureTypePicker from '../components/FigureTypePicker.jsx';
import JournalEntry from '../components/JournalEntry.jsx';
import '../components/journal-entry.css';
import { modelOption } from './workspaceModels.js';
import WorkflowOptions from '../components/WorkflowOptions.jsx';
import { Suspense, useEffect, useState } from 'react';
import { importWithRetry, lazyWithRetry } from '../lib/chunkRecovery.js';
import WorkspaceVectorSettings from './WorkspaceVectorSettings.jsx';
import './drawingSettings.css';

// The paper reference library (and its localized metadata) is only needed
// once someone switches retrieval to manual references.
const WorkspaceReferences = lazyWithRetry(() => import('./WorkspaceReferences.jsx'));
// Managed-mode helpers (subscription pool, tier rules) load only for a managed
// draft, so ordinary drawing settings never download the subscription catalog.
let managedKit = null;
export function loadManagedDrawingKit() {
  return importWithRetry(() => import('../plus/managedDrawingKit.js')).then(module => (managedKit = module));
}
function useManagedKit(enabled) {
  const [kit, setKit] = useState(managedKit), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled || kit) return;
    let live = true;
    loadManagedDrawingKit().then(module => { if (live) setKit(module); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [enabled, kit]);
  return { kit: enabled ? kit : null, failed };
}

export default function WorkspaceDrawingSettings({ tier, onUpgrade, draft, path, editing, journal, onJournalChange, models, target, userId, base, onChange, focusSection, plus: plusContext = null }) {
  const access = useEntitlements(tier,onUpgrade);
  const {entitlements} = access;
  const countPlan = n => n===2 ? 'plus' : 'pro';
  function countOptions(max,limit) {
    return Array.from({length:max},(_,i)=>i+1).map(n=>
      <option key={n} value={n}>{n}{n>limit ? ' · '+planName(countPlan(n)) : ''}</option>);
  }
  const settings = draft.settings[draft.mode], plus=Boolean(settings.plusMode),advanced=plus||draft.mode === 'advanced';
  const { kit, failed } = useManagedKit(plus);
  if (plus && !kit) return <p className="tw-muted" role={failed ? 'alert' : 'status'}>{failed ? ui('托管模型目录加载失败，请检查网络后重新打开绘图设置。') : ui('正在载入托管模型…')}</p>;
  const vector = path === 'svg' && !editing && !target && !draft.attachments.some(a=>a.purpose==='source');
  const image = settings.models?.image;
  const entry = models.library?.models.find(m => m.id === image?.libraryModelId);
  // Managed mode resolves the member's tier preset or picked model from the
  // subscription pool; sizes, ratios and mask follow that model, not a BYOK card.
  const managed = plus ? managedImageSettings(kit, { catalog: plusContext?.catalog, settings: vector ? {...settings,plusMainModel:undefined,plusImageModel:undefined} : settings, path, editing, registry: models.registry, membership: plusContext?.membership }) : null;
  const model = plus ? managed.refineModel : entry ? modelOption(entry, models.library, models.registry, 'image', path, editing, models.summary?.tokenDance).model : models.registry?.providers?.[image?.accessProvider]?.models.find(m => m.id === image?.modelId);
  const resolutions = plus ? managed.resolutions : editing ? model?.capabilities?.refineResolutions : model?.capabilities?.resolutions;
  const ratioOptions=path==='svg'?['auto',...CANONICAL_ASPECT_RATIOS]:plus?managed.ratios:model?buildAspectRatioOptions({capabilities:model.capabilities,capabilityField:editing?'refineAspectRatios':'aspectRatios',resolution:workspaceImageResolution(model.capabilities,settings.imageSize,editing,image)}).map(o=>o.value):['auto','16:9','4:3','1:1','3:4'];
  const selection = journal ? journal.selection : settings.journalSelection;
  const origin = target?.id || draft.attachments?.find(a => a.purpose === 'source')?.id;
  const refineContext = journal?.refineContext || (editing ? { hasSource: true, sourceId: origin,
    contentType: origin && settings.sourceDeclaration?.id === origin ? settings.sourceDeclaration.contentType : undefined } : undefined);
  function update(key,value) {
    if (key==='candidates' && value>entitlements.maxCandidates) return access.onUpgrade(countPlan(value),'candidate_count');
    if (key==='reviews' && value>entitlements.maxReviewRounds) return access.onUpgrade(countPlan(value),'review_rounds');
    if (key==='imageSize' && value==='4K' && !entitlements.allowedImageSizes.includes(value)) return access.onUpgrade('pro','image_size_4k');
    onChange({ ...settings, [key]: value });
  }
  return <>
    <section className="tw-settings-section"><h3>{ui('内容与规范')}</h3>
      <div data-autofocus={focusSection === 'figure-type' ? true : undefined} tabIndex={focusSection === 'figure-type' ? -1 : undefined}><FigureTypePicker value={settings.figureTypeId || ''} onChange={figureTypeId => update('figureTypeId', figureTypeId)}/></div>
      <div data-autofocus={focusSection === 'journal' ? true : undefined} tabIndex={focusSection === 'journal' ? -1 : undefined}><JournalEntry key={origin} backdropClassName="tw-nested-backdrop" value={selection} inherited={journal?.inherited}
        onChange={onJournalChange || (value => onChange({ ...settings, journalSelection: value, ...(value && origin && { sourceDeclaration: { id: origin, contentType: value.contentType } }) }))}
        figureTypeId={settings.figureTypeId} refineContext={refineContext} outputFormat={path}/></div>
    </section>
    {plus && <section className="tw-settings-section tw-managed-models"><h3>{ui('模型')}</h3>
      <ControlField className="tw-setting-row" label={<>{ui('文本模型')}</>}><MenuSelect disabled={vector} value={vector?'':settings.plusMainModel || ''} onChange={e => update('plusMainModel', e.target.value || undefined)}>{vector?<option value="">{ui('按模式自动 ·')} {managed.resolved.presetText?.label || '—'}</option>:kit.managedModelOptions({ groups: managed.textGroups, value: settings.plusMainModel, autoLabel: `${ui('按模式自动 ·')} ${managed.resolved.presetText?.label || '—'}` })}</MenuSelect></ControlField>
      {path === 'png' && <ControlField className="tw-setting-row" label={<>{ui('绘图模型')}</>}><MenuSelect value={settings.plusImageModel || ''} onChange={e => update('plusImageModel', e.target.value || undefined)}>{kit.managedModelOptions({ groups: managed.imageGroups, value: settings.plusImageModel, autoLabel: `${ui('按模式自动 ·')} ${managed.resolved.presetImage?.label || '—'}` })}</MenuSelect></ControlField>}
      {managed.issue && <p className="tw-managed-issue" role="status">{managed.issue}</p>}
    </section>}
    <section className="tw-settings-section"><h3>{ui('画面')}</h3><ControlField className="tw-setting-row" label={<>{ui('比例')}</>}><MenuSelect value={settings.ratio} onChange={e => update('ratio', e.target.value)}>{!ratioOptions.includes(settings.ratio)&&<option value={settings.ratio} disabled>{settings.ratio} {ui('· 当前模型尚未确认支持')}</option>}{ratioOptions.map(value => <option key={value} value={value}>{value === 'auto' ? ui('自动') : value}</option>)}</MenuSelect></ControlField><RatioCanvas ratio={settings.ratio} compact/>
      {path === 'png' && (advanced && resolutions?.length ? (
        <ControlField className="tw-setting-row" label={<>{ui('清晰度')}</>}>
          <MenuSelect value={settings.imageSize || ''} onChange={e => update('imageSize', e.target.value)}>
            <option value="">{plus ? `${ui('默认 ·')} ${kit.MANAGED_DEFAULT_SIZE}` : ui('沿用模型默认')}</option>
            {settings.imageSize && !resolutions.includes(settings.imageSize) && (
              <option value={settings.imageSize} disabled>{resolutionLabel(settings.imageSize)} {ui('· 当前模型不适用')}</option>
            )}
            {resolutions.map(size => <option key={size} value={size}>{resolutionLabel(size)}{size==='4K' && !entitlements.allowedImageSizes.includes(size) ? ' · Pro' : ''}</option>)}
          </MenuSelect>
        </ControlField>
      ) : (
        plus ? null : <p className="tw-muted">{ui('清晰度：')}{resolutionLabel(settings.imageSize) || ui('沿用所选模型默认')}{!model ? ui('，选择绘图模型后显示可用选项。') : '。'}</p>
      ))}
    </section>
    {vector && <WorkspaceVectorSettings tier={access.tier} onUpgrade={access.onUpgrade} journalSelection={selection} settings={settings} text={draft.text} attachments={draft.attachments} onChange={onChange}/>}
    {!editing && <section className="tw-settings-section"><h3>{ui('生成方式')}</h3>{advanced ? <><ControlField className="tw-setting-row" label={<>{ui('图库检索')}</>}><MenuSelect value={settings.retrievalSetting || 'auto'} onChange={e => update('retrievalSetting', e.target.value)}><option value="auto">{ui('自动检索')}</option><option value="none">{ui('不检索')}</option><option value="random">{ui('随机参考')}</option><option value="manual">{ui('手动选择参考')}</option></MenuSelect></ControlField>{settings.retrievalSetting==='manual'&&<Suspense fallback={<p className="tw-muted" role="status">{ui('正在载入参考图库…')}</p>}><WorkspaceReferences selectedIds={settings.manualReferenceIds} onChange={value=>update('manualReferenceIds',value)}/></Suspense>}<FigureReferencePreferences mode={settings.retrievalSetting||'auto'} draft={{analysis:{referencePreferences:settings.referencePreferences}}} onChange={value=>update('referencePreferences',value.analysis.referencePreferences)}/>{!plus&&<WorkflowOptions value={settings.pipelineMode || 'full'} onChange={value => update('pipelineMode', value)} body={{generationPath:'model-v1',outputFormat:path,maxCriticRounds:settings.reviews}}/>}</> : <p>{ui('普通预设：')}{{none:ui('不检索'),auto:ui('自动检索'),random:ui('随机参考'),manual:ui('手动参考')}[settings.retrievalSetting || 'auto']} · {settings.pipelineMode === 'planner_critic' ? ui('快速生成') : ui('完整生成')}{ui('。上传材料与图库检索相互独立。')}</p>}</section>}
    <section className="tw-settings-section"><h3>{ui('候选与评审')}</h3>{editing&&path==='png'?<p>{ui('单张精修并执行结果评审，沿用现有精修流程；生成时的候选数量与评审轮数不应用于本次精修。')}</p>:advanced ? <>{!editing && <ControlField className="tw-setting-row" label={<>{ui('候选数量')}</>}><MenuSelect value={settings.candidates} onChange={e => update('candidates', Number(e.target.value))}>{countOptions(6,entitlements.maxCandidates)}</MenuSelect></ControlField>}<ControlField className="tw-setting-row" label={<>{ui('评审轮数')}</>}><MenuSelect value={settings.reviews} onChange={e => update('reviews', Number(e.target.value))}>{settings.reviews===0&&<option value={0} disabled>{ui('0 · 当前流程至少需要 1 轮')}</option>}{countOptions(5,entitlements.maxReviewRounds)}</MenuSelect></ControlField></> : <p>{editing ? ui('修改所选版本') : `${settings.candidates} ${ui('个候选')}`} · {settings.reviews} {ui('轮评审')}</p>}</section>
    {editing&&path==='png'&&<WorkspaceRefineControls key={target?.id||draft.attachments.find(a=>a.purpose==='source')?.id} settings={settings} model={model} target={target} source={draft.attachments.find(a=>a.purpose==='source')} userId={userId} base={base} onChange={onChange}/>}
  </>;
}

/**
 * Ratios for a managed image model. Domestic models read their provider's
 * registry card (Ark for Seedream, Bailian for Qwen / Wan); Runware models and
 * an unloaded registry use the seven ratios every managed model accepts.
 */
function managedAspectRatios(standard, entry, { editing, imageSize, registry }) {
  if (!entry || entry.provider === 'runware') return [...standard];
  const card = registry?.providers?.[entry.provider]?.models?.find(item => item.id === entry.modelId);
  const list = card ? buildAspectRatioOptions({ capabilities: card.capabilities, capabilityField: editing ? 'refineAspectRatios' : 'aspectRatios', resolution: imageSize }).map(option => option.value) : [];
  return list.length ? list : [...standard];
}

/** Sizes, ratios, refine capability and pickers for the selected managed image model. */
function managedImageSettings(kit, { catalog, membership, settings, path, editing, registry }) {
  const tier = kit.memberTier(membership, catalog);
  const resolved = kit.resolveManagedModels({ catalog, tier, mode: settings.plusMode, mainModel: settings.plusMainModel, imageModel: settings.plusImageModel });
  const pngEdit = path === 'png' && editing, image = resolved.image;
  const imageSize = settings.imageSize || kit.MANAGED_DEFAULT_SIZE;
  return {
    resolved,
    textGroups: kit.managedModelGroups(catalog, tier, 'text'),
    imageGroups: kit.managedModelGroups(catalog, tier, 'image', { editing: pngEdit }),
    resolutions: kit.imageSizesFor(image, pngEdit),
    ratios: managedAspectRatios(kit.STANDARD_ASPECT_RATIOS, image, { editing: pngEdit, imageSize, registry }),
    // WorkspaceRefineControls reads mask support from this card.
    refineModel: { capabilities: { refineControls: { mask: Boolean(image?.supportsMask), structured: null } } },
    issue: kit.managedTaskIssue({ catalog, tier, mode:settings.plusMode, candidates:editing?1:settings.candidates, reviews:pngEdit?0:settings.reviews, path, editing: pngEdit, imageSize, aspectRatio: settings.ratio, mask: pngEdit && Boolean(settings.refineMask), resolved }),
  };
}
