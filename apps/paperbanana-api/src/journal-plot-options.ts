import {normalizeProjectVisualProfile, type ProjectVisualProfile} from '../../../packages/api/src/semantic-palettes.mjs'
import {checkPlotTypography, isPlotFont} from '../../../packages/figure-taxonomy/src/index.js'
import {resolveJournalSpecs} from '../../../packages/api/src/journal-specs.js'
import type {JournalSnapshot} from '../../../packages/api/src/journal-rules.js'

type PlotInput = {
  figureData?: {options?:Record<string,unknown>}
  journalProfile?: JournalSnapshot | null
  projectFontFamily?: string
  projectVisualProfile?: ProjectVisualProfile
}

function invalid(field:string):never {
  throw Object.assign(new Error('绘图参数无效或不在支持范围内。'+field), {businessCode:'FIGURE_INPUT_INVALID'})
}

export function validatePlotTypography(body:PlotInput) {
  checkPlotTypography(body, invalid)
}

/** The Worker produces a PNG even when an editable SVG is also requested.
 * Never forward an options bag verbatim or infer a journal ID from project style. */
export function resolveJournalPlotOptions(body:PlotInput) {
  validatePlotTypography(body)
  const o = body.figureData?.options ?? {}
  const visual = body.projectVisualProfile === undefined ? undefined : normalizeProjectVisualProfile(body.projectVisualProfile)
  const profile = body.journalProfile
  const {font,stroke,dpi,widthPresets} = resolveJournalSpecs(profile ?? null,'png').effective
  const journalFont = font?.families?.find(isPlotFont) ?? (font?.preferSansSerif ? 'Arial' : undefined)
  const min = dpi?.min === undefined ? undefined : Math.ceil(dpi.min + (dpi.exclusiveMin ? 1 : 0))
  const values = {
    width_mm:o.widthMm ?? profile?.selection.widthMm ?? visual?.widthMm ?? widthPresets[0]?.widthMm,
    // A maximum alone does not request an upscale. Prefer the worker's
    // ordinary 200 dpi output under the Nature Extended Data 300 dpi cap.
    dpi:o.dpi ?? min ?? (dpi?.max != null ? Math.min(200,dpi.max) : undefined),
    transparent:o.transparent,
    font_family:o.fontFamily ?? body.projectFontFamily ?? visual?.fontFamily ?? journalFont,
    min_font_pt:o.minFontPt ?? visual?.minFontPt ?? font?.minPt,
    min_line_width_pt:o.minLineWidthPt ?? visual?.minStrokePt ?? stroke?.minPt,
  }
  const renderOptions = Object.fromEntries(Object.entries(values).filter(([,v])=>v !== undefined))
  // The deterministic renderer writes its own rcParams after the Worker sets
  // its baseline. Constrain the plan as well, preserving explicit overrides.
  const minPt = values.min_font_pt as number | undefined
  const maxPt = font?.maxPt
  const plotFontRange = minPt !== undefined || maxPt !== undefined ? {minPt,maxPt} : undefined
  return {renderOptions,plotFontRange}
}
