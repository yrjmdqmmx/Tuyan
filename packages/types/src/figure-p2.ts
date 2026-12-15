import type { FigureStyle, LayeredFigureDocument } from './index.js'

export type ConnectorKind = 'arrow' | 'bidirectional' | 'inhibition' | 'reversible'
export type SvgBBox = { x: number; y: number; width: number; height: number }
export type Alignment = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
type Typography = {
  fontFamily?: string
  fontSize?: number
  fontWeight?: number | 'normal' | 'bold'
  fontStyle?: 'normal' | 'italic' | 'oblique'
  textAnchor?: 'start' | 'middle' | 'end'
}
export type SvgPatchOperation =
  | { op: 'setFill' | 'setStroke'; targetId: string; value: string }
  | { op: 'setStrokeWidth' | 'setOpacity'; targetId: string; value: number }
  | ({ op: 'setTypography'; targetId: string } & Typography)
  | { op: 'setText'; targetId: string; text: string }
  | { op: 'moveElement' | 'moveLabel'; targetId: string; dx: number; dy: number }
  | { op: 'setConnectorKind'; targetId: string; kind: ConnectorKind; dashed?: boolean }
  | { op: 'applyPalette'; targetIds: readonly string[]; palette: string; property?: 'fill' | 'stroke' }
  | {
      op: 'alignElements'
      targetIds: readonly string[]
      align: Alignment
      /** Pre-batch boxes, including the element transform, in shared parent coordinates. */
      bboxes: Readonly<Record<string, SvgBBox>>
    }

type Cell = string | number | null
export type ParsedTable =
  | readonly Readonly<Record<string, Cell>>[]
  | { headers: readonly string[]; rows: readonly (readonly Cell[])[] }

export interface TableMapping {
  figureTypeId: 'bar' | 'line' | 'scatter' | 'boxplot' | 'violin' | 'heatmap'
  xColumn: string
  yColumn: string
  /** In a long-format heatmap the group is the matrix row, x the column and y the value. */
  groupColumn?: string
  errorBars?: 'none' | 'sd' | 'se' | 'ci95'
  orientation?: 'vertical' | 'horizontal'
  trendline?: 'none' | 'linear'
  showR2?: boolean
  palette?: string
  widthMm?: number
  dpi?: number
  showGrid?: boolean
  showValues?: boolean
  transparent?: boolean
  title?: string
  subtitle?: string
  xLabel?: string
  yLabel?: string
}

export interface LayoutStrategy {
  direction: 'RIGHT' | 'DOWN' | 'LEFT' | 'UP'
  layerSpacing: number
  nodeSpacing: number
  layering: 'NETWORK_SIMPLEX' | 'LONGEST_PATH'
  preservePortOrder: boolean
  wrapWidth: number
}
export interface LayoutScore {
  textOverflow: number
  textOverlaps: number
  nodeOverlaps: number
  edgeNodeOverlaps: number
  fontPt: number
  strokePt: number
  fontDeficitPt: number
  strokeDeficitPt: number
  crossings: number
  bends: number
  aspectError: number
  imbalance: number
  passed: boolean
}
export interface LayoutEvidence {
  candidateCount: number
  winningStrategy: LayoutStrategy
  score: LayoutScore
  passed: boolean
  candidates: { strategy: LayoutStrategy; score: LayoutScore }[]
  target: { widthMm: number; minFontPt: number; minStrokePt: number; aspectRatio: number }
  measurement: 'fallback' | 'injected' | 'mixed'
  budgetMs: number
}

export type FigurePanel = (
  | {svg:string} | {pngBase64:string} | {resultId:string} | {jobId:string;candidateId:number}
) & {id?: string; format?: 'svg'|'png'|'jpeg'|'webp'; label?: string}
export interface ComposeFigurePanelsRequest {
  projectId?: string
  layout: '1x2' | '2x1' | '2x2' | '2x3' | '1+2' | '2+1'
  widthMm?: number
  labelStyle?: 'lower' | 'upper' | 'paren'
  independentScales?: boolean
  sharedLegend?: boolean
  panels: readonly FigurePanel[]
  replaceIndex?: number
  replacement?: FigurePanel
}
export interface ComposeFigurePanelsResponse {
  code: 0
  svg: string
  warnings: string[]
  degradations: string[]
  composition: Required<Pick<ComposeFigurePanelsRequest,'layout'|'widthMm'|'labelStyle'|'independentScales'|'sharedLegend'>> & {
    kind: 'vector'|'mixed'|'raster'
    panels: Array<{index:number;label:string;slot:SvgBBox;panelHash:string} & (
      {format:'svg'} | {format:'png'|'jpeg'|'webp';widthPx:number;heightPx:number;widthMm:number;effectiveDpi:number}
    )>
    svgHash: string
  }
}
export interface CompileVectorDslRequest {
  engine: 'elk' | 'elk-json' | 'graphviz' | 'dot' | 'mermaid' | 'smiles'
  content: string
  figureStyle?: FigureStyle
  figureTypeId?: 'workflow'|'state_transition'|'system_architecture'|'neural_architecture'|'dataflow'|'causal_dag'|'mechanism'
}
export interface CompileVectorDslResponse {
  code: 0
  svg: string
  vectorEngineUsed: 'elk' | 'graphviz' | 'smiles'
  vectorInputSyntax?: 'mermaid'
  sourceCode: {language:'dot'|'elk-json'|'mermaid'|'smiles';content:string;filename?:string}
  layeredDocument?: LayeredFigureDocument
  layoutEvidence?: LayoutEvidence
  warnings: string[]
}
export type RenderMappedPlotRequest = {mapping:TableMapping} & (
  | {table:ParsedTable|{columns:readonly string[];rows:readonly (readonly Cell[])[]};materialFileId?:never;sheet?:never}
  | {materialFileId:string;sheet?:string;table?:never}
)
type TableStats = {group:string|null;n:number;mean:number;sampleStdDev:number|null}
export interface RenderMappedPlotResponse {
  code: 0
  svg: string
  pngBase64: string
  vectorEngineUsed: 'plot'
  sourceCode: {readonly language:'python';readonly content:string;readonly filename:'figure.py'}
  summary: {
    figureTypeId: TableMapping['figureTypeId']
    columns: string[]
    inputRows: number
    usedRows: number
    droppedRows: number
    missingByColumn: Record<string,number>
    groups: TableStats[]
    cells: (TableStats & {x:number|string;sourceRows:number[]})[]
    errorBars: NonNullable<TableMapping['errorBars']>
    palette: string
    source?: {materialFileId:string;sha256:string;format:string;sheet?:string}
    codeHash: string
    svgHash: string
    pngHash: string
  }
  warnings: string[]
}
export interface SvgOperationsRequest {
  svg: string
  operations: readonly SvgPatchOperation[]
  targetIds?: readonly string[]
  instruction?: never
  previewPngBase64?: never
  neighborSummaries?: never
}
export interface AiSvgPatchRequest {
  svg: string
  targetIds: readonly string[]
  instruction: string
  operations?: never
  previewPngBase64?: string
  neighborSummaries?: readonly {id:string;bbox:SvgBBox;tag?:string;text?:string}[]
}
