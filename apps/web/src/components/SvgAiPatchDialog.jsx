import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LoaderCircle, WandSparkles } from 'lucide-react';
import { patchSvgElementsRequest } from '@paperbanana/api/figure-layering';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import FigureConflictAlert from './FigureConflictAlert.jsx';
import { acceptPatchedSvg, figureConflictMessage, figureMainAccess, patchTargets } from '../workspace/workspaceFigureTools.js';
import './figureDialogs.css';

export const MAX_PATCH_INSTRUCTION = 4000;

/**
 * AI patch of the selected canvas objects (Phase 2 patchSvgElements). The
 * canvas changes only through `onApply`, after the result passes the editor's
 * own SVG safety parse; cancel or failure leaves it untouched.
 */
export default function SvgAiPatchDialog({ svg, targetIds, models, settings, base, userId, onApply, onBeforeRequest, onOpenModels, onClose, request = patchSvgElementsRequest }) {
  const [instruction, setInstruction] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [conflict, setConflict] = useState('');
  const [pending,setPending]=useState(null);
  const controller = useRef(null), fieldId = useId();
  useEffect(() => () => controller.current?.abort(), []);
  const scope = useMemo(() => { try { return { ids: patchTargets(svg, targetIds) }; } catch (e) { return { error: e.message }; } }, [svg, targetIds]);
  const text = instruction.trim(), tooLong = instruction.length > MAX_PATCH_INSTRUCTION;
  async function submit(event) {
    event.preventDefault();
    if (busy || !scope.ids || !text || tooLong) return;
    setError(''); setConflict('');
    const abort = controller.current = new AbortController();
    setBusy(true);
    try {
      if (pending) { onApply(pending.next,pending.summary); onClose(); return; }
      onBeforeRequest?.();
      const access = figureMainAccess({ models, settings, base, userId });
      const response = await request(base, { svg, targetIds: scope.ids, instruction: text, ...access }, { signal: abort.signal, accountId: userId });
      if (abort.signal.aborted) return;
      const next = acceptPatchedSvg(response);
      const summary=response.summary || `已修改 ${scope.ids.length} 个对象`;
      setPending({next,summary});
      onApply(next, summary);
      onClose();
    } catch (e) {
      if (abort.signal.aborted) return;
      // Library or route changed: report it and wait for the user to resubmit.
      if (e.status === 409) setConflict(figureConflictMessage(e));
      else setError(e.status === 401 || e.status === 403 ? '请先登录后再使用 AI 修改。' : e.status === 429 ? 'AI 修改服务繁忙，请稍后再试。' : e.message || 'AI 修改失败，画布保持不变。');
    } finally { if (controller.current === abort) { controller.current = null; setBusy(false); } }
  }
  const modelError = /模型配置|主模型|连接/.test(error);
  return <WorkspaceDialog title="AI 修改所选对象" className="tw-figure-dialog" onClose={() => { controller.current?.abort(); onClose(); }}>
    <form className="tw-patch-form" onSubmit={submit}>
      {scope.ids && <p className="tw-figure-subject">已选 {scope.ids.length} 个对象</p>}
      {scope.error && <p className="tw-figure-error" role="alert">{scope.error}</p>}
      <label htmlFor={fieldId}>修改要求</label>
      <textarea id={fieldId} rows={4} maxLength={MAX_PATCH_INSTRUCTION} value={instruction} disabled={busy || !scope.ids} placeholder="例如：改成蓝色描边，字号加大" onChange={e => { setInstruction(e.target.value); setPending(null); setError(''); }} autoFocus />
      <p className="tw-figure-cost">{pending?'已收到修改结果，再次应用不会重复调用模型。':'将调用「模型配置」中的主模型，按你的供应商计费；只改所选对象，可撤销。'}</p>
      {conflict && <FigureConflictAlert message={conflict} models={models} onOpenModels={onOpenModels} onClose={onClose} />}
      {error && <div className="tw-figure-error" role="alert"><p>{error}</p>{modelError && onOpenModels && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>前往模型配置</button>}</div>}
      {busy && <p className="tw-muted" role="status">正在生成修改…</p>}
      <div className="tw-figure-actions">
        <button type="button" onClick={() => { controller.current?.abort(); onClose(); }}>取消</button>
        <button type="submit" className="tw-figure-primary" disabled={busy || !scope.ids || !text || tooLong}>{busy ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <WandSparkles size={16} aria-hidden="true" />}{busy ? '正在修改…' : pending ? '应用已有结果' : '应用修改'}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
