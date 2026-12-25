import { ui } from '../lib/siteText.js';
// Figure tools behind the export, layering and AI patch dialogs. Loaded with
// those dialogs only; nothing here is on the workspace first screen.
import { modelOption, workspaceModelRoute, browserCredentialKey } from './workspaceModels.js';
import { workspaceVersionBlob } from './workspaceResultAsset.js';
import { layeredDocumentToSvg, assertLayeredDocument, rasterToPng } from '../lib/layeredDocument.js';
import { MAX_SVG_BYTES, SVG_NS, changeSvg, findSvgNode, parseSvg, serializeSvg, topSelection } from '../lib/svgDocument.js';
import { assertSvgEditable } from '../lib/svgLayers.js';
import { insertRasterLayer, readRasterFile } from '../lib/rasterLayer.js';
import { matrixAttribute, multiply, parseTransform, scale, translate } from '../lib/svgMatrix.js';
import { DOCUMENT_BACKGROUND, LAYER_ATTR, LAYER_KIND, LAYER_NAME, isSemanticLayer } from '../lib/svgSemanticLayers.js';

export const FAL_GUIDANCE = ui('AI 透明分层使用你自己的 fal 密钥。请在「模型配置」添加并启用 fal 连接。');
export const CONFLICT_HINT = ui('未自动重新提交。刷新模型配置并确认后，可再次提交。');
export const MAX_PATCH_TARGETS = 32;
const HEX64 = /^[a-f0-9]{64}$/;

/**
 * BYOK main-model fields for decomposeImageLayers / patchSvgElements, built at
 * call time from the selected main model. A browser key is read here and only
 * placed in the request body; an account key is referenced by the library
 * revision and connection, and the gateway resolves it for that one request.
 * Callers must not keep the result.
 */
export function figureMainAccess({ models, settings, base, userId }) {
  const ref = settings?.models?.main, library = models?.library;
  const entry = library?.models.find(m => m.id === ref?.libraryModelId);
  if (!entry) throw Error(ui('请先在「模型配置」选择主模型。'));
  const option = modelOption(entry, library, models.registry, 'main', 'svg', false, models.summary?.tokenDance);
  if (option.reason) throw Error(`${ui('主模型暂不可用：')}${option.reason}`);
  if (ref.connectionId !== entry.connectionId || ref.modelId !== entry.modelId) throw Error(ui('已选主模型发生变化，请在「模型配置」重新选择。'));
  const c = option.connection, route = workspaceModelRoute(c, entry), access = { mainRoute: route };
  // TokenDance sends the route only; Core resolves it from the authenticated account.
  if (c.provider !== 'tokendance') {
    if (c.scope === 'account') access.credentialSource = { libraryRevision: library.revision, main: { libraryModelId: entry.id, connectionId: c.id, accessProvider: c.provider, modelId: entry.modelId } };
    else if (c.scope === 'browser') {
      const key = globalThis.localStorage?.getItem(browserCredentialKey(base, userId, c)) || '';
      if (!key) throw Error(ui('当前浏览器缺少主模型连接的密钥。'));
      access.apiKeys = { [route.accessProvider]: key };
    } else throw Error(ui('主模型连接的保存位置无效，请在「模型配置」重新保存。'));
  }
  if (c.provider === 'minimax' && c.region) access.providerRegions = { minimax: c.region };
  return access;
}
/**
 * The first enabled fal connection with a key: `apiKeys.fal` from this
 * browser, or a `credentialSource.falConnectionId` reference to an account
 * key. Null when there is none.
 */
export function falAccess({ models, base, userId }) {
  const library = models?.library;
  for (const c of library?.connections || []) {
    if (c.provider !== 'fal' || c.disabled) continue;
    if (c.scope === 'account' && c.hasCredential) return { credentialSource: { libraryRevision: library.revision, falConnectionId: c.id } };
    if (c.scope !== 'browser') continue;
    const key = globalThis.localStorage?.getItem(browserCredentialKey(base, userId, c));
    if (key) return { apiKeys: { fal: key } };
  }
  return null;
}
/**
 * A 409 means the account, the model library revision or the main route
 * changed after the dialog read them. The message is shown; the paid request
 * is never resent automatically.
 */
export function figureConflictMessage(error) {
  if (error?.status !== 409) return '';
  return error.message === 'ACCOUNT_CHANGED' ? ui('登录账号已变化，请刷新账号状态后再提交。') : error.message || ui('模型配置已变化。');
}
export const falCredentialMissing = error => error?.details?.businessCode === 'FAL_CREDENTIAL_REQUIRED' || error?.businessCode === 'FAL_CREDENTIAL_REQUIRED';

export async function blobBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
export function base64Blob(base64, type) {
  return new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type });
}
export function downloadBase64File(file) {
  const url = URL.createObjectURL(base64Blob(file.base64, file.mimeType));
  const a = document.createElement('a'); a.href = url; a.download = file.filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Server-readable reference for a saved version: the account result, the job
 * candidate it came from, or (for local edits) the bytes themselves.
 */
export function serverVersionReference(version, run, userId) {
  if (userId && HEX64.test(version.resultId || '')) return { resultId: version.resultId };
  if (run?.execution?.jobId && !run.execution.simulation && Number.isSafeInteger(version.jobCandidateId)) return { jobId: run.execution.jobId, candidateId: version.jobCandidateId };
}

export async function versionReference(version, { run, base, userId }) {
  const reference = serverVersionReference(version, run, userId);
  if (reference) return reference;
  const blob = await workspaceVersionBlob(userId ? version : { ...version, resultId: undefined }, base, userId);
  return version.format === 'svg' ? { svg: await blob.text() } : { pngBase64: await blobBase64(blob) };
}
/** Use publication layers only for a large, unedited composition. No
 * rasterization, resampling, or write to the saved original takes place. */
export async function publicationSource({ version, run, layeredDocument, publicationOnly }, { base, userId, signal }) {
  if (layeredDocument) return exportSource({ layeredDocument });
  if (publicationOnly && version?.vectorEngineUsed === 'composition' && version.origin === '论文拼版') {
    const { compositionDocument } = await import('./compositionPublication.js');
    signal?.throwIfAborted();
    const blob = await workspaceVersionBlob(version, base, userId);
    const svg = await blob.text();
    signal?.throwIfAborted();
    const document = compositionDocument(svg);
    if (document) return exportSource({ layeredDocument: document });
    if (!serverVersionReference(version, run, userId)) return exportSource({ svg });
  }
  return exportSource(await versionReference(version, { run, base, userId }));
}

/** exportFigure accepts the same references; inline bytes go in `source`. */
export function exportSource(reference) {
  if (reference.svg !== undefined) return { source: { kind: 'svg', svg: reference.svg } };
  if (reference.pngBase64 !== undefined) return { source: { kind: 'png', pngBase64: reference.pngBase64 } };
  if (reference.layeredDocument) return { source: { kind: 'layered', layeredDocument: reference.layeredDocument } };
  return reference;
}

const blankCanvas = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"></svg>';
/** A PNG result as the background bitmap layer of a fresh canvas (no API call). */
export async function rasterCanvas(blob, name = ui('原图'), { shrink } = {}) {
  const file = new File([await blob.arrayBuffer()], `${name}.png`, { type: blob.type || 'image/png' });
  const raster = await readRasterFile(file, shrink ? { shrink } : undefined);
  return changeSvg(blankCanvas, root => { insertRasterLayer(root, { ...raster, name, role: 'background', position: 'back' }); });
}

/** Browser PNG downscale that keeps transparency. */
export async function shrinkPng(base64, ratio) {
  const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio)); canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const context = canvas.getContext('2d'); if (!context) throw Error(ui('浏览器无法压缩图层。'));
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}
const docBytes = doc => doc.layers.reduce((n, l) => n + (l.imageBase64?.length || 0) + (l.svgContent?.length || 0), 0);
/**
 * Bitmap layers are downscaled (placement unchanged) until the document fits
 * the canvas budget. Vector layers are never altered.
 */
export async function compactLayeredDocument(doc, budget, { shrink = shrinkPng } = {}) {
  let current = doc;
  for (let attempt = 0; attempt < 5 && docBytes(current) > budget; attempt++) {
    const vector = current.layers.reduce((n, l) => n + (l.svgContent?.length || 0), 0), raster = docBytes(current) - vector;
    if (!raster || vector >= budget) break;
    const ratio = Math.min(.95, Math.sqrt((budget - vector) / raster) * .92);
    current = { ...current, layers: await Promise.all(current.layers.map(async layer => layer.kind === 'raster' ? { ...layer, imageBase64: await shrink(layer.imageBase64, ratio) } : layer)) };
  }
  if (docBytes(current) > budget) throw Error(ui('拆层结果超出 Web 编辑器 2 MiB 容量（含标识与图层结构），服务端出版上限为 5 MiB。请减少图层数量。'));
  return current;
}
const svgBytes = svg => new TextEncoder().encode(svg).length;
// Room for markup around the layer payloads.
export const CANVAS_BUDGET = Math.floor(MAX_SVG_BYTES * .88);

/** A server LayeredFigureDocument opened as an editable canvas. */
export async function layeredCanvas(doc, options) {
  return layeredDocumentToSvg(await compactLayeredDocument(assertLayeredDocument(doc), CANVAS_BUDGET, options));
}

/** PNG pixels of a canvas bitmap layer, for decomposition. */
export function rasterLayerPng(svg, layerId) {
  const { root } = parseSvg(svg), layer = findSvgNode(root, layerId);
  assertSvgEditable(root,[layerId]);
  const image = layer?.localName === 'image' ? layer : layer?.querySelector('image');
  const href = image && (image.getAttribute('href') || image.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
  if (!href?.startsWith('data:image/')) throw Error(ui('所选图层不是内嵌位图。'));
  return rasterToPng(href);
}

const hrefOf = image => image.getAttribute('href') || image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
const nodeOpacity = node => {
  const value = node.style?.getPropertyValue('opacity') || node.getAttribute('opacity');
  const parsed = value === null || value === '' ? 1 : Number(value);
  return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 1;
};
// Imported ids get a prefix unused in the host; url(#…) and #href references follow.
function prefixIds(nodes, prefix) {
  const all = nodes.flatMap(node => [node, ...node.querySelectorAll('*')]), map = new Map();
  for (const node of all) if (node.id) { map.set(node.id, prefix + node.id); node.id = prefix + node.id; }
  if (!map.size) return;
  const rewrite = value => value.replace(/url\(\s*(['"]?)#([^\s)'";]+)\1\s*\)/gi, (m, q, id) => map.has(id) ? `url(#${map.get(id)})` : m);
  for (const node of all) {
    for (const attr of [...node.attributes]) {
      const value = attr.localName === 'href' && attr.value.startsWith('#') && map.has(attr.value.slice(1)) ? `#${map.get(attr.value.slice(1))}` : rewrite(attr.value);
      if (value !== attr.value) node.setAttributeNS(attr.namespaceURI, attr.name, value);
    }
    if (node.localName === 'style') node.textContent = rewrite(node.textContent).replace(/#([-\w]+)/g, (m, id) => map.has(id) ? `#${map.get(id)}` : m);
  }
}
/**
 * Replaces one bitmap layer with the layers decomposed from it, each placed in
 * the bitmap's rectangle through one transform. The rest of the canvas is not
 * re-encoded, so other bitmaps keep their original format and size.
 */
export async function replaceRasterLayer(svg, layerId, decomposed, options) {
  const { root } = parseSvg(svg), group = findSvgNode(root, layerId), image = group?.querySelector('image');
  if (!isSemanticLayer(group) || group.getAttribute(LAYER_KIND) !== 'raster' || !image) throw Error(ui('所选图层已不是位图层，画布保持不变。'));
  assertSvgEditable(root,[layerId]);
  const others = svgBytes(svg) - hrefOf(image).length;
  const parts = await compactLayeredDocument(assertLayeredDocument(decomposed), Math.max(0, CANVAS_BUDGET - others), options);
  const source = parseSvg(layeredDocumentToSvg(parts), { assignIds: false }).root, [px, py, pw, ph] = source.getAttribute('viewBox').split(/[ ,]+/).map(Number);
  const [ix, iy, iw, ih] = ['x', 'y', 'width', 'height'].map(key => Number(image.getAttribute(key) || 0));
  const placement = [parseTransform(group.getAttribute('transform') || ''), parseTransform(image.getAttribute('transform') || ''), translate(ix, iy), scale(iw / pw, ih / ph), translate(-px, -py)].reduce(multiply);
  const inheritedOpacity = nodeOpacity(group) * nodeOpacity(image);
  const used = svg.match(/\bid="split\d+-/g) || [];
  let n = 1; while (used.includes(`id="split${n}-`)) n++;
  const doc = root.ownerDocument, imported = [...source.children].map(node => doc.importNode(node, true));
  prefixIds(imported, `split${n}-`);
  for (const node of imported) {
    for (const item of [node, ...node.querySelectorAll('[data-tuyan-id]')]) item.removeAttribute('data-tuyan-id');
    let layer = node;
    if (['defs', 'style'].includes(node.localName)) { group.before(node); continue; }
    if (!(node.localName === 'g' && node.hasAttribute(LAYER_ATTR))) {
      const background = node.hasAttribute(DOCUMENT_BACKGROUND);
      node.removeAttribute(DOCUMENT_BACKGROUND);
      layer = doc.createElementNS(SVG_NS, 'g');
      layer.setAttribute(LAYER_ATTR, background ? 'background' : 'custom');
      layer.setAttribute(LAYER_NAME, background ? ui('底色') : ui('拆分对象'));
      layer.append(node);
    }
    const own = layer.getAttribute('transform');
    layer.setAttribute('transform', `${matrixAttribute(placement)}${own ? ` ${own}` : ''}`);
    if (inheritedOpacity < 1) {
      const combined = Math.round(nodeOpacity(layer) * inheritedOpacity * 10000) / 10000;
      layer.style?.removeProperty('opacity');
      if (layer.hasAttribute('style') && !layer.getAttribute('style').trim()) layer.removeAttribute('style');
      layer.setAttribute('opacity', String(combined));
    }
    group.before(layer);
  }
  group.remove();
  return parseSvg(serializeSvg(root)).svg;
}

/** Ids the patch may target: top-level among the selection, 1–32 of them. */
export function patchTargets(svg, ids) {
  const { root } = parseSvg(svg);
  assertSvgEditable(root,ids);
  const targets = topSelection(root, [...new Set(ids)]).map(node => node.getAttribute('data-tuyan-id')).filter(Boolean);
  if (!targets.length) throw Error(ui('请先在画布中选择要修改的对象。'));
  if (targets.length > MAX_PATCH_TARGETS) throw Error(`${ui('一次最多修改')} ${MAX_PATCH_TARGETS} ${ui('个对象，请缩小选择。')}`);
  return targets;
}
/** The patched document after the editor's own safety parse; throws instead of applying a bad result. */
export function acceptPatchedSvg(result) {
  if (typeof result?.svg !== 'string' || !result.svg) throw Error(ui('修改结果为空，画布保持不变。'));
  return parseSvg(result.svg).svg;
}
