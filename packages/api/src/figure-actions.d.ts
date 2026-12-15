export const LOCAL_FIGURE_INPUTS: Readonly<Record<string, readonly string[]>>
export const FIGURE_ACTIONS: ReadonlySet<string>
export const PANEL_LAYOUTS: Readonly<Record<'1x2' | '2x1' | '2x2' | '2x3' | '1+2' | '2+1', number>>
export function selectedPanels<T>(body: {panels: T[]; layout: string; replaceIndex?: number; replacement?: T}): T[]
