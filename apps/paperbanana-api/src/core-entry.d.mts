import type { createUniversalRuntime } from './universal-adapters.js'
import type { CoreHandler } from './server.js'

export type Provider = 'openrouter' | 'gemini' | 'openai' | 'bailian' | 'ark' | 'deepseek' | 'kimi' | 'zhipu' | 'siliconflow' | 'anthropic' | 'recraft' | 'xai' | 'bfl' | 'stability' | 'ideogram' | 'minimax' | 'mistral' | 'together' | 'fireworks' | 'fal' | 'replicate' | 'zenmux' | 'runware' | 'tokenhub' | 'xiaomi' | 'sensenova' | 'stepfun' | 'qianfan' | 'iflytek' | 'longcat' | 'antling' | 'novita' | 'tokendance' | 'custom'

declare const handler: CoreHandler
export function configureUniversalRuntime(runtime?: ReturnType<typeof createUniversalRuntime>): void
export function configureAssetTransport(assets: Pick<import('./universal-transport.js').UniversalTransport, 'request'>): void
export function configureRuntimeFetch(fetchImpl?: typeof fetch): void
export function callImageModel(
  provider: Exclude<Provider, 'zenmux'>,
  model: string,
  apiKey: string,
  prompt: string,
  aspectRatio: string,
  sourceImage?: string,
  imageSize?: string,
  strictImageSize?: boolean,
  region?: 'cn' | 'global',
  custom?: unknown,
  edit?: import('../../../packages/api/src/image-channel-adapters.js').ImageChannelInput['edit'],
): Promise<string>
export function configureJobAdmission(config: {
  maxActive: number
  maxPending: number
  maxPerOwner: number
  maxPerIp: number
}): void
export function getJobAdmissionState(): {
  accepting: boolean
  active: number
  queued: number
  reserved: number
  tracked: number
}
export function stopJobAdmission(): void
export function drainJobAdmission(): Promise<void>
export function startAccountDeletionSweep(intervalMs?: number): void
export function stopAccountDeletionSweep(): void
export function configureAccountDeletionDataCleanup(cleanup: (userId: string) => Promise<void>): void
export default handler

export function configureProviderWorkflow(hooks: any): void
export function configureImageLibrary(service: ReturnType<typeof import('./image-library.js').createImageLibrary>, enabled?: boolean): void
export function resumeTokenDanceJob(task: any): Promise<any>

export function requiresTokenDanceCredential(body: Record<string, any>): Promise<boolean>
export function requiresCustomCredential(body: Record<string, any>): Promise<boolean>
