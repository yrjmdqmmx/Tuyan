import type { PreflightFigureRequest, PreflightFigureResponse } from '../../types/src/index.js'
export type { PreflightResolvedSpecs, JournalCheckMode,
  PreflightFigureRequest,
  PreflightFigureResponse,
  PreflightCheckItem,
  PreflightColorPair,
  PreflightFix,
  PreflightAutoFixOptions
} from '../../types/src/index.js'
export function preflightFigureRequest(
  apiBase: string,
  payload: PreflightFigureRequest,
  options?: { signal?: AbortSignal; accountId?: string }
): Promise<PreflightFigureResponse>
