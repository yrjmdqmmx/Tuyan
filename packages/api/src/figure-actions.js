// Transport constants only. Do not import the SDK into the application shell.
export const LOCAL_FIGURE_INPUTS = Object.freeze({
  composeFigurePanels: ['panels','layout','widthMm','labelStyle','independentScales','sharedLegend','replaceIndex','replacement','projectId'],
  compileVectorDsl: ['engine','content','figureStyle','figureTypeId'],
  renderMappedPlot: ['table','mapping','materialFileId','sheet']
})
export const FIGURE_ACTIONS = new Set([
  'preflightFigure', 'exportFigure', 'patchSvgElements', 'decomposeImageLayers', ...Object.keys(LOCAL_FIGURE_INPUTS)
])
export const PANEL_LAYOUTS = Object.freeze({'1x2': 2, '2x1': 2, '2x2': 4, '2x3': 6, '1+2': 3, '2+1': 3})
const panelFields = new Set(['id','format','label','svg','pngBase64','resultId','jobId','candidateId'])

export function selectedPanels({panels, layout, replaceIndex, replacement}) {
  const invalid = () => { throw Object.assign(Error('请检查版式、面板数量和替换位置。'), {status:400}) }
  if (typeof layout !== 'string' || !Object.hasOwn(PANEL_LAYOUTS, layout) || !Array.isArray(panels) ||
      panels.length < 2 || panels.length > PANEL_LAYOUTS[layout]) invalid()
  if (replacement !== undefined || replaceIndex !== undefined) {
    if (!replacement || !Number.isSafeInteger(replaceIndex) || replaceIndex < 0 || replaceIndex >= panels.length) invalid()
  }
  return panels.map((original, i) => {
    const panel = i === replaceIndex ? replacement : original
    if (!panel || typeof panel !== 'object' || Array.isArray(panel) ||
        Object.keys(panel).some(key => !panelFields.has(key)) ||
        ['id','format','label'].some(key => Object.hasOwn(panel,key) && typeof panel[key] !== 'string') ||
        ['svg','pngBase64','jobId','resultId'].filter(key => Object.hasOwn(panel,key)).length !== 1 ||
        Object.hasOwn(panel,'jobId') !== Object.hasOwn(panel,'candidateId')) invalid()
    return panel
  })
}
