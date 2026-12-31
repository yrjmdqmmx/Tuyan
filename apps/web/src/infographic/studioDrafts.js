// Editor contents live only in this tab. Do not put drafts in route params,
// account sync, or the optimization metadata store.
const memory = new Map();
const intentKey = account => 'tuyan.studio.return:' + JSON.stringify(account || null);
export const draftKey = ({accountId, taskId, projectId, templateId}) =>
  'tuyan.studio.v1:' + JSON.stringify([accountId || null, taskId, projectId || null, templateId]);

function write(key, value) {
  memory.set(key, value);
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}
function read(key) {
  if (memory.has(key)) return memory.get(key);
  try { return JSON.parse(window.sessionStorage.getItem(key)); }
  catch { return null; }
}
function remove(key) {
  memory.delete(key);
  try { window.sessionStorage.removeItem(key); } catch { /* storage blocked */ }
}
export function readStudioDraft(scope) {
  const draft = read(draftKey(scope));
  const spec = draft?.spec;
  if (spec?.template === scope.templateId && Array.isArray(spec.items) && spec.items.length >= 2 &&
      spec.items.length <= 8 && spec.items.every(item =>
        typeof item?.label === 'string' && typeof item.desc === 'string' && typeof item.icon === 'string' &&
        typeof item.value === 'string') &&
      typeof spec.title === 'string' && typeof spec.subtitle === 'string' &&
      (!draft.vector || typeof draft.vector === 'string')) return draft;
}
export const saveStudioDraft = (scope, draft) => write(draftKey(scope), draft);
export function prepareStudioReturn(scope, draft) {
  if (!saveStudioDraft(scope, draft)) return false;
  if (write(intentKey(scope.accountId), {studio:'infographic', ...scope})) return true;
  remove(intentKey(scope.accountId));
  return false;
}
export function studioReturn(accountId) {
  const intent = read(intentKey(accountId));
  if (intent?.studio === 'infographic' && intent.accountId === accountId && readStudioDraft(intent)) return intent;
}
export const clearStudioReturn = accountId => remove(intentKey(accountId));
export function discardStudioDraft(scope) {
  remove(draftKey(scope));
  clearStudioReturn(scope.accountId);
}
