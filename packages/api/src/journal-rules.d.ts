import type {JournalTargetSpecs} from './journal-specs.js';
export * from './journal-constants.js';
export {activeJournalRules, resolveJournalSpecs} from './journal-specs.js';
export {journalFigureContent} from './journal-figure-content.js';

export type JournalSelection = {
  journalId:string; version:string; stage:'initial'|'revision'|'production';
  purpose:'main'|'supplementary'|'graphical_abstract'|'toc'|'cover';
  contentType:'schematic'|'data'|'primary'|'illustration';
  contentSource?:'figure-type'; figureTypeId?:string; widthMm:number;
  rasterKind:'color'|'grayscale'|'lineart';
};
export type JournalAiPolicy = {
  operation:'generate'|'generative-refine'|'non-generative-edit';
  status:'conditional'|'prohibited'|'unspecified'|'conflict'|'unverified';
};
export type JournalOperation = JournalAiPolicy['operation']|'evaluate';
export type JournalWidthPreset = {label:string; widthMm:number; columns?:string};
export type JournalWidthConstraint = {
  min?:number; max?:number; oneOf?:number[]; pendingOneOf?:number[]; vectorOneOf?:number[];
  rasterOneOf?:number[]; ranges?:[number,number][]; presets?:JournalWidthPreset[];
};
export type JournalFont = {
  minPt?:number; maxPt?:number; families?:string[]; preferSansSerif?:boolean;
  embedOrOutline?:boolean; panelLabelPt?:number;
};
export type JournalStroke = {minPt?:number; maxPt?:number};
export type JournalPanels = {case?:'lower'|'upper'|'either'; bold?:boolean; format?:'plain'|'parens'; labelPt?:number};
export type JournalDpi = {
  min?:number; max?:number; exclusiveMin?:boolean; byKind?:Partial<Record<JournalSelection['rasterKind'],number>>;
  /** Mixed artwork and bilevel images require manual classification. Neither means grayscale. */
  combinationMin?:number; binaryMin?:number;
  /** Applies only to Extended Data, never to an arbitrary supplementary file. */
  extendedDataMax?:number;
};
export type JournalColor = {
  spaces?:string[]; spacesByKind?:Partial<Record<JournalSelection['rasterKind'],string[]>>;
  depth?:string; opaque?:boolean; lzw?:boolean; achromatic?:boolean;
};
type JournalValues = {
  width:JournalWidthConstraint; height:{max:number}; font:JournalFont; stroke:JournalStroke;
  panels:JournalPanels; dpi:JournalDpi; background:{whiteRequired?:boolean}; color:JournalColor;
  format:string[]; stage:{formatExempt:boolean}; fileSize:{boundaryMB?:number; boundaryKB?:number};
  pixelDimensions:{width:number; height:number; minimum?:boolean}; dimensions:{pairs:[number,number][]; pixelWidths:number[]};
  ai:{blockAI?:boolean; allowAI?:boolean; issueKind?:string};
  availability:{blockAI:boolean; unsupportedPurpose:boolean};
} & Record<'scope'|'quality'|'integrity'|'conversion'|'packaging'|'labels'|'layout'|'vector',null>;
export type JournalRule = {
  id:string; requirement:'hard'|'recommendation'|'manual'|'unspecified'|'pending'|'conflict';
  text:string; sourceIds:string[]; pendingFormats?:string[]; openFormatList?:boolean; aiPolicy?:JournalAiPolicy;
  version:string; verifiedOn:string; origin?:'product-capability'; derivedFrom?:string; excludeStages?:JournalSelection['stage'][];
  applicability:{stages?:string[]; purposes?:string[]; formats?:string[]; rasterKinds?:string[]; contentTypes?:string[]};
  chemicalBonds?:{minPt:number; boldPt:number};
} & {[F in keyof JournalValues]:{field:F; value:JournalValues[F]|null}}[keyof JournalValues];
export type JournalSource = {
  id:string; title:string; url:string; scope:string; verification:string; verifiedOn:string;
  note?:string; publishedOn?:string; updatedOn?:string;
};
export type JournalSnapshot = {
  id:string; name:string; publisher:string; status:string; summary:string; subjects?:string[];
  kind?:'journal'|'conference'|'publisher-baseline'|'template'; publisherGroup?:string;
  policySchemaVersion?:number; specSchemaVersion?:number; version:string; verifiedOn:string;
  defaults:{widthMm:number}; sourceIds:string[]; sources:JournalSource[];
  inheritance:{sourceId:string; scope:string; status:string}[]; rules:JournalRule[];
  selection:JournalSelection; snapshotSchema:1;
};
export type JournalDefinition = Omit<JournalSnapshot,'sources'|'selection'|'snapshotSchema'>;
export const JOURNALS:JournalDefinition[];
export const JOURNAL_SOURCES:Record<string,JournalSource>;
export const JOURNAL_ARCHIVES:Readonly<Record<string,{
  readonly policySchemaVersion:number; readonly journals:JournalDefinition[]; readonly sources:Record<string,JournalSource>;
}>>;
export function defaultJournalSelection(id:string):JournalSelection|null;
export function journalSelectionForFigure(input:JournalSelection|null,figureTypeId?:string):JournalSelection|null;
export function journalSnapshot(input:unknown):JournalSnapshot|null;
export function journalError(message:string):never;
export function journalPolicyIssues(snapshot:JournalSnapshot|null,operation?:JournalOperation):{
  code:string; blocking:boolean; kind:string; text:string; operation?:JournalAiPolicy['operation'];
  policyStatus?:JournalAiPolicy['status']; sourceIds?:string[];
}[];
export function journalWidthStatus(value:JournalWidthConstraint,widthMm:number,content?:'unknown'|'simple-vector'|'raster'):'checked'|'pending'|'unmet';
export function journalPreflight(snapshot:JournalSnapshot|null,outputFormat?:string,operation?:JournalAiPolicy['operation']):ReturnType<typeof journalPolicyIssues>;
export function admitJournal(input:unknown,outputFormat?:string,generationPath?:'model-v1'|'smart-v2',figureTypeId?:string,operation?:JournalAiPolicy['operation']):JournalSnapshot|null;
export function journalFields(body:Record<string,unknown>):{journalSelection?:JournalSelection|null;journalProfile?:JournalSnapshot|null};
type JournalPrompt = {
  journal:string; version:string; instruction:string; scope:JournalSelection; targetSpecs?:JournalTargetSpecs;
  rules:Pick<JournalRule,'id'|'field'|'requirement'|'text'|'aiPolicy'>[]; limitations:ReturnType<typeof journalPreflight>;
};
export function journalPrompt(body:Record<string,unknown> & ({journalProfile:JournalSnapshot}|{generationContext:{journalProfile:JournalSnapshot}})):JournalPrompt;
export function journalPrompt(body:Record<string,unknown>):JournalPrompt|null;
export function compactJournalPrompt(body:Record<string,unknown>):{
  journal:string; version:string; instruction:string; targetSpecs?:JournalTargetSpecs;
  scope:Pick<JournalSelection,'journalId'|'stage'|'purpose'|'contentType'|'rasterKind'|'widthMm'>;
  rules:Pick<JournalRule,'id'|'requirement'|'text'>[];
  policy:(JournalAiPolicy & {id:string;text?:string})[];
}|null;
