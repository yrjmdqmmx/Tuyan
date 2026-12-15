import { findSvgNode, parseSvg, serializeSvg } from './svgDocument.js';
import { svgLayerState } from './svgLayers.js';

function measured(node, frame, bounds) {
  if (!node || !frame || !bounds) return;
  try {
    const { x, y, width, height } = bounds(node, frame);
    if ([x, y, width, height].every(n => Number.isFinite(n) && Math.abs(n) <= 100000) && width >= 0 && height >= 0)
      return { x, y, width, height };
  } catch { /* Hidden, detached or not measurable in this browser. */ }
}

// An alignment translates in the common parent, not in screen or viewBox units.
export function alignmentBoxes({ root, bounds } = {}, ids = []) {
  if (!root) return;
  const boxes = Object.create(null);
  for (const id of ids) {
    const node = findSvgNode(root, id);
    const frame = node?.parentElement?.closest('[transform],svg');
    const box = measured(node, frame, bounds);
    if (box) boxes[id] = box;
  }
  return boxes;
}

function distance(a, b) {
  const dx = Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width);
  const dy = Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height);
  return dx * dx + dy * dy;
}

export function patchNeighborhood({ root, bounds } = {}, ids = []) {
  const highlights = [], neighbors = [];
  if (!root) return { highlights, neighbors };
  const selected = new Set(ids);
  for (const id of ids) {
    const box = measured(findSvgNode(root, id), root, bounds);
    if (box) highlights.push(box);
  }
  if (!highlights.length) return { highlights, neighbors };
  for (const node of root.querySelectorAll('[data-tuyan-id]')) {
    const id = node.getAttribute('data-tuyan-id'), tag = node.localName;
    if (!id?.trim() || id.length > 200 || selected.has(id) || !/^[a-zA-Z]{1,20}$/.test(tag)
      || svgLayerState(node).hidden || node.closest('defs,clipPath,mask,symbol,pattern,marker,[display="none"],[visibility="hidden"]')) continue;
    const bbox = measured(node, root, bounds);
    if (!bbox || !(bbox.width || bbox.height)) continue;
    const text = node.matches('text,tspan,textPath') ? node.textContent.trim().slice(0, 256) : '';
    neighbors.push({ distance: Math.min(...highlights.map(box => distance(box, bbox))), item: { id, bbox, tag, text } });
  }
  neighbors.sort((a, b) => a.distance - b.distance);
  return { highlights, neighbors: neighbors.slice(0, 64).map(n => n.item) };
}

// Use an inert image, never mount the supplied XML or capture the workspace.
// A noisy bitmap can exceed the byte limit even at 1024 px. Only re-encode
// locally at smaller dimensions; a model request is never retried here.
export async function highlightedPng(svg, highlights, signal) {
  const image = new window.Image();
  if (!image.decode || !highlights.length) return;
  const { root, box: [x, y, w, h] } = parseSvg(svg);
  const scale = 1024 / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  root.setAttribute('preserveAspectRatio', 'none');
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  if (!context) return;
  let timer;
  try {
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serializeSvg(root));
    await Promise.race([image.decode(), new Promise((_, reject) => { timer = setTimeout(reject, 3000); })]);
    for (const factor of [1, 0.75, 0.5]) {
      signal?.throwIfAborted();
      canvas.width = Math.max(1, Math.round(width * factor));
      canvas.height = Math.max(1, Math.round(height * factor));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const sx = canvas.width / w, sy = canvas.height / h;
      for (const box of highlights) {
        for (const [stroke, size] of [['#ffffff', 5], ['#d21f65', 2]]) {
          context.strokeStyle = stroke;
          context.lineWidth = size;
          context.strokeRect((box.x - x) * sx - 2, (box.y - y) * sy - 2, box.width * sx + 4, box.height * sy + 4);
        }
      }
      const [header, value] = canvas.toDataURL('image/png').split(',');
      if (header === 'data:image/png;base64' && value?.startsWith('iVBORw0KGgo') &&
          value.length <= 2796204 && atob(value).length <= 2 * 1024 * 1024) return value;
    }
  } finally { clearTimeout(timer); }
}

export async function patchVisualInput(svg, ids, canvas, signal) {
  const input = {};
  try {
    const { highlights, neighbors } = patchNeighborhood(canvas, ids);
    if (neighbors.length) input.neighborSummaries = neighbors;
    const png = await highlightedPng(svg, highlights, signal);
    if (png) input.previewPngBase64 = png;
  } catch { /* Rasterization is optional. Keep any measured neighborhood. */ }
  signal?.throwIfAborted();
  return input;
}
