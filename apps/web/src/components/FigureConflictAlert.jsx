import { sci, reportText } from '../i18n/scientificTools.js';
import { useState } from 'react';
import { CONFLICT_HINT } from '../workspace/workspaceFigureTools.js';

/**
 * A 409 from the layering / patch actions. Refreshing only reloads the model
 * library; the user resubmits from the dialog's own button.
 */
export default function FigureConflictAlert({ message, models, onOpenModels, onClose }) {
  const [refresh, setRefresh] = useState('idle');
  const canRefresh = typeof models?.refresh === 'function';
  async function reload() {
    setRefresh('busy');
    try { await models.refresh(); setRefresh('done'); } catch { setRefresh('idle'); }
  }
  return <div className="tw-figure-error" role="alert">
    <p>{reportText(message,'The model settings changed.')}</p>
    <p>{reportText(CONFLICT_HINT,'Refresh your settings and review the connection before retrying.')}</p>
    {canRefresh && <button type="button" disabled={refresh !== 'idle'} onClick={reload}>{refresh === 'busy' ? sci("正在刷新…") : refresh === 'done' ? sci("已刷新模型配置") : sci("刷新模型配置")}</button>}
    {onOpenModels && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>{sci("前往模型配置")}</button>}
  </div>;
}
