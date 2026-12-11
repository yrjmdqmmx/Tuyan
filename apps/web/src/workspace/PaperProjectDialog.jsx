import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import JournalRulePicker from '../components/JournalRulePicker.jsx';
import WorkspaceDialog from './WorkspaceDialog.jsx';
import { uid } from './workspaceState.js';
import '../components/figureDialogs.css';

// Values accepted by the workspace-sync PaperProject contract.
export const PROJECT_KINDS = Object.freeze([['paper', '论文'], ['grant', '基金申请'], ['thesis', '学位论文'], ['poster', '学术海报'], ['other', '其他']]);
export const PROJECT_PALETTES = Object.freeze([['nature', 'Nature'], ['science', 'Science'], ['cell', 'Cell'], ['nejm', 'NEJM'], ['lancet', 'Lancet'], ['okabe_ito', 'Okabe–Ito 色盲友好'], ['viridis', 'Viridis'], ['grayscale', '灰度']]);
export const PROJECT_FONTS = Object.freeze(['Noto Sans', 'Arial', 'Helvetica', 'Times New Roman', 'Liberation Sans', 'DejaVu Sans']);
const WIDTHS = [['', '不指定'], ['85', '单栏 85 mm'], ['175', '双栏 175 mm'], ['custom', '自定义']];

/**
 * Create, edit or delete a paper / grant project. Unset optional fields are
 * sent empty so the reducer omits them (the sync contract rejects null).
 * Deleting a project keeps its figures as ungrouped tasks. A new project
 * created with `assignTaskId` takes that task as its next figure.
 */
export default function PaperProjectDialog({ project, assignTaskId = null, tasks = [], dispatch, onClose }) {
  const [title, setTitle] = useState(project?.title || ''), [kind, setKind] = useState(project?.kind || 'paper');
  const [journalSelection, setJournalSelection] = useState(project?.journalSelection || null);
  const [paletteId, setPaletteId] = useState(project?.paletteId || ''), [fontFamily, setFontFamily] = useState(project?.fontFamily || '');
  const [width, setWidth] = useState(!project?.widthMm ? '' : [85, 175].includes(project.widthMm) ? String(project.widthMm) : 'custom');
  const [customWidth, setCustomWidth] = useState(String(project?.widthMm || 120));
  const [deleting, setDeleting] = useState(false);
  const widthMm = width === 'custom' ? Number(customWidth) : width ? Number(width) : null;
  const widthInvalid = width === 'custom' && !(widthMm >= 10 && widthMm <= 500);
  const figures = project ? tasks.filter(t => !t.deleted && t.projectId === project.id).length : 0;
  function save(event) {
    event.preventDefault();
    if (!title.trim() || widthInvalid) return;
    const patch = { title: title.trim(), kind, journalSelection, paletteId, fontFamily, widthMm }, at = Date.now(), id = project?.id || uid();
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
      <JournalRulePicker value={journalSelection} onChange={setJournalSelection} outputFormat="svg" />
      <ControlField className="tw-setting-row" label={<>出版色板</>}>
        <MenuSelect value={paletteId} onChange={e => setPaletteId(e.target.value)}><option value="">不指定</option>{PROJECT_PALETTES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</MenuSelect>
      </ControlField>
      <ControlField className="tw-setting-row" label={<>字体</>}>
        <MenuSelect value={fontFamily} onChange={e => setFontFamily(e.target.value)}><option value="">不指定</option>{PROJECT_FONTS.map(font => <option key={font} value={font}>{font}</option>)}</MenuSelect>
      </ControlField>
      <ControlField className="tw-setting-row" label={<>默认幅宽</>}>
        <MenuSelect value={width} onChange={e => setWidth(e.target.value)}>{WIDTHS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</MenuSelect>
      </ControlField>
      {width === 'custom' && <ControlField className="tw-setting-row" label={<>自定义幅宽（mm）</>}>
        <input type="number" min="10" max="500" step="1" value={customWidth} aria-invalid={widthInvalid || undefined} onChange={e => setCustomWidth(e.target.value)} />
      </ControlField>}
      {widthInvalid && <p className="tw-figure-error" role="alert">幅宽需在 10–500 mm 之间。</p>}
      <div className="tw-figure-actions">
        {project && <button type="button" className="tw-project-delete" onClick={() => setDeleting(true)}><Trash2 size={16} aria-hidden="true" />删除项目</button>}
        <button type="submit" className="tw-figure-primary" disabled={!title.trim() || widthInvalid}>{project ? '保存' : assignTaskId ? '创建并移入' : '创建项目'}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
