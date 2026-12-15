import type {
  JournalSnapshot, JournalRule, JournalSelection, JournalWidthConstraint,
  JournalWidthPreset, JournalFont, JournalStroke, JournalDpi, JournalPanels,
} from './journal-rules.js';
export type JournalCheckMode = 'stage'|'production-target';
export type EffectiveJournalSpecs = {
  widthPresets:JournalWidthPreset[]; widthRule?:JournalWidthConstraint; heightMaxMm?:number;
  font?:JournalFont; stroke?:JournalStroke; dpi?:Omit<JournalDpi,'byKind'>; panels?:JournalPanels;
  colorSpaces?:string[]; whiteBackground?:boolean; acceptedFormats:string[];
};
export type JournalTargetSpecs = Omit<EffectiveJournalSpecs,'widthRule'|'widthPresets'|'acceptedFormats'> & {
  sourceStage:'production'; advisoryInCurrentStage:true; instruction:string;
  widthPresets?:number[]; widthMinMm?:number; widthMaxMm?:number;
};
export type ProductionTargetRule = JournalRule & {sourceStage:'production'; advisoryInCurrentStage:true};
export type ResolvedJournalSpecs = {
  stageRules:JournalRule[]; productionTarget:ProductionTargetRule[]; rules:JournalRule[];
  effective:EffectiveJournalSpecs; sourceStage?:JournalSelection['stage'];
  sourceStages:Partial<Record<JournalRule['field'],JournalSelection['stage']>>;
  advisoryInCurrentStage:boolean;
};
export function activeJournalRules(snapshot:JournalSnapshot|null, format?:string):JournalRule[];
export function resolveJournalSpecs(snapshot:JournalSnapshot|null, format?:string, options?:{checkMode?:JournalCheckMode}):ResolvedJournalSpecs;
export function journalTargetPrompt(snapshot:JournalSnapshot|null, format?:string):{targetSpecs?:JournalTargetSpecs};
