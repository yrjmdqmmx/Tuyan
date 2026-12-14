import type {ExportFigureRequest, ExportFigureResponse} from '../../types/src/index.js'
export type {LayeredFigureDocument, LayeredFigureLayer, FigureExportSource, FigureExportFormat, FigurePixelFacts, JournalExportReport, ExportFigureRequest, ExportFigureResponse} from '../../types/src/index.js'
export function exportFigureRequest(apiBase: string, payload: ExportFigureRequest, options?: {signal?: AbortSignal; accountId?: string}): Promise<ExportFigureResponse>
