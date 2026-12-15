import {textOverlaps} from './text-geometry.js'
import sharp from 'sharp'
import { auditPaletteColorblind } from '../../../packages/api/src/colorblind.mjs'
import {
  resolveJournalSpecs,
  type JournalOperation,
  type JournalSnapshot
} from '../../../packages/api/src/journal-rules.js'
import type {
  PreflightFigureRequest,
  PreflightFigureResponse,
  PreflightSummary,
  PreflightFix,
  PreflightAutoFixOptions,
  LayeredFigureDocument
} from '../../../packages/types/src/index.js'
import { FigureExportError, exportInlineFigure, resolveFigureAsset, type FigureStorage } from './figure-export.js'
import { inspectJournalFile } from './journal-export.js'
import type { JobReadPrincipal } from './server.js'
import { auditVector } from './preflight-vector.js'
import { figureJournalSnapshot } from './figure-journal.js'
import { journalVisualChecks } from './journal-visual-checks.js'
import type { JournalCheckMode } from '../../../packages/api/src/journal-specs.js'

const notice = '文件检查不是投稿合规证明；字体、图像质量、AI 使用许可和科学真实性仍须作者与期刊核对。'
function invalid(message: string): never {
  throw new FigureExportError(message)
}
function fixOptions(value: PreflightAutoFixOptions | undefined) {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Invalid autoFix')
  for (const [k, v] of Object.entries(value)) {
    if (k === 'whiteBackground' && typeof v === 'boolean') continue
    if (
      ['scaleMinFontPt', 'minStrokePt'].includes(k) &&
      typeof v === 'number' &&
      Number.isFinite(v) &&
      v > 0 &&
      v <= 144
    )
      continue
    invalid('Invalid autoFix option')
  }
}
async function pngSample(data: string) {
  if (typeof data !== 'string' || !data.length || data.length > 4 * Math.ceil((10 * 1024 * 1024) / 3))
    invalid('Invalid PNG size')
  const bytes = Buffer.from(data, 'base64')
  if (
    bytes.toString('base64') !== data ||
    !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  )
    invalid('Invalid PNG')
  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' })
  const meta = await image.metadata()
  if (meta.format !== 'png' || (meta.pages ?? 1) > 1 || Math.max(meta.width, meta.height) > 8192)
    invalid('Unsupported PNG')
  const pixels = await image
    .resize({ width: 96, height: 96, fit: 'inside', withoutEnlargement: true, kernel: 'nearest' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer()
  const bins = new Map<number, { count: number; sums: number[] }>()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const [r, g, b] = pixels.subarray(i, i + 3)
    if (Math.max(r, g, b) - Math.min(r, g, b) < 16) continue
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const bin = bins.get(key) ?? { count: 0, sums: [0, 0, 0] }
    bin.count++
    bin.sums[0] += r
    bin.sums[1] += g
    bin.sums[2] += b
    bins.set(key, bin)
  }
  const colors = [...bins.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map(
      (bin) =>
        '#' +
        bin.sums
          .map((v) =>
            Math.round(v / bin.count)
              .toString(16)
              .padStart(2, '0')
          )
          .join('')
    )
  return { colors, meta, bytes }
}
const fixesCatalog: Record<PreflightFix['kind'], [string, string, boolean]> = {
  'scale-min-font': ['放大过小文字', '按最终排版宽度调整可测量的矢量字号。', true],
  'widen-thin-strokes': ['加粗细线', '按最终排版宽度调整可测量的描边。', true],
  'flatten-white-background': ['添加白色背景', '在图件最下层添加白底。', true],
  'export-tiff-300dpi': ['导出 TIFF', '按排版宽度导出 300 DPI 白底 TIFF，原图细节需人工确认。', false],
  'export-pdf-vector': ['导出矢量 PDF', '以 PDF 保留矢量图元，嵌入位图仍为位图。', false],
  'switch-palette': ['调整易混淆的颜色', '可选 Okabe–Ito 色板，重新映射后再次检查。', false]
}
type Source = { svg?: string; pngBase64?: string; layeredDocument?: LayeredFigureDocument }
async function inspect(source: Source, widthMm: number, snapshot: JournalSnapshot | null, mode: JournalCheckMode, operation?: JournalOperation) {
  // Use the export worker's strict svg-review allowlist, embedded PNG decoder and
  // per-layer validation. Source offsets for fixes are always from the original SVG.
  const raster = Object.hasOwn(source, 'pngBase64')
  const resolved = resolveJournalSpecs(snapshot, raster ? 'png' : 'svg', {checkMode:mode})
  const {effective, sourceStage, sourceStages, advisoryInCurrentStage} = resolved
  const resolvedSpecs = sourceStage ? {...effective, sourceStage, sourceStages, advisoryInCurrentStage} : undefined
  const minFont = effective.font?.minPt ?? 6
  const minStroke = effective.stroke?.minPt ?? 0.25
  let sample: Awaited<ReturnType<typeof pngSample>> | undefined
  let vector: ReturnType<typeof auditVector> | undefined
  let bytes: Buffer
  if (raster) {
    sample = await pngSample(source.pngBase64!)
    bytes = sample.bytes
  } else {
    const validated = await exportInlineFigure(source, { format: 'svg', widthMm })
    const svg = source.svg ?? Buffer.from(validated.file.base64, 'base64').toString('utf8')
    bytes = Buffer.from(svg)
    vector = auditVector(svg, (widthMm * 72) / 25.4, minFont, minStroke)
  }
  const typography = vector?.typography ?? {
    textCount: 0,
    minFontPt: null,
    maxFontPt: null,
    fontFamilies: [],
    smallTextCount: 0,
    minRequiredPt: minFont
  }
  const strokes = vector?.strokes ?? {
    strokedCount: 0,
    minStrokePt: null,
    thinStrokeCount: 0,
    minRequiredPt: minStroke
  }
  const images = vector?.images ?? []
  const dpis = images.map((im) => im.dpi).filter(Number.isFinite)
  const embeddedRasterMinDpi = dpis.length ? Math.min(...dpis) : null
  const heightMm = sample ? (widthMm * sample.meta.height) / sample.meta.width : vector!.heightMm
  const colors = new Set(sample?.colors ?? vector?.colors)
  if (source.layeredDocument) {
    // Sample the painted composite so a hidden or covered layer cannot dominate the palette.
    const maxMm = (96 * 25.4) / 300
    const longest = Math.max(widthMm, heightMm)
    const thumb = await exportInlineFigure(source, {
      format: 'png',
      widthMm: Math.max(0.1, (maxMm * widthMm) / longest),
      heightMm: Math.max(0.1, (maxMm * heightMm) / longest),
      dpi: 300
    })
    colors.clear()
    for (const hex of (await pngSample(thumb.file.base64)).colors) colors.add(hex)
  } else {
    const sampled = new Set<string>()
    for (const { data } of images) {
      if (sampled.size >= 16) break
      if (sampled.has(data)) continue
      sampled.add(data)
      for (const hex of (await pngSample(data)).colors) colors.add(hex)
    }
  }
  const effectiveDpi = sample ? (sample.meta.width * 25.4) / widthMm : embeddedRasterMinDpi
  const report = snapshot ? (await inspectJournalFile(bytes, snapshot, { operation, preflightRules:resolved.rules })).report : null
  const checks = report?.checks ?? []
  if (snapshot) journalVisualChecks(checks, resolved, snapshot.selection.stage, mode, vector)
  const colorblind = auditPaletteColorblind(colors)
  function hygiene(id: string, field: string, met: boolean | null, text: string) {
    checks.push({
      id,
      field,
      status: met === null ? 'uncheckable' : met ? 'checked' : 'unmet',
      text,
      requirement: 'recommendation',
      sourceIds: []
    })
  }
  const measured = (count: number, misses: number) =>
    !count || vector?.uncertain ? null : misses === 0
  if (effective.font?.minPt === undefined) hygiene(
    'publication-font',
    'font',
    measured(typography.textCount, typography.smallTextCount),
    '可测量文字建议至少 6 pt；位图文字与样式表需人工核对。'
  )
  if (effective.stroke?.minPt === undefined) hygiene(
    'publication-stroke',
    'stroke',
    measured(strokes.strokedCount, strokes.thinStrokeCount),
    '可测量线宽建议至少 0.25 pt。'
  )
  if (!effective.dpi && !resolved.rules.some(r => r.field === 'dpi' && r.requirement === 'conflict')) hygiene(
    'publication-ppi',
    'dpi',
    effectiveDpi === null ? null : effectiveDpi >= 300,
    '按最终幅宽核对位图有效分辨率，通用参考值为 300 ppi。'
  )
  hygiene(
    'publication-palette',
    'color',
    colorblind.sampledColors.length < 2 ? null : colorblind.status === 'pass',
    '抽样色板在三种色觉模拟下的区分度。'
  )
  if (!effective.panels?.case) hygiene(
    'publication-panels',
    'panels',
    vector?.panelLabels.labels.length ? vector.panelLabels.consistent : null,
    '可识别的单字母面板标签应统一大小写。'
  )
  const summary: PreflightSummary = {
    widthMm,
    heightMm,
    typography,
    strokes,
    embeddedRasterMinDpi,
    panelLabels: vector?.panelLabels ?? { labels: [], consistent: true },
    hasWhiteBackground: vector?.hasWhiteBackground ?? null,
    colorblind,
    checks
  }
  const kinds: PreflightFix['kind'][] = []
  if (typography.smallTextCount) kinds.push('scale-min-font')
  if (strokes.thinStrokeCount) kinds.push('widen-thin-strokes')
  if (vector && vector.hasWhiteBackground === false) kinds.push('flatten-white-background')
  if (colorblind.status !== 'pass') kinds.push('switch-palette')
  const exportFormat = raster ? 'tiff' : 'pdf'
  const exportRules = resolveJournalSpecs(snapshot, exportFormat, {checkMode:mode}).rules
    .filter(r => r.requirement === 'hard' || r.field === 'dpi' && r.requirement === 'recommendation')
  const compatible = exportRules.every((r) => {
    if (r.field === 'format' && Array.isArray(r.value))
      return r.value.includes('*') || r.value.includes(exportFormat)
    if (raster && r.field === 'dpi' && r.value) {
      const min = r.value.byKind?.[snapshot!.selection.rasterKind] ?? r.value.min ?? 0
      return (r.value.exclusiveMin ? 300 > min : 300 >= min) && (!r.value.max || 300 <= r.value.max)
    }
    return true
  })
  // A cap (e.g. Extended Data ≤300) is not a reason to enlarge a
  // compliant original. Do not recommend a conversion that invents detail.
  if (compatible && (!raster || !effective.dpi || (effectiveDpi !== null && effectiveDpi >= 300 &&
    (effective.dpi.min == null || effectiveDpi >= effective.dpi.min) &&
    (effective.dpi.max == null || effectiveDpi <= effective.dpi.max)))) kinds.push(raster ? 'export-tiff-300dpi' : 'export-pdf-vector')
  const fixes = kinds.map((kind) => {
    const [label, description, auto] = fixesCatalog[kind]
    return {
      kind,
      id: kind,
      label,
      description,
      autoApplicable: auto && !vector?.uncertain
    }
  })
  return { summary, fixes, report, resolvedSpecs, measuredText:vector?.measuredText }
}

let active = 0
type Asset = { source: Source; operation?: JournalOperation }
async function runPreflight(
  input: PreflightFigureRequest,
  loadAsset: () => Asset | Promise<Asset>
): Promise<PreflightFigureResponse> {
  if (active >= 2) throw new FigureExportError('Figure preflight busy', 429)
  active++
  try {
    // Storage failures must keep their original error handling and must not
    // become client-visible figure validation messages.
    return await preflightAsset(input, await loadAsset())
  } finally {
    active--
  }
}

async function preflightAsset(input: PreflightFigureRequest, { source, operation }: Asset): Promise<PreflightFigureResponse> {
  try {
    const mode = input.checkMode === undefined ? 'stage' : input.checkMode
    if (mode !== 'stage' && mode !== 'production-target') invalid('Invalid checkMode')
    const snapshot = figureJournalSnapshot(input),
      widthMm = snapshot?.selection.widthMm ?? input.widthMm ?? 85
    if (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 1000)
      invalid('Invalid publication width (10–1000 mm)')
    const fix = input.autoFix
    fixOptions(fix)
    if (fix && Object.hasOwn(source, 'pngBase64')) invalid('Auto-fix requires an editable vector source')
    const { summary, fixes, report, resolvedSpecs, measuredText } = await inspect(source, widthMm, snapshot, mode, operation)
    const response: PreflightFigureResponse = {
      code: 0,
      ...summary,
      journalSelection: snapshot?.selection ?? null,
      ...(resolvedSpecs && {resolvedSpecs}),
      policy: report?.policy ?? [],
      notice: report?.notice ?? notice,
      fixes
    }
    if (fix) {
      const minFont = summary.typography.minRequiredPt, minStroke = summary.strokes.minRequiredPt
      const applied = new Set<string>(),
        widthPt = (widthMm * 72) / 25.4
      let fixed: Source
      if (source.svg !== undefined) {
        const audit = auditVector(source.svg, widthPt, minFont, minStroke, fix)
        audit.applied.forEach((v) => applied.add(v))
        fixed = { svg: audit.fixed }
        response.fixedSvg = audit.fixed
      } else {
        const doc = structuredClone(source.layeredDocument!)
        const scale = widthPt / doc.width
        for (const layer of doc.layers) {
          if (layer.locked || !layer.svgContent || !layer.visible || layer.opacity === 0) continue
          const audit = auditVector(
            layer.svgContent,
            scale * layer.width,
            minFont,
            minStroke,
            { ...fix, whiteBackground: false },
            scale * layer.height
          )
          audit.applied.forEach((v) => applied.add(v))
          layer.svgContent = audit.fixed
        }
        if (fix.whiteBackground && summary.hasWhiteBackground === false) {
          doc.background = '#ffffff'
          applied.add('flatten-white-background')
        }
        fixed = { layeredDocument: doc }
        response.fixedLayeredDocument = doc
      }
      const after=await inspect(fixed, widthMm, snapshot, mode, operation)
      response.afterSummary = after.summary
      // Compare final composite coordinates too: two labels can be in different layers.
      if(applied.has('scale-min-font')&&after.measuredText&&measuredText){
        const warnings=textOverlaps(after.measuredText,measuredText)
        if (warnings.length) {
          after.summary.textOverlapWarnings=warnings
          after.summary.checks.push({id:'publication-text-overlap',field:'font',status:'unmet',
            text:'自动放大字号后可能产生文字重叠，请检查 '+warnings.slice(0,3).join('、'),
            requirement:'recommendation',sourceIds:[]})
        }
      }
      response.appliedFixes = [...applied]
    }
    return response
  } catch (error) {
    if (error instanceof FigureExportError) throw error
    throw new FigureExportError(error instanceof Error ? error.message : 'Invalid figure')
  }
}

export function preflightInlineFigure(source: Source, input: PreflightFigureRequest) {
  return runPreflight(input, () => ({ source }))
}

export async function preflightFigure(
  input: PreflightFigureRequest,
  principal: JobReadPrincipal | undefined,
  storage: FigureStorage
) {
  if (!principal?.userId && !principal?.guestOwner) throw new FigureExportError('Sign in required', 401)
  return runPreflight(input, () => resolveFigureAsset(input, principal, storage))
}
