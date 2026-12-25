import { ui } from '../lib/siteText.js';
import { useEffect, useRef, useState } from 'react';
import { X, Check, Undo2 } from 'lucide-react';
import { browserCredentialKey } from './workspaceModelKeys.js';
import { importWithRetry } from '../lib/chunkRecovery.js';
import { API_BASE_DEFAULT } from '../config.js';
import { uid, currentTask, currentBranch, currentDraft, draftOf } from './workspaceState.js';
import { withOptimizationMaterials } from './workspaceOptimization.js';

const TERMINAL_PLUS_OPTIMIZE_CODES = new Set([
  'PLUS_OPTIMIZE_INVALID_INPUT', 'PLUS_OPTIMIZE_FAILED', 'PLUS_OPTIMIZE_RESULT_UNAVAILABLE',
  'MATERIAL_READ_ERROR', 'PLUS_IDEMPOTENCY_CONFLICT', 'PLUS_OPERATION_CLOSED',
  'PLUS_INSUFFICIENT_CREDITS', 'PLUS_CONCURRENCY_LIMIT', 'PLUS_MEMBERSHIP_REQUIRED',
  'PLUS_NEW_TASKS_PAUSED', 'PLUS_EXECUTION_DISABLED', 'PLUS_CORE_NOT_PREPARED',
  'PLUS_UNSUPPORTED_MODEL', 'PLUS_MODEL_NOT_AVAILABLE', 'PLUS_MODEL_NOT_CONFIGURED', 'PLUS_DISABLED',
]);

export default function WorkspaceOptimize({ stateRef, models, userId, health, sync, dispatch, plusEnabled = false, plusSimulation = false, onPlusMembership, onPlusRefresh, children }) {
  const pending = useRef(false), alive = useRef(true), request = useRef(null);
  const [result, setResult] = useState(null), [progress, setProgress] = useState(''), [error, setError] = useState('');
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const sourceId=currentBranch(stateRef.current).versionId;
  useEffect(()=>{setResult(null);setError('');setProgress('');},[sourceId]);
  function addressedDraft(address) {
    const task = stateRef.current.tasks.find(t => t.id === address.taskId), branch = task?.branches[address.path];
    return address.draftTargetId ? branch?.refinements[address.draftTargetId] || (branch?.versionId===address.draftTargetId ? draftOf(branch) : undefined) : branch?.draft;
  }
  async function optimize() {
    if (pending.current) return;
    const s = stateRef.current, address = { taskId: currentTask(s).id, path: currentTask(s).path, draftTargetId: currentBranch(s).versionId };
    const draft = structuredClone(currentDraft(s));
    const isCurrent = () => alive.current && currentTask(stateRef.current).id === address.taskId && currentTask(stateRef.current).path === address.path && currentBranch(stateRef.current).versionId === address.draftTargetId && !currentTask(stateRef.current).activeRunId;
    const settings = draft.settings[draft.mode], isPlus = Boolean(plusEnabled && settings.plusMode), sim = Boolean(health?.simulation || isPlus && plusSimulation);
    const onProgress = value => { if (isCurrent()) setProgress(value); };
    pending.current = true; setError(''); setResult(null); setProgress(ui('正在准备优化…'));
    try {
      if (!draft.text.trim() && !draft.attachments.length) throw Error(ui('请先填写绘图要求或添加附件。'));
      if (address.draftTargetId && !draft.text.trim()) throw Error(ui('请先填写希望修改的内容。'));
      if (draft.attachments.length && !sim && health?.inputOptimizationMaterialsVersion !== 1) throw Error(ui('当前服务尚未支持附件优化，请更新服务后再试。'));
      if (!userId) throw Error(isPlus ? ui('请先登录。') : ui('请先登录并配置主模型。'));
      if (!isCurrent()) throw Error(ui('本任务已有活动执行，请完成后再优化输入。'));
      const target = address.draftTargetId ? 'editInstruction' : 'methodContent';
      const inputs = { methodContent: draft.text, caption: draft.caption, negativePrompt: draft.avoid, ...(address.draftTargetId ? { editInstruction: draft.text } : {}) };
      if (isPlus) {
        // Managed credits: the server picks routes and keys. An unconfirmed
        // outcome keeps the key and sent materials so a retry replays the
        // identical request and recovers it instead of charging again.
        const fingerprint = JSON.stringify({ isPlus: true, address, draft, plusMode: settings.plusMode, plusMainModel: settings.plusMainModel || '' });
        if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, runId: uid(), materialFiles: null };
        const attempt = request.current;
        const data = await withOptimizationMaterials({ base: API_BASE_DEFAULT, attachments: draft.attachments, simulation: sim, isCurrent, onProgress, reuse: attempt.materialFiles }, async materialFiles => {
          if (!isCurrent()) throw Error(ui('任务已切换，未开始优化。'));
          attempt.materialFiles = materialFiles;
          let response, data = null;
          try {
            response = await fetch(API_BASE_DEFAULT + '/api/plus/optimize', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Workspace-Account': userId }, body: JSON.stringify({
              key: 'opt-' + attempt.runId, mode: settings.plusMode, ...(settings.plusMainModel ? { mainModel: settings.plusMainModel } : {}), target, inputs, ...(materialFiles.length ? { materialFiles } : {}),
            }), signal: AbortSignal.timeout(materialFiles.length ? 135000 : 85000) });
            data = await response.json();
          } catch { data = null; }
          if (!response?.ok || data?.target !== target || typeof data.optimizedText !== 'string' || !data.optimizedText.trim()) {
            onPlusRefresh?.();
            if (!response?.ok && TERMINAL_PLUS_OPTIMIZE_CODES.has(data?.code) && request.current === attempt) request.current = null;
            throw Error(data?.error || ui('优化结果待核对，请稍后重试；积分不会重复扣除。'));
          }
          return data;
        });
        if (data.membership) onPlusMembership?.(userId, data.membership); else onPlusRefresh?.();
        request.current = null;
        if (isCurrent()) setResult({ address, original: draft.text, candidate: data.optimizedText, applied: false, warnings: data.materialWarnings || [], actualCredits: Number.isSafeInteger(data.actualCredits) ? data.actualCredits : null });
        return;
      }
      if (!health?.simulation && !health?.executionEnabled) throw Error(ui('当前服务未开放执行。'));
      const entry = models.library.models.find(m => m.id === settings.models?.main?.libraryModelId);
      if (!entry) throw Error(ui('请先在模型配置选择主模型。'));
      // Model routing (with the generated catalog) loads on the first optimization.
      const { workspaceModelRoute, modelOption, selectedModelReference } = await importWithRetry(() => import('./workspaceModels.js'));
      const option = modelOption(entry, models.library, models.registry, 'main', address.path, false, models.summary?.tokenDance);
      if (option.reason) throw Error(option.reason);
      const c = option.connection, route = workspaceModelRoute(c,entry);
      if (!health.simulation && health.executionMode !== 'production' && !health.allowedProviders?.includes(c.provider)) throw Error(ui('当前真实验收未开放该渠道。'));
      const fingerprint = JSON.stringify({ address, draft, route });
      if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, runId: uid() };
      const runId = request.current.runId;
      await sync.ensureSynced();
      const data = await withOptimizationMaterials({ base: API_BASE_DEFAULT, attachments: draft.attachments, simulation: health.simulation, isCurrent, onProgress }, async materialFiles => {
        if (!isCurrent()) throw Error(ui('任务已切换，未开始优化。'));
        const response = await fetch(API_BASE_DEFAULT + '/paperbanana-api', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Workspace-Account': userId }, body: JSON.stringify({
          action: 'optimizeInputs', target,
          inputs,
          ...(materialFiles.length ? { materialFiles } : {}), mainRoute: route, modelRoutes: { main: route },
          ...(c.provider === 'minimax' ? { providerRegions: { minimax: c.region } } : {}),
          workspaceExecution: { version: 1, taskId: address.taskId, runId, libraryRevision: models.library.revision, models: { main: selectedModelReference(option) }, browserCredentials: !health.simulation && c.scope === 'browser' ? { [c.id]: localStorage.getItem(browserCredentialKey(API_BASE_DEFAULT, userId, c)) || '' } : {} },
        }), signal: AbortSignal.timeout(materialFiles.length ? 130000 : 65000) });
        const data = await response.json();
        if (!response.ok || data.code || data.target !== target || typeof data.optimizedText !== 'string' || !data.optimizedText.trim()) throw Error(data.error || ui('优化未完成，原文保留。'));
        return data;
      });
      request.current = null;
      if (isCurrent()) setResult({ address, original: draft.text, candidate: data.optimizedText, applied: false, warnings: data.materialWarnings || [] });
    } catch (e) { if (isCurrent()) setError(e.message); }
    finally { pending.current = false; if (alive.current) setProgress(''); }
  }
  function apply(undo = false) {
    if(currentBranch(stateRef.current).versionId!==result.address.draftTargetId){setError(ui('修改对象已变化，请重新优化当前要求。'));return;}
    const current = addressedDraft(result.address), expected = undo ? result.candidate : result.original;
    if (!current || current.text !== expected) { setError(ui('要求已修改，请手动合并优化稿；不会覆盖最新文字。')); return; }
    dispatch({ type: 'EDIT_DRAFT', ...result.address, patch: { text: undo ? result.original : result.candidate } });
    setResult({ ...result, applied: !undo }); setError('');
  }
  const content = (progress || error || result) && <section className="tw-optimization" aria-label={ui("输入优化结果")} aria-busy={!!progress}>
    {progress && <p role="status">{progress}</p>}
    {error && <p role="alert">{error}</p>}
    {result && <><header><strong>{result.applied ? ui('已采用优化稿') : ui('优化稿')}{Number.isSafeInteger(result.actualCredits) ? ` · ${result.actualCredits} ${ui('积分')}` : ''}</strong><button type="button" className="tw-icon" aria-label={ui("收起优化结果")} onClick={() => { setResult(null); setError(''); }}><X size={16}/></button></header>
      {!result.applied && <textarea aria-label={ui("优化后的绘图要求")} value={result.candidate} readOnly rows={5}/>}
      {!!result.warnings.length && <details><summary>{ui('附件读取说明')}</summary>{result.warnings.map((warning, i) => <p key={i}>{warning}</p>)}</details>}
      <div className="tw-optimization-actions">{result.applied ? <button type="button" className="tw-tool" onClick={() => apply(true)}><Undo2 size={16}/>{ui('撤销采用')}</button> : <button type="button" className="tw-tool" onClick={() => apply()}><Check size={16}/>{ui('采用优化稿')}</button>}</div>
    </>}
  </section>;
  return children({ start: optimize, optimizing: !!progress, content });
}
