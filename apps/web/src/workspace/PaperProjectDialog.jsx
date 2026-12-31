import { isPublicationPaletteUnlocked } from '@paperbanana/api/entitlements';
import { TierBadge, useEntitlements } from '../plus/EntitlementContext.jsx';
import { ui } from '../lib/siteText.js';
import { Suspense, useId, useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
import { legacyPaletteForProfile, normalizeProjectVisualProfile, recommendedVisualProfileForJournal, semanticPalette } from '@paperbanana/api/semantic-palettes';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { PUBLICATION_PALETTES } from './publicationPalettes.js';
import JournalEntry from '../components/JournalEntry.jsx';
import PublicationWidthField, { usePublicationSpecs } from '../components/PublicationWidthField.jsx';
import { validWidth } from '../lib/publicationWidths.js';
import '../components/journal-entry.css';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import { uid } from './workspaceState.js';
import '../components/figureDialogs.css';
import '../components/projectVisualProfile.css';

const ProjectVisualProfileEditor = lazyWithRetry(() => import('../components/ProjectVisualProfileEditor.jsx'));

// Values accepted by the workspace-sync PaperProject contract.
export const PROJECT_KINDS = Object.freeze([['paper', ui('论文')], ['grant', ui('基金申请')], ['thesis', ui('学位论文')], ['poster', ui('学术海报')], ['other', ui('其他')]]);
export const PROJECT_PALETTES = PUBLICATION_PALETTES;
export const PROJECT_FONTS = Object.freeze(['Noto Sans', 'Arial', 'Helvetica', 'Times New Roman', 'Liberation Sans', 'DejaVu Sans']);


/**
 * Create, edit or delete a paper / grant project. Unset optional fields are
 * sent empty so the reducer omits them (the sync contract rejects null).
 * Deleting a project keeps its figures as ungrouped tasks. A new project
 * created with `assignTaskId` takes that task as its next figure.
 */
export default function PaperProjectDialog({ tier, onUpgrade, project, assignTaskId = null, tasks = [], dispatch, onClose }) {
  const access = useEntitlements(tier,onUpgrade);
  const canLock = access.entitlements.projectEntityLock;
  const upgradeLock = () => access.onUpgrade('pro','project_entity_lock');
  const [title, setTitle] = useState(project?.title || ''), [kind, setKind] = useState(project?.kind || 'paper');
  const [journalSelection, setJournalSelection] = useState(project?.journalSelection || null);
  const [paletteId, setPaletteId] = useState(normalizePublicationPaletteId(project?.paletteId) || ''), [fontFamily, setFontFamily] = useState(project?.fontFamily || project?.visualProfile?.fontFamily || '');
  const [width, setWidth] = useState(project?.widthMm ?? project?.journalSelection?.widthMm ?? project?.visualProfile?.widthMm ?? null);
  const [profile, setProfile] = useState(project?.visualProfile || null);
  const [expanded, setExpanded] = useState(!!profile);
  const [sync, setSync] = useState(false);
  const editorId = useId(), syncId = useId();
  const [deleting, setDeleting] = useState(false);
  const widthMm = width == null ? null : Number(width);
  const widthInvalid = width != null && !validWidth(widthMm);
  const { specs } = usePublicationSpecs(journalSelection, undefined);
  const skipped = project ? tasks.filter(t => !t.deleted && t.projectId === project.id && t.customVisualProfile).length : 0;
  const figures = project ? tasks.filter(t => !t.deleted && t.projectId === project.id).length : 0;
  function fill() {
    if (!canLock) return upgradeLock();
    const preset = recommendedVisualProfileForJournal(journalSelection?.journalId);
    setFontFamily(preset.fontFamily);
    setWidth(preset.widthMm);
    setProfile({ ...preset, entityBindings: profile?.entityBindings ?? [], lockMode: profile?.lockMode ?? preset.lockMode });
    setExpanded(true);
  }
  let visualProfile = null, invalidProfile = false;
  if (profile && !canLock) visualProfile = project?.visualProfile;
  if (profile && canLock) {
    const next = { ...profile };
    if (fontFamily) next.fontFamily = fontFamily; else delete next.fontFamily;
    if (widthMm != null) next.widthMm = widthMm; else delete next.widthMm;
    try { visualProfile = normalizeProjectVisualProfile(next); } catch { invalidProfile = true; }
  }
  function save(event) {
    event.preventDefault();
    if (!title.trim() || widthInvalid || invalidProfile) return;
    const patch = { title: title.trim(), kind, journalSelection: journalSelection && { ...journalSelection, widthMm },
      paletteId: profile && canLock ? legacyPaletteForProfile(profile) || '' : paletteId, fontFamily, widthMm,
      ...((project?.visualProfile || profile) && { visualProfile }) };
    const at = Date.now(), id = project?.id || uid();
    dispatch({type: !project ? 'CREATE_PROJECT' : sync && canLock ? 'SYNC_PROJECT_STYLE' : 'UPDATE_PROJECT', id, patch, at});
    if (!project && assignTaskId) dispatch({ type: 'ASSIGN_TASK_PROJECT', taskId: assignTaskId, projectId: id, at });
    onClose();
  }
  function remove() { dispatch({ type: 'DELETE_PROJECT', id: project.id }); onClose(); }

  if (deleting) return <WorkspaceDialog key="delete" title={ui("删除论文项目")} onClose={() => setDeleting(false)}>
    <p>{ui('确定删除项目“')}{project.title}{ui('”吗？')}</p>
    <p>{figures ? `${ui('其中')} ${figures} ${ui('个图件会保留为未分组任务，草稿、结果和版本都不受影响。')}` : ui('项目中没有图件，任务不受影响。')}</p>
    <div className="tw-delete-actions"><button type="button" data-autofocus onClick={() => setDeleting(false)}>{ui('取消')}</button><button type="button" className="tw-danger" onClick={remove}>{ui('删除项目')}</button></div>
  </WorkspaceDialog>;

  return <WorkspaceDialog key="edit" title={project ? ui('编辑论文项目') : ui('新建论文项目')} className={`tw-figure-dialog tw-project-dialog${expanded && profile && canLock ? ' pv-wide' : ''}`} onClose={onClose}>
    <form className="tw-figure-options" onSubmit={save}>
      <div className="pv-basics">
        <ControlField className="tw-setting-row" label={<>{ui('项目名称')}</>}>
          <input type="text" data-autofocus required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
        </ControlField>
        <ControlField className="tw-setting-row" label={<>{ui('类型')}</>}>
          <MenuSelect value={kind} onChange={e => setKind(e.target.value)}>{PROJECT_KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</MenuSelect>
        </ControlField>
        <div className="pv-journal">
          <JournalEntry value={journalSelection && validWidth(width) ? { ...journalSelection, widthMm } : journalSelection}
            onChange={selection => { setJournalSelection(selection); if (selection) setWidth(selection.widthMm); }} outputFormat={null} backdropClassName="tw-nested-backdrop"/>
          {journalSelection && <button type="button" onClick={fill}>{ui('按期刊填充视觉样式')} {!canLock && <TierBadge tier="pro"/>}</button>}
        </div>
        {!profile && <ControlField className="tw-setting-row" label={<>{ui('出版色板')}</>}>
          <MenuSelect value={paletteId} onChange={e => !e.target.value || isPublicationPaletteUnlocked(access.tier,e.target.value) ? setPaletteId(e.target.value) : access.onUpgrade('plus','publication_palette')}><option value="">{ui('不指定')}</option>{PUBLICATION_PALETTES.map(([id, label]) => <option key={id} value={id}>{label}{!isPublicationPaletteUnlocked(access.tier,id) && ' · Plus'}</option>)}</MenuSelect>
        </ControlField>}
        <ControlField className="tw-setting-row" label={<>{ui('字体')}</>}>
          <MenuSelect value={fontFamily} onChange={e => setFontFamily(e.target.value)}><option value="">{ui('不指定')}</option>{PROJECT_FONTS.map(font => <option key={font} value={font}>{font}</option>)}</MenuSelect>
        </ControlField>
        <PublicationWidthField key={journalSelection?.journalId} optional={!journalSelection} specs={specs?.effective} value={width} onChange={setWidth} />
      </div>
      <div className="pv-section">
        <div className="pv-heading">
          <button type="button" className="pv-disclosure" aria-controls={editorId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <ChevronDown size={16} aria-hidden="true" />{ui('视觉配置与对象配色锁定')} {!canLock && <TierBadge tier="pro"/>}
          </button>
          {expanded && profile && <button type="button" onClick={() => { setProfile(null); setExpanded(false); }}>{ui('停用')}</button>}
        </div>
        <div id={editorId} hidden={!expanded}>
          {expanded && (profile && !canLock ? <div>
            {semanticPalette(profile.palettes.categorical)?.labelZh} · {profile.entityBindings?.length || 0} {ui('个绑定对象')}
            <button type="button" className="pv-start" onClick={upgradeLock}>{ui('修改对象锁需 Pro')}</button>
          </div> : profile ? <Suspense fallback={<span role="status">{ui('正在载入视觉配置…')}</span>}>
            <ProjectVisualProfileEditor value={profile} onChange={setProfile}/>
          </Suspense> : <button type="button" className="pv-start" onClick={() => canLock ? setProfile(recommendedVisualProfileForJournal(journalSelection?.journalId)) : upgradeLock()}>{ui('启用视觉配置')} {!canLock && <TierBadge tier="pro"/>}</button>)}
        </div>
        {invalidProfile && <p className="tw-figure-error" role="alert">{ui('请检查对象名称、字号和线宽。')}</p>}
      </div>
      {figures > 0 && canLock && <div className="pv-sync">
        <input id={syncId} aria-describedby={syncId+'-scope'} type="checkbox" checked={sync} onChange={e => setSync(e.target.checked)} />
        <label htmlFor={syncId}>{ui('同步更新项目内未自定义图件')}</label>
        <small id={syncId+'-scope'}>{ui('同步更新')} {figures-skipped} · {ui('跳过')} {skipped}</small>
      </div>}
      <div className="tw-figure-actions">
        {project && <button type="button" className="tw-project-delete" onClick={() => setDeleting(true)}><Trash2 size={16} aria-hidden="true" />{ui('删除项目')}</button>}
        <button type="submit" className="tw-figure-primary" disabled={!title.trim() || widthInvalid || invalidProfile}>{project ? ui('保存') : assignTaskId ? ui('创建并移入') : ui('创建项目')}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
