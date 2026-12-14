import type {
  AiSvgPatchRequest, CompileVectorDslRequest, CompileVectorDslResponse,
  ComposeFigurePanelsRequest, ComposeFigurePanelsResponse, PatchSvgElementsResponse,
  RenderMappedPlotRequest, RenderMappedPlotResponse
} from '../../types/src/index.js'
import type {PlusMode} from './plus.mjs'
export type * from '../../types/src/figure-p2.js'
export type {PatchSvgElementsResponse} from '../../types/src/index.js'
export {patchSvgElements,patchSvgElementsRequest} from './figure-layering.js'

type Options = {signal?:AbortSignal;accountId?:string}
export type PlusPatchRequest = AiSvgPatchRequest & {key:string;mode?:PlusMode;mainModel?:string}
export type PlusPatchResponse = {actualCredits:number;membership:Record<string,unknown>} & (
  | (PatchSvgElementsResponse & {simulation:false})
  | {code:0;mode:'simulation';patchedIds:[];summary:string;simulation:true}
)
export function composeFigurePanels(apiBase:string,payload:ComposeFigurePanelsRequest,options?:Options):Promise<ComposeFigurePanelsResponse>
export function compileVectorDsl(apiBase:string,payload:CompileVectorDslRequest,options?:Options):Promise<CompileVectorDslResponse>
export function renderMappedPlot(apiBase:string,payload:RenderMappedPlotRequest,options?:Options):Promise<RenderMappedPlotResponse>
export function patchSvgElementsPlus(apiBase:string,payload:PlusPatchRequest,options:Options & {accountId:string}):Promise<PlusPatchResponse>
export {
  composeFigurePanels as composeFigurePanelsRequest, compileVectorDsl as compileVectorDslRequest,
  renderMappedPlot as renderMappedPlotRequest, patchSvgElementsPlus as patchSvgElementsPlusRequest
}
