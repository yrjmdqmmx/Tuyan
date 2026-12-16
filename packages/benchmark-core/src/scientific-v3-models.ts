import type { V3Model } from './scientific-v3-contracts.js'
import { canonicalHash } from './hash.js'

function roster(provider: string, family: string, ids: string[], code = false, wave: 1 | 2 = 1): V3Model[] {
  return ids.map((modelId) => {
    const economy = modelId === 'gemini-3.1-flash-lite-image'
    const vector = modelId === 'recraft:v4-pro@0'
    const generateOnly = modelId.startsWith('kling/') || modelId === 'z-image-turbo' || wave === 2
    return {
      family,
      exactModel: modelId,
      route: { provider, modelId },
      wave,
      lifecycle: 'active',
      config: code
        ? {
            thinking:
              provider === 'ark'
                ? 'enabled'
                : provider === 'openai'
                  ? 'xhigh'
                  : provider === 'gemini'
                    ? 'high'
                    : 'provider-default',
          }
        : {
            resolution: economy ? '1K' : '2K',
            ...(provider === 'openai' ? { quality: 'high' as const } : {}),
            ...(modelId.startsWith('gpt-image-2.6') ? { complexity: 'high' as const } : {}),
            ...(vector ? { outputType: 'vector' as const } : {}),
          },
      tierLane: code ? 'text-code' : economy ? '1K-economy' : '2K-standard',
      tracks: code
        ? ['vector_code']
        : generateOnly
          ? ['image_generation']
          : ['image_generation', 'image_edit', 'image_combined'],
    }
  })
}
export const V3_MODELS: V3Model[] = [
  ...roster('gemini', 'Gemini', [
    'gemini-nano-banana-3',
    'gemini-nano-banana-2.1',
    'gemini-3-pro-image',
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-lite-image',
  ]),
  ...roster('openai', 'GPT Image', [
    'gpt-image-2.6-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
    'gpt-image-2',
  ]),
  ...roster('bailian', 'Qwen Image', ['qwen-image-3.0-pro', 'qwen-image-3.0', 'qwen-image-2.1-pro']),
  ...roster('bailian', 'Wan', ['wan2.7-image-pro', 'wan2.7-image']),
  ...roster('bailian', 'Kling', ['kling/kling-v4-image-generation']),
  ...roster('bailian', 'Z-Image', ['z-image-turbo']),
  ...roster('ark', 'Seedream', [
    'doubao-seedream-5-5-261028',
    'doubao-seedream-5-0-pro-260628',
    'doubao-seedream-5-0-flash-260915',
  ]),
  ...roster('openai', 'GPT', ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'], true),
  ...roster('gemini', 'Gemini', ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen'], true),
  ...roster('bailian', 'Qwen', ['qwen4-max', 'qwen3.8-flash'], true),
  ...roster('bailian', 'DeepSeek', ['deepseek-v4-pro-0813', 'deepseek-v4.1-flash-1017'], true),
  ...roster('bailian', 'Kimi', ['kimi-k3.1-pro'], true),
  ...roster('bailian', 'GLM', ['glm-5.4'], true),
  ...roster('bailian', 'MiniMax', ['MiniMax/MiniMax-M4'], true),
  ...roster('ark', 'Doubao', ['doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915'], true),
  // Expansion candidates require an exact route match on preflight.
  ...roster('runware', 'FLUX', ['bfl:flux@3.1-image'], false, 2),
  ...roster('runware', 'Ideogram', ['ideogram:4.6@0'], false, 2),
  ...roster('runware', 'Grok', ['xai:grok-imagine@image-2.0'], false, 2),
  ...roster('runware', 'Recraft', ['recraft:v4.1-pro@0', 'recraft:v4-pro@0'], false, 2),
  ...roster('runware', 'Riverflow', ['sourceful:riverflow-2.5@pro'], false, 2),
  ...roster(
    'zenmux',
    'Claude',
    ['anthropic/claude-opus-5.5', 'anthropic/claude-sonnet-5.5', 'anthropic/claude-fable-5.2', 'anthropic/claude-haiku-5.5'],
    true,
    2
  ),
  ...roster('zenmux', 'Grok', ['x-ai/grok-4.7'], true, 2),
]
export function v3ProfileId({ route, config, tierLane, exactModel }: V3Model) {
  return canonicalHash({ route, config, tierLane, exactModel })
}
