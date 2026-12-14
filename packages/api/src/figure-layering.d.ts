import type {
  LayeringMode,
  AiSvgPatchRequest,
  SvgOperationsRequest,
  DecomposeImageLayersResponse,
  PatchSvgElementsResponse,
  UniversalRoute,
  ProviderRegions
} from '../../types/src/index.js'
type Options = { signal?: AbortSignal; accountId?: string }
type MainRoute = { accessProvider: string; modelId: string; bailian?: unknown } | UniversalRoute
export type FigureCredentialSource = {
  libraryRevision: number
  main?: { libraryModelId: string; connectionId: string; accessProvider: string; modelId: string }
  /** Account-scoped fal connection used only by ai-rgba-layers. */
  falConnectionId?: string
}
type Byok = {
  credentialSource?: FigureCredentialSource
  mainRoute?: MainRoute
  modelRoutes?: { main: MainRoute }
  apiKeys?: Record<string, string>
  apiKey?: string
  providerRegions?: ProviderRegions
}
type Source = { pngBase64: string } | { jobId: string; candidateId: number } | { resultId: string }
export function decomposeImageLayers(
  apiBase: string,
  payload: Source & Byok & { mode: LayeringMode; num_layers?: number },
  options?: Options
): Promise<DecomposeImageLayersResponse>
export function patchSvgElements(
  apiBase: string,
  payload: (Byok & AiSvgPatchRequest) | SvgOperationsRequest,
  options?: Options
): Promise<PatchSvgElementsResponse>
export { decomposeImageLayers as decomposeImageLayersRequest, patchSvgElements as patchSvgElementsRequest }
