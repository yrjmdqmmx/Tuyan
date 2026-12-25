import type { ProjectVisualProfile } from '../../api/src/semantic-palettes.mjs'
export type FigureStylePreset = 'journal' | 'mechanism' | 'architecture' | 'grayscale'
export type FigureNodeRole =
  'input' | 'module' | 'frozen' | 'trainable' | 'output' | 'decision' | 'container' | 'database' | 'stack'
export type FigureArrowKind = 'arrow' | 'bidirectional' | 'inhibition' | 'reversible'
export type FigureStyle = {
  stylePreset?: FigureStylePreset
  palette?: string
  widthMm?: number
  minFontPt?: number
  minStrokePt?: number
}
type FigureTextStyle = Readonly<{ fontSize: number; pt: number; weight: 400 | 700 }>
type FigureNodeStyle = Readonly<{
  fill: string
  stroke: string
  accent: string
  lineWidth: number
  radius: number
  dash: string
  weight: 400 | 700
}>
export type FigureStyleToken = Readonly<
  Required<FigureStyle> & {
    version: 1
    background: string
    colors: readonly string[]
    text: string
    container: string
    primary: string
    secondary: string
    accent: string
    roles: Readonly<Record<FigureNodeRole, FigureNodeStyle>>
    radius: number
    headerBar: boolean
    strokes: Readonly<{ thin: number; strong: number; color: string }>
    arrow: Readonly<{
      length: number
      halfWidth: number
      inhibitionHalfWidth: number
      inhibitionDepth: number
      reversibleHalfWidth: number
      dash: string
      kinds: readonly FigureArrowKind[]
    }>
    typography: Readonly<{
      family: 'Noto Sans'
      title: FigureTextStyle
      body: FigureTextStyle
      caption: FigureTextStyle
      latinItalic: true
    }>
  }
>
export const FIGURE_STYLE_PRESETS: readonly FigureStylePreset[]
export const FIGURE_NODE_ROLES: readonly FigureNodeRole[]
export const FIGURE_ARROW_KINDS: readonly FigureArrowKind[]
export function normalizeFigureStyle(input?: unknown): FigureStyle
export function figureStyleForRequest(body?: Record<string, any> & { projectVisualProfile?: ProjectVisualProfile; visualProfile?: ProjectVisualProfile }): FigureStyle
export function resolveFigureStyle(input?: FigureStyle, visualProfile?: ProjectVisualProfile): FigureStyleToken
export const createFigureStyleToken: typeof resolveFigureStyle
