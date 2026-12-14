import { assertLayeredDocument } from '../lib/layeredDocument.js';
import { parsePublicationSvg, serializeSvg } from '../lib/svgDocument.js';

const png = 'data:image/png;base64,';
const only = (node, fields) => [...node.attributes].every(attr => fields.includes(attr.localName));

// Convert only an untouched Core composition. A placed PNG is a raster
// layer, not SVG path data. Keep its bytes and the original paint order,
// with each intervening run of vector elements in full-page coordinates.
// Fall back to the original source for any unrecognized structure.
export function compositionDocument(svg) {
  if (!svg.includes(png)) return;
  const { root, box: [x, y, width, height] } = parsePublicationSvg(svg);
  if (x || y || !only(root, ['xmlns', 'xlink', 'width', 'height', 'viewBox'])) return;
  const images = [...root.querySelectorAll('image')];
  if (!images.length || images.length > 6) return;
  const panels = new Map();
  for (const image of images) {
    const panel = image.parentElement, label = panel.getAttribute('data-panel');
    const href = image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || image.getAttribute('href');
    if (!href?.startsWith(png) || image.getAttribute('preserveAspectRatio') !== 'xMidYMid meet' ||
        !only(image, ['x', 'y', 'width', 'height', 'preserveAspectRatio', 'href']) ||
        panel.parentElement !== root || panel.localName !== 'g' || !label ||
        !only(panel, ['data-panel', 'data-tuyan-id']) || panel.children.length !== 2 ||
        panel.firstElementChild.localName !== 'text' || panel.lastElementChild !== image) return;
    const [left, top, w, h] = ['x', 'y', 'width', 'height'].map(key => Number(image.getAttribute(key)));
    if (!(left >= 0 && top >= 0 && w > 0 && h > 0 && left + w <= width && top + h <= height)) return;
    panels.set(panel, { kind: 'raster', name: '面板 ' + label, x: left, y: top, width: w, height: h,
      imageBase64: href.slice(png.length), imageMimeType: 'image/png' });
  }
  const layers = [], vector = root.cloneNode(false);
  function add(layer) {
    layers.push({ id: 'part-' + layers.length, zIndex: layers.length, visible: true, locked: false, opacity: 1, ...layer });
  }
  function flush() {
    if (!vector.childElementCount) return;
    add({ kind: 'svg', name: '拼版内容', x: 0, y: 0, width, height, svgContent: serializeSvg(vector) });
    vector.replaceChildren();
  }
  for (const node of [...root.children]) {
    const raster = panels.get(node);
    if (raster) node.lastElementChild.remove();
    vector.appendChild(node);
    if (raster) { flush(); add(raster); }
  }
  flush();
  return assertLayeredDocument({ schemaVersion: 1, unit: 'px', width, height, layers });
}
