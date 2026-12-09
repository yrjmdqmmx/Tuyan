// Phase 2 smart vector routing (SYNC.md 2026-12-09): engine choices, labels for
// the engine a result reports, and its source download. Kept tiny because the
// result toolbar on the first screen reads the labels.
export const VECTOR_ENGINES = Object.freeze([
  ['auto', '自动'],
  ['plot', '代码统计图'],
  ['elk', 'ELK 拓扑'],
  ['graphviz', 'Graphviz'],
  ['mermaid', 'Mermaid'],
  ['smiles', '化学结构'],
  ['tikz', 'TikZ'],
  ['recraft', 'Recraft 矢量'],
  ['llm-svg', 'AI 源码绘图'],
]);
const LABELS = Object.fromEntries(VECTOR_ENGINES);
// Phase 1B journal palettes (packages/figure-taxonomy publication-style.js).
export const PUBLICATION_PALETTES = Object.freeze([
  ['nature', 'Nature'], ['science', 'Science'], ['cell', 'Cell'], ['lancet', 'Lancet'],
  ['nejm', 'NEJM'], ['okabe_ito', 'Okabe-Ito 色盲友好'], ['tol_bright', 'Tol Bright'], ['grayscale', '灰度'],
]);
export const vectorEngineLabel = engine => LABELS[engine] || String(engine || '');

const EXTENSIONS = { python: 'py', dot: 'dot', mermaid: 'mmd', tikz: 'tex', smiles: 'smi', 'elk-json': 'json' };
const SOURCE_LABELS = { python: 'Python', dot: 'DOT', mermaid: 'Mermaid', tikz: 'TikZ', smiles: 'SMILES', 'elk-json': 'ELK JSON' };
export const sourceLanguageLabel = language => SOURCE_LABELS[language] || language;

/** A result's `sourceCode`, or null when absent or malformed. */
export function resultSource(value) {
  return value && typeof value.content === 'string' && value.content && Object.hasOwn(EXTENSIONS, value.language) ? value : null;
}
/** The server filename when it is a plain name, otherwise one derived from the language. */
export function sourceFilename(source, stem = 'Tuyan-source') {
  const name = typeof source?.filename === 'string' ? source.filename.split(/[\\/]/).pop() : '';
  return name && /^[\w.\- ]{1,120}$/.test(name) && !name.startsWith('.') ? name : `${stem}.${EXTENSIONS[source?.language] || 'txt'}`;
}
export function downloadSource(source, stem) {
  const url = URL.createObjectURL(new Blob([source.content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = sourceFilename(source, stem); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function copySource(source) {
  if (!navigator.clipboard?.writeText) throw Error('当前浏览器不允许写入剪贴板，请改用下载源码。');
  await navigator.clipboard.writeText(source.content);
}
/** Engine and source fields of one result image, kept on the local version. */
export function vectorResultFields(image) {
  const source = resultSource(image?.sourceCode);
  return {
    ...(typeof image?.vectorEngineUsed === 'string' && image.vectorEngineUsed ? { vectorEngineUsed: image.vectorEngineUsed.slice(0, 40) } : {}),
    ...(source ? { sourceCode: { language: source.language, content: source.content, ...(source.filename ? { filename: String(source.filename).slice(0, 200) } : {}) } } : {}),
  };
}
