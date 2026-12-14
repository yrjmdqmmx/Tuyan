import {LOCAL_FIGURE_INPUTS, selectedPanels} from '../../../packages/api/src/figure-actions.js';

const limit = {compileVectorDsl:12, renderMappedPlot:6, composeFigurePanels:10, patchSvgElements:30};
const fail = (status, message) => { throw Object.assign(Error(message), {status}); };
const transport = new Set(['action','userId','userEmail','guestOwner','isAdmin','plusBilling','plusPreset','gatewayToken','adminToken']);

/** Separate per-principal rolling windows, with bounded state and no timers.
 * Core additionally limits concurrent renderers across gateway instances. */
export function createFigureLimiter(nowSeconds) {
  const windows = new Map();
  return (action, principal) => {
    const now = nowSeconds(), key = action + ':' + (principal.userId ? 'account:' + principal.userId : principal.guestOwner);
    const times = (windows.get(key) || []).filter(t => now - t < 60);
    if (times.length >= limit[action]) return Math.ceil(60 + times[0] - now);
    if (windows.size >= 10000 && !windows.has(key)) {
      for (const [id, entries] of windows) if (entries.at(-1) <= now - 60) windows.delete(id);
      if (windows.size >= 10000) return 60;
    }
    windows.set(key, [...times, now]);
    return 0;
  };
}

export async function localFigureBody(input, principal, workspace) {
  const {action} = input;
  if (action === 'patchSvgElements') {
    if (['instruction','previewPngBase64','neighborSummaries'].some(k => Object.hasOwn(input,k)))
      fail(400, '请分别提交结构化操作和 AI 修改请求。');
    return {action, svg:input.svg, operations:input.operations,
      ...(Object.hasOwn(input,'targetIds') ? {targetIds:input.targetIds} : {})};
  }
  const fields = LOCAL_FIGURE_INPUTS[action];
  if (Object.keys(input).some(k => !transport.has(k) && !fields.includes(k)))
    fail(400, '不支持的参数。仅接受原图、轻量源码或表格列映射。');
  const body = {action,...Object.fromEntries(fields.filter(k=>Object.hasOwn(input,k)).map(k=>[k,input[k]]))};
  if (action !== 'composeFigurePanels') return body;
  // Resolve the final selection only. Replacing a deleted original is valid.
  const panels = selectedPanels(body);
  delete body.replaceIndex;
  delete body.replacement;
  body.panels = [];
  let bytes = 0;
  for (let panel of panels) {
    if (Object.hasOwn(panel,'resultId')) {
      if (!principal.userId) fail(403,'请登录后读取账号中的图件。');
      if (typeof panel.resultId !== 'string' || !/^[a-f0-9]{64}$/.test(panel.resultId)) fail(400,'请为每个面板选择唯一来源。');
      if (workspace?.result) {
        const image = await workspace.result(principal.userId,panel.resultId);
        if (!image?.base64) fail(404,'找不到面板原图。');
        if (!['svg','png','jpeg','jpg','webp'].includes(image.format)) fail(422,'不支持的面板格式。');
        panel = image.format === 'svg' ? {svg:Buffer.from(image.base64,'base64').toString('utf8')} : {pngBase64:image.base64};
      }
    }
    bytes += Buffer.byteLength(JSON.stringify(panel));
    if (bytes > 20 * 1024 * 1024) fail(413,'面板原图合计超过 20 MiB。');
    body.panels.push(panel);
  }
  if (Buffer.byteLength(JSON.stringify(body)) > 20 * 1024 * 1024) fail(413,'拼版请求超过 20 MiB。');
  return body;
}
