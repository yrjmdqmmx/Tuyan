import { sci, reportText } from '../i18n/scientificTools.js';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { LoaderCircle, WandSparkles } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { alignmentBoxes, patchVisualInput } from '../lib/svgPatchContext.js';
import { requestFigure } from '../workspace/figureP2Request.js';
import { vectorErrorMessage } from '../workspace/vectorErrors.js';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import FigureConflictAlert from './FigureConflictAlert.jsx';
import { acceptPatchedSvg, figureConflictMessage, figureMainAccess, patchTargets } from '../workspace/workspaceFigureTools.js';
import './figureDialogs.css';

export const MAX_PATCH_INSTRUCTION = 4000;
const AiPatchPreviewCard = lazyWithRetry(() => import('./AiPatchPreviewCard.jsx'));
const byokPatch = (base, payload, options) => requestFigure('patchSvgElements', base, payload, options);
const plusPatch = (base, payload, options) => requestFigure('patchSvgElementsPlus', base, payload, options);
const managedErrors = {
  PLUS_INSUFFICIENT_CREDITS: sci("可用积分不足，请查看 Plus 余额。"),
  PLUS_MEMBERSHIP_REQUIRED: sci("需要有效的 Plus 会员资格。"),
  PLUS_IDEMPOTENCY_CONFLICT: sci("原编号的参数不匹配，已停止提交。请先核对积分记录。"),
  PLUS_CONCURRENCY_LIMIT: sci("已有托管任务执行中，请稍后重试。"),
  PLUS_NEW_TASKS_PAUSED: sci("托管服务已暂停接收新任务。"),
  PLUS_EXECUTION_DISABLED: sci("托管执行暂不可用。"),
  PLUS_CORE_NOT_PREPARED: sci("托管精修服务尚未就绪。"),
  PLUS_RATE_LIMIT: sci("托管操作过于频繁，请稍后用原编号重试。"),
  PLUS_PATCH_INVALID_INPUT: sci("请检查修改要求和选区后重试。"),
  PLUS_PATCH_FAILED: sci("托管精修失败，请先核对积分记录。"),
  PLUS_PATCH_RESULT_UNAVAILABLE: sci("精修结果暂不可用，请先核对积分记录。"),
  ACCOUNT_CHANGED: sci("登录账号已变化，请重新打开画布。"),
  PLUS_MODEL_NOT_AVAILABLE: sci("所选文本模型已下线或不在当前方案内，请在绘图设置改选。"),
  PLUS_UNSUPPORTED_MODEL: sci("所选文本模型已下线或不在当前方案内，请在绘图设置改选。"),
};
// The gateway rejects these before reserving, so the key has no operation to replay.
const UNRESERVED = new Set(['PLUS_MODEL_NOT_AVAILABLE', 'PLUS_UNSUPPORTED_MODEL']);
function sameAttempt(attempt, userId, svg, ids, settings) {
  return attempt?.owner === userId && attempt?.payload?.svg === svg &&
    attempt.payload.mode === settings?.plusMode && attempt.payload.mainModel === (settings?.plusMainModel || undefined) &&
    JSON.stringify(attempt.payload.targetIds) === JSON.stringify(ids);
}

export default function SvgAiPatchDialog({
  svg, targetIds, models, settings, base, userId, onApply, onBeforeRequest, onOpenModels, onClose,
  request = byokPatch, requestPlus = plusPatch, revision, baseRevision = revision, canvas, defaultPalette,
  readOnly = false, dataProtected = false, geometryAllowed = false, confirmGeometryOnApply = false,
  plusEnabled = false, plusSimulation = false, plusSummary, onPlusMembership, onPlusRefresh, retryRef,
}) {
  const controller = useRef(null), localRetry = useRef(null), fieldId = useId();
  const retry = retryRef || localRetry, managed = !!settings?.plusMode;
  useEffect(() => () => controller.current?.abort(), []);
  const scope = useMemo(() => { try { return { ids: patchTargets(svg, targetIds) }; } catch (e) { return { error: e.message }; } }, [svg, targetIds]);
  const boxes = useMemo(() => alignmentBoxes(canvas, scope.ids), [canvas, scope.ids]);
  const [instruction, setInstruction] = useState(() => managed && sameAttempt(retry.current, userId, svg, scope.ids, settings) ? retry.current.payload.instruction : '');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [conflict, setConflict] = useState('');
  const [pending, setPending] = useState(null), [receipt, setReceipt] = useState(null);
  const text = instruction.trim(), tooLong = instruction.length > MAX_PATCH_INSTRUCTION;
  const unavailable = managed && !(userId && plusEnabled);
  const stale = baseRevision !== revision;
  const blocked = !!busy || readOnly || stale || !scope.ids;
  const replay = managed && sameAttempt(retry.current, userId, svg, scope.ids, settings) && retry.current.payload.instruction === text;
  const balance = receipt?.membership || plusSummary;

  async function propose(operations) {
    const local = !!operations, plus = managed && !local;
    if (blocked || controller.current || pending || (!local && (!text || tooLong || unavailable))) return;
    setError(''); setConflict(''); setReceipt(null);
    const abort = controller.current = new AbortController();
    const options = { signal: abort.signal, accountId: userId };
    setBusy(local ? 'local' : 'ai');
    try {
      onBeforeRequest?.();
      const common = { svg, targetIds: scope.ids };
      let response;
      if (local) {
        response = await request(base, { ...common, operations }, options);
      } else {
        // Never retain BYOK credentials. The managed fingerprint includes the
        // exact raster and neighborhood, so retry the original bytes unchanged.
        const access = plus ? null : figureMainAccess({ models, settings, base, userId });
        let payload;
        if (replay) payload = retry.current.payload;
        else {
          const visual = await patchVisualInput(svg, scope.ids, canvas, abort.signal);
          payload = { ...common, instruction: text, ...visual };
          if (plus) {
            payload.key = 'patch-' + crypto.randomUUID();
            payload.mode = settings.plusMode;
            if (settings.plusMainModel) payload.mainModel = settings.plusMainModel;
            retry.current = { owner: userId, payload };
          }
        }
        onBeforeRequest?.();
        response = plus ? await requestPlus(base, payload, options) : await request(base, { ...payload, ...access }, options);
      }
      if (abort.signal.aborted) return;
      if (plus) {
        const simulation = response.simulation === true || response.mode === 'simulation';
        setReceipt({ membership: response.membership, credits: response.actualCredits, simulation });
        if (response.membership) onPlusMembership?.(userId, response.membership);
        else onPlusRefresh?.();
        if (simulation) { retry.current = null; return; }
      }
      const next = acceptPatchedSvg(response);
      if (plus) retry.current = null;
      setPending({ svg: next, beforeSvg: svg, baseRevision, local, patchedIds: response.patchedIds || scope.ids,
        summary: response.summary, warnings: response.warnings, appliedOps: response.appliedOps });
    } catch (e) {
      if (abort.signal.aborted) return;
      if (plus) {
        onPlusRefresh?.();
        const code = e.details?.businessCode || e.details?.code || e.details?.error || e.message;
        if (UNRESERVED.has(code)) retry.current = null;
        setError(vectorErrorMessage(e) || managedErrors[code] || (e.status === 401 ? sci("请先登录后再使用托管精修。")
          : retry.current ? sci("尚未确认托管精修结果。请保留原指令，使用原编号重试。") : e.message));
      } else if (!local && e.status === 409) setConflict(figureConflictMessage(e));
      else setError(vectorErrorMessage(e) || (e.status === 401 || e.status === 403 ? sci("请先登录后再修改。") : e.message || sci("修改失败，画布保持不变。")));
    } finally { if (controller.current === abort) { controller.current = null; setBusy(''); } }
  }
  async function apply(next, summary) {
    onBeforeRequest?.();
    if (await onApply(next, summary || sci("已修改所选对象，可撤销")) === false) return false;
    onClose();
  }
  const close = () => { controller.current?.abort(); onClose(); };
  return <WorkspaceDialog title={sci("AI 修改所选对象")} className="tw-figure-dialog" wide onClose={close}>
    {scope.ids && <p className="tw-figure-subject">{sci("已选 {0} 个对象",scope.ids.length)}</p>}
    {scope.error && <p className="tw-figure-error" role="alert">{reportText(scope.error,'Select editable objects on the canvas.')}</p>}
    {scope.ids && <Suspense fallback={<p role="status">{sci("正在载入修改工具…")}</p>}>
      <AiPatchPreviewCard svg={revision?.svg ?? svg} revision={revision} baseRevision={baseRevision}
        targetIds={scope.ids} patch={pending} bboxes={boxes} defaultPalette={defaultPalette}
        readOnly={readOnly || !!busy} dataProtected={dataProtected} geometryAllowed={geometryAllowed}
        confirmGeometryOnApply={confirmGeometryOnApply} onLocalOps={pending ? null : propose}
        onApply={apply} onDiscard={() => { setPending(null); setError(''); }} />
    </Suspense>}
    {receipt && <p role="status" className="tw-figure-cost">
      {receipt.simulation ? sci("Plus 模拟结算，未调用模型，原图未修改。") : sci("Plus 精修已返回。")}
      {Number.isFinite(receipt.credits) && (receipt.simulation ? sci("模拟积分 ") : sci("实结积分 ")) + receipt.credits}
      {balance && sci(" · 可用 ") + balance.available + sci(" · 预留 ") + balance.held}
    </p>}
    {!pending && <form className="tw-patch-form" onSubmit={e => { e.preventDefault(); void propose(); }}>
      <label htmlFor={fieldId}>{sci("修改要求")}</label>
      <textarea id={fieldId} rows={3} maxLength={MAX_PATCH_INSTRUCTION} value={instruction} disabled={blocked || unavailable}
        placeholder={sci("例如，改成蓝色描边，字号加大")} onChange={e => { setInstruction(e.target.value); setError(''); }} />
      {stale && <p role="alert" className="tw-figure-error">{sci("画布已变化，请重新选择对象。")}</p>}
      <p className="tw-figure-cost">{unavailable ? sci("请登录并启用 Plus 托管精修。")
        : managed ? plusSimulation ? sci("Plus 模拟模式，不调用模型，不修改原图。")
          : sci("Plus 精修会发送画布和选区，预留积分并按用量结算。放弃预览仍会计费。") + (balance ? sci("可用 ") + balance.available + sci(" · 预留 ") + balance.held : '')
        : sci("AI 预览会发送画布和选区信息，并按所选主模型的渠道计费。放弃预览仍可能产生费用。")}</p>
      {managed && retry.current && !replay && <p className="tw-figure-cost">{sci("更改指令将发起新请求，可能再次计费。")}</p>}
      {conflict && <FigureConflictAlert message={conflict} models={models} onOpenModels={onOpenModels} onClose={onClose} />}
      {error && <div className="tw-figure-error" role="alert"><p>{reportText(error,'Could not complete this action. Check your settings and try again.')}</p>{!managed && /模型配置|主模型|连接/.test(error) && onOpenModels && <button type="button" onClick={() => { onClose(); onOpenModels(); }}>{sci("前往模型配置")}</button>}</div>}
      {busy && <p className="tw-muted" role="status">{sci("正在生成修改预览…")}</p>}
      <div className="tw-figure-actions">
        <button type="button" onClick={close}>{sci("取消")}</button>
        <button type="submit" className="tw-figure-primary" disabled={blocked || unavailable || !text || tooLong}>
          {busy === 'ai' ? <LoaderCircle size={16} className="tw-spin" aria-hidden="true" /> : <WandSparkles size={16} aria-hidden="true" />}
          {replay ? sci("用原编号重试") : sci("预览 AI 修改")}
        </button>
      </div>
    </form>}
  </WorkspaceDialog>;
}
