export const TIKZ_UNAVAILABLE: string
export function explicitVectorSource(text: unknown): { engine: string; content: string } | undefined
export function smartPlot(body: Record<string, any>): boolean
export function allowsNativeVector(body: Record<string, any>): boolean
export function isTabularMaterial(file: { format?: string; filename?: string }): boolean
export function vectorRoleInput(body: Record<string, any>): Record<string, any>
