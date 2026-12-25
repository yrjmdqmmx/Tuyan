// Server-only admission for a single new managed SVG. A strategy is opt-in.
// Old model-v1 requests retain their original serialized shape and ledger key.
import { normalizeProjectVisualProfile } from './semantic-palettes.mjs'
import { createHash } from 'node:crypto'
import { PLUS_VECTOR_ENGINES, PLUS_VECTOR_STRATEGY_VERSION } from './plus.mjs'
import { explicitVectorSource, smartPlot } from './smart-vector.js'
import {
  getFigureType,
  TAXONOMY_VERSION,
  publicationOptions,
  isPlotFont,
  normalizeFigureStyle
} from '../../figure-taxonomy/src/index.js'

const reject = (code = 'PLUS_INVALID_VECTOR_STRATEGY') => {
  throw Object.assign(Error(code), { code, status: 400, businessCode: code, requestState: 'not_sent' })
}
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const closed = (value, keys) => object(value) && Object.keys(value).every((k) => keys.includes(k))
const optionKeys = [
  'palette',
  'orientation',
  'showGrid',
  'showValues',
  'title',
  'subtitle',
  'transparent',
  'dpi',
  'widthMm',
  'fontFamily',
  'minFontPt',
  'minLineWidthPt',
  'errorBars',
  'significanceAnnotations'
]

function plotOptions(data, type) {
  if (data === undefined) return
  if (!closed(data, ['options']) || !closed(data.options, optionKeys)) reject()
  const options = publicationOptions(data.options, type, () => reject())
  // Derived colors are never supplied by the client or stored as executable input.
  delete options.colors
  if (options.palette === 'default') delete options.palette
  if (
    options.errorBars !== undefined &&
    (!['none', 'sd', 'se', 'ci95'].includes(options.errorBars) ||
      !['bar', 'boxplot', 'violin', 'stripplot'].includes(type))
  )
    reject()
  if (options.significanceAnnotations !== undefined) {
    if (
      !['bar', 'boxplot', 'violin', 'stripplot'].includes(type) ||
      !Array.isArray(options.significanceAnnotations) ||
      options.significanceAnnotations.length > 32
    )
      reject()
    options.significanceAnnotations = options.significanceAnnotations.map((pair) => {
      if (
        !closed(pair, ['groupA', 'groupB', 'pValue', 'label']) ||
        ![pair.groupA, pair.groupB].every((v) => typeof v === 'string' && v.trim() && v.length <= 120) ||
        pair.groupA === pair.groupB ||
        (pair.pValue !== undefined &&
          (!Number.isFinite(pair.pValue) || pair.pValue < 0 || pair.pValue > 1)) ||
        (pair.label !== undefined &&
          (typeof pair.label !== 'string' || !pair.label.trim() || pair.label.length > 50)) ||
        (pair.label === undefined && pair.pValue === undefined)
      )
        reject()
      const { groupA, groupB, pValue, label } = pair
      return {
        groupA,
        groupB,
        ...(pValue !== undefined ? { pValue } : {}),
        ...(label !== undefined ? { label } : {})
      }
    })
  }
  return options
}

export function plusProjectVisualFields(body) {
  if (body.projectFontFamily !== undefined && !isPlotFont(body.projectFontFamily)) reject()
  try {
    return {
      ...(body.projectFontFamily !== undefined && { projectFontFamily: body.projectFontFamily }),
      ...(body.projectVisualProfile !== undefined && { projectVisualProfile: normalizeProjectVisualProfile(body.projectVisualProfile) })
    }
  } catch {
    reject()
  }
}

export function plusVectorFields(body) {
  const vectorEngine = body.vectorEngine === undefined ? 'auto' : body.vectorEngine
  if (
    body.action !== 'createJob' ||
    body.outputFormat !== 'svg' ||
    body.generationPath !== 'smart-v2' ||
    !PLUS_VECTOR_ENGINES.includes(vectorEngine) ||
    (body.plusVectorStrategyVersion !== undefined &&
      body.plusVectorStrategyVersion !== PLUS_VECTOR_STRATEGY_VERSION)
  )
    reject()
  const project = plusProjectVisualFields(body)
  const type = body.figureTypeId === undefined ? null : getFigureType(body.figureTypeId)
  if (
    (body.figureTypeId !== undefined && (!type || type.id !== body.figureTypeId)) ||
    (body.figureSpecVersion !== undefined && body.figureSpecVersion !== TAXONOMY_VERSION)
  )
    reject()
  const input = body.requirements ?? body.methodContent
  if (typeof input !== 'string' || !input.trim() || input.length > 12000) reject()
  const source = explicitVectorSource(input)
  if (source?.engine === 'tikz') reject('TIKZ_UNAVAILABLE')
  if (
    source &&
    vectorEngine !== 'auto' &&
    vectorEngine !== source.engine &&
    !(vectorEngine === 'elk' && source.engine === 'mermaid')
  )
    reject('VECTOR_ENGINE_CONFLICT')
  const materials = body.materialFiles ?? []
  if (
    !Array.isArray(materials) ||
    materials.length > 10 ||
    materials.some((m) => typeof m?.id !== 'string' || !/^[\w-]{1,160}$/.test(m.id)) ||
    new Set(materials.map((m) => m.id)).size !== materials.length
  )
    reject()
  const plot = smartPlot({ ...body, vectorEngine })
  if (
    type?.kind === 'composite' ||
    (type?.kind === 'schematic' && vectorEngine === 'plot') ||
    (type?.kind === 'data' && !plot) ||
    (type?.kind === 'data' && !materials.length)
  )
    reject('VECTOR_ENGINE_CONFLICT')
  const options = plotOptions(body.figureData, body.figureTypeId)
  let style
  try {
    style = normalizeFigureStyle(body.figureStyle)
    // Freeze the effective journal width as part of the strategy if neither
    // the drawing nor its chart options have a more specific override.
    if (style.widthMm === undefined && options?.widthMm === undefined && body.journalSelection?.widthMm != null)
      style = normalizeFigureStyle({ ...style, widthMm: Number(body.journalSelection.widthMm) })
    // Keep the managed plot ceiling independent of the 1000 mm project limit.
    if (plot && (style.widthMm ?? options?.widthMm) > 500) reject()
  } catch {
    reject()
  }
  if (
    ['palette', 'widthMm'].some(
      (k) => style[k] !== undefined && options?.[k] !== undefined && style[k] !== options[k]
    )
  )
    reject('VECTOR_ENGINE_CONFLICT')
  if (!plot && options && Object.keys(options).some((k) => !['palette', 'widthMm'].includes(k)))
    reject('VECTOR_ENGINE_CONFLICT')
  return {
    generationPath: 'smart-v2',
    plusVectorStrategyVersion: PLUS_VECTOR_STRATEGY_VERSION,
    vectorEngine,
    taskName: plot ? 'plot' : 'diagram',
    ...project,
    ...(Object.keys(style).length ? { figureStyle: style } : {}),
    ...(options ? { figureData: { options } } : {})
  }
}

// Includes only stable request data. Owner-checked material metadata is
// refreshed by Core, while its ids, order and the selected route remain bound.
export function plusVectorStrategyHash(body) {
  const fields = plusVectorFields(body)
  if (body.taskName !== fields.taskName) reject('VECTOR_ENGINE_CONFLICT')
  return createHash('sha256')
    .update(
      JSON.stringify({
        ...fields,
        figureTypeId: body.figureTypeId,
        methodContent: body.requirements ?? body.methodContent,
        materialIds: (body.materialFiles ?? []).map((m) => m.id)
      })
    )
    .digest('hex')
}
