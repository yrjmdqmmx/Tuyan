import { parseSvg, serializeSvg, SVG_NS, MAX_SVG_BYTES } from '../lib/svgDocument.js';

// Reduce AntV output to the static vector subset before the editor's own
// size, namespace, CSS and reference-graph checks. Never mount untrusted XML.
const shapes = new Set('svg defs marker linearGradient radialGradient stop g path line polyline polygon rect circle ellipse text tspan title desc'.split(' '));
const attributes = new Set(('id transform viewBox width height d points x y x1 x2 y1 y2 cx cy r rx ry dx dy ' +
  'fill fill-rule fill-opacity stroke stroke-width stroke-linejoin stroke-linecap stroke-dasharray stroke-opacity clip-rule color opacity ' +
  'font-family font-size font-weight font-style text-anchor dominant-baseline offset stop-color stop-opacity gradientUnits ' +
  'marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits ' +
  'data-tuyan-layer data-tuyan-layer-name data-tuyan-icon data-tuyan-document-background').split(' '));

export function sanitizeInfographic(source, spec) {
  if (new TextEncoder().encode(source).length > MAX_SVG_BYTES || /<!DOCTYPE|<!ENTITY|<\?/i.test(source)) throw Error('信息图格式无效');
  const doc = new window.DOMParser().parseFromString(source,'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS || doc.querySelector('parsererror')) throw Error('信息图渲染失败');
  for (const el of [root,...root.querySelectorAll('*')]) {
    if (el.namespaceURI !== SVG_NS || !shapes.has(el.localName)) { el.remove(); continue; }
    for (const attr of [...el.attributes]) {
      if (el === root && attr.name === 'xmlns') continue;
      const value = attr.value.trim();
      if (!attributes.has(attr.name) || /[\\@]|\/\*|:|\/\//.test(value) ||
          (/url\s*\(/i.test(value) && !/^url\(#[\w.-]+\)$/.test(value))) el.removeAttributeNode(attr);
    }
  }
  // Only inert, serialized text crosses the boundary. The layered document
  // converter preserves root attributes, including after preflight fixes.
  if (spec) root.setAttribute('data-tuyan-infographic',encodeURIComponent(JSON.stringify(spec)).replaceAll('(', '%28'));
  return parseSvg(serializeSvg(root)).svg;
}
