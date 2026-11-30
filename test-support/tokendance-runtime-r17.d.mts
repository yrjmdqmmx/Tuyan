import type {createRefineRuntime} from './refine-runtime.mjs'

export function priorTokenDanceModels<T extends {id: string; [field: string]: any}>(models: T[]): T[]
export function tokenDanceTestRuntime(mode: 'snapshot' | 'empty' | 'timeout' | '2026-11-30'): ReturnType<typeof createRefineRuntime>
