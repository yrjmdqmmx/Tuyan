export * from './scientific-icons.js'
export * from './figure-style.js'
export type PublicationPalette = import('../../api/src/publication-palettes.mjs').PublicationPalette
export const PUBLICATION_PALETTES: readonly PublicationPalette[]
export function normalizePublicationPaletteId(value:unknown):string|null
export function getPublicationPalette(value:unknown):PublicationPalette|null
export function isPlotFont(value:unknown):boolean
export function checkPlotTypography(body:{figureData?:{options?:Record<string,unknown>},projectFontFamily?:string}, invalid:(field:string)=>never):void
export function publicationOptions(options?:Record<string,any>, kind?:string, fail?:(message:string)=>never):Record<string,any>
export type FigureType = {id:string;label:string;en:string;group:string;kind:string;[key:string]:any}
export const TAXONOMY_VERSION:string
export const FIGURE_EXECUTION_VERSION:number
export const FIGURE_TYPES:FigureType[]
/** Offline agents share definitions without claiming access to hosted renderers. */
export const agentTypes:FigureType[]
export const FIGURE_GROUPS:any[]
export const LEGACY_CATEGORIES:Record<string,string|null>
export const ANALYSIS_METHODS:any[]
export const COMPATIBLE_REFERENCES:Record<string,string[]>
export function getFigureType(value:any):FigureType|null
export function figureTypePath(value:any):string
export function searchFigureTypes(query?:string,group?:string):FigureType[]
export function figureContract(body?:Record<string,any>):any
export function figureStagePrompt(body:Record<string,any>,stage:string):string
export function validateFigureRequest(body:Record<string,any>):any
export function referenceIsUsable(row:any):boolean
export function rankFigureReferences(rows:any[],body:Record<string,any>):any[]

export type SpecialistSchema={version:number;fields:string[];options:string[];help:string;example:Record<string,any>}
export const SPECIALIST_SCHEMAS:Record<string,SpecialistSchema>
export const SPECIALIST_PLOT_TYPES:readonly string[]
export function getSpecialistSchema(id:string):SpecialistSchema|null
export function validateSpecialistData(body:Record<string,any>):any
