import type { ColorblindMode, PreflightSummary } from '../../types/src/index.js'
export type { ColorblindMode } from '../../types/src/index.js'
export const COLORBLIND_MODES: readonly ColorblindMode[]
export const COLORBLIND_MATRICES: Readonly<Record<ColorblindMode, readonly number[]>>
type Rgb = readonly [number, number, number]
export function simulateRgb(rgb: Rgb, mode: ColorblindMode): [number, number, number]
export function simulateHex(hex: string, mode: ColorblindMode): string
export function oklabDeltaE(rgbA: Rgb, rgbB: Rgb): number
export function auditPaletteColorblind(hexColors: Iterable<string>): PreflightSummary['colorblind']
