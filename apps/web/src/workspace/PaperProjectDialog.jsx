import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { normalizePublicationPaletteId } from '@paperbanana/api/publication-palettes';
import { PUBLICATION_PALETTES } from './publicationPalettes.js';
import JournalEntry from '../components/JournalEntry.jsx';
import PublicationWidthField, { usePublicationSpecs } from '../components/PublicationWidthField.jsx';
import { validWidth } from '../lib/publicationWidths.js';
import '../components/journal-entry.css';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import { uid } from './workspaceState.js';
import '../components/figureDialogs.css';

// Values accepted by the workspace-sync PaperProject contract.
export const PROJECT_KINDS = Object.freeze([['paper', '论文'], ['grant', '基金申请'], ['thesis', '学位论文'], ['poster', '学术海报'], ['other', '其他']]);
export const PROJECT_PALETTES = PUBLICATION_PALETTES;
export const PROJECT_FONTS = Object.freeze(['Noto Sans', 'Arial', 'Helvetica', 'Times New Roman', 'Liberation Sans', 'DejaVu Sans']);


/**
 * Create, edit or delete a paper / grant project. Unset optional fields are
 * sent empty so the reducer omits them (the sync contract rejects null).
 * Deleting a project keeps its figures as ungrouped tasks. A new project
 * created with `assignTaskId` takes that task as its next figure.
 */
export default function PaperProjectDialog({ project, assignTaskId = null, tasks = [], dispatch, onClose }) {
  const [title, setTitle] = useState(project?.title || ''), [kind, setKind] = useState(project?.kind || 'paper');
  const [journalSelection, setJournalSelection] = useState(project?.journalSelection || null);
  const [paletteId, setPaletteId] = useState(normalizePublicationPaletteId(project?.paletteId) || ''), [fontFamily, setFontFamily] = useState(project?.fontFamily || '');
  const [width, setWidth] = useState(project?.widthMm ?? project?.journalSelection?.widthMm ?? null);
  const [deleting, setDeleting] = useState(false);
  const widthMm = width == null ? null : Number(width);
  const widthInvalid = width != null && !validWidth(widthMm);
  const { specs } = usePublicationSpecs(journalSelection, undefined);
  const figures = project ? tasks.filter(t => !t.deleted && t.projectId === project.id).length : 0;
  function save(event) {
    event.preventDefault();
    if (!title.trim() || widthInvalid) return;
    const patch = { title: title.trim(), kind, journalSelection: journalSelection && { ...journalSelection, widthMm }, paletteId, fontFamily, widthMm }, at = Date.now(), id = project?.id || uid();
    dispatch(project ? { type: 'UPDATE_PROJECT', id, patch, at } : { type: 'CREATE_PROJECT', id, patch, at });
    if (!project && assignTaskId) dispatch({ type: 'ASSIGN_TASK_PROJECT', taskId: assignTaskId, projectId: id, at });
    onClose();
  }
  function remove() { dispatch({ type: 'DELETE_PROJECT', id: project.id }); onClose(); }

  if (deleting) return <WorkspaceDialog key="delete" title="删除论文项目" onClose={() => setDeleting(false)}>
    <p>确定删除项目“{project.title}”吗？</p>
    <p>{figures ? `其中 ${figures} 个图件会保留为未分组任务，草稿、结果和版本都不受影响。` : '项目中没有图件，任务不受影响。'}</p>
    <div className="tw-delete-actions"><button type="button" data-autofocus onClick={() => setDeleting(false)}>取消</button><button type="button" className="tw-danger" onClick={remove}>删除项目</button></div>
  </WorkspaceDialog>;

  return <WorkspaceDialog key="edit" title={project ? '编辑论文项目' : '新建论文项目'} className="tw-figure-dialog tw-project-dialog" onClose={onClose}>
    <form className="tw-figure-options" onSubmit={save}>
      <ControlField className="tw-setting-row" label={<>项目名称</>}>
        <input type="text" data-autofocus required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
      </ControlField>
      <ControlField className="tw-setting-row" label={<>类型</>}>
        <MenuSelect value={kind} onChange={e => setKind(e.target.value)}>{PROJECT_KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</MenuSelect>
      </ControlField>
      <JournalEntry value={journalSelection && validWidth(width) ? { ...journalSelection, widthMm } : journalSelection}
        onChange={selection => { setJournalSelection(selection); if (selection) setWidth(selection.widthMm); }} outputFormat={null} backdropClassName="tw-nested-backdrop"/>
      <ControlField className="tw-setting-row" label={<>出版色板</>}>
        <MenuSelect value={paletteId} onChange={e => setPaletteId(e.target.value)}><option value="">不指定</option>{PUBLICATION_PALETTES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</MenuSelect>
      </ControlField>
      <ControlField className="tw-setting-row" label={<>字体</>}>
        <MenuSelect value={fontFamily} onChange={e => setFontFamily(e.target.value)}><option value="">不指定</option>{PROJECT_FONTS.map(font => <option key={font} value={font}>{font}</option>)}</MenuSelect>
      </ControlField>
      <PublicationWidthField key={journalSelection?.journalId} optional={!journalSelection} specs={specs?.effective} value={width} onChange={setWidth} />
      <div className="tw-figure-actions">
        {project && <button type="button" className="tw-project-delete" onClick={() => setDeleting(true)}><Trash2 size={16} aria-hidden="true" />删除项目</button>}
        <button type="submit" className="tw-figure-primary" disabled={!title.trim() || widthInvalid}>{project ? '保存' : assignTaskId ? '创建并移入' : '创建项目'}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
