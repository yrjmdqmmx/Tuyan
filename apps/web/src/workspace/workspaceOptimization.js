import { ui } from '../lib/siteText.js';
import { materialFileRequest, uploadMaterialFileRequest } from '../../../../packages/api/src/jobs.js';
import { browserFile } from '../lib/browserMaterials.js';
import { ORIGINAL_SCOPE } from './workspaceSync.js';

export async function withOptimizationMaterials({ base, attachments, simulation, isCurrent, onProgress }, submit, io = {}) {
  const read = io.read || (attachment => browserFile(ORIGINAL_SCOPE, attachment));
  const upload = io.upload || (file => uploadMaterialFileRequest(base, { backendMode: 'gateway' }, file));
  const remove = io.remove || (id => materialFileRequest(base, { backendMode: 'gateway' }, 'deleteMaterial', { materialId: id }));
  const uploaded = []; let sent = false, settled = false;
  try {
    // Read every local original before uploading any file or invoking a model.
    const files = [];
    for (const a of attachments) files.push(await read(a));
    if (!isCurrent()) throw Error(ui('任务或输入已切换，未开始优化。'));
    if (!simulation) for (const file of files) {
      onProgress(`${ui('正在读取附件')} ${uploaded.length + 1}/${files.length}…`);
      uploaded.push(await upload(file));
      if (!isCurrent()) throw Error(ui('任务或输入已切换，未开始优化。'));
    }
    onProgress(ui('正在优化…'));
    sent = true;
    const result = await submit(uploaded.map(({ id }) => ({ id })));
    settled = result !== null; // null marks an unknown managed submission
    return result;
  } finally {
    // On a lost response the server may still be reading. Let temporary files
    // expire instead of deleting its inputs or automatically resubmitting.
    if (!sent || settled) await Promise.allSettled(uploaded.map(file => remove(file.id)));
  }
}

// Only a digest of the submission identity and its opaque key survive a reload.
// No user text, model credentials, material IDs or uploaded bytes go to storage.
const pendingKeys = new Map();
const uploadedIds = new Map();
export async function optimizationScope(account, address, draft) {
  const identity = JSON.stringify([account, address.taskId, address.path, address.draftTargetId,
    draft.text, draft.caption, draft.avoid,
    draft.attachments.map(file => [file.sha256 || file.id, file.filename, file.size])]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return 'tuyan.optimize.' + Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
export function pendingOptimization(scope) {
  try {
    const stored = window.sessionStorage.getItem(scope);
    if (/^opt-[\w.:-]{3,156}$/.test(stored)) pendingKeys.set(scope, stored);
  } catch { /* in-memory recovery still works while switching paths */ }
  return pendingKeys.get(scope);
}
export function rememberOptimization(scope, key, files = []) {
  if (files.length) uploadedIds.set(key, files.map(file => file.id));
  if (key) pendingKeys.set(scope, key);
  else {
    uploadedIds.delete(pendingKeys.get(scope));
    pendingKeys.delete(scope);
  }
  try {
    if (key) window.sessionStorage.setItem(scope, key);
    else window.sessionStorage.removeItem(scope);
  } catch { /* storage may be blocked */ }
}

// GET can reconcile an existing reservation. POSTing even the original key
// could initiate work if the first request never reached the gateway.
export async function checkOptimization(base, userId, key) {
  try {
    const response = await fetch(base + '/api/plus/jobs/' + encodeURIComponent(key), {
      credentials: 'include', cache: 'no-store', headers: { 'X-Workspace-Account': userId },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return;
    const { operation, job } = await response.json();
    if (operation?.key !== key || operation.spec?.kind !== 'optimize' || !['settled','released'].includes(operation.status)) return;
    const files = uploadedIds.get(key);
    if (files && operation.settlement?.kind) {
      uploadedIds.delete(key);
      await Promise.allSettled(files.map(materialId => materialFileRequest(base, { backendMode:'gateway' }, 'deleteMaterial', {materialId})));
    }
    if (operation.settlement?.kind === 'success') return { ...job, actualCredits: operation.settlement.actualCredits };
    if (operation.settlement?.kind) return { failed: true };
  } catch { /* leave an unverifiable operation pending */ }
}
