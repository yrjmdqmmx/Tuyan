import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createCreemModerator, requireScreen } from '../../../packages/api/src/plus-creem.mjs'

export const generationOwner = new AsyncLocalStorage<string>()

// Gateway approval covers the request. Compiler, critique and upscale passes may
// create new prompts from materials or earlier results, including on resume.
export async function screenModelPrompt(prompt: string, env = process.env, fetchImpl = globalThis.fetch) {
  if (env.SITE_EDITION?.trim() !== 'global') return
  try {
    const result = await requireScreen(createCreemModerator(env, fetchImpl), generationOwner.getStore() || 'guest',
      randomUUID(), prompt)
    console.info('[moderation]', {moderation_id: result.moderationId})
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : Error('PROMPT_MODERATION_UNAVAILABLE'),
      {workflowStopped: true, requestState: 'not_sent'})
  }
}
