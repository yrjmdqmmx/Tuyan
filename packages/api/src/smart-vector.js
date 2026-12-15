import { getFigureType } from '../../figure-taxonomy/src/index.js'

export const TIKZ_UNAVAILABLE =
  'TikZ 编译已下线。请改用 ELK JSON、Graphviz DOT 或受支持的 Mermaid 语法，或在本地编译 TikZ 后导入 SVG。'

export function explicitVectorSource(text) {
  if (typeof text !== 'string') return
  const match =
    /^\s*\x60{3}(dot|graphviz|mermaid|mmd|smiles|smi|tikz|elk-json)\s*\n([\s\S]*?)\n\x60{3}\s*$/i.exec(text)
  if (match) {
    const kind = match[1].toLowerCase()
    return {
      engine: { dot: 'graphviz', mmd: 'mermaid', smi: 'smiles', 'elk-json': 'elk' }[kind] || kind,
      content: match[2]
    }
  }
  if (/^\s*(?:strict\s+)?(?:di)?graph\b\s*(?:(?:"[^"]+"|[\w.\p{L}-]+)\s*)?\{/iu.test(text))
    return { engine: 'graphviz', content: text }
  const smiles = /^\s*smiles\s*:\s*(\S[\s\S]*?)\s*$/i.exec(text)
  if (smiles) return { engine: 'smiles', content: smiles[1] }
  if (
    /^\s*(?:%%[^\n]*\n\s*)*(?:(?:flowchart|graph)\s+(?:LR|RL|TD|TB|BT)|sequenceDiagram|stateDiagram-v2|erDiagram)\s*(?:[;\n]|$)/.test(
      text
    )
  )
    return { engine: 'mermaid', content: text }
  if (/^\s*\{/.test(text)) {
    try {
      const graph = JSON.parse(text)
      if (Array.isArray(graph?.children) && Array.isArray(graph.edges))
        return { engine: 'elk', content: text }
    } catch {
      /* Plain-language input can also start with a brace. */
    }
  }
  if (/^\s*\\begin\{tikzpicture\}/.test(text)) return { engine: 'tikz', content: text }
}

export const isTabularMaterial = (f) =>
  ['csv', 'tsv', 'xlsx'].includes(f?.format) || /\.(csv|tsv|xlsx)$/i.test(f?.filename || '')
export function smartPlot(body) {
  if (body.generationPath !== 'smart-v2') return false
  if (body.vectorEngine && !['auto', 'plot'].includes(body.vectorEngine)) return false
  if (explicitVectorSource(body.requirements ?? body.methodContent)) return false
  const kind = getFigureType(body.figureTypeId)?.kind
  if (kind === 'schematic' || kind === 'composite') return false
  return (
    body.vectorEngine === 'plot' ||
    kind === 'data' ||
    [
      ...(Array.isArray(body.materialFiles) ? body.materialFiles : []),
      ...(Array.isArray(body.sourceMaterials) ? body.sourceMaterials : [])
    ].some(isTabularMaterial)
  )
}
export function allowsNativeVector(body) {
  if (body.plusVectorStrategyVersion!==undefined) return false
  if (body.generationPath !== 'smart-v2') return body.generationPath !== 'model-v1'
  if (body.figureTypeId === 'causal_dag') return false
  const engine = body.vectorEngine || 'auto'
  return (
    engine === 'recraft' ||
    (engine === 'auto' && !explicitVectorSource(body.requirements ?? body.methodContent))
  )
}
export function vectorRoleInput(body) {
  if (body.generationPath !== 'smart-v2') return body
  const plot = smartPlot(body)
  return {
    ...body,
    taskName: plot ? 'plot' : 'diagram',
    outputFormat: 'svg',
    imageRefineMode: 'unsupported',
    ...(!plot && allowsNativeVector(body)
      ? {}
      : {
          imageModelName: '',
          imageGenModelName: '',
          modelRoutes: { ...body.modelRoutes, image: { modelId: '' } }
        })
  }
}
