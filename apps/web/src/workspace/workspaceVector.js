import { ui } from '../lib/siteText.js';
// Phase 2 smart vector routing (SYNC.md 2026-12-09): engine choices, labels for
// the engine a result reports, and its source download. Kept tiny because the
// result toolbar on the first screen reads the labels.
export const VECTOR_ENGINES = Object.freeze([
  ['auto', ui('自动')],
  ['plot', ui('代码统计图')],
  ['elk', ui('结构拓扑')],
  ['smiles', ui('化学结构')],
  ['llm-svg', ui('AI 自由矢量')],
]);
export const ADVANCED_VECTOR_ENGINES = Object.freeze([
  ['graphviz', 'Graphviz'],
  ['recraft', ui('Recraft 矢量')],
]);
// Preserve the labels and download formats of historical results.
const LABELS = {...Object.fromEntries([...VECTOR_ENGINES,...ADVANCED_VECTOR_ENGINES]),composition:ui('论文拼版'),elk:ui('ELK 拓扑'),mermaid:'Mermaid',tikz:'TikZ'};
// Phase 1B journal palettes (packages/figure-taxonomy publication-style.js).
export { PUBLICATION_PALETTES } from './publicationPalettes.js';
export const vectorEngineLabel = engine => Object.hasOwn(LABELS,engine) ? LABELS[engine] : String(engine || '');

const EXTENSIONS = { python: 'py', dot: 'dot', mermaid: 'mmd', tikz: 'tex', smiles: 'smi', 'elk-json': 'json' };
const SOURCE_LABELS = { python: 'Python', dot: 'DOT', mermaid: 'Mermaid', tikz: 'TikZ', smiles: 'SMILES', 'elk-json': 'ELK JSON' };
export const sourceLanguageLabel = language => Object.hasOwn(SOURCE_LABELS,language) ? SOURCE_LABELS[language] : String(language || '');

/** A result's `sourceCode`, or null when absent or malformed. */
export function resultSource(value) {
  return value && typeof value.content === 'string' && value.content && Object.hasOwn(EXTENSIONS, value.language) ? value : null;
}
/** The server filename when it is a plain name, otherwise one derived from the language. */
export function sourceFilename(source, stem = 'Tuyan-source') {
  const name = typeof source?.filename === 'string' ? source.filename.split(/[\\/]/).pop() : '';
  return name && /^[\w.\- ]{1,120}$/.test(name) && !name.startsWith('.') ? name : `${stem}.${Object.hasOwn(EXTENSIONS,source?.language) ? EXTENSIONS[source.language] : 'txt'}`;
}
export function downloadSource(source, stem) {
  const url = URL.createObjectURL(new Blob([source.content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = sourceFilename(source, stem); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function copySource(source) {
  if (!navigator.clipboard?.writeText) throw Error(ui('当前浏览器不允许写入剪贴板，请改用下载源码。'));
  await navigator.clipboard.writeText(source.content);
}
export function sourceSyncNotice(reason) {
  return (reason === 'size' ? ui('源码超过 48 KiB') : reason === 'workspace' ? ui('工作区达到 2 MB 同步上限') : ui('源码格式不支持同步')) + ui('，仅本机可下载');
}
/** Only the supported source and engine fields travel with a synced version. */
export function vectorResultFields(image) {
  const source = resultSource(image?.sourceCode);
  const evidence = image?.layoutEvidence;
  return {
    ...(typeof image?.vectorEngineUsed === 'string' && image.vectorEngineUsed ? { vectorEngineUsed: image.vectorEngineUsed.slice(0, 40) } : {}),
    ...(typeof image?.vectorInputSyntax === 'string' && image.vectorInputSyntax ? { vectorInputSyntax: image.vectorInputSyntax.slice(0, 40) } : {}),
    ...(evidence && typeof evidence === 'object' ? { layoutEvidence: {
      candidateCount: evidence.candidateCount, winningStrategy: evidence.winningStrategy, passed: evidence.passed, target: evidence.target,
    } } : {}),
    ...(source ? { sourceCode: { language: source.language, content: source.content, ...(source.filename ? { filename: String(source.filename).slice(0, 200) } : {}) } } : {}),
  };
}

/** Read the bound review of the delivered candidate, including panel reviews.
 * Limit text before it enters the workspace's 1000-character review field. */
export function readabilityNotes(image, job) {
  const notes = new Set();
  function add(value) {
    for (const item of Array.isArray(value) ? value : [value]) {
      const message = typeof item === 'string' ? item : item?.message ?? item?.text;
      if (typeof message === 'string' && message.trim()) notes.add(message.trim().slice(0, 500));
    }
  }
  function inspect(review) {
    const topology = review?.topology;
    for (const part of [review, topology?.layout, topology?.geometry, review?.layout]) {
      add(part?.readabilityWarnings);
      add(part?.readabilityDiagnostics);
      add(part?.readability?.warnings);
      add(part?.readability?.diagnostics);
      if (part === topology?.layout || part === review?.layout) {
        add(part?.diagnostics);
        add(part?.warnings);
      }
    }
  }
  inspect(job);
  inspect(image);
  inspect(image?.review);
  const panels = image?.review?.composition?.panels;
  if (Array.isArray(panels)) for (const panel of panels) inspect(panel?.review);
  return [...notes];
}
