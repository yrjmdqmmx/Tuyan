import { extractTokensFromText } from '../../../../packages/api/src/caption-consistency.mjs';
import { isInlineResult, readWorkspaceAsset } from '../workspace/workspaceAssets.js';
import { localAssetRef } from '../workspace/workspaceResultAsset.js';

// Only inspect bytes already available on this device. A server identifier
// alone is not a reason to download a figure or upload any manuscript text.
export async function localVersionSvg(version) {
  if (version?.format!=='svg') return '';
  if (version.svg) return version.svg;
  const ref = localAssetRef(version);
  if (ref || isInlineResult(version.url)) return (await readWorkspaceAsset(ref || version.url)).text();
  if (version.url?.startsWith('blob:')) return (await fetch(version.url)).text();
  return '';
}

function metadata(root) {
  const encoded=root.getAttribute('data-tuyan-infographic');
  if (!encoded) return {};
  try {
    const data=JSON.parse(encoded.startsWith('{') ? encoded : decodeURIComponent(encoded));
    return data && Array.isArray(data.items) ? data : {};
  } catch { return {}; }
}

export function extractEvidenceFromSvg(svgString) {
  if (!svgString) return { ...extractTokensFromText(),entityLabels:[],text:'' };
  const doc = new window.DOMParser().parseFromString(svgString,'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName!=='svg' || doc.querySelector('parsererror')) throw Error('无法读取 SVG 文字。');
  const spec=metadata(root);
  const labels=[];
  const lines=[];
  const visible = node => {
    if (node.closest('defs,marker,pattern,clipPath,mask,symbol,metadata,[display="none"],[visibility="hidden"],[opacity="0"]')) return false;
    for (let el=node;el;el=el.parentElement) {
      if (el.style?.display==='none' || el.style?.visibility==='hidden' || el.style?.opacity==='0') return false;
    }
    return true;
  };
  for (const node of root.querySelectorAll('text')) {
    if (!visible(node)) continue;
    const text=node.textContent.trim();
    if (text) lines.push(text);
    if (node.closest('[data-tuyan-node],[data-tuyan-layer="legend"]')) labels.push(text);
  }
  for (const node of root.querySelectorAll('[data-tuyan-node]')) {
    if (visible(node)) labels.push(node.getAttribute('aria-label') || node.getAttribute('data-layer-name'));
  }
  // Edited canvases may still carry the original template. Never resurrect
  // a deleted value from the snapshot when the current SVG has its own text.
  const joined=lines.join('').replace(/\s/g,'');
  const present = s => typeof s==='string' && s && (!joined || joined.includes(s.replace(/\s/g,'')));
  const title=present(spec.title) ? spec.title : root.querySelector(':scope > title')?.textContent || '';
  const subtitle=present(spec.subtitle) ? spec.subtitle : '';
  if (!joined) lines.push(title,subtitle);
  for (const item of spec.items || []) {
    if (present(item?.label)) labels.push(item.label);
    if (!joined) lines.push(item?.label,item?.desc,item?.value);
  }
  const entityLabels=[...new Set(labels.filter(Boolean))];
  const text=[...new Set([...lines,...entityLabels].filter(Boolean))].join('\n');
  return {...extractTokensFromText(text),title,subtitle,text,entityLabels};
}
