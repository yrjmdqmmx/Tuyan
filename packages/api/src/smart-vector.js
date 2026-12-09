import { getFigureType } from '../../figure-taxonomy/src/index.js'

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
  if (/^\s*(?:strict\s+)?(?:di)?graph\s*(?:[\w"]+\s*)?\{/.test(text))
    return { engine: 'graphviz', content: text }
  if (
    /^\s*(?:(?:flowchart|graph)\s+(?:LR|TD|TB)|sequenceDiagram|stateDiagram-v2|erDiagram)\s*(?:[;\n]|$)/.test(
      text
    )
  )
    return { engine: 'mermaid', content: text }
  if (/^\s*\\begin\{tikzpicture\}/.test(text)) return { engine: 'tikz', content: text }
}

export const isTabularMaterial = (f) =>
  ['csv', 'tsv', 'xlsx'].includes(f?.format) || /\.(csv|tsv|xlsx)$/i.test(f?.filename || '')
export function smartPlot(body) {
  return (
    body.generationPath === 'smart-v2' &&
    (body.vectorEngine === 'plot' ||
      getFigureType(body.figureTypeId)?.kind === 'data' ||
      [
        ...(Array.isArray(body.materialFiles) ? body.materialFiles : []),
        ...(Array.isArray(body.sourceMaterials) ? body.sourceMaterials : [])
      ].some(isTabularMaterial))
  )
}
export function allowsNativeVector(body) {
  if (body.generationPath !== 'smart-v2') return body.generationPath !== 'model-v1'
  const engine = body.vectorEngine || 'auto'
  return engine === 'recraft' || (engine === 'auto' && !explicitVectorSource(body.requirements ?? body.methodContent))
}
export function vectorRoleInput(body) {
  if (body.generationPath !== 'smart-v2') return body
  const plot = getFigureType(body.figureTypeId)?.kind !== 'composite' && smartPlot(body)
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
